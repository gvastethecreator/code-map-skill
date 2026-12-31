"""Follow one thing end to end: a request down to its tables, a table or a file back up to its screens, one screen of a game."""

from __future__ import annotations

from collections import defaultdict
from typing import Any

from codemap_common import CodemapError
from codemap_facts import url_pattern
from codemap_model import is_test


def trace(project: dict[str, Any], query: str) -> str:
    game, wanted = project["game"], query.strip()
    if game and wanted in game["screens"]:
        return screen(game, wanted)
    verb, _, rest = wanted.partition(" ")
    verb, path = (verb.upper(), rest.strip()) if rest and verb.isalpha() else ("", wanted)
    if path.startswith("/"):
        pattern = url_pattern(path)
        exact = [item for item in project["web"]["requests"] if item["pattern"] == pattern and verb in {"", item["verb"]}]
        near = exact or [item for item in project["web"]["requests"] if pattern in item["pattern"] and verb in {"", item["verb"]}]
        if near:
            return "\n".join(request(item) for item in near[:12]) + (f"\n{len(near) - 12} more routes match; give a longer path.\n" if len(near) > 12 else "")
    named = {name.lower(): name for name in project["web"]["tables"]}
    if wanted.lower() in named:
        return table(project, named[wanted.lower()])
    wanted = wanted.replace("\\", "/").removeprefix("./")
    if wanted in project["size"]:
        return file(project, wanted)
    options = ["a route such as '/api/jobs'"] * bool(project["web"]["requests"]) + ["a table"] * bool(named) + ["a file"] + [f"a screen ({', '.join(game['screens'])})"] * bool(game and game["screens"])
    raise CodemapError(f"nothing to trace for {query!r}: give {', '.join(options)}")


Ref = tuple[str, str]


def climb(project: dict[str, Any], starts: list[Ref]) -> tuple[dict[int, Ref], dict[Ref, Ref]]:
    """Every request that ends in one of these functions, and the outermost callers no request explains."""
    graph, routes = project["graph"], defaultdict(list)
    for number, item in enumerate(project["web"]["requests"]):
        routes[item["file"]].append((item["line"], item["last"], number))
    hit: dict[int, Ref] = {}
    outer: dict[Ref, Ref] = {}
    for start in starts:
        seen, queue = {start}, [start]
        while queue:
            ref = queue.pop()
            above = [(caller, line) for caller, line, _ in graph.callers.get(ref, ()) if not is_test(caller[0])]
            for caller, line in above:
                numbers = [number for first, last, number in routes[caller[0]] if first <= line <= last]
                for number in numbers:
                    hit.setdefault(number, start)
                if not numbers and caller not in seen:
                    seen.add(caller)
                    queue.append(caller)
            if not above and ref != start and ref not in graph.forwards:
                outer.setdefault(ref, start)
    return hit, outer


def senders(item: dict[str, Any]) -> str:
    places = list(dict.fromkeys(way[0][0] for way in item["screens"])) or list(dict.fromkeys(client[0] for client in item["clients"]))
    return " ← " + ", ".join(places[:3]) if places else " ← no caller found"


def grouped(refs: list[Ref], project: dict[str, Any]) -> list[str]:
    inside: dict[str, list[str]] = defaultdict(list)
    for path, name in refs:
        inside[path].append(f"{name.rsplit('.', 1)[-1]} {project['graph'].lines((path, name))[0]}" if name != "<module>" else "top level")
    return [f"  {path}: {', '.join(sorted(names, key=lambda name: name.rsplit(' ', 1)[-1].zfill(6)))}" for path, names in sorted(inside.items())]


def table(project: dict[str, Any], name: str) -> str:
    web = project["web"]
    use = {ref: actions[name] for ref, actions in web["use"].items() if name in actions}
    path, line = web["tables"][name]
    lines = [f"Table {name}, created at {path}:{line}. SQL found in {len(use)} functions."]
    for action in ("writes", "reads"):
        lines += [f"{action.capitalize()} (function line):", *grouped([ref for ref, kind in use.items() if kind == action], project)]
    changed, _ = climb(project, [ref for ref, kind in use.items() if kind == "writes"])
    hit, outer = climb(project, list(use))
    hit.update(changed)
    for title, numbers in (("Requests that can write it", sorted(changed)), ("Requests that only read it", sorted(set(hit) - set(changed)))):
        lines.append(f"{title}: {len(numbers)}")
        for number in numbers:
            item = web["requests"][number]
            lines.append(f"  {item['verb']} {item['path']} {item['file']}:{item['line']} via {hit[number][1].rsplit('.', 1)[-1]}{senders(item)}")
    if outer:
        lines += ["Reached outside a request (workers, startup, scripts):", *grouped(list(outer), project)]
    return "\n".join(lines) + "\n"


def file(project: dict[str, Any], path: str) -> str:
    graph, web, game = project["graph"], project["web"], project["game"]
    starts = [(path, name) for name in graph.lines_of(path)]
    hit, outer = climb(project, starts)
    sends = [item for item in web["requests"] if any(client[0] == path for client in item["clients"]) or any(step[0] == path for way in item["screens"] for step in way)]
    uses: dict[Ref, list[str]] = defaultdict(list)
    for start in starts:
        if start[1] == "<module>":
            continue
        for caller, line, how in graph.callers.get(start, ()):
            if caller[0] != path and not is_test(caller[0]):
                uses[start].append(f"{caller[0]}:{line}" + (" (by name)" if how == "name" else ""))
    lines = [f"{path}: {project['size'][path]:,} lines, {project['direct'][path]} files use it."]
    if uses:
        lines.append("Called from:")
        for (_, name), places in sorted(uses.items(), key=lambda pair: graph.lines(pair[0])[0]):
            lines.append(f"  {name} {graph.lines((path, name))[0]} ← " + ", ".join(places[:8]) + (f" and {len(places) - 8} more" if len(places) > 8 else ""))
    if hit:
        lines.append(f"Requests that run it: {len(hit)}")
        lines += [f"  {web['requests'][number]['verb']} {web['requests'][number]['path']} via {start[1].rsplit('.', 1)[-1]}{senders(web['requests'][number])}" for number, start in sorted(hit.items())]
    if sends:
        lines += [f"Requests it sends: {len(sends)}", *(f"  {item['verb']} {item['path']} → {item['file']}:{item['line']}" for item in sends)]
    if game:
        shown = [name for name in game["screens"] if any(name in step["screens"] and step["file"] == path for step in game["steps"])]
        if shown:
            lines.append(f"Called directly by the frame on: {', '.join(shown)}")
    if outer:
        lines += ["Outermost callers that are not requests:", *grouped(list(outer), project)[:24]]
    return "\n".join(lines) + "\n"


def request(item: dict[str, Any]) -> str:
    lines = [f"{item['verb']} {item['path']}"]
    for way in item["screens"][:3]:
        lines.append("  from  " + " → ".join(f"{path}:{line} {name}" for path, name, line, _ in way))
    if not item["screens"]:
        lines += [f"  from  {path}:{line} {name}" for path, name, line in item["clients"][:3]] or ["  from  no caller found in this repository"]
    lines.append(f"  route {item['file']}:{item['line']}–{item['last']}")
    for index, (path, name, line, parent, how) in enumerate(item["services"]):
        indent = 1
        while parent >= 0 and indent < 7:
            parent, indent = item["services"][parent][3], indent + 1
        stored = [f"{action} {table}" for table, action, at in item["tables"] if at == index]
        lines.append("  " + "  " * indent + f"{path}:{line} {name}" + (" (by name)" if how == "name" else "") + (f"  [{', '.join(stored)}]" if stored else ""))
    return "\n".join(lines) + "\n"


def screen(game: dict[str, Any], name: str) -> str:
    lines = [f"One frame on {name}: {game['file']} {game['function']}. * runs only on some screens."]
    for step in game["steps"]:
        if name in step["screens"]:
            calls = ", ".join(dict.fromkeys(call for call, _, _ in step["calls"][:4]))
            mark = " " if len(step["screens"]) == len(game["screens"]) else "*"
            lines.append(f"{step['calls'][0][1]:>6} {mark} {calls} → {step['file']}" + (" (by name)" if step["how"] == "name" else "") + (f"  if {step['when']}" if step["when"] else ""))
    return "\n".join(lines) + "\n"
