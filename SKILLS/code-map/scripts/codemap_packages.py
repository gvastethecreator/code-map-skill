"""Monorepos: which package owns each file, what each one takes from the others, and the order they build in."""

from __future__ import annotations

from collections import Counter, defaultdict
import json
from pathlib import PurePosixPath
import re
import tomllib
from typing import Any

from codemap_live import Analysis
from codemap_model import is_test


def packages(analysis: Analysis, paths: list[str], uses: dict[tuple[str, str], bool], cycles: Any) -> dict[str, Any] | None:
    homes: dict[str, dict[str, Any]] = {}
    for path, item in analysis.parsed.items():
        pure = PurePosixPath(path)
        declared: set[str] | None = None
        home, name = pure.parent.as_posix().removeprefix("."), ""
        if set(pure.parts) & {"node_modules", "fixtures", "templates", "examples"} or is_test(path):
            continue
        try:
            if pure.name == "package.json":
                manifest = json.loads(item.raw)
                name = manifest.get("name") or pure.parent.name
                declared = {key for field in ("dependencies", "devDependencies", "peerDependencies", "optionalDependencies") for key in manifest.get(field) or {}}
            elif pure.name == "Cargo.toml":
                name = (tomllib.loads(item.raw.decode("utf-8")).get("package") or {}).get("name", "")
            elif pure.suffix == ".csproj":
                name = pure.stem
        except (ValueError, AttributeError):
            continue
        if name and home not in homes:
            homes[home] = {"home": home, "name": str(name), "declared": declared}
    order = sorted(homes, key=len, reverse=True)
    owner: dict[str, str] = {}
    for path in paths:
        if not is_test(path):
            found = next((home for home in order if not home or path.startswith(home + "/")), None)
            if found is not None:
                owner[path] = found
    count = Counter(owner.values())
    members = sorted((home for home in homes if count[home]), key=lambda home: -count[home])
    if len([home for home in members if home]) < 3:
        return None
    links: Counter[tuple[str, str]] = Counter()
    for source, target in uses:
        left, right = owner.get(source), owner.get(target)
        if left is not None and right is not None and left != right:
            links[(left, right)] += 1
    needs: dict[str, set[str]] = defaultdict(set)
    for left, right in links:
        needs[left].add(right)
    # Packages that need each other build together.
    group = {home: home for home in members}
    for loop in cycles({home: needs[home] for home in members}):
        for home in loop:
            group[home] = loop[0]
    layer: dict[str, int] = {}

    def depth(home: str) -> int:
        top = group[home]
        if top not in layer:
            layer[top] = 0
            below = {group[item] for member in members if group[member] == top for item in needs[member]} - {top}
            layer[top] = max((depth(item) + 1 for item in below), default=0)
        return layer[top]

    shared = re.match(r"(@[^/]+/)", next((homes[home]["name"] for home in members if homes[home]["name"].startswith("@")), ""))
    # A package that imports another without declaring it only works while something else installs it.
    hidden = {(left, right) for left, right in links if left and right and homes[left]["declared"] is not None and homes[right]["declared"] is not None and homes[right]["name"] not in homes[left]["declared"]}
    return {
        "hidden": hidden,
        "members": [{"home": home, "name": homes[home]["name"].removeprefix(shared.group(1) if shared else "") if home else homes[home]["name"] + " (root)", "layer": depth(home)} for home in members],
        "owner": owner, "links": [(left, right, amount) for (left, right), amount in links.most_common()],
        "loops": [loop for loop in cycles({home: needs[home] for home in members})],
    }
