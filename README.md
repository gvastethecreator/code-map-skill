# Maintain Code Map

> A portable [Agent Skills](https://agentskills.io/) workflow that tells an agent what depends on a module and which tests reference it, from current source.

<p align="center">
  <a href="https://github.com/gvastethecreator/code-map-skill/actions/workflows/validate.yml"><img alt="Validation status" src="https://img.shields.io/github/actions/workflow/status/gvastethecreator/code-map-skill/validate.yml?branch=main&label=validate&style=flat-square" /></a>
  <a href="https://agentskills.io/"><img alt="Agent Skills compatible" src="https://img.shields.io/badge/Agent_Skills-compatible-111111?style=flat-square" /></a>
  <a href="https://github.com/gvastethecreator/code-map-skill/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/gvastethecreator/code-map-skill?style=flat-square" /></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/github/license/gvastethecreator/code-map-skill?style=flat-square" /></a>
</p>

[Site](https://gvastethecreator.github.io/code-map-skill/) · [Install](#install) · [Examples](#examples) · [Use it when](#use-it-when) · [Contributing](CONTRIBUTING.md)

An impact query parses the working tree and writes nothing in the repository. A saved map (JSON, Markdown, HTML, and a freshness lock) is optional, for people who want to browse the architecture.

The live site is [gvastethecreator.github.io/code-map-skill](https://gvastethecreator.github.io/code-map-skill/). GitHub Pages serves the `docs/` folder from `main`.

## Examples

Four fictional infrastructures. Each cell opens the live HTML map. GitHub does not run the diagram inside this README.

<table>
  <tr>
    <td align="center" valign="top" width="50%">
      <a href="https://gvastethecreator.github.io/code-map-skill/examples/checkout-api/codemap.html"><img src="docs/examples/checkout-api.png" alt="northstar-checkout layered API map" width="100%" /></a>
      <p><b>Checkout API</b><br>Gateway, domain services, Postgres, and Stripe.</p>
    </td>
    <td align="center" valign="top" width="50%">
      <a href="https://gvastethecreator.github.io/code-map-skill/examples/event-ingest/codemap.html"><img src="docs/examples/event-ingest.png" alt="harbor-ingest event-driven map" width="100%" /></a>
      <p><b>Event ingest</b><br>Publish/subscribe workers, a queue, and side effects.</p>
    </td>
  </tr>
  <tr>
    <td align="center" valign="top" width="50%">
      <a href="https://gvastethecreator.github.io/code-map-skill/examples/desktop-studio/codemap.html"><img src="docs/examples/desktop-studio.png" alt="lumen-studio desktop host map" width="100%" /></a>
      <p><b>Desktop studio</b><br>Electron main, preload bridge, UI, and a sidecar.</p>
    </td>
    <td align="center" valign="top" width="50%">
      <a href="https://gvastethecreator.github.io/code-map-skill/examples/edge-platform/codemap.html"><img src="docs/examples/edge-platform.png" alt="ember-edge worker platform map" width="100%" /></a>
      <p><b>Edge platform</b><br>Worker, Durable Objects, D1/KV/R2, and one unknown hop.</p>
    </td>
  </tr>
</table>

Source JSON lives in [`examples/`](examples/). HTML copies live in [`docs/examples/`](docs/examples/). Rebuild the gallery from the skill repo:

```powershell
python scripts/build_examples.py
node scripts/capture_examples.cjs --output-dir .scratch/screenshots/codemap-gallery
```

Review the captured PNGs, then copy the approved gallery images into `docs/examples/`. Captures use the actual controls and layout.

## Use it when

- You need callers, callees, and impact for a shared module before touching it.
- You changed files and want the tests that reference them.
- You want a browsable HTML map. Saved maps go stale with every edit and can add megabytes to Git, so keep them only where people read them.

Do not use it to invent architecture from folder names. Unproven relationships stay `unknown`. Do not edit product code while generating the map.

## What it provides

- Source spans and resolved targets from syntax parsers, with explicit coverage gaps.
- Tracked and nonignored untracked inventory, without staging source files.
- Transitive impact paths, related tests with reasons, and source-backed call paths.
- A complete JSON graph with a paged HTML hierarchy, global search, and evidence inspection.
- Smooth, interruptible camera movement; keyboard controls and reduced motion support.
- Review diffs before publication and recovery after an interrupted four-file update.

`build` stages by default. Use `publish` after review, or `build --publish` for an authorized unattended batch. Configuration, resolver limits, schema 2, and recovery are described in the [artifact contract](SKILLS/maintain-code-map/references/artifact-contract.md). Older maps need regeneration from source. Static relationships do not prove execution or test coverage.

## Install

```powershell
npx skills add gvastethecreator/code-map-skill --skill maintain-code-map
```

For manual project installation, copy or link `SKILLS/maintain-code-map` to the host's skill directory:

- Codex: `.agents/skills/maintain-code-map` or `~/.agents/skills/maintain-code-map`
- Claude Code: `.claude/skills/maintain-code-map` or `~/.claude/skills/maintain-code-map`
- OpenCode: `.opencode/skills/maintain-code-map` or `~/.config/opencode/skills/maintain-code-map`

After copying the complete folder, verify discovery through the host: `/skills` in Codex, `/maintain-code-map` in Claude Code, or `opencode debug skill` in OpenCode.

## Commands

Set `<skill-root>` to the installed skill directory. Saved artifacts land in the target repository under `docs/codemap/`. Only saved maps need `build` and `publish`.

```powershell
# Query current source; no saved map needed
python <skill-root>/scripts/codemap_tool.py impact --repo . --module src/store.ts
python <skill-root>/scripts/codemap_tool.py impact --repo . --changed
# Check whether a saved map is stale
python <skill-root>/scripts/codemap_tool.py status --repo .
# Initial setup or missing dependencies only
python -m pip install -r <skill-root>/requirements.txt
# Build and publish
python <skill-root>/scripts/codemap_tool.py build --repo .
# Review docs/codemap/.review/ before publication.
python <skill-root>/scripts/codemap_tool.py publish --repo .
# Recover an interrupted publication after its writer exits
python <skill-root>/scripts/codemap_tool.py recover --repo .
```

Drive-wide inventory needs an explicit root. Pass the parent of your checkouts, not a hardcoded drive letter:

```powershell
python <skill-root>/scripts/generate_drive_maps.py --root <workspace-parent>
python <skill-root>/scripts/generate_drive_maps.py --root <workspace-parent> --write
```

Optional Chrome DevTools Protocol smoke after HTML render:

```powershell
node <skill-root>/scripts/verify_codemap_browser.cjs docs/codemap/codemap.html
```

## Package layout

- [SKILL.md](./SKILLS/maintain-code-map/SKILL.md): router, process, and command list.
- [artifact-contract.md](./SKILLS/maintain-code-map/references/artifact-contract.md): JSON, Markdown, HTML, lock, and report contracts.
- [diagram-grammar.md](./SKILLS/maintain-code-map/references/diagram-grammar.md): visual rules for the HTML view.
- [codemap_tool.py](./SKILLS/maintain-code-map/scripts/codemap_tool.py): status, build, validate, publish, recover, impact, and architecture diff.
- [generate_repository_map.py](./SKILLS/maintain-code-map/scripts/generate_repository_map.py): syntax-backed source inventory.
- [generate_drive_maps.py](./SKILLS/maintain-code-map/scripts/generate_drive_maps.py): Git-root inventory and validated batch publish.
- [evals/cases.json](./evals/cases.json): routing and safety cases.
- [examples/](./examples/): sample JSON models and local HTML maps.
- [docs/](./docs/): GitHub Pages site, example HTML copies, and gallery screenshots.

## Verify

Python 3.11+, Git, and the pinned syntax packages in `SKILLS/maintain-code-map/requirements.txt` are required. Node is optional and only needed for the browser smoke script.

```powershell
python scripts/validate_package.py
python -B -m unittest SKILLS/maintain-code-map/scripts/test_codemap_tool.py
```

## License

MIT. See [LICENSE](LICENSE).

