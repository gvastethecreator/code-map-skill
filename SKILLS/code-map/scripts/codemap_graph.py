"""Function-level graph on top of the file graph: who calls what, by proof first and by unique name second."""

from __future__ import annotations

import bisect
from collections import defaultdict, deque
import re
from typing import Any

from codemap_live import Analysis
from codemap_model import is_test

# A unique definition of these still says nothing: the call is almost always to the language or a library.
COMMON = set("""padEnd padStart connect disconnect setTransform route abort native process replaceAll unlock add all any append apply at bind blur call cancel catch compile clear click clone close concat copy create cross
data date delete destroy dispatch dispose done draw each emit end entries error every exec exit fetch fill filter find
finish first flat flatMap flush focus forEach format from get getItem has head id includes indexOf info init insert
isArray item join json keys kill last length list listen load lock log map match max merge min next normalize now off on
once open parse patch pause play pop post print push put query random read reduce ref refresh reject release remove
render replace request reset resize resolve response resume retry return reverse run save scale search select send set
setItem shift show size slice some sort splice split start state status stop stringify sub subscribe test text then
throw param params header headers body isFile isDirectory exists stat unlink rename basename dirname extname toFixed toString transform trim unshift update url use value values wait warn write
is_empty is_some is_none is_ok is_err unwrap expect collect into_iter iter_mut to_owned to_string as_ref as_str as_mut default ok_or map_err and_then or_else
unwrap_or drain retain contains contains_key swap take extend starts_with ends_with elapsed min_by max_by count zip enumerate chars bytes fold position any
to_vec into from_str as_bytes lock read_to_string display notify detach downcast borrow borrow_mut flatten filter_map store""".split())

BUILT_IN = {"Math", "Object", "Array", "JSON", "Number", "String", "Date", "Promise", "Reflect", "Symbol", "console", "document", "window", "globalThis", "performance", "navigator", "process", "Bun", "fs", "path"}

Ref = tuple[str, str]  # path, function name; "<module>" outside every function


# State setters and event props share these names in every component.
LOCAL = re.compile(r"(set|on|handle)[A-Z]")


class Graph:
    def __init__(self, analysis: Analysis):
        self.analysis = analysis
        self.lookup = analysis.lookup
        self.facts = {path: item.facts for path, item in analysis.parsed.items() if item.facts}
        self.names: dict[str, dict[str, int]] = {}
        self.unique: dict[str, set[Ref]] = defaultdict(set)
        self.typed: dict[str, set[str]] = defaultdict(set)  # type with methods -> files
        for path, facts in self.facts.items():
            table = self.names[path] = {}
            for index, function in enumerate(facts["functions"]):
                table.setdefault(function[0], index)
                if "." in function[0]:
                    self.typed[function[0].split(".")[0]].add(path)
                if not is_test(path):
                    self.unique[function[0].rsplit(".", 1)[-1]].add((path, function[0]))
        self.forwards: set[Ref] = set()
        for path, facts in self.facts.items():
            for call in facts["calls"]:
                function = facts["functions"][call[0]] if call[0] >= 0 else None
                if function and call[1] and call[2] == function[0].rsplit(".", 1)[-1] and function[2] - function[1] < 6:
                    self.forwards.add((path, function[0]))
        self.out: dict[Ref, list[tuple[Ref, int, str]]] = defaultdict(list)
        self.callers: dict[Ref, list[tuple[Ref, int, str]]] = defaultdict(list)
        for path, facts in self.facts.items():
            seen = set()
            for call in facts["calls"]:
                source = (path, self.owner_name(path, call[0]))
                found = self.resolve(path, source[1], call)
                if found is None or found[0] == source or (source, found[0], call[3]) in seen:
                    continue
                if (source, found[0]) not in seen:
                    self.out[source].append((found[0], call[3], found[1]))
                seen.update({(source, found[0]), (source, found[0], call[3])})
                self.callers[found[0]].append((source, call[3], found[1]))

        # A closure nobody calls by name (a transaction body, a callback) runs as part of the function around it.
        for path, facts in self.facts.items():
            open_functions: list[Any] = []
            for item in sorted(facts["functions"], key=lambda item: (item[3], -item[4])):
                while open_functions and open_functions[-1][4] < item[4]:
                    open_functions.pop()
                child = (path, item[0])
                if open_functions and open_functions[-1][0] != item[0] and child not in self.callers and self.names[path][item[0]] == facts["functions"].index(item):
                    parent = (path, open_functions[-1][0])
                    self.out[parent].append((child, item[1], "local"))
                    self.callers[child].append((parent, item[1], "local"))
                open_functions.append(item)

    def owner_name(self, path: str, index: int) -> str:
        return self.facts[path]["functions"][index][0] if index >= 0 else "<module>"

    def lines_of(self, path: str) -> list[str]:
        return ["<module>", *dict.fromkeys(item[0] for item in self.facts.get(path, {}).get("functions", []))]

    def lines(self, ref: Ref) -> tuple[int, int]:
        index = self.names.get(ref[0], {}).get(ref[1])
        if index is None:
            return 1, 1
        return self.facts[ref[0]]["functions"][index][1], self.facts[ref[0]]["functions"][index][2]

    def enclosing(self, path: str, offset: int, unit: int = 3) -> str:
        """Innermost named function around a byte offset (unit 3) or a line (unit 1)."""
        best = "<module>"
        for function in self.facts.get(path, {}).get("functions", ()):
            if function[unit] <= offset <= function[unit + 1]:
                best = function[0]
            elif function[unit] > offset:
                break
        return best

    def class_of(self, path: str, name: str) -> tuple[str, str] | None:
        """File that declares type `name`, seen from `path`. `make()` stands for what make returns."""
        factory = name.endswith("()")
        name = name.removesuffix("()")
        if name in self.names.get(path, {}):
            return path, name
        found = self.lookup(path, name)
        if found and found[1] in {"*", "<unresolved-export>"}:
            found = None
        if found:
            return found
        owners = self.unique.get(name, set())
        if len(owners) == 1 and not factory:
            return next(iter(owners))
        # Rust keeps a type and its methods apart: the methods say where it lives.
        homes = self.typed.get(name, set()) if "enums" in self.facts.get(path, {}) else set()
        return (path, name) if path in homes else (next(iter(homes)), name) if len(homes) == 1 else None

    def member(self, home: tuple[str, str] | None, member: str) -> Ref | None:
        if home is None:
            return None
        table = self.names.get(home[0], {})
        for name in (home[1] + "." + member, member):
            if name in table:
                return home[0], name
        return None

    def resolve(self, path: str, owner: str, call: list[Any]) -> tuple[Ref, str] | None:
        base, member = call[1], call[2]
        table = self.names.get(path, {})
        if base in {"", "new", "jsx", "ref"}:
            if member in table:
                return (path, member), "local"
            found = self.lookup(path, member)
            if found and found[0] in self.facts:
                symbol = found[1] if found[1] in self.names[found[0]] else "<module>"
                return ((found[0], symbol), "import") if found[1] != "<unresolved-export>" else None
            # A bare name that is neither declared nor imported here was handed in: `({ saveJob }) => saveJob(id)`.
            return self.by_name(path, owner, member) if base == "" and not LOCAL.match(member) else None
        base = base.replace("!", "").replace("?", "")
        cls = owner.split(".")[0] if "." in owner else ""
        if base == "this" and cls:
            found = self.member((path, cls), member)
            if found:
                return found, "local"
        elif base.startswith("this.") and cls:
            kind = self.facts[path]["fields"].get(cls + base[4:])
            home = self.class_of(path, kind) if kind else None
            if home and "enums" in self.facts.get(home[0], {}) and home[1] == "*":
                home = home[0], kind
            found = self.member(home, member)
            if found:
                return found, "field"
        elif base.isidentifier():
            if base + "." + member in table:  # `Type::make` in the file that declares the type
                return (path, base + "." + member), "local"
            found = self.lookup(path, base, member)
            if found and found[0] in self.facts:
                if base + "." + member in self.names[found[0]]:
                    return (found[0], base + "." + member), "import"
                if found[1] in self.names[found[0]] and found[1] != base:
                    return found, "import"
                inner = self.member(found, member)
                if inner:
                    return inner, "import"
            kind = self.facts[path]["values"].get(base)
            found = self.member(self.class_of(path, kind), member) if kind else None
            if found:
                return found, "field"
        return self.by_name(path, owner, member) if base not in BUILT_IN and base.count(".") < 2 else None

    def by_name(self, path: str, owner: str, member: str) -> tuple[Ref, str] | None:
        if len(member) < 4 or member in COMMON:
            return None
        owners = self.unique.get(member, set()) - {(path, owner)}
        if len(owners) > 1:
            # `saveJob: (id) => store.saveJob(id)` only forwards; it is not a second function to choose from.
            owners = {ref for ref in owners if ref not in self.forwards}
        target = next(iter(owners)) if len(owners) == 1 else None
        return (target, "name") if target else None

    def reach(self, starts: list[tuple[Ref, int, str]], depth: int, allowed: Any, limit: int = 60, up: bool = False) -> dict[Ref, tuple[Ref | None, int, int, str]]:
        """Breadth-first walk. Value: previous step, line of the call, distance, how it was resolved."""
        table = self.callers if up else self.out
        found: dict[Ref, tuple[Ref | None, int, int, str]] = {}
        queue: deque[Ref] = deque()
        for ref, line, how in starts:
            if ref not in found and allowed(ref[0]):
                found[ref] = (None, line, 1, how)
                queue.append(ref)
        while queue and len(found) < limit:
            ref = queue.popleft()
            distance = found[ref][2]
            if distance >= depth:
                continue
            for target, line, how in table.get(ref, ()):
                if target not in found and allowed(target[0]):
                    found[target] = (ref, line, distance + 1, how)
                    queue.append(target)
        return found


SQL = re.compile(rb"\b(CREATE TABLE(?: IF NOT EXISTS)?|INSERT(?: OR \w+)? INTO|DELETE FROM|UPDATE|FROM|JOIN)\s+[`\"']?([A-Za-z_]\w*)", re.I)


def tables(graph: Graph) -> tuple[dict[Ref, dict[str, str]], dict[str, list[Any]]]:
    """SQL tables created in the repository, and which function reads or writes each one."""
    declared: dict[str, list[Any]] = {}
    hits = []
    for path, item in graph.analysis.parsed.items():
        if is_test(path) or item.status != "analyzed":
            continue
        for match in SQL.finditer(item.raw):
            verb, name = match.group(1).upper().decode(), match.group(2).decode()
            if verb.startswith("CREATE"):
                declared.setdefault(name.lower(), [name, path, item.raw.count(b"\n", 0, match.start()) + 1])
            else:
                hits.append((path, match.start(), verb, name.lower()))
    for path in graph.analysis.scanned.excluded:
        if path["path"].endswith(".sql"):
            try:
                raw = (graph.analysis.repo / path["path"]).read_bytes()
            except OSError:
                continue
            for match in SQL.finditer(raw):
                if match.group(1).upper().startswith(b"CREATE"):
                    name = match.group(2).decode()
                    declared.setdefault(name.lower(), [name, path["path"], raw.count(b"\n", 0, match.start()) + 1])
    use: dict[Ref, dict[str, str]] = defaultdict(dict)
    for path, offset, verb, name in hits:
        if name in declared:
            ref = (path, graph.enclosing(path, offset) if path in graph.facts else "<module>")
            action = "reads" if verb in {"FROM", "JOIN"} else "writes"
            if use[ref].get(declared[name][0]) != "writes":
                use[ref][declared[name][0]] = action
    return use, {value[0]: value[1:] for value in declared.values() if not value[0].lower().endswith(("_new", "_old", "_tmp"))}
