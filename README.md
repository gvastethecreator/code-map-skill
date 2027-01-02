# Code Map

> An [Agent Skills](https://agentskills.io/) package that turns a repository into an animated picture you can explore, and a one-page map an agent can use. Both come from current source, when you ask.

[See it on real projects](https://code-map.gvaste.dev/) or [read it in Spanish](https://code-map.gvaste.dev/es/).

<p align="center">
  <a href="https://github.com/gvastethecreator/code-map-skill/actions/workflows/validate.yml"><img alt="Validation status" src="https://img.shields.io/github/actions/workflow/status/gvastethecreator/code-map-skill/validate.yml?branch=main&label=validate&style=flat-square" /></a>
  <a href="https://agentskills.io/"><img alt="Agent Skills compatible" src="https://img.shields.io/badge/Agent_Skills-compatible-111111?style=flat-square" /></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/github/license/gvastethecreator/code-map-skill?style=flat-square" /></a>
</p>

![A library as a city at night: towers are files in the colour of their area, lit windows are the tests that can load them, and the named dark towers are the ones no test was found to load](assets/night.png)

<p align="center">
  <img src="assets/knots.png" width="49%" alt="Three Rust files that import each other in a circle, drawn as a knotted rope, with scissors over an import to cut" />
  <img src="assets/strata.png" width="49%" alt="The files of a skill pack as stones in layers of ground, the last ones touched on top" />
  <img src="assets/library.png" width="49%" alt="A library: its public names as bars over a violet sea, and under one of them the forty files it pulls in" />
  <img src="assets/skill-pack.png" width="49%" alt="A skill pack to scale in tokens: metal for what is always read, paper for what is read on demand, green contacts for what only runs" />
  <img src="assets/rust.png" width="49%" alt="A Rust program: the main thread as a row of files, the other threads hanging under it, and the one being followed lit up" />
  <img src="assets/packages.png" width="49%" alt="A workspace: every package as a sphere full of its files, joined in the order they build" />
</p>

## The picture depends on the project

`view` reads the repository, picks the picture that fits and writes one HTML file that works offline.

| Project | You see |
| --- | --- |
| Web app | Every request, from the screen that starts it to the table it writes |
| Game | One frame as a ring of calls in order, for each screen |
| Rust or desktop program | The threads under the main one, and the messages that fall and come back |
| Monorepo | Every package as a disc of its files, in the order they build |
| Library | Public names above the waterline, the code each one pulls in below it |
| Skill pack | What each skill makes an agent read, to scale in tokens |

Four more answer a question about any project. Ask for one with `--kind`:

| `--kind` | You see |
| --- | --- |
| `night` | The files as a city, lit by the tests that can load them. What stays dark, no test was found to load |
| `strata` | The files as layers of stone. What was touched last lies on top, what nobody touches sinks |
| `strings` | Pairs of files that change together with no import between them, plucked at every shared commit |
| `knots` | Files that import each other in a circle, as a rope. Cut the marked imports and it falls into a line |

Every picture answers three questions: **Follow** one thing from start to end, **Break** a file and watch what it reaches, **Grow** the project from its first commit. Colours tell the parts of the project apart and icons say what each thing is. Search, click, zoom or use the arrow keys.

## Install

```powershell
npx skills add gvastethecreator/code-map-skill --skill code-map
```

Or copy `SKILLS/code-map` to the skill folder of your agent. It needs Python 3.11+ and Git. Install the pinned parsers once with `python -m pip install -r <skill>/requirements.txt`.

Then ask for it: *"Make a code map of this repo."*

## Commands

```powershell
# One offline HTML file. --kind picks another picture the project has evidence for
python <skill>/scripts/codemap_tool.py view --repo . --out map.html
# The page for an agent: where it starts, areas, heavy files, requests or screens
python <skill>/scripts/codemap_tool.py map --repo .
# From a route to its tables, or from a table or file back to what reaches it
python <skill>/scripts/codemap_tool.py trace --repo . "POST /api/jobs/:id/retry"
# What depends on a file, and which tests reference it
python <skill>/scripts/codemap_tool.py impact --repo . --module src/store.ts
python <skill>/scripts/codemap_tool.py impact --repo . --changed
```

Nothing is written in the repository unless you give a path inside it. The first run on a large repository takes up to a minute. Later runs read a per-user cache.

## Limits

Links come from source text, not from running the program. Dynamic imports, registries and functions passed in at runtime can be missing, so an empty list never proves that code is dead.

Requests and frames are read from JavaScript and TypeScript, threads from Rust. Imports, dependents and tests also cover Python, Go and C#. A lit tower means that a test can load the file, not that it checks it. A project without evidence for any picture gets a message that says so, not a generic diagram.

## Work on it

```powershell
python scripts/validate_package.py
python -B -m unittest SKILLS/code-map/scripts/test_codemap_tool.py
```

[SKILL.md](SKILLS/code-map/SKILL.md) is what an agent reads. Each picture has its reader in `scripts/codemap_<kind>.py` and its drawing in `views/<kind>.js`, on top of the shared `views/engine.js`. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT. See [LICENSE](LICENSE). The page font is [Archivo](SKILLS/code-map/views/archivo-LICENSE.txt), under the SIL Open Font License. The icons are from [Phosphor](SKILLS/code-map/views/phosphor-LICENSE.txt), under the MIT License.
