---
name: code-map
description: "Map a codebase when asked: an animated, explorable HTML picture chosen by what the project is (web app, game, Rust or desktop program, monorepo, library, skill pack), and a one-page code map for agents, both read from current source. Use for a code map, an architecture view, seeing how a repo fits together, following a request, a frame or a message between threads, what breaks if a file changes, what no test covers, which files change together, import cycles, or which code nobody touches. Not a standing step of other work, not geographic maps, not hand-drawn diagrams."
license: MIT
---

# Code Map

Every run reads the current source, so there is nothing to keep up to date. Run it when the person asks. Do not add it to a project's rules or routines, and write nothing in the repository unless the person names a path there.

Needs Python 3.11+ and Git. If parsers are missing, install `requirements.txt` with the same interpreter. The first run on a big repository takes up to a minute, later ones a few seconds.

```
python <skill>/scripts/codemap_tool.py view   --repo <repo> [--out page.html]
python <skill>/scripts/codemap_tool.py map    --repo <repo> [--out map.md]
python <skill>/scripts/codemap_tool.py trace  --repo <repo> "POST /api/jobs/:id/retry" jobs src/db/jobs.ts
python <skill>/scripts/codemap_tool.py impact --repo <repo> --module <path>
```

## A picture for a person

`view` writes one offline HTML file and says which picture it chose and why. Deliver that file as it is: do not write another page or edit its layout. Every picture answers three questions: Follow (one thing from start to end), Break (what a file reaches) and Grow (the code over time).

| `--kind` | Follows | Found by |
| --- | --- | --- |
| `requests` | a request from screen to table | server routes in JavaScript or TypeScript |
| `loop` | one frame of a game, screen by screen | a frame loop that calls other files |
| `threads` | a message from the thread that sends it to the one that answers | Rust threads, tasks and channels |
| `packages` | the build, package by package | three or more packages that import each other |
| `surface` | a public name down to everything it pulls in | package exports, `lib.rs` or a Python package |
| `skills` | what a skill makes an agent read, in tokens | `SKILL.md` files and the files they name |

Four more answer a question about any project:

| `--kind` | Answers | Needs |
| --- | --- | --- |
| `night` | what do the tests reach, and what stays dark? | three files with tests |
| `strata` | what is worked on now, and what has nobody touched? | 15 commits over more than two days |
| `strings` | what changes together although no import says so? | three such pairs |
| `knots` | which files import each other in a circle, and which imports untie them? | one circle |

`view` draws what the project is and lists the other pictures it has evidence for. Pass `--kind` when the person's question is one of those; without a question, tell them which others exist. When none fits, `view` says so. Say that too, and offer `map` instead of drawing a generic diagram.

## A page for an agent

- `map` prints where the project starts, its areas, the heavy files with line ranges inside them, each group of requests with its handler, client and tables or what a game runs on each screen, and files that change together with no import between them. It holds what can be measured, not the project's rules: when someone wants a file for their agents, add the few rules and traps its docs state, and keep the commit line.
- `trace` works in both directions. A route goes down to its tables. A table or a file goes back up to the requests, screens and workers that reach it. A game screen gives its frame in order. Name everything you need in one call.
- `impact` lists what depends on a file and which tests reference it. `--changed` takes the files in the diff.

Open the lines these name before you answer. For one known symbol or a small repository, searching is faster.

## Certainty

Links come from source text. `(by name)` means the only function with that name, not a proven call. Functions passed in at runtime, registries and dynamic imports can be missing, so every list is a floor: when the answer has to be complete, also search the names it gives, and never call code dead because a list is empty. Requests and frames cover JavaScript and TypeScript; threads cover Rust, and a channel whose two ends cannot be matched is left out; tokens are bytes divided by four; imports, dependents and tests also cover Python, Go, Rust and C#.

`night` follows imports: a lit file can be loaded by a test, which is not the same as being checked, and tests that work through a browser, a command or HTTP light nothing. `knots` leaves out lazy imports and Rust `mod` lines; its cuts are a small set that works, not proof of the smallest. `strings` shows the 48 strongest pairs. `strata` ignores a commit that touches more than half of the files.
