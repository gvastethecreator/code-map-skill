"""Dependency graph of the current source and the explained impact query."""

from __future__ import annotations

from collections import defaultdict, deque
from pathlib import PurePosixPath
from typing import Any

from codemap_common import CodemapError
from codemap_inventory import Inventory, digest, is_under
from codemap_analysis import Parsed


def is_test(path: str) -> bool:
    pure = PurePosixPath(path)
    return bool(set(pure.parts) & {"test", "tests", "spec", "specs", "__tests__", "__fixtures__", "test-fixtures", "e2e"}) or pure.name == "tests.rs" or pure.stem.startswith("test_") or pure.stem.endswith((".test", ".spec", "_test"))


def edge_key(edge: dict[str, Any]) -> tuple[str, str, str, bool]:
    return edge["from"], edge["to"], edge["type"], bool(edge.get("type_only", False))


def build_flows(relations: list[dict[str, Any]], triggers: list[dict[str, Any]]) -> list[dict[str, Any]]:
    calls: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for relation in relations:
        if relation["type"] == "calls":
            calls[(relation["from"], relation.get("source_symbol", "<module>"))].append(relation)
    candidates: list[dict[str, Any]] = []
    for trigger in triggers:
        initial = (trigger["handler_path"], trigger["handler_symbol"])
        initial_steps = list(dict.fromkeys([trigger["path"], trigger["handler_path"]]))
        pending = [(initial, initial_steps, [], {initial})]
        while pending and len(candidates) < 200:
            current, steps, evidence, seen = pending.pop()
            outgoing = calls.get(current, [])
            next_calls = [item for item in outgoing if (item["to"], item.get("target_symbol", "")) not in seen]
            if not next_calls or len(evidence) >= 8:
                if len(steps) >= 2:
                    candidates.append({"id": "flow:" + digest([trigger["path"], trigger["label"], steps])[:16],
                        "trigger": trigger["label"], "trigger_path": trigger["path"], "steps": steps,
                        "outcome": "Static call path reaches " + current[0] + ":" + current[1],
                        "kind": "static-call-path", "complete": not outgoing,
                        "evidence": {"status": "verified", "locations": [trigger["location"]]},
                        "hops": evidence, "origin": "source"})
                continue
            for relation in reversed(next_calls):
                target = (relation["to"], relation.get("target_symbol", ""))
                next_steps = steps if steps[-1] == target[0] else [*steps, target[0]]
                pending.append((target, next_steps, [*evidence, relation], seen | {target}))
    candidates.sort(key=lambda item: item["id"])
    selected: list[dict[str, Any]] = []
    for flow in candidates:
        if not any(flow["steps"] == chosen["steps"] and flow["trigger"] == chosen["trigger"] for chosen in selected):
            selected.append(flow)
    return selected[:5]


def build_model(inventory: Inventory, parsed: dict[str, Parsed], relations: list[dict[str, Any]], gaps: list[dict[str, Any]], triggers: list[dict[str, Any]]) -> dict[str, Any]:
    nodes: list[dict[str, Any]] = []
    for path in sorted(parsed):
        entrypoints = sorted({f"{path}:{trigger['handler_symbol']}" for trigger in triggers if trigger["handler_path"] == path})
        nodes.append({"id": path, "path": path, "entrypoints": entrypoints, "test_evidence": []})
    for trigger in triggers:
        if trigger["path"] != trigger["handler_path"]:
            relations.append({"from": trigger["path"], "to": trigger["handler_path"], "type": "registers", "type_only": False,
                "location": {**trigger["location"], "resolved_target": trigger["handler_path"], "target_symbol": trigger["handler_symbol"]}})
    grouped: dict[tuple[str, str, str, bool], list[dict[str, Any]]] = defaultdict(list)
    for relation in relations:
        if relation["from"] != relation["to"]:
            grouped[edge_key(relation)].append(relation["location"])
    for identifier in sorted({relation["to"] for relation in relations if relation["to"].startswith("external:")}):
        nodes.append({"id": identifier, "path": identifier, "entrypoints": [], "test_evidence": []})
    edges = []
    for (source, target, kind, type_only), locations in sorted(grouped.items()):
        distinct = list({digest(location): location for location in locations}.values())
        edges.append({"id": "edge:" + digest([source, target, kind, type_only])[:20], "from": source, "to": target, "type": kind, "type_only": type_only,
                      "evidence_count": len(distinct), "evidence": {"status": "verified", "locations": distinct[:3]}})
    by_id = {node["id"]: node for node in nodes}
    for relation in relations:
        if is_test(relation["from"]) and relation["to"] in by_id and not is_test(relation["to"]) and relation["from"] != relation["to"]:
            by_id[relation["to"]]["test_evidence"].append({"test": relation["from"], "type": relation["type"], "location": relation["location"]})
    flows = build_flows(relations, triggers)
    file_states = [{"path": record["path"], "status": parsed[record["path"]].status if record["path"] in parsed else record["state"]} for record in inventory.files]
    analyzed = sum(item["status"] == "analyzed" for item in file_states)
    coverage = {"discovered_files": inventory.discovered, "included_files": len(inventory.files), "analyzed_files": analyzed,
                "configuration_files": sum(item["status"] == "configuration" for item in file_states),
                "file_statuses": file_states, "excluded": inventory.excluded, "omitted_untracked": inventory.omitted_untracked,
                "unresolved_references": gaps, "document_only": inventory.document_only,
                "status": "partial" if gaps or inventory.omitted_untracked or any(item["status"] not in {"analyzed", "configuration"} for item in file_states) else "complete",
                "recognized_triggers": len(triggers), "represented_flows": len(flows)}
    return {"coverage": coverage, "nodes": sorted(nodes, key=lambda node: node["id"]), "edges": edges, "flows": flows, "triggers": triggers}


def find_nodes(model: dict[str, Any], query: str) -> list[dict[str, Any]]:
    exact = [node for node in model["nodes"] if node["id"] == query or node["path"] == query]
    if exact:
        return exact
    matches = [node for node in model["nodes"] if is_under(node["path"], query.rstrip("/"))]
    if matches:
        return matches
    raise CodemapError(f"module not found: {query}")


def impact(model: dict[str, Any], queries: list[str], *, depth: int = 3, direction: str = "callers", limit: int = 100) -> dict[str, Any]:
    if not 0 <= depth <= 20 or not 1 <= limit <= 1000:
        raise CodemapError("depth must be 0-20 and limit must be 1-1000")
    by_id = {node["id"]: node for node in model["nodes"]}
    starts: set[str] = set()
    missing = []
    for query in queries:
        try:
            starts.update(node["id"] for node in find_nodes(model, query))
        except CodemapError:
            missing.append(query)
    adjacency: dict[str, list[tuple[str, dict[str, Any]]]] = defaultdict(list)
    for edge in model["edges"]:
        if direction in {"callers", "both"}:
            adjacency[edge["to"]].append((edge["from"], edge))
        if direction in {"callees", "both"}:
            adjacency[edge["from"]].append((edge["to"], edge))
    paths = []
    reached = set(starts)
    queue = deque((start, [start], []) for start in sorted(starts))
    seen = {(start, start) for start in starts}
    truncated = False
    while queue:
        current, route, evidence = queue.popleft()
        if len(evidence) >= depth:
            continue
        for target, edge in sorted(adjacency[current], key=lambda item: (item[0], item[1]["id"])):
            if target in route or (route[0], target) in seen:
                continue
            seen.add((route[0], target))
            reached.add(target)
            next_route, next_evidence = [*route, target], [*evidence, edge]
            # The limit caps the listed paths only. Tests, entrypoints and flows cover everything within depth.
            if len(paths) < limit:
                paths.append({"module": target, "path": next_route, "hops": next_evidence})
            else:
                truncated = True
            queue.append((target, next_route, next_evidence))
    tests: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for identifier in sorted(reached):
        node = by_id[identifier]
        for item in node.get("test_evidence", []):
            tests[item["test"]].append({"module": identifier, **item})
    return {"ok": True, "kind": "possible-static-impact", "queries": queries, "missing": missing,
            "roots": sorted(starts), "direction": direction, "depth": depth, "paths": paths,
            "entrypoints": sorted({entry for identifier in reached for entry in by_id[identifier]["entrypoints"]}),
            "tests": [{"path": path, "reasons": reasons} for path, reasons in sorted(tests.items())],
            "flows": [flow for flow in model["flows"] if any(step in reached for step in flow["steps"])],
            "coverage": {key: model["coverage"][key] for key in ("status", "analyzed_files", "included_files", "omitted_untracked")},
            "truncated": truncated}
