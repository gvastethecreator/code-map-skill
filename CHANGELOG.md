# Changelog

## Unreleased

- Resolve JavaScript/TypeScript calls through re-export barrels, Go cross-package calls and `main` triggers, and grouped Rust `use` imports. Go package imports no longer include `_test.go` files, and inline Rust modules no longer create file imports.
- Resolve C# namespaces to referenced types and calls through static, same-class, field, property, parameter, and typed-local members.
- Resolve Rust calls through `use`/`mod` bindings, path calls, and `use` re-exports, with correct `self`/`super`/crate-root module rules and `main` triggers.
- Resolve Go same-package calls across files and methods on receivers and typed locals; include `_test.go` files for test callers.
- Resolve JavaScript/TypeScript member calls through `export * as ns from`.
- Build maps about 5x faster on an 838-file TypeScript repository by reusing parsers, source digests, scope sets, and resolutions. Output is unchanged.

- Animate level entry and exit with opposing scale/fade transitions, including native history navigation, immediate interaction cancellation, and reduced-motion support.

- Fix native double-click group navigation and add explicit group browsing, Back/Forward with view restoration, spatial keyboard focus, and search return.
- Share map navigation with native browser history so toolbar and mouse Back/Forward restore the same views.
- Add syntax-backed dependency evidence, local alias resolution, explicit analysis coverage, and working-tree inventory without Git staging.
- Add transitive impact explanations, related test evidence, static call paths, and architecture comparisons.
- Keep complete graph identities with paged hierarchy, global search, evidence and coverage inspectors, and interruptible motion in the offline HTML.
- Stage and review all four artifacts before recoverable publication, with schema and analyzer freshness checks.
