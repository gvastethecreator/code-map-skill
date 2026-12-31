"""Where a project starts: HTML pages, package manifests, workers, main guards. Paths only, from evidence."""

from __future__ import annotations

from collections import defaultdict, deque
import json
from pathlib import PurePosixPath
import posixpath
import re
from typing import Any

from codemap_analysis import jsonc
from codemap_live import Analysis
from codemap_model import is_test


def entries(analysis: Analysis) -> list[dict[str, Any]]:
    """Ordered: the first ones are what a user or a machine actually runs."""
    found: dict[str, dict[str, Any]] = {}
    present = set(analysis.parsed)

    def add(path: str, why: str, rank: int) -> None:
        path = posixpath.normpath(path)
        candidates = [path, *(path + suffix for suffix in (".ts", ".tsx", ".js", ".mjs", ".py", "/index.ts", "/index.js"))]
        path = next((item for item in candidates if item in present), "")
        if path and not is_test(path) and (path not in found or found[path]["rank"] > rank):
            found[path] = {"path": path, "why": why, "rank": rank}

    pages = sorted((item["path"] for item in analysis.scanned.excluded if item["path"].endswith(".html") and item["reason"] == "not-source"), key=lambda path: (path.count("/"), path != "index.html", path))
    for page in pages[:40]:
        try:
            raw = (analysis.repo / page).read_text(encoding="utf-8", errors="replace")[:400_000]
        except OSError:
            continue
        home = posixpath.dirname(page)
        name = PurePosixPath(page).name
        rank = page.count("/") * 2 + (0 if name == "index.html" else 1)
        for source in re.findall(r"<script[^>]+src=[\"']([^\"']+)[\"']", raw) + re.findall(r"import\s+(?:[^;'\"]+from\s+)?[\"']([./][^\"']+)[\"']", raw):
            if "://" not in source:
                source = source.split("?")[0]
                add(source.lstrip("/") if source.startswith("/") and source.lstrip("/") in present else posixpath.join(home, source.lstrip("/")), page, rank)
    for path, item in analysis.parsed.items():
        name, home = PurePosixPath(path).name, posixpath.dirname(path)
        depth = path.count("/")
        if name == "package.json":
            try:
                manifest = json.loads(item.raw)
            except ValueError:
                continue
            for script in ("start", "dev", "studio", "dev:server", "serve"):
                command = str((manifest.get("scripts") or {}).get(script, ""))
                for word in re.findall(r"[\w./-]+\.(?:ts|tsx|js|mjs|cjs|py)\b", command):
                    if "config" not in word:
                        add(posixpath.join(home, word), "script " + script, 1 + depth)
            for key in ("main", "module", "bin"):
                value = manifest.get(key)
                for target in value.values() if isinstance(value, dict) else [value]:
                    if isinstance(target, str):
                        add(posixpath.join(home, target), "package " + key, 2 + depth)
        elif name in {"main.rs", "lib.rs"}:
            add(path, name, depth)
    for config in ("wrangler.jsonc", "wrangler.json", "wrangler.toml"):
        for file in (analysis.repo / config, *analysis.repo.glob("*/" + config)):
            if not file.is_file():
                continue
            raw = file.read_bytes()
            try:
                main = jsonc(raw).get("main") if config != "wrangler.toml" else (re.findall(rb'(?m)^main\s*=\s*"([^"]+)"', raw) or [b""])[0].decode()
            except ValueError:
                continue
            if main:
                add(posixpath.join(file.parent.relative_to(analysis.repo).as_posix(), str(main)), "worker", 1)
    for trigger in analysis.model["triggers"]:
        if trigger["kind"] == "main-guard":
            add(trigger["handler_path"], "main guard", 3 + trigger["handler_path"].count("/"))
    if not found:
        for path in sorted(present, key=lambda item: item.count("/")):
            if PurePosixPath(path).stem in {"main", "index", "app", "server", "cli"} and not is_test(path):
                add(path, "conventional name", 5)
                if len(found) >= 3:
                    break
    return sorted(found.values(), key=lambda item: (item["rank"], item["path"]))


def imports_of(model: dict[str, Any]) -> dict[str, set[str]]:
    table: dict[str, set[str]] = defaultdict(set)
    for edge in model["edges"]:
        if edge["type"] in {"imports", "reads"} and not edge["type_only"] and not edge["to"].startswith("external:"):
            table[edge["from"]].add(edge["to"])
    return table


def closure(table: dict[str, set[str]], starts: list[str]) -> dict[str, int]:
    found = {start: 0 for start in starts}
    queue = deque(starts)
    while queue:
        path = queue.popleft()
        for target in sorted(table.get(path, ())):
            if target not in found:
                found[target] = found[path] + 1
                queue.append(target)
    return found
