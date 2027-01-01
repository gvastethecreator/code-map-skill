"""One description of a repository for both readers: the agent map and the HTML view use this and nothing else."""

from __future__ import annotations

from collections import Counter, defaultdict
from datetime import datetime
import json
from pathlib import PurePosixPath
from typing import Any

import codemap_history
import codemap_loop
from codemap_entries import closure, entries, imports_of
from codemap_graph import Graph
from codemap_inventory import changed_files
from codemap_knots import knots
from codemap_live import Analysis, cache_directory
from codemap_model import is_test
from codemap_packages import packages
from codemap_requests import requests
from codemap_skills import skills
from codemap_surface import surface
from codemap_threads import threads

GAME_LIBRARIES = {"three", "phaser", "pixi.js", "@babylonjs/core", "babylonjs", "@react-three/fiber", "kaplay", "kaboom", "matter-js", "excalibur", "playcanvas", "@dimforge/rapier3d", "@dimforge/rapier3d-compat", "p5"}
CODE = {".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".py", ".rs", ".go", ".cs"}


def areas(paths: list[str]) -> dict[str, str]:
    """Folder that names each file's part of the project. Big folders split until each part can be read."""
    ceiling = max(14, len(paths) // 14)
    result: dict[str, str] = {}

    def split(prefix: str, members: list[str]) -> None:
        groups: dict[str, list[str]] = defaultdict(list)
        for path in members:
            rest = path[len(prefix):]
            groups[prefix + rest.split("/", 1)[0] + "/" if "/" in rest else ""].append(path)
        loose = groups.pop("", [])
        for path in loose:
            result[path] = prefix.rstrip("/") or "(root)"
        for name, inside in groups.items():
            if len(inside) > ceiling:
                split(name, inside)
            elif len(inside) < 3 and prefix:
                for path in inside:
                    result[path] = prefix.rstrip("/")
            else:
                for path in inside:
                    result[path] = name.rstrip("/")

    split("", paths)
    return result


def cycles(table: dict[str, set[str]]) -> list[list[str]]:
    """Strongly connected groups of files, largest first (iterative Tarjan)."""
    index: dict[str, int] = {}
    low: dict[str, int] = {}
    stack: list[str] = []
    on: set[str] = set()
    found = []
    for root in list(table):
        if root in index:
            continue
        work = [(root, iter(sorted(table.get(root, ()))))]
        index[root] = low[root] = len(index)
        stack.append(root)
        on.add(root)
        while work:
            node, children = work[-1]
            for child in children:
                if child not in index:
                    index[child] = low[child] = len(index)
                    stack.append(child)
                    on.add(child)
                    work.append((child, iter(sorted(table.get(child, ())))))
                    break
                if child in on:
                    low[node] = min(low[node], index[child])
            else:
                work.pop()
                if work:
                    low[work[-1][0]] = min(low[work[-1][0]], low[node])
                if low[node] == index[node]:
                    group = []
                    while True:
                        item = stack.pop()
                        on.discard(item)
                        group.append(item)
                        if item == node:
                            break
                    if len(group) > 1:
                        found.append(sorted(group))
    return sorted(found, key=len, reverse=True)


def lamps(analysis: Analysis, paths: list[str], uses: dict[tuple[str, str], bool]) -> dict[str, Any]:
    """Each test file with the code it imports, straight or through test helpers, and everything that code loads."""
    table: dict[str, set[str]] = defaultdict(set)
    for (source, target), typed in uses.items():
        if not typed:
            table[source].add(target)
    checks = [path for path in paths if is_test(path)]
    helpers = {target for path in checks for target in table[path] if is_test(target)}
    tests = {}
    for path in checks:
        if path in helpers:
            continue
        seen, queue = {path}, [path]
        for item in queue:
            for target in sorted(table[item]):
                if target not in seen:
                    seen.add(target)
                    if is_test(target):
                        queue.append(target)
        aims = sorted(item for item in seen if not is_test(item))
        if aims:
            tests[path] = aims
    # Rust keeps small tests inside the file they check: those light that file only.
    own = {path for path in paths if path.endswith(".rs") and not is_test(path) and (b"#[test]" in analysis.parsed[path].raw or b"::test]" in analysis.parsed[path].raw)}
    return {"tests": tests, "own": own, "lit": {path for path in closure(table, sorted({item for aims in tests.values() for item in aims})) if not is_test(path)} | own}


def questions(project: dict[str, Any]) -> list[dict[str, Any]]:
    """Pictures that ask something of any project, after the ones that show what it is."""
    code = [path for path in project["paths"] if path not in project["is_test"]]
    light, commits, found = project["lamps"], project["history"]["commits"], []
    checks = len(light["tests"]) + len(light["own"])
    if checks >= 3:
        found.append(("night", f"{checks} files with tests, which can load {len(light['lit'])} of {len(code)} files"))
    if len(commits) >= 15 and len(code) >= 10 and max(item[0] for item in commits) - min(item[0] for item in commits) > 2 * 86400:
        found.append(("strata", f"{len(commits)} commits touched the files that exist today"))
    if len(project["couplings"]) >= 3:
        found.append(("strings", f"{len(project['couplings'])} pairs of files change together with no import between them"))
    if project["knots"]:
        found.append(("knots", f"{sum(len(item['files']) for item in project['knots'])} files import each other in {len(project['knots'])} circle{'s' if len(project['knots']) > 1 else ''}"))
    return [{"kind": kind, "score": -1 - index, "why": why} for index, (kind, why) in enumerate(found)]


def kinds(analysis: Analysis, web: dict[str, Any], game: dict[str, Any] | None, rust: dict[str, Any] | None, group: dict[str, Any] | None, library: dict[str, Any] | None, pack: dict[str, Any] | None) -> list[dict[str, Any]]:
    """What the project is, with the evidence. Strongest first."""
    externals = {node["id"].split(":", 2)[-1] for node in analysis.model["nodes"] if node["id"].startswith("external:javascript:")}
    found = []
    engines = sorted(externals & GAME_LIBRARIES)
    if game:
        systems = len({step["file"] for step in game["steps"]})
    if game and systems >= 6:
        found.append({"kind": "loop", "score": systems * (1.5 if engines else 0.5) + len(game["screens"]),
                      "why": f"{game['function']} runs {systems} files every frame" + (f" with {engines[0]}" if engines else "")})
    joined = sum(bool(item["clients"]) for item in web["requests"])
    if web["requests"]:
        found.append({"kind": "requests", "score": joined + len(web["requests"]) * 0.25, "why": f"{len(web['requests'])} routes, {joined} called from this repository"})
    if rust and len(rust["lanes"]) >= 2:
        found.append({"kind": "threads", "score": len(rust["talks"]) * 3 + len(rust["lanes"]) * 2, "why": f"Rust starts work off its main thread in {len(rust['lanes'])} places and passes {len(rust['talks'])} kind{'s' * (len(rust['talks']) != 1)} of message"})
    if group and group["links"]:
        found.append({"kind": "packages", "score": len(group["members"]) * 2 + len(group["links"]), "why": f"{len(group['members'])} packages with {len(group['links'])} links between them"})
    if library:
        found.append({"kind": "surface", "score": min(60, len(library["names"])) * 0.5 + 30, "why": f"{len(library['names'])} public names through {len(library['doors'])} entry points"})
    if pack and (pack["share"] >= 0.5 or len(pack["skills"]) >= 3):
        found.append({"kind": "skills", "score": (200 if pack["share"] >= 0.5 else 0) + len(pack["skills"]), "why": f"{len(pack['skills'])} skills hold {round(pack['share'] * 100)}% of the readable files"})
    return sorted(found, key=lambda item: -item["score"])


def describe(analysis: Analysis) -> dict[str, Any]:
    model, repo = analysis.model, analysis.repo
    paths = [path for path, item in analysis.parsed.items() if PurePosixPath(path).suffix.lower() in CODE]
    graph = Graph(analysis)
    history = codemap_history.read(repo, set(paths), cache_directory())
    known = set(paths)
    uses: dict[tuple[str, str], bool] = {}
    for edge in model["edges"]:
        if edge["from"] in known and edge["to"] in known and edge["type"] in {"imports", "calls", "registers"}:
            pair = (edge["from"], edge["to"])
            uses[pair] = uses.get(pair, True) and bool(edge["type_only"])
    direct: Counter[str] = Counter(target for _, target in uses)
    from_tests: dict[str, list[str]] = defaultdict(list)
    for source, target in uses:
        if is_test(source) and not is_test(target):
            from_tests[target].append(source)
    home = areas(sorted(paths))
    web = requests(graph)
    game = codemap_loop.frame(graph)
    rust, library, pack = threads(graph), surface(analysis, uses), skills(analysis)
    try:
        manifest = json.loads((repo / "package.json").read_bytes())
    except (OSError, ValueError):
        manifest = {}
    size = {path: analysis.parsed[path].raw.count(b"\n") + 1 for path in paths}
    table = imports_of(model)
    group = packages(analysis, paths, uses, cycles)
    start = entries(analysis)
    loaded = closure(table, [item["path"] for item in start])
    project = {
        "name": repo.name, "head": history["head"], "built": datetime.now().astimezone().strftime("%Y-%m-%d %H:%M"),
        "dirty": [path for path in changed_files(repo) if path in known], "graph": graph,
        "kinds": kinds(analysis, web, game, rust, group, library, pack), "threads": rust, "packages": group, "surface": library, "skills": pack, "repo": repo, "paths": sorted(paths), "size": size, "area": home,
        "uses": uses, "direct": direct, "tests": from_tests, "history": history, "entries": start, "loaded": loaded,
        "scripts": manifest.get("scripts") or {}, "cycles": cycles({path: {item for item in table.get(path, ()) if item in known} for path in paths}),
        "couplings": codemap_history.hidden_couplings(history, set(uses), is_test), "web": web, "game": game,
        "coverage": model["coverage"], "is_test": {path for path in paths if is_test(path)},
        "lamps": lamps(analysis, sorted(paths), uses), "knots": knots(model, {path for path in paths if not is_test(path)}, cycles),
    }
    project["kinds"] += questions(project)
    return project
