---
name: maintain-code-map
description: "Build or refresh a source-backed repository code map, check map freshness, explain transitive change impact, or compare architecture changes. Use for docs/codemap artifacts and their interactive HTML. Do not use for geographic maps, generic diagrams, or product implementation."
license: MIT
---

# Maintain Code Map

Keep one source model and four matching artifacts under `docs/codemap/`: JSON for evidence, Markdown for quick reading, HTML for exploration, and a lock for freshness and integrity. Read [artifact-contract.md](references/artifact-contract.md) before generating or validating a map. For renderer work, also read [diagram-grammar.md](references/diagram-grammar.md).

## Setup

Use the existing Python 3.11+ and Git toolchain. For initial setup or missing dependencies, install this folder's `requirements.txt` with the same interpreter that runs the tool; do not reinstall dependencies for routine map refreshes. Python uses its built-in AST; the other supported languages use pinned Tree-sitter grammars. Missing parsers are an error, never a reason to use text matching as source evidence. Node and Chrome, Edge, or Chromium are needed only for browser verification.

```powershell
python -m pip install -r <skill-root>/requirements.txt
```

## Query an existing map

For callers, affected tests or transitive reach, run `impact` directly. Inspect its JSON `freshness`, coverage, missing roots and truncation before relying on the paths. Markdown flags stale generations. Read only the affected Markdown or JSON sections for additional context. For a freshness question alone, use `status`.

Report stale or missing evidence and check relevant source before drawing conclusions. A query alone does not authorize rebuilding or publishing. Static reachability cannot prove runtime effects or passing tests.

## Build or refresh

1. Resolve the repository root, read its instructions, and inspect Git state and existing architecture docs. Preserve unrelated work. This workflow writes only under the target's `docs/codemap/`; do not edit product code or stage files to make them discoverable.
2. Use `status` when freshness determines whether to rebuild. Reuse current `impact` freshness or the build's `stale_before` for an already requested rebuild. Save changed, new, removed and renamed paths. Source, policy, analyzer, schema and artifact drift make the map stale. Commit or dirty-state metadata alone do not. An incomplete publication requires `recover` after its writer exits.
3. Run `build` to stage all four artifacts and capture review diffs. The default inventory includes tracked and nonignored untracked files. Use `--inventory tracked` only when the scope calls for it; report omitted untracked files. Repeat `--scope` and `--exclude` as needed, or persist them in `docs/codemap/config.json`.
4. Review `.review/architecture.json`, the four `.review/*.diff` files, coverage gaps, and representative source locations. Review recognized triggers and call paths against the source. Keep unsupported or unresolved constructs visible. Partial analysis may be useful; never describe it as exhaustive. Do not add inferred roles or flows to the generated JSON. Put reviewed boundary names and source-matching flow annotations in `config.json`, then rebuild.
5. Run `publish`. It revalidates current source, serializes writers, and uses a recovery journal to replace the four files. For an already authorized unattended batch, `build --publish` performs validation and diff capture before publication. It does not substitute for source or visual review.
6. At final integration, run the bundled browser verifier when the HTML renderer or interactions changed, or browser proof was requested. Inspect a screenshot as well for visual changes. Routine source-only regeneration uses structural validation. Report any unavailable browser proof precisely.
7. Report written artifacts, pre-build drift, coverage and unresolved references, checks run, and remaining limits. Keep static source evidence, runtime proof, and browser proof distinct. Show no-index diffs for new artifacts; never stage them just to inspect a diff.

## Commands

Set `<skill-root>` to this installed folder. Commands work from another directory when `--repo` is explicit.

```powershell
python <skill-root>/scripts/codemap_tool.py status --repo <repo>
python <skill-root>/scripts/codemap_tool.py build --repo <repo> --scope src --scope tests
python <skill-root>/scripts/codemap_tool.py validate --repo <repo> --dir docs/codemap/.staging
python <skill-root>/scripts/codemap_tool.py publish --repo <repo>
python <skill-root>/scripts/codemap_tool.py recover --repo <repo>
python <skill-root>/scripts/codemap_tool.py impact --repo <repo> --module src/api --direction callers --depth 3 --format markdown
python <skill-root>/scripts/codemap_tool.py impact --repo <repo> --changed
python <skill-root>/scripts/codemap_tool.py diff --repo <repo> --before docs/codemap/codemap.json --after docs/codemap/.staging/codemap.json
node <skill-root>/scripts/verify_codemap_browser.cjs <repo>/docs/codemap/codemap.html
```

Choose the command for the question. Removed files can appear as missing from the saved generation.

For a drive inventory, use `generate_drive_maps.py --root <workspace-parent>` first. Add `--write` only for the requested batch. `--refresh-stale` rebuilds stale maps. The four artifacts remain one publication unit.

## Evidence and navigation

Retain every included file and distinct external package in JSON. HTML projects at most 20 cards per page, with folder groups, breadcrumbs, global search, filters, and connection views. Grouping is navigation, not inferred architecture. Inspect a node or cable to see why it exists. Coverage lists missing evidence; Changes lists added and removed relationships, boundary changes, and new cycles.

A verified edge needs a parsed source construct, its literal span, source digest, extractor, and resolved target. Each edge keeps three representative locations and a full evidence count. Missing local targets remain unresolved references. Documents prove explicit links only; they do not prove runtime calls. Default roles remain `module` until source proves a recognized interface. Call paths need a recognized trigger and resolved calls; an import chain alone is not a flow.

## Resources

- [artifact-contract.md](references/artifact-contract.md): schema, resolver limits, configuration, publication recovery, and validation.
- [diagram-grammar.md](references/diagram-grammar.md): visual and motion contract.
- `scripts/codemap_tool.py`: status, stage, publish, recover, validate, impact, and diff.
- `scripts/generate_repository_map.py`: source extraction without publication.
- `scripts/verify_codemap_browser.cjs`: offline browser checks.
- `assets/codemap-template.html`: self-contained renderer.
