"""Repository inventory and scan policy for the impact query. Never writes the Git index."""

from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
from pathlib import Path, PurePosixPath
import subprocess
from typing import Any

from codemap_common import CodemapError, is_analysis_path, TEXT_EXTENSIONS

ANALYZER_VERSION = "syntax-3"
DEFAULT_EXCLUDES = (
    ".agents", ".cache", ".git", ".hg", ".next", ".nuxt", ".obsidian",
    ".scratch", ".svn", ".turbo", ".venv", ".vscode", "__pycache__",
    "build", "coverage", "dist", "docs/codemap", "generated", "node_modules",
    "out", "target", "vendor", "venv",
)


def digest(value: Any) -> str:
    raw = json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()
    return hashlib.sha256(raw).hexdigest()


def run_git(repo: Path, *args: str) -> str:
    result = subprocess.run(["git", "-C", str(repo), *args], capture_output=True, check=False)
    if result.returncode:
        raise CodemapError(result.stderr.decode("utf-8", errors="replace").strip() or "git command failed")
    return result.stdout.decode("utf-8", errors="surrogateescape")


def repo_root(value: str | Path) -> Path:
    return Path(run_git(Path(value).resolve(), "rev-parse", "--show-toplevel").strip()).resolve()


def normalize_rel(repo: Path, value: str) -> str:
    if not isinstance(value, str):
        raise CodemapError("scope and exclusion paths must be strings")
    value = value.replace("\\", "/").strip() or "."
    pure = PurePosixPath(value)
    if pure.is_absolute() or ".." in pure.parts or ":" in value:
        raise CodemapError(f"path must be repository-relative: {value}")
    candidate = (repo / value).resolve()
    if not candidate.is_relative_to(repo):
        raise CodemapError(f"path escapes repository: {value}")
    return pure.as_posix()


def is_under(path: str, root: str) -> bool:
    return root == "." or path == root or path.startswith(root + "/")


def is_excluded(path: str, exclusions: list[str] | tuple[str, ...]) -> bool:
    parts = path.split("/")
    return any(is_under(path, item) or ("/" not in item and item in parts) for item in exclusions)


def policy(repo: Path, scopes: list[str] | None = None, exclusions: list[str] | None = None,
           inventory: str | None = None) -> dict[str, Any]:
    scope = scopes if scopes is not None else ["."]
    exclude = exclusions if exclusions is not None else []
    mode = inventory or "working-tree"
    if mode not in {"tracked", "working-tree"}:
        raise CodemapError("inventory must be tracked or working-tree")
    if not scope:
        raise CodemapError("scope must not be empty")
    return {
        "inventory": mode,
        "scope": sorted({normalize_rel(repo, item) for item in scope}),
        "exclude": sorted({*DEFAULT_EXCLUDES, *(normalize_rel(repo, item) for item in exclude)}),
    }


def analyzer_signature() -> dict[str, Any]:
    """Identify the code and parser pins that decide what a parsed file contains."""
    root = Path(__file__).resolve().parent
    files = {name: hashlib.sha256((root / name).read_bytes()).hexdigest() for name in ("codemap_analysis.py", "codemap_common.py", "codemap_facts.py")}
    files["requirements.txt"] = hashlib.sha256((root.parent / "requirements.txt").read_bytes()).hexdigest()
    return {"version": ANALYZER_VERSION, "digest": digest(files)}


def source_candidate(path: str) -> bool:
    name = PurePosixPath(path).name.lower()
    return is_analysis_path(path) or (name.startswith(("tsconfig", "jsconfig")) and name.endswith(".json"))


@dataclass
class Inventory:
    policy: dict[str, Any]
    files: list[dict[str, Any]]
    excluded: list[dict[str, str]]
    omitted_untracked: list[str]
    discovered: int
    document_only: bool


def scan(repo: Path, settings: dict[str, Any]) -> Inventory:
    tracked = set(filter(None, run_git(repo, "ls-files", "--cached", "-z").split("\0")))
    untracked = set(filter(None, run_git(repo, "ls-files", "--others", "--exclude-standard", "-z").split("\0")))
    all_paths = sorted(path for path in tracked | untracked if not is_under(path, "docs/codemap"))
    discovered = {p for p in all_paths if any(is_under(p, s) for s in settings["scope"])}
    in_scope = [p for p in all_paths if p in discovered and not is_excluded(p, settings["exclude"])]
    # Resolver configuration participates even when the selected module is below it.
    source_paths = list(in_scope)
    for path in all_paths:
        name = PurePosixPath(path).name.lower()
        parent = str(PurePosixPath(path).parent)
        if ((name.startswith(("tsconfig", "jsconfig")) and name.endswith(".json")) or name in {"package.json", "go.mod"}) and not is_excluded(path, settings["exclude"]):
            if any(is_under(source, parent) for source in source_paths) and path not in in_scope:
                in_scope.append(path)
                discovered.add(path)
    document_only = not any(source_candidate(p) for p in in_scope)
    chosen = set(p for p in in_scope if source_candidate(p) or (document_only and PurePosixPath(p).suffix.lower() in TEXT_EXTENSIONS))
    omitted = sorted(chosen & untracked) if settings["inventory"] == "tracked" else []
    chosen.difference_update(omitted)
    excluded: list[dict[str, str]] = []
    files: list[dict[str, Any]] = []
    for relative in all_paths:
        if relative not in discovered:
            continue
        if relative not in chosen:
            reason = "untracked-policy" if relative in omitted else "excluded" if is_excluded(relative, settings["exclude"]) else "not-source"
            excluded.append({"path": relative, "reason": reason})
            continue
        path = repo / relative
        item: dict[str, Any] = {"path": relative, "origin": "tracked" if relative in tracked else "untracked"}
        if not path.resolve().is_relative_to(repo):
            item.update(state="outside-repository", digest=None, size=0)
        elif not path.is_file():
            item.update(state="missing", digest=None, size=0)
        else:
            try:
                raw = path.read_bytes()
                item.update(state="present", digest=hashlib.sha256(raw).hexdigest(), size=len(raw))
            except OSError:
                item.update(state="unreadable", digest=None, size=0)
        files.append(item)
    return Inventory(settings, files, excluded, omitted, len(discovered), document_only)


def changed_files(repo: Path, *, include_untracked: bool = True) -> list[str]:
    changed = set(filter(None, run_git(repo, "diff", "HEAD", "--name-only", "--no-renames", "-z", "--").split("\0")))
    if include_untracked:
        changed.update(filter(None, run_git(repo, "ls-files", "--others", "--exclude-standard", "-z").split("\0")))
    return sorted(p for p in changed if not p.startswith("docs/codemap/"))
