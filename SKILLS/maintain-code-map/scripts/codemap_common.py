#!/usr/bin/env python3
"""Shared helpers for the impact query. No host- or repository-specific paths."""

from __future__ import annotations

from pathlib import PurePosixPath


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
