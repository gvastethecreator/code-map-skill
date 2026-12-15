---
name: maintain-code-map
description: "Find what depends on a module and which tests cover it, from current source. Use before changing, moving or deleting a shared module, export or type; to pick the tests affected by a diff; or when the user asks for a code map. Not for geographic maps or conceptual diagrams."
license: MIT
---

# Maintain Code Map

Use Python 3.11+ and Git. Install `requirements.txt` with the same interpreter only when parsers are missing.

## Query impact

Before changing a shared module, list its dependents:

```
python <skill-root>/scripts/codemap_tool.py impact --repo <repo> --module <path>
```

After the edit, list the tests that reference the changed files:

```
python <skill-root>/scripts/codemap_tool.py impact --repo <repo> --changed
```

The query parses current source, so it needs no saved map and never goes stale. It writes nothing in the repository. The first run takes seconds to half a minute; later runs reparse only changed files from a per-user cache.

- It beats text search where importers do not name the file: barrel re-exports, aliases, C# namespaces, Rust and Go packages. For one literal string or a file with few users, use `rg`.
- Defaults: direct callers, 40 paths. Repeat `--module` for several files. Widen with `--depth 2`, `--direction callees|both` or `--limit` only when the direct answer leaves a question open. If the output says `Truncated: True`, narrow the module or raise the limit before claiming the list is complete.
- Dependents are static evidence. An empty list does not prove code is dead: check dynamic imports, string registries and configuration before deleting. A related test is a reference, not coverage or a pass.

## Publish a saved map

Only when the user asks for saved map files or the HTML view. They go stale with every edit and add megabytes to Git. Never create, refresh or commit them as part of other work.

Read [artifact-contract.md](references/artifact-contract.md) first. Reuse the command prefix above with the appropriate subcommand and `--repo`.

1. Check repository instructions, Git state and architecture docs. Preserve unrelated work. Write only under `docs/codemap/`. Never stage source to make it discoverable.
2. Reuse build's `stale_before`. Run `status` alone for freshness. Commit or dirty-state metadata alone do not require a rebuild. For interrupted publication run `recover` after the writer exits.
3. Run `build` to stage and validate JSON, Markdown, HTML and lock together. Default inventory includes nonignored untracked files. Use `--inventory tracked` only for that scope and report omissions. Repeat `--scope` or `--exclude` as needed.
4. Review `.review/architecture.json`, all four diffs, gaps, triggers and representative source locations. Use no-index diffs for new files. For architecture comparisons use `diff --before <json> --after <json>`. Put reviewed annotations in `config.json` and rebuild. Never invent edges.
5. Run `publish` for journaled replacement with revalidation and recovery. Reserve `build --publish` for authorized unattended batches. Keep source review. Use `validate --dir <directory>` for a separate validation request.
6. For renderer changes read [diagram-grammar.md](references/diagram-grammar.md). For renderer or interaction changes or requested browser proof run `node <skill-root>/scripts/verify_codemap_browser.cjs <repo>/docs/codemap/codemap.html` with Chrome, Edge or Chromium. Inspect a screenshot for visual changes.
7. Report drift, written files, coverage gaps, checks and limits. Separate structural and browser proof.

For a drive inventory run `scripts/generate_drive_maps.py --root <workspace-parent>` first. Add `--write` only for an authorized batch and `--refresh-stale` for stale maps.
