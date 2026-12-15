---
name: maintain-code-map
description: "Find what depends on a module and which tests reference it, from current source. Use before changing, moving or deleting a shared module, export or type; or to pick the tests affected by a diff. Not for geographic maps, conceptual diagrams or saved architecture maps."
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

The query parses current source, so it never goes stale. It writes nothing in the repository. The first run takes seconds to half a minute; later runs reparse only changed files from a per-user cache. There is no saved map or HTML view; a request for one is out of scope. Answer it with the dependents and tests of the module the user cares about.

- It beats text search where importers do not name the file: barrel re-exports, aliases, C# namespaces, Rust and Go packages. For one literal string or a file with few users, use `rg`.
- Defaults: direct callers, 40 paths, Markdown. Repeat `--module` for several files or folders. Widen with `--depth 0-20`, `--direction callees|both` or `--limit 1-1000` only when the direct answer leaves a question open. `--format json` adds hop evidence, entrypoints, flows and coverage.
- `--limit` caps listed paths only. Tests, entrypoints and flows cover everything within depth. If the output says `Truncated: True`, narrow the module or raise the limit before claiming the path list is complete.
- Narrow the inventory with repeated `--scope <path>` and `--exclude <path>` (literal repository-relative prefixes, not globs), or `--inventory tracked` to skip untracked files; they are listed as omitted. Dependencies, build output, caches, `.scratch` and `docs/codemap` are always excluded.

## Limits

Dependents are static evidence. An empty list does not prove code is dead: check dynamic imports, string registries and configuration before deleting. A related test is a reference, not coverage or a pass. `Coverage: partial` means some file or reference was not resolved. The output gives counts, not names.

- JavaScript and TypeScript: imports, re-exports (`export {x} from`, `export * from`, `export * as ns from`), literal `require` and dynamic `import`, direct calls through known imports, `tsconfig`/`jsconfig` `extends`, `baseUrl` and `paths`, workspace package entries. Object methods, computed dispatch and runtime bindings stay unresolved.
- Python: imports, top-level definitions, direct calls through known bindings. Dynamic loaders and monkey patches are outside the model.
- Go: `go.mod` packages, calls through import aliases, same-package calls across files, methods on typed receivers and locals. `_test.go` files count only as test callers.
- Rust: `mod` and `use` paths with `crate`, `self`, `super`, groups, aliases and re-exports; calls through those bindings. Trait dispatch, method calls on values and macros stay unresolved.
- C#: namespaces, declared types and calls on typed fields, parameters and locals. Inherited members, extension methods and interface dispatch stay unresolved. Unknown namespaces become `external:` nodes.
- `SKILL.md` links to another `SKILL.md`, and `package.json` entries, count as reads. Other languages, malformed syntax and files over 2 MB stay in coverage with their status. No source is executed.
