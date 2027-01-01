"""One offline HTML file: the picture that fits the project, filled from its description."""

from __future__ import annotations

import base64
from collections import Counter
import json
from pathlib import Path, PurePosixPath
from typing import Any

import codemap_history
from codemap_common import CodemapError
from codemap_live import cache_directory
from codemap_requests import SCREEN

VIEWS = Path(__file__).resolve().parent.parent / "views"
KINDS = {
    "requests": "every request from screen to table", "loop": "one frame of the game", "threads": "what runs at once, and the messages between threads",
    "packages": "the packages in the order they build", "surface": "the public names and what each one pulls in", "skills": "what each skill makes an agent read",
    "night": "what the tests light, and what stays dark", "strata": "what is worked on now, and what has been left to settle", "strings": "files that change together with no import between them", "knots": "files that import each other in a circle, and the imports that untie them",
}


def choose(project: dict[str, Any], wanted: str | None) -> str:
    found = [item["kind"] for item in project["kinds"]]
    if wanted and wanted not in found:
        raise CodemapError(f"no evidence for the {wanted} view here; found: {', '.join(found) or 'nothing it can draw yet'}")
    if not found:
        raise CodemapError("no picture fits this project: no routes, frame loop, Rust threads, group of packages, public entry points or skills were found, and it has too few tests and commits for the others. `map` still works")
    return wanted or found[0]


def data(project: dict[str, Any], kind: str) -> dict[str, Any]:
    if kind == "skills":
        return skills(project)
    paths = [path for path in project["paths"] if path not in project["is_test"]]
    number = {path: index for index, path in enumerate(paths)}
    names = sorted({project["area"][path] for path in paths})
    place = {name: index for index, name in enumerate(names)}
    born = project["history"]["files"]
    now = max((stamp for stamp, *_ in project["history"]["commits"]), default=0)
    result: dict[str, Any] = {
        "kind": kind, "name": project["name"], "head": project["head"][:10], "built": project["built"], "dirty": len(project["dirty"]),
        "areas": names,
        "files": [[path, project["size"][path], place[project["area"][path]], born.get(path, {}).get("born", now), len(set(project["tests"].get(path, [])))] for path in paths],
        "edges": [[number[source], number[target]] for source, target in sorted(project["uses"]) if source in number and target in number],
        "commits": weeks(project["history"]["commits"]),
    }
    result.update(FILL[kind](project, number))
    return result


def weeks(commits: list[tuple[int, int, str, str]]) -> list[list[int]]:
    """Files touched per slice of the project's life; 160 slices at most."""
    if not commits:
        return []
    first, last = commits[0][0], commits[-1][0]
    first, last = min(first, last), max(first, last)
    step = max(3600, (last - first) // 160 + 1)
    volume = Counter((stamp - first) // step for stamp, *_ in commits)
    return [[first + index * step, volume.get(index, 0)] for index in range((last - first) // step + 1)]


def requests(project: dict[str, Any], number: dict[str, int]) -> dict[str, Any]:
    found = project["web"]["requests"]
    tables = sorted({table[0] for item in found for table in item["tables"]})
    order = {name: index for index, name in enumerate(tables)}
    handlers = {item["file"] for item in found}
    clients = {client[0] for item in found for client in item["clients"]}
    graph_loaded = project["loaded"]
    used: dict[str, set[str]] = {}
    for source, target in project["uses"]:
        used.setdefault(source, set()).add(target)

    def side(starts: set[str]) -> set[str]:
        seen, queue = set(starts), list(starts)
        while queue:
            for target in used.get(queue.pop(), ()):
                if target not in seen:
                    seen.add(target)
                    queue.append(target)
        return seen

    screens = {path for path in number if PurePosixPath(path).suffix in SCREEN}
    front, back = side({path for path in screens if path in graph_loaded}), side(handlers)
    # A function handed in as a dependency has no import from its handler, but the request still runs it.
    back |= {service[0] for item in found for service in item["services"]}
    front |= {step[0] for item in found for way in item["screens"] if way[0][0] in front for step in way}
    roles = []
    for path in number:
        if path in handlers:
            roles.append(4)
        elif path in screens:
            roles.append(0 if path in front else 7)
        elif path in clients and path in front:
            roles.append(2)
        elif path in front and path in back:
            roles.append(3)
        elif path in front:
            roles.append(1)
        else:
            roles.append(5 if path in back else 7)
    return {
        "roles": roles, "tables": tables,
        "requests": [[item["verb"], item["path"], number[item["file"]], item["line"],
                      [[[number[path], name, line] for path, name, line, _ in way] for way in sorted(item["screens"], key=lambda way: way[0][0] not in front)[:3]] or [[[number[path], name, line]] for path, name, line in item["clients"][:2] if path in number],
                      [[number[path], name, line, parent, int(how == "name")] for path, name, line, parent, how in item["services"]],
                      [[order[name], int(action == "writes"), at] for name, action, at in item["tables"]]] for item in found],
    }


def loop(project: dict[str, Any], number: dict[str, int]) -> dict[str, Any]:
    game = project["game"]
    screens = game["screens"]
    phases: dict[str, int] = {"": 0}
    place = {name: index for index, name in enumerate(screens)}
    # The functions a frame calls first are its stages. One that holds much of the frame says little, so its own parts stand in for it.
    held = Counter(tuple(step["via"][:depth]) for step in game["steps"] for depth in range(1, len(step["via"]) + 1))

    def stage(via: list[str]) -> str:
        depth = 1
        while depth < len(via) and held[tuple(via[:depth])] > len(game["steps"]) * 0.2:
            depth += 1
        return via[min(depth, len(via)) - 1].rsplit(".", 1)[-1] if via else ""

    return {
        "loop": [number[game["file"]], game["function"], *game["lines"]], "screens": screens,
        "steps": [[number[step["file"]], [[call, line] for call, line, _ in step["calls"][:6]], [place[name] for name in step["screens"]], step["when"], phases.setdefault(stage(step["via"]), len(phases))] for step in game["steps"] if step["file"] in number],
        "moves": [[place[source], place[target], line] for source, target, line, _ in game["moves"]],
        "stages": list(phases),
    }


def threads(project: dict[str, Any], number: dict[str, int]) -> dict[str, Any]:
    found = project["threads"]

    def places(rows: list[Any], limit: int) -> list[list[Any]]:
        return [[number[row[0]], "" if row[1] == "<module>" else row[1], row[2]] for row in rows if row[0] in number][:limit]

    lanes = []
    for lane in found["lanes"]:
        runs = [[path, name, project["graph"].lines((path, name))[0]] for path, name in lane["runs"]]
        lanes.append([lane["name"], 0 if lane["waits"] else 1 if lane["kind"] == "thread" else 2, number[lane["path"]], lane["line"], lane["by"], places(runs, 40)])
    return {"front": found["front"], "lanes": lanes, "talks": [[talk["label"], talk["from"], talk["to"], places(talk["sent"], 4), places(talk["got"], 1), places(talk["callers"], 3), number[talk["path"]], talk["line"]] for talk in found["talks"]]}


def packages(project: dict[str, Any], number: dict[str, int]) -> dict[str, Any]:
    found = project["packages"]
    place = {member["home"]: index for index, member in enumerate(found["members"])}
    return {"packages": [[member["name"], member["layer"]] for member in found["members"]], "owner": [place.get(found["owner"].get(path), -1) for path in number],
            "links": [[place[left], place[right], amount, int((left, right) in found["hidden"])] for left, right, amount in found["links"]]}


def surface(project: dict[str, Any], number: dict[str, int]) -> dict[str, Any]:
    found = project["surface"]
    outside = sorted({name for path, names in found["outside"].items() if path in number for name in names})
    ground = {name: index for index, name in enumerate(outside)}
    door = {name: index for index, name in enumerate(found["doors"])}
    return {"package": found["package"], "doors": found["doors"], "outside": outside,
            "names": [[item["name"], [door[name] for name in dict.fromkeys(item["doors"])], number[item["file"]], item["line"], item["kind"]] for item in found["names"] if item["file"] in number],
            "pulls": [[number[source], number[target]] for source, targets in found["runtime"].items() for target in sorted(targets) if source in number and target in number],
            "rests": [[number[path], ground[name]] for path, names in found["outside"].items() if path in number for name in sorted(names)]}


def night(project: dict[str, Any], number: dict[str, int]) -> dict[str, Any]:
    light, uses = project["lamps"], sorted(project["uses"])
    kept = [pair for pair in uses if pair[0] in number and pair[1] in number]
    return {"tests": [[path, [number[item] for item in aims]] for path, aims in sorted(light["tests"].items())], "own": sorted(number[path] for path in light["own"] if path in number),
            "typed": [index for index, pair in enumerate(kept) if project["uses"][pair]]}


def strata(project: dict[str, Any], number: dict[str, int]) -> dict[str, Any]:
    touches = project["history"]["touches"]
    times = sorted({stamp for path in number for stamp in touches.get(path, ())})
    place = {stamp: index for index, stamp in enumerate(times)}
    return {"times": times, "touches": [sorted({place[stamp] for stamp in touches.get(path, ())}) for path in number]}


def strings(project: dict[str, Any], number: dict[str, int]) -> dict[str, Any]:
    # A file that changes with everything, such as a translation, must not take every string.
    pairs, taken = [], Counter()
    for item in project["couplings"]:
        if item[0] in number and item[1] in number and max(taken[item[0]], taken[item[1]]) < 5 and len(pairs) < 48:
            pairs.append(item)
            taken.update(item[:2])
    ends = {path: number[path] for path in sorted({path for pair in pairs for path in pair[:2]})}
    found = strata(project, ends)
    return {"times": found["times"], "ends": list(ends.values()), "touches": found["touches"], "strings": [[number[left], number[right], count, round(share * 100)] for left, right, count, share in pairs]}


def knots(project: dict[str, Any], number: dict[str, int]) -> dict[str, Any]:
    return {"knots": [{"files": [[number[path], item["level"][path]] for path in item["files"]], "links": [[number[source], number[target]] for source, target in item["links"]], "left": item["left"],
                       "cuts": [[number[source], number[target], line, [number[path] for path in way]] for source, target, line, way in item["cuts"]]} for item in project["knots"]]}


def skills(project: dict[str, Any]) -> dict[str, Any]:
    found = project["skills"]
    paths = found["files"]
    number = {path: index for index, path in enumerate(paths)}
    names = sorted({skill["home"] or "(root)" for skill in found["skills"]})
    place = {name: index for index, name in enumerate(names)}
    home = {path: place[skill["home"] or "(root)"] for skill in found["skills"] for path in (skill["file"], *skill["read"], *skill["run"], *skill["lost"])}
    history = codemap_history.read(project["repo"], set(paths), cache_directory())
    now = max((stamp for stamp, *_ in history["commits"]), default=0)
    return {
        "kind": "skills", "name": project["name"], "head": project["head"][:10], "built": project["built"], "dirty": len(project["dirty"]), "areas": names,
        "files": [[path, found["tokens"][path], home[path], history["files"].get(path, {}).get("born", now), 0] for path in paths],
        "edges": [[number[source], number[target]] for source, targets in found["mentions"].items() for target in targets if source in number and target in number],
        "commits": weeks(history["commits"]),
        "skills": [[skill["name"], number[skill["file"]], skill["always"], skill["body"], [number[path] for path in skill["read"]], [number[path] for path in skill["run"]], [number[path] for path in skill["lost"]], int(skill["manual"])] for skill in found["skills"]],
        "lines": [[number[source], number[target], line] for source, targets in found["mentions"].items() for target, line in targets.items() if source in number and target in number],
    }


FILL = {"requests": requests, "loop": loop, "threads": threads, "packages": packages, "surface": surface, "night": night, "strata": strata, "strings": strings, "knots": knots}


def page(project: dict[str, Any], wanted: str | None) -> tuple[str, str]:
    kind = choose(project, wanted)
    payload = json.dumps(data(project, kind), ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    html = (VIEWS / "shell.html").read_text(encoding="utf-8")
    parts = {
        "{{TITLE}}": project["name"].replace("&", "&amp;").replace("<", "&lt;"),
        "{{FONT}}": base64.b64encode((VIEWS / "archivo.woff2").read_bytes()).decode(),
        "{{ENGINE}}": "\n".join((VIEWS / name).read_text(encoding="utf-8") for name in ("icons.js", "engine.js")),
        "{{VIEW}}": (VIEWS / (kind + ".js")).read_text(encoding="utf-8"),
        "{{DATA}}": payload,
    }
    for key, value in parts.items():
        html = html.replace(key, value)
    return kind, html
