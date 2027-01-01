#!/usr/bin/env python3
"""Validate the standalone skill package layout."""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SKILL = ROOT / "SKILLS" / "code-map"
REQUIRED = [
    SKILL / "SKILL.md",
    SKILL / "requirements.txt",
    SKILL / "agents" / "openai.yaml",
    SKILL / "scripts" / "codemap_tool.py",
    SKILL / "scripts" / "test_codemap_tool.py",
    SKILL / "views" / "shell.html",
    SKILL / "views" / "engine.js",
    SKILL / "views" / "icons.js",
    SKILL / "views" / "phosphor-LICENSE.txt",
    SKILL / "views" / "archivo.woff2",
    SKILL / "views" / "archivo-LICENSE.txt",
    ROOT / "LICENSE",
    ROOT / "README.md",
    ROOT / "CONTRIBUTING.md",
    ROOT / "SECURITY.md",
    ROOT / "skills.sh.json",
    ROOT / "evals" / "cases.json",
]
# Match a Windows drive and a directory, including JSON-escaped separators.
MACHINE_LOCAL = re.compile(r"(?i)(?<![A-Z])[A-Z]:(?:\\+|/(?!/))[^\\/\r\n]+[\\/]")
FRONTMATTER = re.compile(r"^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)")


def fail(message: str) -> None:
    print(f"error: {message}", file=sys.stderr)
    raise SystemExit(1)


def main() -> int:
    for path in REQUIRED:
        if not path.is_file():
            fail(f"missing {path.relative_to(ROOT)}")

    text = (SKILL / "SKILL.md").read_text(encoding="utf-8")
    match = FRONTMATTER.match(text)
    if not match:
        fail("SKILL.md is missing YAML frontmatter")
    fields = {
        line.split(":", 1)[0].strip()
        for line in match.group(1).splitlines()
        if ":" in line
    }
    for field in ("name", "description", "license"):
        if field not in fields:
            fail(f"SKILL.md frontmatter missing {field}")
    if "name: code-map" not in match.group(1):
        fail("SKILL.md name must be code-map")
    if "license: MIT" not in match.group(1):
        fail("SKILL.md license must be MIT")

    # Every picture the tool offers needs its drawing.
    view = (SKILL / "scripts" / "codemap_view.py").read_text(encoding="utf-8")
    kinds = re.findall(r'"(\w+)": "', view[view.index("KINDS = {"):view.index("}", view.index("KINDS = {"))])
    for kind in kinds:
        if not (SKILL / "views" / f"{kind}.js").is_file():
            fail(f"picture without a drawing: {kind}")

    cases = json.loads((ROOT / "evals" / "cases.json").read_text(encoding="utf-8"))
    if cases.get("version") != 1 or not cases.get("cases"):
        fail("evals/cases.json must have version 1 and at least one case")

    for path in SKILL.rglob("*"):
        if not path.is_file() or path.suffix in {".pyc"}:
            continue
        if path.suffix == ".woff2":
            continue
        sample = path.read_text(encoding="utf-8", errors="ignore")
        if MACHINE_LOCAL.search(sample):
            fail(f"machine-local path in {path.relative_to(ROOT)}")

    print("package validation ok")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
