"""Games: read one frame in source order. Which systems run, under which condition, on which screen."""

from __future__ import annotations

from collections import Counter, defaultdict
from pathlib import PurePosixPath
import re
from typing import Any

from codemap_analysis import TREE_LANGUAGES, parser_for
from codemap_entries import closure, entries, imports_of
from codemap_facts import squeeze
from codemap_graph import Graph, Ref
from codemap_model import is_test

SCHEDULERS = {"requestAnimationFrame", "setAnimationLoop", "useFrame"}
EACH = {"forEach", "map", "every", "some", "filter", "find", "flatMap", "reduce"}
STATE_NAME = re.compile(r"(?:screen|scene|state|mode|phase|view|stage)$", re.I)
MAX_STEPS = 4000


def candidates(graph: Graph) -> list[tuple[str, str, int]]:
    """Every function a frame scheduler calls, in the code the project's own entry loads."""
    starts = [item["path"] for item in entries(graph.analysis)[:1]]
    inside = closure(imports_of(graph.analysis.model), starts)
    found: dict[tuple[str, str], int] = {}
    for path, facts in graph.facts.items():
        if is_test(path) or (len(inside) > 1 and path not in inside):
            continue
        for call in facts["calls"]:
            if call[2] not in SCHEDULERS:
                continue
            owner = graph.owner_name(path, call[0])
            # The callback is either named in the arguments, or it is the function that schedules itself again.
            names = [other for other in facts["calls"] if other[3] == call[3] and other[5] > call[5]]
            target = next((hit[0] for other in names if (hit := graph.resolve(path, owner, other)) and hit[0][0] == path), None)
            tail = graph.analysis.parsed[path].raw[call[5]:call[5] + 200].decode("utf-8", errors="replace")
            named = re.search(r"\(\s*(?:this\.)?([A-Za-z_$][\w$]*)\s*\)", tail)
            if target is None and named:
                cls = owner.split(".")[0]
                target = next(((path, name) for name in (cls + "." + named.group(1), named.group(1)) if name in graph.names[path]), None)
            name = target[1] if target else owner
            if name != "<module>":
                found.setdefault((path, name), call[3])
    size = {key: graph.lines(key)[1] - graph.lines(key)[0] for key in found}
    return [(*key, found[key]) for key in sorted(found, key=lambda key: -size[key])[:12]]


class Frame:
    def __init__(self, graph: Graph, path: str, name: str):
        self.graph, self.path = graph, path
        self.raw = graph.analysis.parsed[path].raw
        language = TREE_LANGUAGES[PurePosixPath(path).suffix.lower()]
        self.root = parser_for(language).parse(self.raw).root_node
        self.steps: list[dict[str, Any]] = []
        self.visits: Counter[str] = Counter()
        self.where: dict[str, set[str]] = defaultdict(set)
        self.constants: dict[str, dict[str, Any]] = {}
        self.variable, self.screens = self.find_screens()
        self.verb = self.find_verb()
        body = self.body(name)
        if body is not None:
            self.enter(name, body, [], [])

    def text(self, node: Any) -> str:
        return self.raw[node.start_byte:node.end_byte].decode("utf-8", errors="replace") if node is not None else ""

    def find_screens(self) -> tuple[str, list[str]]:
        seen: dict[str, dict[str, None]] = defaultdict(dict)
        uses: Counter[str] = Counter()
        for expression, literal, _line in self.graph.facts[self.path]["states"]:
            if STATE_NAME.search(expression):
                seen[expression][literal] = None
                uses[expression] += 1
        ranked = sorted(seen, key=lambda key: (-len(seen[key]), -uses[key]))
        if not ranked or len(seen[ranked[0]]) < 3:
            return "", []
        found = seen[ranked[0]]
        # A union type with the same words gives the author's order and the screens no condition names.
        for match in re.finditer(r"type\s+\w+\s*=\s*((?:\s*\|?\s*[\"'][\w-]+[\"'])+)\s*;?", self.raw.decode("utf-8", errors="replace")):
            words = re.findall(r"[\"']([\w-]+)[\"']", match.group(1))
            if len(set(words) & set(found)) >= max(3, len(found) * 0.6):
                return ranked[0], words
        return ranked[0], list(found)

    def find_verb(self) -> str:
        """The call that changes screen, such as `go("race")`. What it runs belongs to the change, not to the frame."""
        names = set(self.screens)
        counts = Counter(call[2] for call in self.graph.facts[self.path]["calls"] if call[4] in names and call[2] not in {"includes", "get", "set", "has"})
        return counts.most_common(1)[0][0] if counts and counts.most_common(1)[0][1] >= 3 else ""

    def body(self, name: str) -> Any | None:
        index = self.graph.names[self.path].get(name)
        if index is None:
            return self.root
        first, last = self.graph.facts[self.path]["functions"][index][3:5]
        node = self.root.descendant_for_byte_range(first, last)
        return node.child_by_field_name("body") if node is not None else None

    def enter(self, name: str, body: Any, conditions: list[Any], via: list[str]) -> None:
        for screen in self.allowed(conditions, name):
            self.where[name].add(screen)
        if self.visits[name] >= 3 or name in via or len(via) > 6 or len(self.steps) >= MAX_STEPS:
            return
        self.visits[name] += 1
        if name not in self.constants:
            found = self.constants[name] = {}
            pending = [body]
            while pending:
                node = pending.pop()
                if node.type == "variable_declarator" and node.child_by_field_name("value") is not None:
                    found.setdefault(self.text(node.child_by_field_name("name")), node.child_by_field_name("value"))
                if node.type not in {"arrow_function", "function_expression"}:
                    pending.extend(node.named_children)
        self.walk(body, conditions, [*via, name])

    def value(self, node: Any, screen: str, scope: str, depth: int = 0) -> bool | None:
        """Truth of a condition on one screen: yes, no, or not decidable from the screen alone."""
        kind = node.type
        if kind == "parenthesized_expression" and node.named_children:
            return self.value(node.named_children[0], screen, scope, depth)
        if kind == "unary_expression" and self.text(node).startswith("!"):
            inner = self.value(node.child_by_field_name("argument"), screen, scope, depth)
            return None if inner is None else not inner
        if kind == "binary_expression":
            operator = self.text(node.child_by_field_name("operator"))
            left, right = node.child_by_field_name("left"), node.child_by_field_name("right")
            if operator in {"===", "==", "!==", "!="} and self.text(left) == self.variable and right.type == "string":
                same = self.text(right).strip("'\"") == screen
                return same if operator in {"===", "=="} else not same
            if operator in {"&&", "||"}:
                first, second = self.value(left, screen, scope, depth), self.value(right, screen, scope, depth)
                stop = operator == "||"
                if first is stop or second is stop:
                    return stop
                return None if first is None or second is None else not stop
        if kind == "identifier" and depth < 4:
            constant = self.constants.get(scope, {}).get(self.text(node))
            if constant is not None:
                return self.value(constant, screen, scope, depth + 1)
        return None

    def allowed(self, conditions: list[Any], scope: str) -> list[str]:
        found = []
        for screen in self.screens:
            for node, wanted, home in conditions:
                result = node == screen if isinstance(node, str) else self.value(node, screen, home)
                if result is not None and result is not wanted:
                    break
            else:
                found.append(screen)
        return found

    def exits(self, node: Any | None) -> bool:
        if node is None:
            return False
        if node.type in {"return_statement", "continue_statement", "throw_statement"}:
            return True
        return node.type == "statement_block" and bool(node.named_children) and self.exits(node.named_children[-1])

    def walk(self, node: Any, conditions: list[Any], via: list[str]) -> None:
        kind, scope = node.type, via[-1]
        if kind == "comment" or len(self.steps) >= MAX_STEPS:
            return
        if kind in {"statement_block", "program"}:
            conditions = list(conditions)
            for child in node.named_children:
                self.walk(child, conditions, via)
                if child.type == "if_statement" and self.exits(child.child_by_field_name("consequence")) and child.child_by_field_name("alternative") is None:
                    conditions.append((child.child_by_field_name("condition"), False, scope))
                if child.type in {"return_statement", "throw_statement"}:
                    return
            return
        if kind in {"if_statement", "ternary_expression"}:
            condition = node.child_by_field_name("condition")
            self.walk(condition, conditions, via)
            for name, wanted in (("consequence", True), ("alternative", False)):
                branch = node.child_by_field_name(name)
                if branch is not None:
                    self.walk(branch, [*conditions, (condition, wanted, scope)], via)
            return
        if kind == "binary_expression" and self.text(node.child_by_field_name("operator")) in {"&&", "||"}:
            left, right = node.child_by_field_name("left"), node.child_by_field_name("right")
            self.walk(left, conditions, via)
            self.walk(right, [*conditions, (left, self.text(node.child_by_field_name("operator")) == "&&", scope)], via)
            return
        if kind == "switch_statement":
            value = node.child_by_field_name("value")
            on_screen = self.text(value).strip("()") == self.variable
            waiting: list[str] = []
            for case in node.child_by_field_name("body").named_children:
                label = case.child_by_field_name("value")
                inside = [child for child in case.named_children if label is None or child.start_byte != label.start_byte]
                if on_screen and label is not None:
                    waiting.append(self.text(label).strip("'\""))
                    if not inside:
                        continue
                    options, waiting = waiting, []
                    outer = set(self.allowed(conditions, scope))
                    for option in options:
                        if option in outer:
                            for child in inside:
                                self.walk(child, [*conditions, (option, True, scope)], via)
                    continue
                for child in inside:
                    self.walk(child, conditions, via)
            return
        if kind in {"arrow_function", "function_expression", "function_declaration", "class_declaration"}:
            return  # A callback runs later, not in this frame.
        if kind == "call_expression":
            self.call(node, conditions, via)
            return
        for child in node.named_children:
            self.walk(child, conditions, via)

    def call(self, node: Any, conditions: list[Any], via: list[str]) -> None:
        function, arguments = node.child_by_field_name("function"), node.child_by_field_name("arguments")
        member = function.child_by_field_name("property") if function.type == "member_expression" else None
        if member is not None:
            self.walk(function.child_by_field_name("object"), conditions, via)
        for argument in arguments.named_children if arguments is not None else []:
            if argument.type in {"arrow_function", "function_expression"}:
                if member is not None and self.text(member) in EACH and argument.child_by_field_name("body") is not None:
                    self.walk(argument.child_by_field_name("body"), conditions, via)
            else:
                self.walk(argument, conditions, via)
        base = squeeze(self.text(function.child_by_field_name("object")), 60) if member is not None else ""
        name = self.text(member) if member is not None else self.text(function)
        found = self.graph.resolve(self.path, via[-1], [0, base, name, 0, "", 0]) if name != self.verb else None
        if found is None:
            return
        (path, target), how = found
        if path == self.path:
            body = self.body(target)
            if body is not None and target != "<module>":
                self.enter(target, body, conditions, via)
            return
        screens = self.allowed(conditions, via[-1]) if self.screens else []
        if self.screens and not screens:
            return
        reason = next((item for item in reversed(conditions) if not isinstance(item[0], str)), None)
        self.steps.append({
            "file": path, "function": target, "line": node.start_point.row + 1, "how": how,
            "call": squeeze((base + "." if base else "") + name, 48).removeprefix("this."), "via": via[1:],
            "screens": screens, "always": not conditions,
            "when": ("" if reason[1] else "not ") + squeeze(self.text(reason[0]).strip("()"), 70) if reason else "",
        })


def frame(graph: Graph) -> dict[str, Any] | None:
    best = None
    for path, name, scheduled in candidates(graph):
        read = Frame(graph, path, name)
        score = len({step["file"] for step in read.steps})
        if score and (best is None or score > best[0]):
            best = (score, path, name, scheduled, read)
    if best is None:
        return None
    _, path, name, scheduled, reading = best
    merged: list[dict[str, Any]] = []
    for step in reading.steps:
        last = merged[-1] if merged else None
        if last and last["file"] == step["file"]:
            last["calls"].append([step["call"], step["line"], step["function"]])
            last["screens"] = [screen for screen in reading.screens if screen in last["screens"] or screen in step["screens"]]
            last["always"] = last["always"] or step["always"]
            continue
        merged.append({**{key: step[key] for key in ("file", "line", "via", "screens", "always", "when", "how")}, "calls": [[step["call"], step["line"], step["function"]]]})
    return {"file": path, "function": name, "line": graph.lines((path, name))[0], "lines": graph.lines((path, name)), "scheduled": scheduled,
            "variable": reading.variable, "screens": reading.screens, "verb": reading.verb, "steps": merged, "moves": moves(graph, reading)}


def moves(graph: Graph, reading: Frame) -> list[list[Any]]:
    """Screen changes: `go("race")` written in code that only runs on some screens."""
    names, verb = set(reading.screens), reading.verb
    if not verb:
        return []
    found: dict[tuple[str, str], int] = {}
    everywhere = len(reading.screens) * 0.6
    for call in graph.facts[reading.path]["calls"]:
        if call[2] != verb or call[4] not in names:
            continue
        origin = reading.where.get(graph.owner_name(reading.path, call[0]), set())
        for screen in origin if len(origin) <= everywhere else ():
            if screen != call[4]:
                found.setdefault((screen, call[4]), call[3])
    return [[source, target, line, verb] for (source, target), line in sorted(found.items())]
