"""Web apps: join the string in a client call to the route that answers it, and follow both ends."""

from __future__ import annotations

from collections import Counter, defaultdict
from pathlib import PurePosixPath
import re
from typing import Any

from codemap_facts import line_functions, url_pattern
from codemap_graph import Graph, Ref, tables
from codemap_model import is_test

SCREEN = {".tsx", ".jsx", ".vue", ".svelte", ".astro"}


def routes(graph: Graph) -> list[dict[str, Any]]:
    mounted: dict[Ref, list[tuple[str, Ref]]] = defaultdict(list)
    for path, facts in graph.facts.items():
        if is_test(path):
            continue
        for prefix, callee, line in facts["mounts"]:
            target = (path, callee) if callee in graph.names[path] else graph.lookup(path, callee)
            if target:
                mounted[target].append((prefix, (path, graph.enclosing(path, line, 1))))

    def homes(ref: Ref) -> list[tuple[str, Ref]]:
        """Mounts of this router, or of the function that passes its router to this one."""
        seen, level = {ref}, [ref]
        for _ in range(4):
            found = [mount for item in level for mount in mounted.get(item, [])]
            if found:
                return found
            level = [caller for item in level for caller, _, _ in graph.callers.get(item, ()) if caller not in seen and not is_test(caller[0])]
            seen.update(level)
        return mounted.get((ref[0], "<module>")) or [mount for item, mounts in mounted.items() if item[0] == ref[0] for mount in mounts]

    def prefixes(ref: Ref, depth: int = 0) -> list[str]:
        parents = homes(ref) if depth <= 4 else []
        if not parents:
            return [""]
        return sorted({above + prefix for prefix, home in parents for above in prefixes(home, depth + 1)})

    found = []
    for path, facts in graph.facts.items():
        if is_test(path):
            continue
        for verb, literal, first, last, _base in facts["routes"]:
            literal = "/*" if literal == "*" else literal
            home = (path, graph.enclosing(path, first, 1))
            for prefix in prefixes(home):
                full = (prefix.rstrip("/") + "/" + literal.strip("/")).rstrip("/") or "/"
                full = re.sub(r"\$\{([^{}]*)\}", lambda match: ":" + re.sub(r"\W+", "", match.group(1)), full)
                found.append({"verb": verb, "path": full, "pattern": url_pattern(full), "file": path, "line": first, "last": last})
        file_route = re.search(r"(?:^|/)(?:src/)?app/(.*?)/?route\.(?:ts|js)$", path) or re.search(r"(?:^|/)(?:src/)?pages/(api/.*?)(?:/index)?\.(?:ts|js)$", path)
        if file_route:
            url = "/" + re.sub(r"\[(?:\.\.\.)?(\w+)\]", r":\1", re.sub(r"\([^)]*\)/?", "", file_route.group(1)))
            for name, index in graph.names[path].items():
                if name.lower() in {"get", "post", "put", "patch", "delete", "handler"}:
                    first, last = facts["functions"][index][1:3]
                    found.append({"verb": "ANY" if name == "handler" else name.upper(), "path": url, "pattern": url_pattern(url), "file": path, "line": first, "last": last})
    unique = {}
    for route in found:
        unique.setdefault((route["verb"], route["path"], route["file"], route["line"]), route)
    return sorted(unique.values(), key=lambda route: (route["path"], route["verb"]))


def fits(call: list[str], route: list[str]) -> int:
    """Shared literal segments, or -1. A trailing `*` in the call can hide several segments."""
    if len(call) != len(route):
        return -1
    score = 0
    for left, right in zip(call, route, strict=True):
        if left == right:
            score += left != "*"
        elif left != "*" and right != "*":
            return -1
    return score


def requests(graph: Graph) -> dict[str, Any]:
    served = [route for route in routes(graph) if "*" != route["pattern"].strip("/")]
    if not served:
        return {"requests": [], "tables": {}, "use": {}, "unanswered": []}
    use, declared = tables(graph)
    server_files = {route["file"] for route in served}
    index: dict[int, list[tuple[list[str], int]]] = defaultdict(list)
    for number, route in enumerate(served):
        parts = route["pattern"].strip("/").split("/")
        index[len(parts)].append((parts, number))
    first_parts = {route["pattern"].strip("/").split("/")[0] for route in served}
    clients: dict[int, list[tuple[Ref, int]]] = defaultdict(list)
    unanswered = []
    for path, facts in graph.facts.items():
        if is_test(path) or path in server_files or facts["mounts"]:
            continue
        for owner, pattern, line, verb in facts["urls"]:
            parts = pattern.strip("/").split("/")
            options = [(fits(parts, route), number) for route, number in index[len(parts)]]
            best = max((score for score, _ in options), default=-1)
            matched = [number for score, number in options if score == best and best > 0]
            exact = [number for number in matched if served[number]["verb"] in {verb, "ALL", "ANY"}]
            for number in exact or (matched if len(matched) == 1 else []):
                clients[number].append(((path, graph.owner_name(path, owner)), line))
            if not matched and parts[0] in first_parts and len(parts) > 1:
                unanswered.append([pattern, path, line])
    screens = {path for path in graph.facts if PurePosixPath(path).suffix in SCREEN and not is_test(path)}

    def server_side(path: str) -> bool:
        return path not in screens and not is_test(path)

    result = []
    for number, route in enumerate(served):
        starts = []
        for call in line_functions(graph.facts[route["file"]], route["line"], route["last"]):
            hit = graph.resolve(route["file"], graph.owner_name(route["file"], call[0]), call)
            if hit:
                starts.append((hit[0], call[3], hit[1]))
        walked = graph.reach(starts, 6, server_side, 90)
        touched: dict[str, tuple[str, Ref | None]] = {}
        for ref in walked:
            for table, action in use.get(ref, {}).items():
                if table not in touched or action == "writes" and touched[table][0] == "reads":
                    touched[table] = (action, ref)
        keep: set[Ref] = set()
        for _, ref in touched.values():
            while ref is not None and ref not in keep:
                keep.add(ref)
                ref = walked[ref][0]
        for ref, step in walked.items():
            if step[2] == 1 and ref[0] != route["file"]:
                keep.add(ref)
        services = [ref for ref in walked if ref in keep]
        order = {ref: position for position, ref in enumerate(services)}
        ui, callers = [], sorted(set(clients.get(number, [])))
        for client, line in callers[:4]:
            up = graph.reach([(client, line, "url")], 7, lambda path: not is_test(path) and path not in server_files, 160, up=True)
            shown = [ref for ref in up if ref[0] in screens]
            if not shown:  # The call goes through a context or a store: show the last file proof reaches.
                shown = [ref for ref in up if ref[0] != client[0]]
            for ref in sorted(shown, key=lambda ref: (up[ref][2], ref))[:3]:
                chain, step = [], ref
                while step is not None:
                    chain.append([step[0], step[1], graph.lines(step)[0] if step != client else line, up[step][3]])
                    step = up[step][0]
                ui.append(chain)
        ui.sort(key=len)
        result.append({**route, "clients": [[ref[0], ref[1], line] for ref, line in callers],
                       "screens": ui[:4],
                       "services": [[ref[0], ref[1], graph.lines(ref)[0], order.get(walked[ref][0], -1), walked[ref][3]] for ref in services],
                       "tables": [[table, action, order.get(ref, -1)] for table, (action, ref) in sorted(touched.items())]})
    # A helper that most handlers call, such as an error formatter, explains no single request.
    common = Counter(tuple(service[:2]) for route in result for service in {tuple(item[:2]) for item in route["services"]})
    plumbing = {ref for ref, count in common.items() if count > max(8, len(result) * 0.12)}
    for route in result:
        parents = {service[3] for service in route["services"]} | {table[2] for table in route["tables"]}
        kept = [index for index, service in enumerate(route["services"]) if tuple(service[:2]) not in plumbing or index in parents][:14]
        place = {old: new for new, old in enumerate(kept)}
        route["services"] = [[*route["services"][old][:3], place.get(route["services"][old][3], -1), route["services"][old][4]] for old in kept]
        route["tables"] = [[name, action, place.get(at, -1)] for name, action, at in route["tables"]]
    return {"requests": result, "tables": declared, "use": use, "unanswered": unanswered}
