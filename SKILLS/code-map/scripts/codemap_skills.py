"""Skill packs: what every skill puts in an agent's context, when, and which files nobody points to."""

from __future__ import annotations

from collections import defaultdict
from pathlib import PurePosixPath
import posixpath
import re
from typing import Any

from codemap_live import Analysis
from codemap_model import is_test

READ = {".md", ".txt", ".json", ".yaml", ".yml", ".csv", ".toml"}
RUN = {".py", ".js", ".mjs", ".cjs", ".ts", ".sh", ".ps1", ".rb", ".go", ".rs"}
LINK = re.compile(r"\]\(\s*<?([^\s)>#]+)|`([^`\n]*[\w-]\.[A-Za-z]\w{0,5}[^`\n]*)`|(?<![\w/`(])((?:[\w.<>-]+/)+[\w.-]+\.[a-z]\w{0,4})\b")
SHOWN = 30  # files a folder can hold before only its named ones count


def tokens(value: str) -> int:
    return round(len(value.encode("utf-8")) / 4)


def skills(analysis: Analysis) -> dict[str, Any] | None:
    heads = [path for path in analysis.parsed if PurePosixPath(path).name == "SKILL.md" and not any(part.startswith(".") and part not in {".", ".."} for part in PurePosixPath(path).parts) and not is_test(path) and "archives" not in PurePosixPath(path).parts]
    if not heads:
        return None
    everything = [*analysis.parsed, *(item["path"] for item in analysis.scanned.excluded if item["reason"] == "not-source")]
    homes = {posixpath.dirname(path): path for path in heads}
    order = sorted(homes, key=len, reverse=True)
    inside: dict[str, list[str]] = defaultdict(list)
    for path in everything:
        suffix = PurePosixPath(path).suffix.lower()
        if suffix in READ | RUN and not is_test(path):
            home = next((item for item in order if item and path.startswith(item + "/")), None if "" not in homes else "")
            if home is not None:
                inside[home].append(path)
    text: dict[str, str] = {}

    def read(path: str) -> str:
        if path not in text:
            try:
                text[path] = (analysis.repo / path).read_text(encoding="utf-8", errors="replace")[:400_000]
            except OSError:
                text[path] = ""
        return text[path]

    named: dict[str, str] = {}
    result = []
    for home, head in homes.items():
        raw = read(head)
        front = re.match(r"\ufeff?---\r?\n(.*?)\r?\n---\r?\n?", raw, re.S)
        meta = front.group(1) if front else ""
        name = re.search(r"(?m)^name:\s*[\"']?([^\"'\n]+)", meta)
        about = re.search(r"(?ms)^description:\s*(.*?)(?=^\w[\w-]*:|\Z)", meta)
        label = name.group(1).strip() if name else PurePosixPath(home).name or analysis.repo.name
        result.append({"name": label, "home": home, "file": head, "always": tokens(label + (about.group(1).strip() if about else "")), "body": tokens(raw[front.end():] if front else raw),
                       "manual": bool(re.search(r"(?m)^disable-model-invocation:\s*true", meta))})
        named.setdefault(label, head)
    mentions: dict[str, dict[str, int]] = defaultdict(dict)  # file -> file it names, line
    for skill in result:
        home, members = skill["home"], set(inside[skill["home"]])
        by_name: dict[str, list[str]] = defaultdict(list)
        for path in members:
            by_name[PurePosixPath(path).name].append(path)
        queue, seen = [skill["file"]], {skill["file"]}
        while queue:
            path = queue.pop(0)
            if PurePosixPath(path).suffix.lower() != ".md":
                continue
            for index, line in enumerate(read(path).splitlines(), 1):
                for match in LINK.finditer(line):
                    for word in re.split(r"\s+", next(filter(None, match.groups()))):
                        word = re.sub(r"^<[^>]+>/|^\$\{?\w+\}?/|^\./", "", word.strip("\"',;:"))
                        options = [posixpath.normpath(posixpath.join(posixpath.dirname(path), word)), posixpath.normpath(posixpath.join(home, word))]
                        target = next((item for item in options if item in members), None)
                        if target is None and "/" not in word and len(by_name.get(word, [])) == 1:
                            target = by_name[word][0]
                        if target and target != path:
                            mentions[path].setdefault(target, index)
                            if target not in seen:
                                seen.add(target)
                                queue.append(target)
                for other in re.findall(r"[`$]([a-z][a-z0-9]*(?:-[a-z0-9]+)+)\b", line):
                    if other in named and named[other] != skill["file"]:
                        mentions[path].setdefault(named[other], index)
        reached = [path for path in seen if path != skill["file"]]
        skill["read"] = sorted(path for path in reached if PurePosixPath(path).suffix.lower() in READ)
        skill["run"] = sorted(path for path in reached if PurePosixPath(path).suffix.lower() in RUN)
        # Code that a named script imports is not lost, and neither is a folder of data nobody would list by hand.
        folders: dict[str, int] = defaultdict(int)
        for path in members:
            folders[posixpath.dirname(path)] += 1
        skill["lost"] = sorted(path for path in members - seen if PurePosixPath(path).suffix.lower() == ".md" and PurePosixPath(path).name not in {"README.md", "CHANGELOG.md", "LICENSE.md"} and folders[posixpath.dirname(path)] <= SHOWN)
    files = sorted({path for skill in result for path in (skill["file"], *skill["read"], *skill["run"], *skill["lost"])})
    covered = sum(len(items) for items in inside.values())
    source = sum(PurePosixPath(path).suffix.lower() in READ | RUN for path in everything)
    return {"skills": sorted(result, key=lambda item: item["name"]), "files": files, "mentions": mentions, "tokens": {path: tokens(read(path)) for path in files}, "share": covered / max(1, source)}
