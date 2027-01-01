"""Files that need each other in a circle, and imports whose removal unties them."""

from __future__ import annotations

from collections import Counter, deque
import re
from typing import Any, Callable

DECLARES = re.compile(r"^(?:pub(?:\([^)]*\))?\s+)?mod\s")  # Rust: names a child file, needs nothing from it.
LATER = re.compile(r"^import\s*\(")  # Loaded on demand, so it ties nothing at load time.
CUTS = 60


def needs(model: dict[str, Any], known: set[str]) -> dict[tuple[str, str], int]:
    """Imports that hold when the file loads, with the line of each."""
    found: dict[tuple[str, str], int] = {}
    for edge in model["edges"]:
        if edge["type"] != "imports" or edge["type_only"] or edge["from"] == edge["to"] or edge["from"] not in known or edge["to"] not in known:
            continue
        lines = [place["start_line"] for place in edge["evidence"]["locations"] if not DECLARES.match(place["symbol"]) and not LATER.match(place["symbol"])]
        if lines:
            found[edge["from"], edge["to"]] = min(lines)
    return found


def table_of(pairs: Any) -> dict[str, set[str]]:
    table: dict[str, set[str]] = {}
    for source, target in pairs:
        table.setdefault(source, set()).add(target)
        table.setdefault(target, set())
    return table


def round_trip(table: dict[str, set[str]], start: str) -> list[str]:
    """Shortest way from a file back to itself."""
    before = {start: ""}
    queue = deque([start])
    while queue:
        node = queue.popleft()
        for target in sorted(table[node]):
            if target == start:
                way = [node]
                while before[way[-1]]:
                    way.append(before[way[-1]])
                return way[::-1]
            if target not in before:
                before[target] = node
                queue.append(target)
    return []


def untie(pairs: set[tuple[str, str]], cycles: Callable[[dict[str, set[str]]], list[list[str]]]) -> tuple[list[tuple[str, str, list[str]]], int]:
    """Greedy: cut the import that frees the most files, with the circle it closed. A small set, not a proven minimum."""
    pairs, cuts = set(pairs), []
    while len(cuts) < CUTS:
        tied = cycles(table_of(pairs))
        if not tied:
            return cuts, 0
        group = set(tied[0])
        inside = {pair for pair in pairs if pair[0] in group and pair[1] in group}
        table = table_of(inside)
        seen: Counter[tuple[str, str]] = Counter()
        for node in sorted(group, key=lambda item: (-len(table[item]), item))[:80]:
            way = round_trip(table, node)
            seen.update(zip(way, way[1:] + way[:1]))
        best = min(sorted(seen, key=lambda pair: (-seen[pair], pair))[:60], key=lambda pair: sum(map(len, cycles(table_of(inside - {pair})))))
        way = round_trip({**table, best[0]: {best[1]}}, best[0])
        cuts.append((*best, way))
        pairs.discard(best)
    return cuts, sum(map(len, cycles(table_of(pairs))))


def order(files: list[str], pairs: set[tuple[str, str]]) -> dict[str, int]:
    """Step at which each file can load once the circles are open."""
    table, level = table_of(pairs), {}
    for start in files:
        stack = [(start, False)]
        while stack:
            node, done = stack.pop()
            if done:
                level[node] = 1 + max((level.get(child, 0) for child in table.get(node, ()) if child != node), default=-1)
            elif node not in level:
                level[node] = 0
                stack.append((node, True))
                stack.extend((child, False) for child in table.get(node, ()) if child not in level)
    return level


def knots(model: dict[str, Any], known: set[str], cycles: Callable[[dict[str, set[str]]], list[list[str]]]) -> list[dict[str, Any]]:
    links = needs(model, known)
    found = []
    for files in cycles(table_of(links))[:40]:
        group = set(files)
        inside = {pair for pair in links if pair[0] in group and pair[1] in group}
        cuts, left = untie(inside, cycles)
        level = order(files, inside - {(source, target) for source, target, _ in cuts})
        found.append({"files": files, "links": sorted(inside), "level": level, "left": left,
                      "cuts": [(source, target, links[source, target], way) for source, target, way in cuts]})
    return found
