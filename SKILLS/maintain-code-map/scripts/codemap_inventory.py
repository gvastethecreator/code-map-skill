"""Repository inventory and reproducible analysis policy. Never writes the Git index."""

from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
from pathlib import Path, PurePosixPath
import subprocess
from typing import Any

from codemap_common import CodemapError, is_analysis_path, TEXT_EXTENSIONS

SCHEMA_VERSION = 2
ANALYZER_VERSION = "syntax-1"
DEFAULT_EXCLUDES = (
    ".agents", ".cache", ".git", ".hg", ".next", ".nuxt", ".obsidian",
    ".scratch", ".svn", ".turbo", ".venv", ".vscode", "__pycache__",
    "build", "coverage", "dist", "docs/codemap", "generated", "node_modules",
    "out", "target", "vendor", "venv",
)
CONFIG_PATH = "docs/codemap/config.json"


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


def read_config(repo: Path) -> dict[str, Any]:
    path = repo / CONFIG_PATH
    if not path.exists():
        return {}
    if not path.resolve().is_relative_to(repo):
        raise CodemapError("code-map configuration escapes the repository")
    try:
        config = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as error:
        raise CodemapError(f"invalid {CONFIG_PATH}: {error}") from error
    if not isinstance(config, dict):
        raise CodemapError(f"{CONFIG_PATH} must contain an object")
    unknown = set(config) - {"scope", "exclude", "inventory", "boundaries", "flows"}
    if unknown:
        raise CodemapError(f"unknown configuration fields: {', '.join(sorted(unknown))}")
    if not isinstance(config.get("boundaries", {}), dict) or not isinstance(config.get("flows", []), list):
        raise CodemapError("configuration boundaries must be an object and flows must be a list")
    return config


def policy(repo: Path, scopes: list[str] | None = None, exclusions: list[str] | None = None,
           inventory: str | None = None) -> dict[str, Any]:
    config = read_config(repo)
    scope = scopes if scopes is not None else config.get("scope", ["."])
    exclude = exclusions if exclusions is not None else config.get("exclude", [])
    mode = inventory or config.get("inventory", "working-tree")
    if mode not in {"tracked", "working-tree"}:
        raise CodemapError("inventory must be tracked or working-tree")
    if not isinstance(scope, list) or not scope or not isinstance(exclude, list):
        raise CodemapError("scope must be a non-empty list and exclude must be a list")
    return {
        "inventory": mode,
        "scope": sorted({normalize_rel(repo, item) for item in scope}),
        "exclude": sorted({*DEFAULT_EXCLUDES, *(normalize_rel(repo, item) for item in exclude)}),
        "config_digest": digest(config),
    }


def analyzer_signature() -> dict[str, Any]:
    root = Path(__file__).resolve().parent
    names = ("codemap_analysis.py", "codemap_inventory.py", "codemap_model.py", "generate_repository_map.py", "codemap_common.py", "codemap_artifacts.py")
    files = {name: hashlib.sha256((root / name).read_bytes()).hexdigest() for name in names}
    files["requirements.txt"] = hashlib.sha256((root.parent / "requirements.txt").read_bytes()).hexdigest()
    files["codemap-template.html"] = hashlib.sha256((root.parent / "assets/codemap-template.html").read_bytes()).hexdigest()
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

    def snapshot(self) -> dict[str, Any]:
        return {"policy": self.policy, "files": self.files, "digest": digest(self.files)}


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


def content_snapshot(files: list[dict[str, Any]]) -> list[dict[str, Any]]:
    # Staging an already analyzed file changes ownership metadata, not its content.
    return [{key: value for key, value in item.items() if key != "origin"} for item in files]


def working_tree_dirty(repo: Path) -> bool:
    return bool(changed_files(repo, include_untracked=True, include_codemap=False))


def changed_files(repo: Path, *, include_untracked: bool = True, include_codemap: bool = False) -> list[str]:
    changed = set(filter(None, run_git(repo, "diff", "HEAD", "--name-only", "--no-renames", "-z", "--").split("\0")))
    if include_untracked:
        changed.update(filter(None, run_git(repo, "ls-files", "--others", "--exclude-standard", "-z").split("\0")))
    return sorted(p for p in changed if include_codemap or not p.startswith("docs/codemap/"))
