# Artifact contract

## One generation

Publish `codemap.json`, `codemap.md`, `codemap.html`, and `codemap.lock` together. Schema version is 2. Older schemas require source regeneration; there is no legacy adapter. JSON is the source for both views. The lock hashes all three artifacts and records the generation identity. `validate` also re-extracts source evidence, so recomputing hashes cannot validate a fabricated relationship.

A model contains `schema_version`, `generation_id`, `generated_at`, `generated_from_commit`, `scope`, `analysis`, `inventory`, `source_digest`, `coverage`, `nodes`, `edges`, `flows`, `hierarchy`, and `triggers`. `changes` compares the last model with the new one. Stable file paths identify nodes; `external:<language>:<package>` identifies external references. External source is not inspected.

Nodes retain `path`, `type`, `boundary`, `entrypoints`, `tests`, `test_evidence`, `callers`, `callees`, `analysis`, `symbols`, and `evidence`. Types are `module`, `interface`, `service`, `database`, `queue`, and `external`. The analyzer emits `module`, recognized `interface`, and `external`; it does not guess databases or services from filenames. Hierarchy groups describe folders and retain all children. JSON has no 20-node limit. Markdown lists at most 20 nodes and 50 edges, then points to queries and HTML.

Edges use `imports`, `calls`, `reads`, `writes`, `publishes`, `subscribes`, or `registers`, plus `type_only`. The current extractor produces imports, direct calls, manifest/document reads, and handler registrations. It does not infer writes or queue semantics from a library name. Each edge carries up to three evidence locations and `evidence_count`. A source location records `path`, literal `symbol`, `start_line`, `end_line`, `source_digest`, `extractor`, construct `kind`, and `resolved_target` for relationships.

`verified` means a source construct and its target were established within the extractor's capabilities. It does not mean execution was observed. `inventory` means a file was found without a proven definition. Unresolved references are retained separately because a missing target cannot form an honest edge. Fictional gallery models use `example: true` and `illustrative` evidence; they are renderer demonstrations and do not pass repository source validation.

When reviewing an I/O explanation, distinguish the caller that requests an operation, the adapter that performs it, and the destination. Trace the actual read, write or execution site and its enabling conditions; an upstream call or configured provider alone does not prove them. Keep unsupported relationships in the coverage gaps rather than adding manual edges to the generated model. This review criterion is informed by [Archify's repository authoring guidance](https://github.com/tt-a1i/archify/blob/d6059331abbddb49bca380ff46dca8ce33158b04/archify/references/repository-authoring.md); its renderer and committed-only evidence model are not required here.

## Analysis capabilities

- JavaScript and TypeScript: syntax imports, re-exports, literal `require` and dynamic `import`, direct calls through known imports and local definitions, and route-shaped registrations with literal paths and named handlers. Type-only imports do not become calls. Shadowed bindings are omitted with a reason. Local named/default exports resolve direct declarations and export aliases. Calls through barrels follow `export {x} from`, `export * from`, `export * as ns from`, and import-then-export chains to the defining file. A name exported by more than one star export stays unresolved, matching JavaScript's own ambiguity rule. Anonymous default functions, object methods, computed dispatch, and runtime bindings can remain unresolved.
- Python: AST imports, top-level definitions, direct calls through known bindings, route-shaped decorators, and direct calls under the `__main__` guard. Dynamic import loaders, descriptors, monkey patches, nested binding analysis, and arbitrary framework wiring are outside this static model.
- Go: syntax imports and local packages through `go.mod`; `_test.go` files are included only for test callers. Calls resolve for `pkg.Func()` through an import alias, for plain calls to any file of the same package, and for methods (`Type.method`) on receivers and on locals typed by declaration or composite literal. A local that shadows an import is a gap. `func main()` in package `main` is a trigger. Values returned by functions, interfaces, and embedded or promoted methods stay untyped and are not claimed.
- Rust: file `mod` declarations and `use` paths with `crate`, `self`, `super`, grouped `{...}`, aliases, and globs. Module paths follow file rules (`foo.rs` owns `foo/`, crate roots are `lib.rs`/`main.rs` under the nearest `Cargo.toml`, and inline `mod x {}` blocks rewrite `super`). Calls resolve through `use` and `mod` bindings and path calls (`module::f()`, `Type::f()`), following `use` re-exports. Enum variant construction is not a call. `fn main` in `main.rs` or `bin/` is a trigger. Method calls on values, trait dispatch, macros, and items produced by macros or `cfg` are not resolved.
- C#: namespaces (block and file-scoped), `using` and `global using`, and declared types build a namespace-to-type index. A using never creates an edge; a referenced type visible through the file's own, parent, or used namespaces does (`type_only`). Unknown namespaces become `external:csharp:<root>`. Calls resolve to `Type.Method` for static calls, same-class calls, and members of fields, properties, parameters, and locals with a declared type or `var x = new T()`. Conflicting variable types, inherited members, alias and static usings, extension methods, and interface dispatch stay unresolved. Project references use parsed XML.
- Package manifests: local entry references. Workspace package names resolve supported string entries/exports. Conditional exports remain unresolved. TypeScript uses the nearest available `tsconfig.json` or `jsconfig.json`, local `extends`, `baseUrl`, and `paths`; package-based config inheritance and framework-specific aliases are not assumed.
- `SKILL.md`: explicit Markdown links to another `SKILL.md` are document reads. Plain name mentions prove nothing. Other documentation supplies inventory only when the scope contains no source files.
- Other source languages, malformed syntax, and files above 2 MB remain in coverage with their status. Missing parser packages stop analysis with installation guidance. No source is executed and no remote dependency is downloaded by analysis.

Coverage includes file statuses, discovered/included/analyzed/configuration counts, exclusions with reasons, omitted untracked files, unresolved references, and recognized/represented flow counts. Discovery counts and exclusions cover the configured scope plus resolver configuration from its ancestors; the policy defines paths outside scope without enumerating their files. `complete` means no gaps were reported within these declared capabilities. It is not an exhaustive program or runtime analysis. A partial map can still be published and queried with its limits visible.

## Inventory and freshness

The default `working-tree` policy includes tracked and nonignored untracked paths without changing Git's index. `tracked` records omitted untracked paths. Ignored files are outside discovery. Source bytes, missing-file states, policy/configuration, schema, and analyzer code/dependency signature determine freshness. Staging the same source bytes does not make the map stale. Commit and dirty-state changes are reported separately. Renames are exact-content matches, not filename guesses.

Default exclusions cover dependencies, generated output, caches, editor metadata, `.scratch`, and `docs/codemap`. Config is read separately and hashed. Scope ancestors needed for supported TypeScript/package resolution are included as configuration. Paths must stay inside the repository. Source changes during analysis or before publication reject the candidate.

Persist optional configuration at `docs/codemap/config.json`:

```json
{
  "scope": ["src", "tests"],
  "exclude": ["src/generated"],
  "inventory": "working-tree",
  "boundaries": {"src/api": "API", "src/domain": "Domain"},
  "flows": []
}
```

Paths are literal repository-relative prefixes, not globs. Repeated CLI scope/exclude values override the configured lists; built-in exclusions remain active. Boundary labels are reviewed annotations, not source-inferred roles. A flow annotation contains `id`, `trigger`, `trigger_path`, `steps`, and optional `note`. Copy the trigger and steps from a generated candidate. A later source mismatch records a gap and leaves the annotation on disk for review.

## Flows, impact, and differences

A flow is a bounded static call path from a recognized trigger. It includes trigger evidence and call hops, up to eight hops and five published flows. Exploration considers at most 200 candidates. `complete: false` marks a depth or cycle limit. A route-shaped registration describes syntax, not proof of an HTTP server. Imports do not become call flows. Test relationships identify source references from tests, never passing tests or coverage percentages.

`impact --module <id-or-path>` accepts a file or folder. `--changed` uses current Git changes and policy-selected untracked files. The query analyzes current source and never reads or writes `docs/codemap/` artifacts; it honors `config.json` when present. Parsed files are cached per user (`%LOCALAPPDATA%/maintain-code-map` or `$XDG_CACHE_HOME/maintain-code-map`) by content digest and analyzer signature, and unused caches expire after 30 days. Choose `--direction callers|callees|both`, `--depth 0..20`, and `--limit 1..1000`. Each reached module has a path and evidence for every hop. Results include relevant tests, entrypoints, flows, missing queries, and truncation.

`diff --before <json> --after <json>` compares identities and relationship types, ignoring timestamps and source metadata. It lists added/removed nodes and edges, boundary changes, and newly formed strongly connected groups. The command and `.review/architecture.json` retain full change evidence; the model's `changes` field keeps node/edge identities without duplicating their full records. The HTML reuses current graph evidence for additions; removals retain evidence that is no longer in that graph. Consult the before/after models or review for full records. Cycles mean static graph cycles, not runtime deadlocks. File renames appear as removed/added identities; status separately reports exact-content rename candidates.

An optional diff output cannot use a generation artifact name or replace `config.json`; save it as a separate review file.

## Publication and recovery

`build` stages and validates; publication is opt-in through `publish` or `build --publish`. `.review/` holds the semantic comparison and four no-index diffs before replacements begin. `.staging/` accepts only the four known artifact names. Keep `.staging/`, `.review/`, `.publication/`, and `.publisher.lock` out of version control; retain `config.json` when it carries project intent.

One OS file lock serializes writers. `.publication/journal.json` records previous-file presence, rollback copies, and publication phase before the first replacement. Its folder cannot be a symlink or junction. An ordinary failure restores previous bytes. An interrupted process leaves a journal and readers reject the incomplete generation. `recover` acquires the same lock, restores the previous generation, or completes cleanup after a committed publication. It refuses an active writer, unexpected scratch contents, unknown journal phases and nonboolean file-presence flags. Invalid journals preserve the artifacts. Preserve a journal whose recovery reports an error.

Atomic writes create a new temporary file exclusively. A pre-existing `.tmp` file stops the write and remains available for inspection.

This protocol provides recoverable multi-file publication and detects mixed generations. It does not claim a filesystem-wide atomic snapshot or power-loss durability. A browser already displaying a file has its loaded snapshot; refresh after recovery or publication. Do not hand-edit one published file. Debug `markdown`, `render`, and `lock` commands target staged models; `lock --json <model> --output <directory>/codemap.lock` regenerates all four views before validation.

## Verification and reporting

Run structural validation after generation. It checks hashes, shared model identity, derived Markdown, embedded HTML data, local-only resources, current inventory, and re-extracted evidence. Browser checks are required for renderer/interaction changes and when requested; ordinary map-data updates need no repeated browser run. Use one desktop viewport unless responsive changes require more.

Report source gaps even when validation succeeds. Include pre-generation drift, written paths, static checks, browser checks where run, and exact blockers. Never equate a valid lock with runtime correctness or an inspected screenshot with all interaction coverage.
