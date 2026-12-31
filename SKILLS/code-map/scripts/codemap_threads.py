"""Rust programs by what runs at once: the threads, what each one runs, and the messages between them."""

from __future__ import annotations

from collections import defaultdict
from pathlib import PurePosixPath
import re
from typing import Any

from codemap_graph import Graph, Ref
from codemap_model import is_test

WINDOWED = {"gpui": "Window", "winit": "Window", "eframe": "Window", "egui": "Window", "tauri": "Window", "iced": "Window", "slint": "Window", "windows": "Main", "druid": "Window"}
LIMIT = 40  # functions followed inside one thread


def words(value: str) -> set[str]:
    return set(re.findall(r"[A-Za-z_]\w*", value))


def threads(graph: Graph) -> dict[str, Any] | None:
    rust = {path: facts for path, facts in graph.facts.items() if "spawns" in facts and not is_test(path) and PurePosixPath(path).stem != "tests" and "examples" not in PurePosixPath(path).parts}
    if not rust:
        return None
    lanes: list[dict[str, Any]] = []
    for path, facts in rust.items():
        for owner, line, start, end, kind, name in facts["spawns"]:
            ref = (path, graph.owner_name(path, owner))
            starts = []
            for call in facts["calls"]:
                if start <= call[5] < end:
                    found = graph.resolve(path, ref[1], call)
                    if found and found[0][0] in rust and found[0] != ref:
                        starts.append((found[0], call[3], found[1]))
            # `thread::spawn(work)` runs `work` without calling it here.
            handed = re.fullmatch(rb"\(\s*(\w+)\s*\)", graph.analysis.parsed[path].raw[start:end])
            if handed and handed.group(1).decode() in graph.names[path]:
                starts.append(((path, handed.group(1).decode()), line, "local"))
            reached = graph.reach(starts, 5, lambda target: target in rust, LIMIT)
            lanes.append({"path": path, "line": line, "span": (start, end), "kind": kind, "name": name or (ref[1].split(".")[0] if ref[1] != "<module>" else PurePosixPath(path).stem), "by": ref[1], "runs": reached})
    names: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for lane in lanes:
        names[lane["name"]].append(lane)
    lanes = [lane for lane in lanes if lane["kind"] != "thread" or lane["runs"] or lane["span"][1] - lane["span"][0] > 40]

    def lane_of(path: str, owner: str, offset: int) -> int:
        """Which thread a line runs on: inside a spawn, or in a function only that spawn reaches in its own file."""
        inside = [i for i, lane in enumerate(lanes) if lane["path"] == path and lane["span"][0] <= offset < lane["span"][1]]
        if inside:
            return min(inside, key=lambda i: lanes[i]["span"][1] - lanes[i]["span"][0])
        return next((i for i, lane in enumerate(lanes) if lane["path"] == path and (path, owner) in lane["runs"]), -1)

    channels: list[dict[str, Any]] = []
    for path, facts in rust.items():
        for owner, line, sender, receiver, carried in facts["channels"]:
            for name, side in ((sender, "Sender"), (receiver, "Receiver")):
                known = facts["ports"].get(name, {}).get(side, "?")
                if not carried and known != "?":
                    carried = known
            channels.append({"path": path, "line": line, "by": graph.owner_name(path, owner), "type": carried, "names": {"Sender": {sender}, "Receiver": {receiver}}, "sends": [], "gets": []})
    single = defaultdict(list)
    for channel in channels:
        if channel["type"]:
            single[channel["type"]].append(channel)

    def owners(path: str, base: str, side: str) -> list[dict[str, Any]]:
        used, ports = words(base), rust[path]["ports"]
        here = [channel for channel in channels if channel["path"] == path and channel["names"][side] & used]
        if here:
            return here[-1:]
        for name in used:
            known = ports.get(name, {}).get(side, "?")
            if known != "?":
                local = [channel for channel in single[known] if channel["path"] == path]
                if len(local or single[known]) == 1:
                    return (local or single[known])[:1]
        return []

    for path, facts in rust.items():
        for owner, line, base, argument, offset in facts["sends"]:
            for channel in owners(path, base, "Sender"):
                name = graph.owner_name(path, owner)
                channel["sends"].append([path, name, line, lane_of(path, name, offset), argument])
        for owner, line, base, offset in facts["receives"]:
            for channel in owners(path, base, "Receiver"):
                name = graph.owner_name(path, owner)
                channel["gets"].append([path, name, line, lane_of(path, name, offset)])

    talks: list[dict[str, Any]] = []
    for channel in channels:
        if not channel["sends"] or not channel["gets"]:
            continue
        kind = re.sub(r"^(?:Box|Arc)<|>$", "", channel["type"]) if channel["type"].startswith(("Box<", "Arc<")) else channel["type"]
        name = kind.rsplit("::", 1)[-1]
        # Two modules may each have their own `Answer`: the one declared or imported here wins.
        seen_from = graph.lookup(channel["path"], name)
        everywhere = [path for path in rust if name in rust[path]["enums"]]
        home = channel["path"] if name in rust[channel["path"]]["enums"] else seen_from[0] if seen_from and name in rust.get(seen_from[0], {}).get("enums", {}) else None
        if not home and len(everywhere) == 1 and not re.search(rb"\btype " + re.escape(name).encode() + rb"\b", graph.analysis.parsed[channel["path"]].raw):
            home = everywhere[0]
        made: dict[str, list[Any]] = defaultdict(list)
        met: dict[str, list[Any]] = defaultdict(list)
        if home:
            for path in {channel["path"], home, *(item[0] for item in channel["sends"])}:
                for owner, line, enum, variant, matched, offset in rust[path]["variants"]:
                    if enum == name and variant in rust[home]["enums"][name]:
                        owner_name = graph.owner_name(path, owner)
                        (met if matched else made)[variant].append([path, owner_name, line, lane_of(path, owner_name, offset)])
        # One list per side of the channel; the most common lane on each side is where the message starts and ends.
        def side(rows: list[Any]) -> int:
            lanes_used = [row[3] for row in rows]
            return max(set(lanes_used), key=lambda lane: (lanes_used.count(lane), lane))
        receiver = side(channel["gets"])
        sender = side([row for row in channel["sends"] if row[3] != receiver] or channel["sends"])
        base = {"type": name or "message", "path": channel["path"], "line": channel["line"], "from": sender, "to": receiver}
        gets = [row for row in channel["gets"] if row[3] == receiver]
        if home and made:
            for variant, rows in made.items():
                there = [row for row in met.get(variant, []) if row[3] == receiver]
                talks.append({**base, "from": side([row for row in rows if row[3] != receiver] or rows), "label": f"{name}::{variant}", "sent": rows, "got": (there or gets)[:1]})
        else:
            rows = [row for row in channel["sends"] if row[3] == sender] or channel["sends"]
            typed = re.search(r"\b[A-Z]\w*[a-z]\w*(?:::[A-Z]\w*)?", rows[0][4])
            shown = name if re.fullmatch(r"\w+", name or "") else typed.group(0).split("::")[0] if typed else re.sub(r"\(.*|\{.*", "", rows[0][4]).strip("(&") or "message"
            talks.append({**base, "label": shown, "sent": [row[:4] for row in rows], "got": gets[:1]})
    for talk in talks:
        up: list[Any] = []
        for path, name, line, _ in talk["sent"]:
            for (source, function), at, _how in graph.callers.get((path, name), []):
                if source != path and source in rust and not any(item[:2] == [source, function] for item in up):
                    up.append([source, function, at])
        talk["callers"] = up[:4]
    boxes = {talk["to"] for talk in talks if talk["to"] >= 0 and talk["from"] != talk["to"]}
    for index, lane in enumerate(lanes):
        lane["waits"] = index in boxes and lane["kind"] == "thread"
    for name, same in names.items():
        for lane in same:
            if not lane.get("waits") and lane["name"] == lane["by"].split(".")[0]:
                lane["name"] = lane["by"]
    counted: dict[str, set[Ref]] = defaultdict(set)
    for lane in lanes:
        counted[lane["name"]].add((lane["path"], lane["by"]))
    for lane in lanes:
        if len(counted[lane["name"]]) > 1:
            pure = PurePosixPath(lane["path"])
            folder = next((part for part in reversed(pure.parts[:-1]) if part != "src"), "")
            lane["name"] = (folder if pure.stem in {"mod", "main", "lib", lane["name"].split(".")[0].lower()} and folder else pure.stem) + " " + lane["name"]
    externals = {node["id"].split(":", 2)[-1] for node in graph.analysis.model["nodes"] if node["id"].startswith("external:rust:")}
    front = next((WINDOWED[name] for name in WINDOWED if name in externals), "Main")
    return {"lanes": lanes, "talks": talks, "front": front, "files": len(rust)}
