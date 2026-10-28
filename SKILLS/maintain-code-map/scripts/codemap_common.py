#!/usr/bin/env python3
"""Shared helpers for code-map scripts. No host- or repository-specific paths."""

from __future__ import annotations

import html
import importlib.util
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import sys
from typing import Any


LANGUAGE_EXTENSIONS = {
    ".c",
    ".cc",
    ".cjs",
    ".cpp",
    ".cs",
    ".csproj",
    ".go",
    ".h",
    ".hpp",
    ".java",
    ".js",
    ".jsx",
    ".kt",
    ".mjs",
    ".mts",
    ".cts",
    ".php",
    ".ps1",
    ".py",
    ".rb",
    ".rs",
    ".sh",
    ".svelte",
    ".swift",
    ".ts",
    ".tsx",
    ".vue",
    ".xaml",
}

TEXT_EXTENSIONS = LANGUAGE_EXTENSIONS | {
    ".css",
    ".html",
    ".json",
    ".md",
    ".scss",
    ".toml",
    ".webmanifest",
    ".yaml",
    ".yml",
}

MANIFEST_FILENAMES = {
    "cargo.toml",
    "go.mod",
    "package.json",
    "pyproject.toml",
    "requirements.txt",
}

class CodemapError(RuntimeError):
    pass


def is_link_or_junction(path: Path) -> bool:
    try:
        info = path.lstat()
    except FileNotFoundError:
        return False
    return (stat.S_ISLNK(info.st_mode)
            or os.name == "nt" and info.st_reparse_tag == stat.IO_REPARSE_TAG_MOUNT_POINT)


def is_skill_doc(relative: str) -> bool:
    return relative == "SKILL.md" or relative.endswith("/SKILL.md")


def is_analysis_path(relative: str) -> bool:
    path = PurePosixPath(relative)
    suffix = path.suffix.lower()
    name = path.name.lower()
    if suffix in LANGUAGE_EXTENSIONS:
        return True
    if name in MANIFEST_FILENAMES:
        return True
    return is_skill_doc(relative)


def default_template_path() -> Path:
    return Path(__file__).resolve().parents[1] / "assets" / "codemap-template.html"


def render_html(data: dict[str, Any], repo_name: str, template: Path | None = None) -> str:
    template_path = Path(template) if template else default_template_path()
    if not template_path.is_file():
        raise CodemapError(f"template does not exist: {template_path}")
    compact = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    content = template_path.read_text(encoding="utf-8")
    if "__CODEMAP_DATA__" not in content or "__REPO_NAME__" not in content:
        raise CodemapError("template placeholders are missing")
    values = {"__CODEMAP_DATA__": compact, "__REPO_NAME__": html.escape(repo_name)}
    return re.sub("|".join(values), lambda match: values[match.group()], content)


def load_sibling(filename: str, origin: Path | None = None) -> Any:
    source = (origin or Path(__file__)).resolve().with_name(filename)
    name = source.stem
    existing = sys.modules.get(name)
    if existing is not None and getattr(existing, "__file__", None) == str(source):
        return existing
    spec = importlib.util.spec_from_file_location(name, source)
    if spec is None or spec.loader is None:
        raise CodemapError(f"cannot load {source}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module
