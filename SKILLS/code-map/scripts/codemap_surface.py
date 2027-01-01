"""Libraries: the names other people import, the file behind each one, and the packages underneath."""

from __future__ import annotations

from collections import defaultdict
import json
from pathlib import PurePosixPath
import posixpath
import re
from typing import Any

from codemap_live import Analysis
from codemap_model import is_test

SOURCES = (".ts", ".tsx", ".mts", ".js", ".jsx", ".mjs", ".cjs")
BUILT = re.compile(r"^(?:\./)?(?:dist|build|lib|out|esm|cjs)/")


def leaves(value: Any) -> list[str]:
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        return [item for key in ("source", "import", "default", "module", "require", "types", *value) if key in value for item in leaves(value[key])]
    return []


def source_of(target: str, home: str, present: set[str]) -> list[str]:
    """The source behind an entry, also when the manifest names its built copy."""
    target = target.removeprefix("./")
    for stem in (target, *([posixpath.join(folder, BUILT.sub("", target)) for folder in ("src", "", "source", "lib")] if BUILT.match(target) else [])):
        bare = re.sub(r"\.(?:d\.)?[cm]?[tj]sx?$", "", stem)
        if "*" in stem:
            left, right = bare.split("*", 1)
            found = sorted(path for path in present if path.startswith(posixpath.join(home, left)) and re.sub(r"\.\w+$", "", path).endswith(right) and path.endswith(SOURCES))
            if found:
                return found
            continue
        for candidate in (stem, *(bare + suffix for suffix in SOURCES), *(bare + "/index" + suffix for suffix in SOURCES)):
            path = posixpath.normpath(posixpath.join(home, candidate))
            if path in present and path.endswith(SOURCES):
                return [path]
    return []


def outside(raw: bytes, at: int, stops: tuple[bytes, ...]) -> int:
    """Where the first of `stops` stands outside every bracket, or -1."""
    depth = 0
    for spot in range(at, min(len(raw), at + 4000)):
        if not depth and raw.startswith(stops, spot):
            return spot
        if raw[spot] in b"([{<":
            depth += 1
        elif raw[spot] in b")]}" or raw[spot] == 62 and raw[spot - 1] != 61:  # the > of => closes nothing
            depth -= 1
    return -1


def nature(path: str, raw: bytes, symbol: str, shown: str) -> str:
    """What a public name is, read at the declaration itself: function, component, hook, class, type, value, or empty."""
    name = rb"(?:default\b)" if symbol == "default" else re.escape(symbol.encode()) + rb"\b"
    if path.endswith(".rs"):
        found = re.search(rb"(?m)^\s*pub (?:async |unsafe |const |extern \"C\" )*(fn|struct|enum|trait|type|const|static|mod) " + name, raw)
        return {b"fn": "function", b"const": "value", b"static": "value", b"mod": ""}.get(found[1], "type") if found else ""
    if path.endswith(".py"):
        found = re.search(rb"(?m)^(?:async )?(def|class) " + name, raw)
        return ("function" if found[1] == b"def" else "class") if found else "value"
    found = re.search(rb"(?m)^[ \t]*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(interface|type|enum|class|function\s*\*?|const|let|var)\s+" + name, raw) if symbol != "default" else re.search(rb"(?m)^export\s+default\s+(?:async\s+)?(class|function|\()", raw)
    if not found:
        return ""
    word = found[1].split()[0].rstrip(b"*")
    if word in {b"interface", b"type", b"enum", b"class"}:
        return "class" if word == b"class" else "type"
    wrapped = None
    if word in {b"const", b"let", b"var"}:
        start = outside(raw, found.end(), (b"=", b";"))
        value = raw[start + 1:start + 4000].lstrip() if raw.startswith(b"=", start) else b""
        wrapped = re.match(rb"(?:React\.)?(?:forwardRef|memo|lazy|observer)\b|styled\b", value)
        opened = re.match(rb"(?:async\s*)?(?=[<(])", value)
        arrow = opened and value.startswith(b"=>", outside(value, opened.end(), (b"=>", b";", b"\n\n", b"\nexport", b"\nconst")))
        if not (wrapped or arrow or raw.startswith(b"=>", start) or re.match(rb"(?:async\s+)?(?:function\b|[\w$]+\s*=>)", value)):
            return "value"
    if re.match(r"use[A-Z]", shown):
        return "hook"
    return "component" if wrapped or shown[:1].isupper() and path.endswith((".tsx", ".jsx")) else "function"


def surface(analysis: Analysis, uses: dict[tuple[str, str], bool]) -> dict[str, Any] | None:
    parsed = analysis.parsed
    present = {path for path in parsed if not is_test(path)}
    doors: list[tuple[str, str]] = []  # what a user writes after the package name, file
    package = ""
    if "package.json" in parsed:
        try:
            manifest = json.loads(parsed["package.json"].raw)
        except ValueError:
            manifest = {}
        package = manifest.get("name") or ""
        exports = manifest.get("exports")
        table = exports if isinstance(exports, dict) and any(key.startswith(".") for key in exports) else {".": exports or manifest.get("module") or manifest.get("main") or manifest.get("types")}
        for door, value in table.items():
            for target in leaves(value):
                found = source_of(target, "", present)
                if found:
                    star = "*" in door
                    doors += [(door.replace("*", PurePosixPath(path).stem) if star else door, path) for path in found]
                    break
    if not doors and "src/lib.rs" in parsed and "src/main.rs" not in parsed:
        doors = [(".", "src/lib.rs")]
    if not doors:
        for path in sorted(present):
            pure = PurePosixPath(path)
            if pure.name == "__init__.py" and len(pure.parts) <= 3 and pure.parts[0] in {"src", pure.parts[-2]} and ("pyproject.toml" in parsed or "setup.py" in parsed):
                doors.append((".", path))
                break
    if not doors:
        return None
    runtime: dict[str, set[str]] = defaultdict(set)
    for (source, target), type_only in uses.items():
        if not type_only and target in present:
            runtime[source].add(target)
    outside: dict[str, set[str]] = defaultdict(set)
    for edge in analysis.model["edges"]:
        if edge["to"].startswith("external:") and not edge["type_only"] and edge["from"] in present:
            name = edge["to"].split(":", 2)[-1]
            if name != package and not name.startswith("node:"):
                outside[edge["from"]].add(name)

    def step(path: str, specifier: str) -> str | None:
        base = posixpath.normpath(posixpath.join(posixpath.dirname(path), specifier))
        bare = re.sub(r"\.[cm]?jsx?$", "", base)
        return next((item for item in (base, *(bare + suffix for suffix in SOURCES), *(base + "/index" + suffix for suffix in SOURCES)) if item in present), None) if specifier.startswith(".") else None

    def names(path: str, seen: frozenset[str] = frozenset()) -> dict[str, tuple[str, str]]:
        """Every name one file offers, with the file and symbol that define it."""
        if path in seen or len(seen) > 12:
            return {}
        seen = seen | {path}
        item = parsed[path]
        if path.endswith(".rs"):
            found = {name: (path, name) for name in re.findall(rb"(?m)^pub (?:async |unsafe |const )*(?:fn|struct|enum|trait|type|const|static) (\w+)", item.raw)}
            result = {name.decode(): (path, name.decode()) for name in found}
            for name, (specifier, _) in item.bindings.items():
                target = specifier.replace("self::", "").replace("crate::", "").split("::")[0]
                file = next((option for option in (f"src/{target}.rs", f"src/{target}/mod.rs") if option in present), None)
                if file and re.search(rb"pub (?:use|mod)[^;]*\b" + name.encode() + rb"\b", item.raw):
                    result[name] = (file, name)
            return result
        if path.endswith(".py"):
            result = {name: (path, name) for name in item.definitions if not name.startswith("_") and "." not in name}
            for name, (specifier, imported) in item.bindings.items():
                target = next((edge for edge in runtime.get(path, ()) if PurePosixPath(edge).stem == specifier.strip(".").split(".")[-1]), None)
                if target and not name.startswith("_"):
                    result[name] = (target, imported)
            return result
        result = {}
        for specifier in item.star_exports:
            target = step(path, specifier)
            if target:
                result.update(names(target, seen))
        for name, local in item.exports.items():
            if local in item.bindings:
                target = step(path, item.bindings[local][0])
                inner = names(target, seen).get(item.bindings[local][1]) if target else None
                if target:
                    result[name] = inner or (target, item.bindings[local][1])
            else:
                result[name] = (path, local)
        for name, (specifier, imported) in (item.type_reexports | item.reexports).items():
            target = step(path, specifier)
            if target:
                result[name] = names(target, seen).get(imported) or (target, imported)
        return result

    offered: dict[str, dict[str, Any]] = {}
    for door, path in doors:
        for name, (file, symbol) in names(path).items():
            shown = PurePosixPath(path).stem if name == "default" else name
            where = parsed[file].definitions.get(symbol) or {}
            key = file + "\0" + shown
            if key in offered:
                offered[key]["doors"].append(door)
            else:
                offered[key] = {"name": shown, "doors": [door], "file": file, "line": where.get("start_line", 1), "door": path, "kind": nature(file, parsed[file].raw, symbol, shown)}
    public = list(offered.values())
    if len(public) < 4:
        return None
    return {"package": package or analysis.repo.name, "doors": list(dict.fromkeys(door for door, _ in doors)), "names": public, "runtime": runtime, "outside": outside}
