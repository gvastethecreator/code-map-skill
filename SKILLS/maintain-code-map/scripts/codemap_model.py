"""Full graph model, bounded views, explained impact, and semantic comparison."""

from __future__ import annotations

from collections import defaultdict, deque
import hashlib
from pathlib import Path, PurePosixPath
from typing import Any

from codemap_common import CodemapError
from codemap_inventory import SCHEMA_VERSION, Inventory, analyzer_signature, content_snapshot, digest, is_under, read_config, run_git
from codemap_analysis import Parsed

EDGE_TYPES = {"imports", "calls", "reads", "writes", "publishes", "subscribes", "registers"}
NODE_TYPES = {"module", "service", "database", "queue", "interface", "external"}


def is_test(path: str) -> bool:
    pure = PurePosixPath(path)
    return bool(set(pure.parts) & {"test", "tests", "spec", "specs", "__tests__"}) or pure.stem.startswith("test_") or pure.stem.endswith((".test", ".spec", "_test"))


def edge_key(edge: dict[str, Any]) -> tuple[str, str, str, bool]:
    return edge["from"], edge["to"], edge["type"], bool(edge.get("type_only", False))


def attach_relations(nodes: list[dict[str, Any]], edges: list[dict[str, Any]]) -> None:
    by_id = {node["id"]: node for node in nodes}
    for node in nodes:
        node["callers"], node["callees"] = [], []
    for edge in edges:
        relation = {"type": edge["type"], "type_only": edge.get("type_only", False)}
        by_id[edge["from"]]["callees"].append({"id": edge["to"], **relation})
        by_id[edge["to"]]["callers"].append({"id": edge["from"], **relation})
    for node in nodes:
        for field in ("callers", "callees"):
            node[field].sort(key=lambda item: (item["id"], item["type"], item["type_only"]))


def hierarchy(nodes: list[dict[str, Any]]) -> list[dict[str, Any]]:
    groups: dict[str, dict[str, Any]] = {".": {"id": ".", "parent": None, "children": []}}
    for node in nodes:
        parent = "External" if node["type"] == "external" else str(PurePosixPath(node["path"]).parent)
        chain: list[str] = []
        current = parent
        while current != ".":
            chain.append(current)
            current = str(PurePosixPath(current).parent)
        for group in reversed(chain):
            ancestor = str(PurePosixPath(group).parent)
            if group not in groups:
                groups[group] = {"id": group, "parent": ancestor, "children": []}
                groups[ancestor]["children"].append({"kind": "group", "id": group})
        groups[parent]["children"].append({"kind": "node", "id": node["id"]})
        node["parent"] = parent
    for group in groups.values():
        group["children"].sort(key=lambda item: (item["kind"] != "group", item["id"]))
    return sorted(groups.values(), key=lambda item: item["id"])


def build_flows(relations: list[dict[str, Any]], triggers: list[dict[str, Any]], annotations: list[Any]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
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
    gaps: list[dict[str, Any]] = []
    for annotation in annotations:
        if not isinstance(annotation, dict):
            gaps.append({"path": "docs/codemap/config.json", "line": 1, "reference": "flow", "reason": "flow-annotation-must-be-object"})
            continue
        match = next((flow for flow in candidates if flow["trigger"] == annotation.get("trigger") and flow["steps"] == annotation.get("steps") and flow["trigger_path"] == annotation.get("trigger_path")), None)
        if match is None:
            gaps.append({"path": "docs/codemap/config.json", "line": 1, "reference": str(annotation.get("id", "flow")), "reason": "flow-annotation-source-no-longer-matches"})
            continue
        selected.append({**match, "id": str(annotation.get("id") or match["id"]), "origin": "annotation",
                         "note": str(annotation.get("note", ""))})
    identities = {flow["id"] for flow in selected}
    selected.extend(flow for flow in candidates if flow["id"] not in identities and not any(flow["steps"] == chosen["steps"] and flow["trigger"] == chosen["trigger"] for chosen in selected))
    return selected[:5], gaps


def build_model(repo: Path, inventory: Inventory, parsed: dict[str, Parsed], relations: list[dict[str, Any]], gaps: list[dict[str, Any]], triggers: list[dict[str, Any]], stamp: str) -> dict[str, Any]:
    config = read_config(repo)
    boundaries = config.get("boundaries", {})
    if not all(isinstance(key, str) and isinstance(value, str) and value for key, value in boundaries.items()):
        raise CodemapError("boundary names and paths must be non-empty strings")
    nodes: list[dict[str, Any]] = []
    for path, item in sorted(parsed.items()):
        definitions = list(item.definitions.values())
        first = next(((index, line) for index, line in enumerate(item.raw.decode("utf-8", errors="replace").splitlines(), 1) if line.strip()), (1, ""))
        locations = definitions[:3] or [item.location(first[1], first[0], first[0], kind="file")]
        matches = [key for key in boundaries if is_under(path, key)]
        boundary = boundaries[max(matches, key=len)] if matches else "Repository"
        entrypoints = [f"{path}:{trigger['handler_symbol']}" for trigger in triggers if trigger["handler_path"] == path]
        nodes.append({"id": path, "path": path, "label": PurePosixPath(path).name,
            "type": "interface" if entrypoints else "module", "boundary": boundary,
            "entrypoints": sorted(set(entrypoints)), "tests": [], "test_evidence": [],
            "analysis": item.status, "is_test": is_test(path), "symbols": sorted(item.definitions),
            "evidence": {"status": "verified" if definitions else "inventory", "locations": locations}})
    for trigger in triggers:
        if trigger["path"] != trigger["handler_path"]:
            relations.append({"from": trigger["path"], "to": trigger["handler_path"], "type": "registers", "type_only": False,
                "location": {**trigger["location"], "resolved_target": trigger["handler_path"], "target_symbol": trigger["handler_symbol"]}})
    external: dict[str, list[dict[str, Any]]] = defaultdict(list)
    grouped: dict[tuple[str, str, str, bool], list[dict[str, Any]]] = defaultdict(list)
    for relation in relations:
        if relation["to"].startswith("external:"):
            external[relation["to"]].append(relation["location"])
        if relation["from"] != relation["to"]:
            grouped[edge_key(relation)].append(relation["location"])
    for identifier, locations in sorted(external.items()):
        nodes.append({"id": identifier, "path": identifier, "label": identifier.split(":", 2)[2], "type": "external", "boundary": "External",
            "entrypoints": [], "tests": [], "test_evidence": [], "analysis": "reference-only", "is_test": False, "symbols": [],
            "evidence": {"status": "verified", "locations": locations[:3]}})
    edges = []
    for (source, target, kind, type_only), locations in sorted(grouped.items()):
        distinct = list({digest(location): location for location in locations}.values())
        edges.append({"id": "edge:" + digest([source, target, kind, type_only])[:20], "from": source, "to": target, "type": kind, "type_only": type_only,
                      "evidence_count": len(distinct), "evidence": {"status": "verified", "locations": distinct[:3]}})
    by_id = {node["id"]: node for node in nodes}
    for relation in relations:
        if is_test(relation["from"]) and relation["to"] in by_id and not is_test(relation["to"]) and relation["from"] != relation["to"]:
            target = by_id[relation["to"]]
            target["tests"].append(relation["from"])
            target["test_evidence"].append({"test": relation["from"], "type": relation["type"], "location": relation["location"]})
    for node in nodes:
        node["tests"] = sorted(set(node["tests"]))
    attach_relations(nodes, edges)
    flows, flow_gaps = build_flows(relations, triggers, config.get("flows", []))
    gaps = [*gaps, *flow_gaps]
    file_states = [{"path": record["path"], "status": parsed[record["path"]].status if record["path"] in parsed else record["state"]} for record in inventory.files]
    analyzed = sum(item["status"] == "analyzed" for item in file_states)
    coverage = {"discovered_files": inventory.discovered, "included_files": len(inventory.files), "analyzed_files": analyzed,
                "configuration_files": sum(item["status"] == "configuration" for item in file_states),
                "file_statuses": file_states, "excluded": inventory.excluded, "omitted_untracked": inventory.omitted_untracked,
                "unresolved_references": gaps, "document_only": inventory.document_only,
                "status": "partial" if gaps or inventory.omitted_untracked or any(item["status"] not in {"analyzed", "configuration"} for item in file_states) else "complete",
                "recognized_triggers": len(triggers), "represented_flows": len(flows)}
    return {"schema_version": SCHEMA_VERSION, "generated_at": stamp, "generated_from_commit": run_git(repo, "rev-parse", "HEAD").strip(),
        "scope": inventory.policy["scope"], "analysis": analyzer_signature(), "inventory": inventory.snapshot(),
        "coverage": coverage, "nodes": sorted(nodes, key=lambda node: node["id"]), "edges": edges, "flows": flows,
        "hierarchy": hierarchy(nodes), "triggers": triggers,
        "source_digest": digest(content_snapshot(inventory.files))}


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
            if len(paths) >= limit:
                truncated = True
                queue.clear()
                break
            seen.add((route[0], target))
            reached.add(target)
            next_route, next_evidence = [*route, target], [*evidence, edge]
            paths.append({"module": target, "path": next_route, "hops": next_evidence})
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


def cycles(model: dict[str, Any]) -> list[list[str]]:
    """Iterative Kosaraju keeps large repositories below Python's recursion limit."""
    forward: dict[str, set[str]] = defaultdict(set)
    reverse: dict[str, set[str]] = defaultdict(set)
    identifiers = {node["id"] for node in model["nodes"] if node["type"] != "external"}
    for edge in model["edges"]:
        if edge["from"] in identifiers and edge["to"] in identifiers:
            forward[edge["from"]].add(edge["to"])
            reverse[edge["to"]].add(edge["from"])
    visited: set[str] = set()
    order: list[str] = []
    for start in sorted(identifiers):
        stack = [(start, False)]
        while stack:
            node, expanded = stack.pop()
            if expanded:
                order.append(node)
            elif node not in visited:
                visited.add(node)
                stack.append((node, True))
                stack.extend((target, False) for target in sorted(forward[node], reverse=True) if target not in visited)
    visited.clear()
    groups = []
    for start in reversed(order):
        if start in visited:
            continue
        group, stack = [], [start]
        while stack:
            node = stack.pop()
            if node in visited:
                continue
            visited.add(node)
            group.append(node)
            stack.extend(reverse[node] - visited)
        if len(group) > 1:
            groups.append(sorted(group))
    return sorted(groups)


def semantic_diff(before: dict[str, Any] | None, after: dict[str, Any]) -> dict[str, Any]:
    before = before or {"nodes": [], "edges": [], "flows": []}
    old_nodes, new_nodes = ({node["id"]: node for node in model["nodes"]} for model in (before, after))
    old_edges, new_edges = ({edge_key(edge): edge for edge in model["edges"]} for model in (before, after))
    boundaries = [{"id": identifier, "before": old_nodes[identifier]["boundary"], "after": new_nodes[identifier]["boundary"], "evidence": new_nodes[identifier]["evidence"]}
                  for identifier in sorted(old_nodes.keys() & new_nodes.keys()) if old_nodes[identifier]["boundary"] != new_nodes[identifier]["boundary"]]
    previous_cycles = {tuple(group) for group in cycles(before)}
    added_cycles = [{"nodes": group, "edges": [edge for edge in after["edges"] if edge["from"] in group and edge["to"] in group]}
                    for group in cycles(after) if tuple(group) not in previous_cycles]
    result = {"added_nodes": [new_nodes[key] for key in sorted(new_nodes.keys() - old_nodes.keys())],
              "removed_nodes": [old_nodes[key] for key in sorted(old_nodes.keys() - new_nodes.keys())],
              "added_edges": [new_edges[key] for key in sorted(new_edges.keys() - old_edges.keys())],
              "removed_edges": [old_edges[key] for key in sorted(old_edges.keys() - new_edges.keys())],
              "boundary_changes": boundaries, "new_cycles": added_cycles}
    result["changed"] = any(result.values())
    result["changed_node_ids"] = sorted({node["id"] for field in ("added_nodes", "removed_nodes") for node in result[field]} |
        {edge[field] for collection in ("added_edges", "removed_edges") for edge in result[collection] for field in ("from", "to")} |
        {item["id"] for item in boundaries} | {node for group in added_cycles for node in group["nodes"]})
    return result


def change_summary(changes: dict[str, Any]) -> dict[str, Any]:
    """Keep navigation identities in the model; full evidence stays in the review."""
    def node(item: dict[str, Any]) -> dict[str, Any]:
        return {key: item[key] for key in ("id", "path", "type", "boundary")}

    def edge(item: dict[str, Any]) -> dict[str, Any]:
        return {key: item[key] for key in ("from", "to", "type", "type_only") if key in item}

    return {**changes,
            "added_nodes": [node(item) for item in changes["added_nodes"]],
            "removed_nodes": [{**node(item), "evidence": item["evidence"]} for item in changes["removed_nodes"]],
            "added_edges": [edge(item) for item in changes["added_edges"]],
            "removed_edges": [{**edge(item), **{key: item[key] for key in ("evidence", "evidence_count") if key in item}}
                              for item in changes["removed_edges"]],
            "new_cycles": [{"nodes": group["nodes"], "edges": [edge(item) for item in group["edges"]]}
                           for group in changes["new_cycles"]]}
