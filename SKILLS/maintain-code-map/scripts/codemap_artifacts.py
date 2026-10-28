"""Derived agent view and source-backed artifact validation."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
import re
from typing import Any

from codemap_common import CodemapError, render_html
from codemap_inventory import SCHEMA_VERSION, analyzer_signature, content_snapshot, digest, read_config, run_git, scan, working_tree_dirty
from codemap_model import EDGE_TYPES, NODE_TYPES
from codemap_publish import ARTIFACTS, assert_readable, write_atomic, write_json


def one_line(value: str) -> str:
    return str(value).replace("\n", " ").replace("\r", " ").replace("`", "'")


def render_markdown(data: dict[str, Any], repo_name: str) -> str:
    coverage = data["coverage"]
    lines = [f"# Code map: {one_line(repo_name)}", "", f"Generated: {data['generated_at']} | Commit: `{data['generated_from_commit'][:12]}` | Schema: {data['schema_version']}",
             f"Generation: `{data['generation_id']}`", f"Scope: {', '.join(data['scope'])} | Inventory: {data['inventory']['policy']['inventory']}",
             f"Nodes: {len(data['nodes'])} | Edges: {len(data['edges'])} | Flows: {len(data['flows'])}", "", "## Coverage", "",
             f"- Analysis: **{coverage['status']}**; {coverage['analyzed_files']} analyzed of {coverage['included_files']} included files.",
             f"- Configuration files: {coverage['configuration_files']}; omitted untracked files: {len(coverage['omitted_untracked'])}.",
             f"- Unresolved references and analysis limits: {len(coverage['unresolved_references'])}.",
             "- Static references and call paths do not prove runtime execution or test coverage.", "", "## Modules", ""]
    for node in data["nodes"][:20]:
        callers = ", ".join(item["id"] for item in node["callers"][:4]) or "none"
        callees = ", ".join(item["id"] for item in node["callees"][:4]) or "none"
        lines.append(f"- `{node['id']}` | {node['type']} | {one_line(node['boundary'])} | callers: {callers} | callees: {callees} | tests: {len(node['tests'])} | entry: {one_line(', '.join(node['entrypoints']) or 'none')}")
    if len(data["nodes"]) > 20:
        lines.append(f"- Showing 20 of {len(data['nodes'])} nodes. Query `impact --module <path>` or open the HTML hierarchy for the rest.")
    lines += ["", "## Edges", ""]
    for edge in data["edges"][:50]:
        lines.append(f"- `{edge['from']}` -> `{edge['to']}` | {edge['type']}{' (type only)' if edge.get('type_only') else ''}")
    if len(data["edges"]) > 50:
        lines.append(f"- Showing 50 of {len(data['edges'])} edges; JSON contains every edge and its evidence.")
    if not data["edges"]:
        lines.append("- none found; inspect Coverage before treating this as independence")
    lines += ["", "## Unknown", ""]
    unknown = [edge for edge in data["edges"] if edge["evidence"]["status"] == "unknown"]
    for edge in unknown[:10]:
        lines.append(f"- `{edge['from']}` -> `{edge['to']}`: unknown")
    for gap in coverage["unresolved_references"][:12]:
        lines.append(f"- `{gap['path']}:{gap['line']}`: {one_line(gap['reason'])} ({one_line(gap['reference'])[:100]})")
    if not unknown and not coverage["unresolved_references"]:
        lines.append("- none reported within the declared analysis capabilities")
    lines += ["", "## Flows", ""]
    for flow in data["flows"]:
        lines.append(f"- {one_line(flow['trigger'])}: {' -> '.join('`' + step + '`' for step in flow['steps'])} | {one_line(flow['outcome'])}")
    if not data["flows"]:
        lines.append("- no source-backed call path from a recognized trigger")
    changes = data.get("changes")
    if changes:
        lines += ["", "## Architecture changes", "", f"- Nodes: +{len(changes['added_nodes'])} / -{len(changes['removed_nodes'])}; edges: +{len(changes['added_edges'])} / -{len(changes['removed_edges'])}.",
                  f"- Boundary changes: {len(changes['boundary_changes'])}; new cycles: {len(changes['new_cycles'])}."]
    lines += ["", "## Read next", "", "- Use `status` before relying on this generation.",
              "- Use `impact --changed` for possible impact and related test evidence.",
              "- Use `diff --before <model> --after <model>` for architecture changes."]
    return "\n".join(lines) + "\n"


def sha_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def generation_id(model: dict[str, Any]) -> str:
    return digest({key: value for key, value in model.items() if key != "generation_id"})


def write_views(repo: Path, staging: Path, model: dict[str, Any]) -> dict[str, Any]:
    model["generation_id"] = generation_id(model)
    write_json(staging / "codemap.json", model)
    write_atomic(staging / "codemap.md", render_markdown(model, repo.name).encode())
    write_atomic(staging / "codemap.html", render_html(model, repo.name).encode())
    lock = {"schema_version": SCHEMA_VERSION, "source_commit": model["generated_from_commit"],
            "working_tree_dirty": working_tree_dirty(repo), "generated_at": model["generated_at"],
            "generation_id": model["generation_id"], "analysis": model["analysis"], "inventory": model["inventory"],
            "source_digest": model["source_digest"], "artifact_hashes": {name: sha_file(staging / name) for name in ARTIFACTS if name != "codemap.lock"}}
    write_json(staging / "codemap.lock", lock)
    return lock


def read_json(path: Path) -> dict[str, Any]:
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as error:
        raise CodemapError(f"cannot read {path.name}: {error}") from error
    if not isinstance(data, dict):
        raise CodemapError(f"{path.name} must contain an object")
    return data


def read_generation(directory: Path, *, allow_transaction: bool = False) -> tuple[dict[str, Any], dict[str, Any]]:
    if not allow_transaction:
        assert_readable(directory)
    paths = {name: directory / name for name in ARTIFACTS}
    for name, path in paths.items():
        if not path.is_file():
            raise CodemapError(f"missing {name}")
        if not path.resolve().is_relative_to(directory.resolve()):
            raise CodemapError(f"artifact escapes its directory: {name}")
    lock = read_json(paths["codemap.lock"])
    if lock.get("schema_version") != SCHEMA_VERSION:
        raise CodemapError("map schema changed; rebuild the four artifacts")
    for name in ARTIFACTS:
        if name != "codemap.lock" and lock.get("artifact_hashes", {}).get(name) != sha_file(paths[name]):
            raise CodemapError(f"mixed or modified generation: {name} hash does not match lock")
    model = read_json(paths["codemap.json"])
    if model.get("schema_version") != SCHEMA_VERSION or model.get("generation_id") != lock.get("generation_id") or model.get("generation_id") != generation_id(model):
        raise CodemapError("model generation does not match its lock")
    if not allow_transaction:
        assert_readable(directory)
    if read_json(paths["codemap.lock"]).get("generation_id") != lock["generation_id"]:
        raise CodemapError("generation changed while reading; retry")
    return model, lock


def validate_directory(repo: Path, directory: Path, *, allow_transaction: bool = False,
                       expected_model: dict[str, Any] | None = None) -> dict[str, Any]:
    model, lock = read_generation(directory, allow_transaction=allow_transaction)
    required = {"nodes", "edges", "flows", "coverage", "inventory", "hierarchy", "triggers", "analysis", "source_digest", "scope"}
    if not required.issubset(model):
        raise CodemapError("model is missing required fields")
    for name in ("nodes", "edges", "flows", "hierarchy", "triggers"):
        if not isinstance(model[name], list):
            raise CodemapError(f"{name} must be a list")
    if not model["nodes"]:
        raise CodemapError("the model must contain at least one inventory node")
    if len(model["flows"]) > 5:
        raise CodemapError("at most five flows may be published")
    if model["analysis"] != analyzer_signature() or lock.get("analysis") != model["analysis"]:
        raise CodemapError("analyzer changed; rebuild the map")
    settings = model["inventory"]["policy"]
    if settings.get("config_digest") != digest(read_config(repo)):
        raise CodemapError("analysis configuration changed; rebuild the map")
    current = scan(repo, settings)
    if digest(content_snapshot(current.files)) != model["source_digest"] or lock.get("source_digest") != model["source_digest"]:
        raise CodemapError("source inventory or content changed; rebuild the map")
    if content_snapshot(model["inventory"]["files"]) != content_snapshot(current.files) or model["inventory"].get("digest") != digest(model["inventory"]["files"]):
        raise CodemapError("inventory records do not match the current source")
    if lock.get("inventory") != model["inventory"] or model["scope"] != settings["scope"]:
        raise CodemapError("model and lock inventory differ")
    if lock.get("source_commit") != model.get("generated_from_commit") or lock.get("generated_at") != model.get("generated_at"):
        raise CodemapError("model and lock generation metadata differ")
    source = model["generated_from_commit"]
    if not isinstance(source, str) or not re.fullmatch(r"[0-9a-f]{40}", source):
        raise CodemapError("source commit must be a full Git commit")
    run_git(repo, "merge-base", "--is-ancestor", source, "HEAD")
    markdown = (directory / "codemap.md").read_text(encoding="utf-8")
    if markdown != render_markdown(model, repo.name):
        raise CodemapError("Markdown does not match the source model")
    html = (directory / "codemap.html").read_text(encoding="utf-8")
    match = re.search(r'<script\s+id="codemap-data"\s+type="application/json">([\s\S]*?)</script>', html)
    if not match or json.loads(match.group(1)) != model:
        raise CodemapError("HTML does not embed the same source model")
    without_data = html[:match.start()] + html[match.end():]
    if re.search(r'<(?:script|link|img|iframe)\b[^>]*(?:src|href)\s*=|@import\s|url\(\s*[\"\']?https?://', without_data, re.I):
        raise CodemapError("HTML contains an external resource reference")
    # Re-extraction binds each relationship to its AST node, target, and source span.
    if expected_model is None:
        from generate_repository_map import generate
        expected_model, _ = generate(repo, model["generated_at"], settings=settings)
    for field in ("nodes", "edges", "flows", "hierarchy", "triggers"):
        if model[field] != expected_model[field]:
            raise CodemapError(f"{field} do not match syntax-backed source evidence; rebuild the map")
    for field in ("discovered_files", "excluded", "file_statuses", "unresolved_references", "omitted_untracked", "status", "included_files", "analyzed_files", "configuration_files", "document_only", "recognized_triggers", "represented_flows"):
        if model["coverage"].get(field) != expected_model["coverage"].get(field):
            raise CodemapError(f"coverage {field} does not match the current analysis")
    if any(node["type"] not in NODE_TYPES for node in model["nodes"]) or any(edge["type"] not in EDGE_TYPES for edge in model["edges"]):
        raise CodemapError("invalid node or edge type")
    return {"ok": True, "nodes": len(model["nodes"]), "edges": len(model["edges"]), "flows": len(model["flows"]),
            "unknown_edges": [edge["id"] for edge in model["edges"] if edge["evidence"]["status"] == "unknown"],
            "coverage": model["coverage"]["status"], "unresolved": len(model["coverage"]["unresolved_references"]),
            "generation_id": model["generation_id"], "source_commit": source,
            "dirty_state_changed": lock["working_tree_dirty"] != working_tree_dirty(repo), "html": True}
