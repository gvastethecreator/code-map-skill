"""Git history of the current files: birth, commits per file, commit volume over time, files that change together."""

from __future__ import annotations

from collections import Counter, defaultdict
from itertools import combinations
from pathlib import Path
import pickle
from typing import Any

from codemap_common import CodemapError
from codemap_inventory import digest, run_git

WIDE_COMMIT = 25  # Formatting sweeps and imports say nothing about coupling.


def read(repo: Path, paths: set[str], cache: Path) -> dict[str, Any]:
    try:
        head = run_git(repo, "rev-parse", "HEAD").strip()
    except CodemapError:
        return {"head": "", "commits": [], "files": {}, "pairs": {}, "touches": {}}
    store = cache / (digest([str(repo), "history"]) + ".pickle")
    try:
        saved_head, commits = pickle.loads(store.read_bytes())
    except Exception:
        saved_head, commits = "", None
    if commits is None or saved_head != head:
        commits = parse(run_git(repo, "-c", "core.quotepath=off", "log", "--no-merges", "--format=%x01%h%x02%at%x02%s", "--name-status", "-M", "-l400"))
        try:
            cache.mkdir(parents=True, exist_ok=True)
            store.write_bytes(pickle.dumps((head, commits)))
        except OSError:
            pass
    return summarize(head, commits, paths)


def parse(raw: str) -> list[tuple[str, int, str, list[tuple[str, str, str]]]]:
    commits = []
    for block in raw.split("\x01")[1:]:
        head, _, body = block.partition("\n")
        sha, stamp, subject = (head.split("\x02", 2) + ["", ""])[:3]
        changes = []
        for line in body.splitlines():
            parts = line.split("\t")
            if len(parts) == 3 and parts[0][:1] in {"R", "C"}:
                changes.append((parts[0][0], parts[1], parts[2]))
            elif len(parts) == 2:
                changes.append((parts[0][0], parts[1], parts[1]))
        commits.append((sha, int(stamp or 0), subject, changes))
    return commits  # newest first


def summarize(head: str, commits: list[Any], paths: set[str]) -> dict[str, Any]:
    current = {path: path for path in paths}  # name in the past -> name today
    files: dict[str, dict[str, int]] = {}
    pairs: Counter[tuple[str, str]] = Counter()
    touches: dict[str, list[int]] = defaultdict(list)
    volume = []
    for sha, stamp, subject, changes in commits:
        touched = []
        for state, old, new in changes:
            today = current.get(new)
            if today is None:
                continue
            record = files.setdefault(today, {"born": stamp, "last": stamp, "commits": 0})
            record["commits"] += 1
            record["born"] = min(record["born"], stamp)
            touched.append(today)
            if state == "R":
                current.pop(new, None)
                current[old] = today
            elif state == "A":
                current.pop(new, None)
        sweep = len(touched) > max(WIDE_COMMIT, len(paths) // 2)
        for path in touched:
            if not sweep or files[path]["born"] == stamp:
                touches[path].append(stamp)
        if touched:
            volume.append((stamp, len(touched), sha, subject[:90]))
        if 2 <= len(touched) <= WIDE_COMMIT:
            pairs.update(combinations(sorted(set(touched)), 2))
    return {"head": head, "commits": volume[::-1], "files": files, "pairs": pairs, "touches": touches}


def hidden_couplings(history: dict[str, Any], linked: set[tuple[str, str]], skip: Any, minimum: int = 5) -> list[tuple[str, str, int, float]]:
    """Files that keep changing together although neither imports the other."""
    found = []
    for (left, right), count in history["pairs"].items():
        if count < minimum or (left, right) in linked or (right, left) in linked or skip(left) or skip(right):
            continue
        share = count / max(1, min(history["files"][left]["commits"], history["files"][right]["commits"]))
        if share >= 0.5:
            found.append((left, right, count, share))
    return sorted(found, key=lambda item: (-item[3] * item[2] ** 0.5, item[0]))
