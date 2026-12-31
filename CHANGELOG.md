# Changelog

## Unreleased

- **Breaking:** the skill is now `code-map`, and it runs only when someone asks for it.
- `view` writes one offline HTML picture chosen from what the project is: requests, a game frame, Rust threads, packages, public names or a skill pack. Each one follows, breaks and grows.
- `map` prints a one-page map for agents. `trace` follows a route, table, file or game screen in both directions.
- Rust crates of one workspace now resolve imports of each other, so `impact` crosses crates.

- **Breaking:** the skill is now a live impact query only. Saved maps and the HTML view are removed, with no replacement: `status`, `build`, `publish`, `recover`, `validate`, `markdown`, `render`, `lock` and `diff`, `generate_drive_maps.py`, `verify_codemap_browser.cjs`, the HTML template, the examples gallery and `docs/codemap/config.json` support are gone. Existing `docs/codemap/` folders are ignored and can be deleted.
- `impact` takes `--scope`, `--exclude` and `--inventory` directly, replacing the scope settings that lived in `config.json`.
- `--limit` caps only the listed paths. Related tests, entrypoints and flows now cover everything within depth, so a large `--changed` diff no longer loses tests when the path list is truncated.
- The parse cache is invalidated only by files that affect parsing: the analyzer, its shared helpers and `requirements.txt`.
- The landing page is now a plain description of the query with a real sample.
- **Breaking:** `impact` analyzes current source instead of a saved map. It writes nothing in the repository and caches parsed files per user. It prints Markdown by default with depth 1 and 40 paths; use `--format json` for JSON.
- Resolve JavaScript/TypeScript calls through re-export barrels, Go cross-package calls and `main` triggers, and grouped Rust `use` imports. Go package imports no longer include `_test.go` files, and inline Rust modules no longer create file imports.
- Resolve C# namespaces to referenced types and calls through static, same-class, field, property, parameter, and typed-local members.
- Resolve Rust calls through `use`/`mod` bindings, path calls, and `use` re-exports, with correct `self`/`super`/crate-root module rules and `main` triggers.
- Resolve Go same-package calls across files and methods on receivers and typed locals; include `_test.go` files for test callers.
- Resolve JavaScript/TypeScript member calls through `export * as ns from`.
- Analyze about 5x faster on an 838-file TypeScript repository by reusing parsers, source digests, scope sets, and resolutions. Output is unchanged.
- Add syntax-backed dependency evidence, local alias resolution, explicit analysis coverage, and working-tree inventory without Git staging.
