# Maintain Code Map

> A portable [Agent Skills](https://agentskills.io/) workflow that tells an agent what depends on a module and which tests reference it, from current source.

<p align="center">
  <a href="https://github.com/gvastethecreator/code-map-skill/actions/workflows/validate.yml"><img alt="Validation status" src="https://img.shields.io/github/actions/workflow/status/gvastethecreator/code-map-skill/validate.yml?branch=main&label=validate&style=flat-square" /></a>
  <a href="https://agentskills.io/"><img alt="Agent Skills compatible" src="https://img.shields.io/badge/Agent_Skills-compatible-111111?style=flat-square" /></a>
  <a href="https://github.com/gvastethecreator/code-map-skill/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/gvastethecreator/code-map-skill?style=flat-square" /></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/github/license/gvastethecreator/code-map-skill?style=flat-square" /></a>
</p>

[Site](https://gvastethecreator.github.io/code-map-skill/) · [Install](#install) · [Use it when](#use-it-when) · [Limits](#limits) · [Contributing](CONTRIBUTING.md)

One query, no saved files. It parses the working tree, prints the answer, and writes nothing in your repository.

```text
$ python <skill-root>/scripts/codemap_tool.py impact --repo . --module src/store.ts

# Possible static impact

Roots: src/store.ts

- `src/store.ts` <- `src/api/checkout.ts` (calls, src/api/checkout.ts:2)
- `src/store.ts` <- `src/index.ts` (imports, src/index.ts:1)
- `src/store.ts` <- `src/ui/CartButton.ts` (calls, src/ui/CartButton.ts:2)
- `src/store.ts` <- `src/ui/Summary.ts` (imports, src/ui/Summary.ts:1)
- `src/store.ts` <- `tests/store.test.ts` (imports, tests/store.test.ts:1)

## Related tests

- `tests/checkout.test.ts`
- `tests/store.test.ts`

Coverage: complete, 7 of 7 files analyzed. Truncated: False.
```

`src/api/checkout.ts` imports from the barrel `src/index.ts`, yet the query still traces its call to `src/store.ts`. Every line carries the file and line that prove it.

## Use it when

- You are about to change, move or delete a shared module, export or type and need its callers.
- You changed files and want the tests that reference them.

It beats text search where importers do not name the file: barrel re-exports, aliases, C# namespaces, Rust and Go packages. For one literal string, use `rg`.

## Install

```powershell
npx skills add gvastethecreator/code-map-skill --skill maintain-code-map
```

For manual project installation, copy or link `SKILLS/maintain-code-map` to the host's skill directory:

- Codex: `.agents/skills/maintain-code-map` or `~/.agents/skills/maintain-code-map`
- Claude Code: `.claude/skills/maintain-code-map` or `~/.claude/skills/maintain-code-map`
- OpenCode: `.opencode/skills/maintain-code-map` or `~/.config/opencode/skills/maintain-code-map`

After copying the complete folder, verify discovery through the host: `/skills` in Codex, `/maintain-code-map` in Claude Code, or `opencode debug skill` in OpenCode. Python 3.11+ and Git are required. Install the pinned parsers once with `python -m pip install -r <skill-root>/requirements.txt`.

## Commands

Set `<skill-root>` to the installed skill directory.

```powershell
# Dependents of one or more files or folders
python <skill-root>/scripts/codemap_tool.py impact --repo . --module src/store.ts
# Tests that reference the files in the current diff
python <skill-root>/scripts/codemap_tool.py impact --repo . --changed
```

| Option | Default | Effect |
| --- | --- | --- |
| `--module <path>` | | File or folder to query. Repeat for several. |
| `--changed` | off | Add every file in the current Git diff, including untracked files. |
| `--depth 0-20` | 1 | How many hops to follow. |
| `--direction callers\|callees\|both` | callers | Who depends on it, what it depends on, or both. |
| `--limit 1-1000` | 40 | Maximum listed paths. Related tests, entrypoints and flows still cover everything within depth. |
| `--format markdown\|json` | markdown | JSON adds hop evidence, entrypoints, flows and coverage details. |
| `--scope`, `--exclude <path>` | repository | Literal repository-relative path prefixes. Repeatable. |
| `--inventory tracked\|working-tree` | working-tree | `tracked` skips untracked files and lists them as omitted. |

The first run on a large repository takes seconds to half a minute. Parsed files are cached per user by content digest (`%LOCALAPPDATA%/maintain-code-map` or `$XDG_CACHE_HOME/maintain-code-map`) and expire after 30 days.

## Limits

Results are static evidence. An empty list does not prove code is dead: dynamic imports, string registries and configuration are invisible to it. A related test is a reference, not coverage or a pass. `Coverage: partial` means some file or reference was not resolved. Object methods, computed dispatch, trait and interface dispatch, macros and runtime bindings stay unresolved rather than guessed. The full per-language list is in [SKILL.md](SKILLS/maintain-code-map/SKILL.md).

## Package layout

- [SKILL.md](SKILLS/maintain-code-map/SKILL.md): the router, options and resolver limits.
- [codemap_tool.py](SKILLS/maintain-code-map/scripts/codemap_tool.py): the `impact` command.
- [codemap_analysis.py](SKILLS/maintain-code-map/scripts/codemap_analysis.py): syntax parsing and import, call and test resolution.
- [codemap_live.py](SKILLS/maintain-code-map/scripts/codemap_live.py): inventory scan and the per-user parse cache.
- [evals/cases.json](evals/cases.json): routing and safety cases.
- [docs/](docs/): the GitHub Pages landing page.

## Verify

```powershell
python scripts/validate_package.py
python -B -m unittest SKILLS/maintain-code-map/scripts/test_codemap_tool.py
```

## License

MIT. See [LICENSE](LICENSE).
