"""Single-writer publication with a persistent rollback journal."""

from __future__ import annotations

from contextlib import AbstractContextManager
import json
import os
from pathlib import Path
from typing import Any, Callable

from codemap_common import CodemapError, is_link_or_junction

ARTIFACTS = ("codemap.json", "codemap.md", "codemap.html", "codemap.lock")


def write_atomic(path: Path, value: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    if path.is_symlink() or temporary.is_symlink():
        raise CodemapError("refusing to write through an artifact symlink")
    with temporary.open("xb") as stream:
        stream.write(value)
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(temporary, path)


def write_json(path: Path, value: Any) -> None:
    write_atomic(path, (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode())


class WriterLock(AbstractContextManager):
    def __init__(self, target: Path):
        self.path = target / ".publisher.lock"
        self.stream = None

    def __enter__(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        if self.path.is_symlink():
            raise CodemapError("writer lock must be a regular local file")
        self.stream = self.path.open("a+b")
        if self.path.stat().st_size == 0:
            self.stream.write(b"0")
            self.stream.flush()
        self.stream.seek(0)
        try:
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(self.stream.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(self.stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            self.stream.close()
            raise CodemapError("another map writer is active; retry after it finishes") from error
        return self

    def __exit__(self, *_):
        if self.stream is not None:
            self.stream.seek(0)
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(self.stream.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl
                fcntl.flock(self.stream.fileno(), fcntl.LOCK_UN)
            self.stream.close()


def transaction_dir(target: Path) -> Path:
    target = target.resolve()
    folder = target / ".publication"
    if is_link_or_junction(folder):
        raise CodemapError("publication journal must not use a symlink or junction")
    folder = folder.resolve()
    if folder.parent != target:
        raise CodemapError("publication journal escapes its target")
    return folder


def assert_readable(target: Path) -> None:
    if (transaction_dir(target) / "journal.json").exists():
        raise CodemapError("publication is incomplete; run recover after the writer finishes")


def cleanup_transaction(target: Path) -> None:
    folder = transaction_dir(target)
    allowed = {"journal.json", "journal.json.tmp", *(name + suffix for name in ARTIFACTS for suffix in (".old", ".next", ".old.tmp", ".next.tmp"))}
    if folder.exists():
        unexpected = [path.name for path in folder.iterdir() if path.name not in allowed or not path.is_file() or path.is_symlink()]
        if unexpected:
            raise CodemapError("unexpected publication files: " + ", ".join(unexpected))
        # Each name is owned by this protocol and the absolute parent was checked above.
        for path in folder.iterdir():
            if path.name != "journal.json":
                path.unlink()
        (folder / "journal.json").unlink(missing_ok=True)
        folder.rmdir()


def recover_locked(target: Path) -> dict[str, Any]:
    folder = transaction_dir(target)
    journal_path = folder / "journal.json"
    if not journal_path.exists():
        cleanup_transaction(target)
        return {"ok": True, "recovered": False}
    journal = json.loads(journal_path.read_text(encoding="utf-8"))
    if (not isinstance(journal, dict)
            or type(journal.get("protocol")) is not int or journal["protocol"] != 1
            or journal.get("phase") not in ("prepared", "committed")
            or not isinstance(journal.get("existed"), dict)
            or set(journal["existed"]) != set(ARTIFACTS)
            or any(type(value) is not bool for value in journal["existed"].values())):
        raise CodemapError("invalid publication journal; preserve it for inspection")
    if journal.get("phase") == "committed":
        cleanup_transaction(target)
        return {"ok": True, "recovered": True, "generation": "published"}
    for name in ARTIFACTS:
        destination = target / name
        if journal["existed"][name]:
            backup = folder / (name + ".old")
            if not backup.is_file():
                raise CodemapError(f"publication recovery is missing {name}.old")
            previous = backup.read_bytes()
            if not destination.exists() or destination.read_bytes() != previous:
                write_atomic(destination, previous)
        else:
            if destination.is_file():
                destination.unlink()
        destination.with_name(destination.name + ".tmp").unlink(missing_ok=True)
    cleanup_transaction(target)
    return {"ok": True, "recovered": True, "generation": "previous"}


def recover(target: Path) -> dict[str, Any]:
    with WriterLock(target):
        return recover_locked(target)


def publish_locked(staging: Path, target: Path, validate: Callable[..., dict[str, Any]]) -> dict[str, Any]:
    if staging.resolve() == target.resolve():
        raise CodemapError("staging and target must differ")
    assert_readable(target)
    validation = validate(staging)
    extras = sorted(path.name for path in staging.iterdir() if path.name not in ARTIFACTS)
    if extras:
        raise CodemapError("staging contains unexpected files: " + ", ".join(extras))
    folder = transaction_dir(target)
    if folder.exists():
        raise CodemapError("publication scratch exists; run recover before publishing")
    folder.mkdir()
    journal = {"protocol": 1, "phase": "prepared", "existed": {name: (target / name).is_file() for name in ARTIFACTS}}
    try:
        for name in ARTIFACTS:
            if journal["existed"][name]:
                write_atomic(folder / (name + ".old"), (target / name).read_bytes())
            write_atomic(folder / (name + ".next"), (staging / name).read_bytes())
        write_json(folder / "journal.json", journal)
        for name in ARTIFACTS:
            os.replace(folder / (name + ".next"), target / name)
        result = validate(target, allow_transaction=True)
        journal["phase"] = "committed"
        write_json(folder / "journal.json", journal)
        cleanup_transaction(target)
    except Exception as error:
        try:
            recover_locked(target)
        except Exception as recovery_error:
            raise CodemapError(f"publish failed: {error}; recovery is pending: {recovery_error}") from error
        raise CodemapError(f"publish failed; previous generation restored: {error}") from error
    for name in ARTIFACTS:
        (staging / name).unlink()
    staging.rmdir()
    return {**result, "published": list(ARTIFACTS), "staging_validation": validation["ok"]}
