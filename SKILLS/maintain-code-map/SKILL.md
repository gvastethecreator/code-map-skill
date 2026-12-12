---
name: maintain-code-map
description: "Build or refresh a source-backed repository code map, check map freshness, explain transitive change impact, or compare architecture changes. Use for docs/codemap artifacts and their interactive HTML. Do not use for geographic maps, generic diagrams, or product implementation."
license: MIT
---

# Maintain Code Map

Use Python 3.11+ and Git. Install `requirements.txt` with the same interpreter only for setup or missing parsers. Keep the four artifacts on disk.

## Read an existing map

```powershell
python <skill-root>/scripts/codemap_tool.py impact --repo <repo> --module <path> --depth 1 --limit 6 --format markdown
```

Repeat `--module` in one call or use `--changed`. Default direction is callers. Use `--direction callees` or `both` as needed. Check staleness, omitted files, missing roots, coverage and truncation. Expand only unresolved paths. Use JSON for exact drift, tests, flows or machine processing. Run `status` alone for freshness.

Check stale or missing evidence in source. Imports alone cannot prove a call flow. Static paths cannot prove runtime effects or passing tests. A query never authorizes publication.

## Generate or validate

Read [artifact-contract.md](references/artifact-contract.md) first. Reuse the command prefix above with the appropriate subcommand and `--repo`.

1. Check repository instructions, Git state and architecture docs. Preserve unrelated work. Write only under `docs/codemap/`. Never stage source to make it discoverable.
2. Reuse impact freshness or build's `stale_before`. Commit or dirty-state metadata alone do not require a rebuild. For interrupted publication run `recover` after the writer exits.
3. Run `build` to stage and validate JSON, Markdown, HTML and lock together. Default inventory includes nonignored untracked files. Use `--inventory tracked` only for that scope and report omissions. Repeat `--scope` or `--exclude` as needed.
4. Review `.review/architecture.json`, all four diffs, gaps, triggers and representative source locations. Use no-index diffs for new files. For architecture comparisons use `diff --before <json> --after <json>`. Put reviewed annotations in `config.json` and rebuild. Never invent edges.
5. Run `publish` for journaled replacement with revalidation and recovery. Reserve `build --publish` for authorized unattended batches. Keep source review. Use `validate --dir <directory>` for a separate validation request.
6. For renderer changes read [diagram-grammar.md](references/diagram-grammar.md). For renderer or interaction changes or requested browser proof run `node <skill-root>/scripts/verify_codemap_browser.cjs <repo>/docs/codemap/codemap.html` with Chrome, Edge or Chromium. Inspect a screenshot for visual changes.
7. Report drift, written files, coverage gaps, checks and limits. Separate structural and browser proof.

For a drive inventory run `scripts/generate_drive_maps.py --root <workspace-parent>` first. Add `--write` only for an authorized batch and `--refresh-stale` for stale maps.
