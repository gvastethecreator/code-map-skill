"""The agent map: one page of what costs the most reading to find out, with a file and a line for each fact."""

from __future__ import annotations

from collections import Counter, defaultdict
from typing import Any

SCRIPTS = ("dev", "start", "build", "test", "typecheck", "check", "lint", "validate", "verify", "check-release")


def brief(project: dict[str, Any]) -> str:
    lines = head(project) + starts(project) + parts(project) + weight(project) + web(project) + game(project) + coupling(project) + limits(project)
    return "\n".join(lines).rstrip() + "\n"


def head(project: dict[str, Any]) -> list[str]:
    code = [path for path in project["paths"] if path not in project["is_test"]]
    sha = project["head"][:10]
    dirty = f" plus {len(project['dirty'])} uncommitted files" if project["dirty"] else ""
    kind = "; ".join(item["why"] for item in project["kinds"][:2])
    return [f"# {project['name']}: code map", "",
            f"{len(code)} code files, {sum(project['size'][path] for path in code):,} lines, {len(project['is_test'])} test files. {kind}".rstrip() + ".",
            f"Read from commit {sha}{dirty} on {project['built']}. For a saved copy: `git diff --name-only {sha}` lists what it no longer knows; for those files trust the source.", ""]


def starts(project: dict[str, Any]) -> list[str]:
    lines = ["## Start", ""]
    lines += [f"- `{item['path']}` ({item['why']})" for item in project["entries"][:6]]
    chosen = [name for name in SCRIPTS if name in project["scripts"]]
    if chosen:
        lines.append("- Scripts: " + ", ".join(f"`{name}`" for name in chosen))
    return [*lines, ""]


def parts(project: dict[str, Any]) -> list[str]:
    inside: dict[str, list[str]] = defaultdict(list)
    for path, area in project["area"].items():
        if path not in project["is_test"]:
            inside[area].append(path)
    flow: dict[str, Counter[str]] = defaultdict(Counter)
    for source, target in project["uses"]:
        if source not in project["is_test"] and project["area"][source] != project["area"][target]:
            flow[project["area"][source]][project["area"][target]] += 1
    lines = ["## Areas", "", "Files, lines, the files others lean on, and the areas it uses most.", ""]
    ranked = sorted(inside, key=lambda area: (-sum(project["direct"][path] for path in inside[area]), area))
    for area in ranked[:26]:
        members = inside[area]
        central = sorted(members, key=lambda path: (-project["direct"][path], path))[:3]
        names = ", ".join(short(path, area) for path in central if project["direct"][path])
        target = ", ".join(name for name, _ in flow[area].most_common(4))
        lines.append(f"- `{area}` {len(members)} files, {sum(project['size'][path] for path in members):,} lines" + (f": {names}" if names else "") + (f" → {target}" if target else ""))
    if len(ranked) > 26:
        lines.append(f"- {len(ranked) - 26} smaller areas not listed")
    return [*lines, ""]


def short(path: str, area: str) -> str:
    return path.removeprefix(area + "/")


def weight(project: dict[str, Any]) -> list[str]:
    graph = project["graph"]
    lines = ["## Big or load-bearing files", "", "Direct dependents, then where to look inside.", ""]
    code = [path for path in project["paths"] if path not in project["is_test"]]
    # Length counts only where there is code to get lost in; a long table of words is not hard to read.
    dense = {path for path in code if any(item[2] - item[1] >= 25 for item in graph.facts.get(path, {}).get("functions", [])) or not graph.facts.get(path)}
    heavy = sorted(code, key=lambda path: -(project["direct"][path] * 12 + (project["size"][path] * 0.35 if path in dense else 0)))[:16]
    for path in heavy:
        functions = graph.facts.get(path, {}).get("functions", [])
        big = sorted((item for item in functions if item[2] - item[1] >= 25), key=lambda item: item[1] - item[2])
        wrapped = {item[0] for item in big if any(other is not item and item[1] <= other[1] and other[2] <= item[2] and other[2] - other[1] > 60 for other in big)}
        chosen = sorted((item for item in big if item[0] not in wrapped), key=lambda item: item[1] - item[2])[:6]
        inside = ", ".join(f"{item[0].rsplit('.', 1)[-1]} {item[1]}–{item[2]}" for item in sorted(chosen, key=lambda item: item[1]))
        tests = len(set(project["tests"].get(path, [])))
        lines.append(f"- `{path}` {project['size'][path]:,} lines, {project['direct'][path]} dependents, {tests} tests" + (f". {inside}" if inside else ""))
    return [*lines, ""]


def web(project: dict[str, Any]) -> list[str]:
    found = project["web"]["requests"]
    if len(found) < 3:
        return []
    groups: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for item in found:
        parts = item["path"].strip("/").split("/")
        groups[("/" + "/".join(parts[:2 if parts[0] in {"api", "v1"} else 1]), item["file"])].append(item)
    lines = ["## Requests", "", f"{len(found)} routes. Prefix (routes): handler file ← client file → tables. `trace` prints one request end to end.", ""]
    ranked = sorted(groups.items(), key=lambda pair: (-len(pair[1]), pair[0]))
    for (prefix, file), items in [item for item in ranked if len(item[1]) >= 3]:
        clients = Counter(client[0] for item in items for client in item["clients"])
        stored = Counter(table[0] for item in items for table in item["tables"])
        lines.append(f"- `{prefix}` ({len(items)}): `{file}`" + (" ← " + ", ".join(name for name, _ in clients.most_common(2)) if clients else " ← no caller found here") + (" → " + ", ".join(name for name, _ in stored.most_common(5)) if stored else ""))
    few: dict[str, list[str]] = defaultdict(list)
    for (prefix, file), items in ranked:
        if len(items) < 3:
            few[file].append(prefix)
    if few:
        lines.append("- One or two routes each: " + "; ".join(f"`{file}` {', '.join(prefixes)}" for file, prefixes in sorted(few.items())))
    tables = project["web"]["tables"]
    if tables:
        homes: dict[str, list[str]] = defaultdict(list)
        for name, (path, line) in tables.items():
            homes[path].append(f"{name}:{line}")
        lines += ["", "Tables (name:line of CREATE): " + "; ".join(f"`{path}` {', '.join(names)}" for path, names in sorted(homes.items(), key=lambda pair: -len(pair[1]))[:6])]
    return [*lines, ""]


def game(project: dict[str, Any]) -> list[str]:
    found = project["game"]
    if not found or project["kinds"][0]["kind"] != "loop" and len({step["file"] for step in found["steps"]}) < 10:
        return []
    lines = ["## One frame", "", f"`{found['file']}` {found['function']}, lines {found['lines'][0]}–{found['lines'][1]}. Calls into other files, in the order they run (line of the call)."]
    total = len(found["screens"])
    shared = [step for step in found["steps"] if not total or len(step["screens"]) == total]
    lines += ["", ("On every screen: " if total else "") + chain(shared)]
    if total:
        lines += ["", f"Screens are the values of `{found['variable']}`" + (f"; `{found['verb']}(…)` changes them" if found["verb"] else "") + ". What each one adds:", ""]
        for screen in found["screens"]:
            own = [step for step in found["steps"] if screen in step["screens"] and len(step["screens"]) <= max(1, total // 3)]
            lines.append(f"- `{screen}`: " + (chain(own, 14) if own else "nothing of its own found"))
    if found["moves"]:
        lines += ["", "Screen changes found: " + ", ".join(f"{source}→{target} ({line})" for source, target, line, _ in found["moves"])]
    return [*lines, ""]


def chain(steps: list[dict[str, Any]], limit: int = 40) -> str:
    seen: dict[str, str] = {}
    for step in steps:
        call, line, _ = step["calls"][0]
        seen.setdefault(call, f"{call} ({line})")
    values = list(seen.values())
    return ", ".join(values[:limit]) + (f" and {len(values) - limit} more" if len(values) > limit else "")


def coupling(project: dict[str, Any]) -> list[str]:
    lines = []
    if project["couplings"]:
        lines += ["## Change together, no import between them", ""]
        shown: Counter[str] = Counter()
        for left, right, count, share in project["couplings"]:
            if shown[left] >= 2 or shown[right] >= 2 or sum(shown.values()) >= 20:
                continue
            shown.update((left, right))
            lines.append(f"- `{left}` and `{right}`: {count} commits, {share:.0%} of the quieter file's")
        lines.append("")
    return lines


def limits(project: dict[str, Any]) -> list[str]:
    lines = ["## Not certain", ""]
    if project["cycles"]:
        lines.append("- Import cycles: " + "; ".join(f"{len(group)} files around `{max(group, key=lambda path: project['direct'][path])}`" for group in project["cycles"][:4]))
    unanswered = project["web"]["unanswered"]
    if unanswered:
        lines.append("- URLs with no route here: " + ", ".join(f"{pattern} ({path}:{line})" for pattern, path, line in unanswered[:5]))
    missing = [item["path"] for item in project["coverage"]["file_statuses"] if item["status"] not in {"analyzed", "configuration"}]
    if missing:
        lines.append(f"- {len(missing)} files not analyzed: " + ", ".join(missing[:5]) + (" …" if len(missing) > 5 else ""))
    lines.append("- Links come from source text. Values passed at runtime (injected objects, registries, plugins) can be missing.")
    return lines
