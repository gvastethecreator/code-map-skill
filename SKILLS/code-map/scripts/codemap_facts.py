"""One more pass over the same syntax tree: functions, every call in order, URLs, routes, class fields.

`codemap_analysis` keeps only relations it can prove between files. The map and the views also need what
happens inside a file and across a string, such as a fetch of "/api/jobs" and the route that answers it.
"""

from __future__ import annotations

import bisect
import re
from typing import Any

HTTP = {"get", "post", "put", "patch", "delete", "options", "head", "all"}
FUNCTION_NODES = {"function_declaration", "generator_function_declaration", "method_definition", "arrow_function", "function_expression"}
ROUTER = re.compile(r"(?:^|\.)(?:app|\w*[rR]outer|\w*[rR]outes|server|fastify|hono)$")
STRINGS = {"string", "template_string"}


def squeeze(value: str, size: int = 90) -> str:
    value = re.sub(r"\s+", " ", value).strip()
    return value if len(value) <= size else value[: size - 1] + "…"


def url_pattern(value: str) -> str:
    """`/api/jobs/${id}?x=1` and `/api/jobs/:id` both become `/api/jobs/*`."""
    value = value.strip("'\"`")
    value = re.sub(r"\$\{(?:[^{}]|\{[^{}]*\})*\}", "*", value)
    value = re.split(r"[?#]", value)[0]
    parts = []
    for part in value.split("/"):
        parts.append("*" if part.startswith((":", "[", "{", "<")) or "*" in part and part.strip("*") == "" else part)
    # A trailing `*` glued to a name is a query string built elsewhere: `/api/list${query}`.
    if parts and parts[-1].endswith("*") and parts[-1] != "*":
        parts[-1] = parts[-1].rstrip("*")
    return "/".join(parts).rstrip("/") or "/"


def javascript(nodes: list[Any], raw: bytes) -> dict[str, Any]:
    def text(node: Any) -> str:
        return raw[node.start_byte:node.end_byte].decode("utf-8", errors="replace") if node is not None else ""

    functions: list[list[Any]] = []  # name, first line, last line, start byte, end byte
    calls: list[list[Any]] = []  # owner, base, member, line, literal, start byte
    urls: list[list[Any]] = []  # owner, pattern, line, verb
    routes: list[list[Any]] = []  # verb, pattern as written, line, last line, base
    mounts: list[list[Any]] = []  # prefix, callee, line
    states: list[list[Any]] = []  # expression, literal, line
    fields: dict[str, str] = {}
    values: dict[str, str] = {}
    imported: set[str] = set()
    stack: list[tuple[int, int]] = []
    classes: list[tuple[int, str]] = []

    def owner() -> int:
        return stack[-1][1] if stack else -1

    def note(name: str, type_name: str) -> None:
        # Two functions may use one name for different things; then it names nothing.
        values[name] = type_name if values.get(name, type_name) == type_name else "?"

    def open_function(node: Any, name: str) -> None:
        functions.append([name, node.start_point.row + 1, node.end_point.row + 1, node.start_byte, node.end_byte])
        stack.append((node.end_byte, len(functions) - 1))

    for node in nodes:
        kind, start = node.type, node.start_byte
        while stack and start >= stack[-1][0]:
            stack.pop()
        while classes and start >= classes[-1][0]:
            classes.pop()
        if kind in {"class_declaration", "class", "abstract_class_declaration"}:
            name = text(node.child_by_field_name("name")) or "class"
            classes.append((node.end_byte, name))
            functions.append([name, node.start_point.row + 1, node.end_point.row + 1, node.start_byte, node.end_byte])
        elif kind in FUNCTION_NODES:
            name = ""
            if kind in {"function_declaration", "generator_function_declaration"}:
                name = text(node.child_by_field_name("name"))
            elif kind == "method_definition":
                name = text(node.child_by_field_name("name"))
                if classes and node.parent is not None and node.parent.type == "class_body":
                    name = classes[-1][1] + "." + name
            elif node.parent is not None:
                parent = node.parent
                # memo(() => …), useCallback(() => …): the name belongs to the outer declaration.
                if parent.type == "arguments" and parent.parent is not None and parent.parent.parent is not None:
                    parent = parent.parent.parent
                if parent.type == "variable_declarator":
                    name = text(parent.child_by_field_name("name"))
                elif parent.type in {"assignment_pattern", "object_assignment_pattern"}:  # ({ remove = (id) => … })
                    name = text(parent.child_by_field_name("left"))
                elif parent.type == "pair":
                    name = text(parent.child_by_field_name("key"))
                elif parent.type in {"public_field_definition", "field_definition"} and classes:
                    name = classes[-1][1] + "." + text(parent.child_by_field_name("name") or parent.child_by_field_name("property"))
            if name and len(name) < 80 and not name.startswith(("{", "[")):
                open_function(node, name)
        elif kind in {"public_field_definition", "field_definition"} and classes:
            key = text(node.child_by_field_name("name") or node.child_by_field_name("property"))
            value, annotation = node.child_by_field_name("value"), node.child_by_field_name("type")
            type_name = constructed(value, text) or plain_type(text(annotation))
            if key and type_name:
                fields[classes[-1][1] + "." + key] = type_name
        elif kind in {"required_parameter", "optional_parameter"} and classes:
            if any(child.type in {"accessibility_modifier", "readonly"} for child in node.children):
                type_name = plain_type(text(node.child_by_field_name("type")))
                if type_name:
                    fields[classes[-1][1] + "." + text(node.child_by_field_name("pattern"))] = type_name
        elif kind == "assignment_expression":
            left = text(node.child_by_field_name("left"))
            type_name = constructed(node.child_by_field_name("right"), text)
            if type_name and left.startswith("this.") and left.count(".") == 1 and classes:
                fields.setdefault(classes[-1][1] + left[4:], type_name)
            elif type_name and left.isidentifier():
                note(left, type_name)
        elif kind == "variable_declarator":
            name, value = node.child_by_field_name("name"), node.child_by_field_name("value")
            type_name = constructed(value, text) or plain_type(text(node.child_by_field_name("type")))
            if name is not None and name.type == "identifier" and type_name:
                note(text(name), type_name)
        elif kind == "import_specifier" or kind == "import_clause":
            for child in node.named_children:
                if child.type == "identifier":
                    imported.add(text(child))
        elif kind == "new_expression":
            callee = text(node.child_by_field_name("constructor"))
            if re.fullmatch(r"[\w$.]+", callee):
                calls.append([owner(), "new", callee.rsplit(".", 1)[-1], node.start_point.row + 1, "", start])
        elif kind in {"jsx_opening_element", "jsx_self_closing_element"}:
            name = text(node.child_by_field_name("name"))
            if name[:1].isupper():
                calls.append([owner(), "jsx", name, node.start_point.row + 1, "", start])
        elif kind == "binary_expression":
            left, right = node.child_by_field_name("left"), node.child_by_field_name("right")
            if right is not None and right.type == "string" and left is not None and left.end_byte - left.start_byte < 60:
                operator = text(node.child_by_field_name("operator"))
                if operator in {"===", "==", "!==", "!="}:
                    states.append([text(left), text(right).strip("'\""), node.start_point.row + 1])
        elif kind == "switch_case":
            value = node.child_by_field_name("value")
            switch = node.parent.parent if node.parent is not None else None
            if value is not None and value.type == "string" and switch is not None:
                states.append([text(switch.child_by_field_name("value")).strip("()"), text(value).strip("'\""), node.start_point.row + 1])
        elif kind == "call_expression":
            function, arguments = node.child_by_field_name("function"), node.child_by_field_name("arguments")
            if function is None:
                continue
            args = arguments.named_children if arguments is not None else []
            base, member = "", text(function)
            if function.type == "member_expression":
                base, member = squeeze(text(function.child_by_field_name("object")), 60), text(function.child_by_field_name("property"))
            elif function.type not in {"identifier", "import"}:
                member = ""
            literal = squeeze(text(args[0]).strip("'\"`"), 70) if args and args[0].type in STRINGS else ""
            if member:
                calls.append([owner(), base, member, node.start_point.row + 1, literal, start])
            if len(args) >= 2 and args[0].type in STRINGS and member in HTTP and (literal.startswith("/") or literal == "*"):
                # `api.post("/x", body)` is a client call: a named handler counts only on something that names a router.
                if args[-1].type in {"arrow_function", "function_expression"} or args[-1].type in {"identifier", "call_expression", "member_expression"} and ROUTER.search(base):
                    routes.append([member.upper(), literal, node.start_point.row + 1, node.end_point.row + 1, base])
            if len(args) >= 2 and args[0].type in STRINGS and member in {"route", "use", "mount", "register"} and literal.startswith("/"):
                target = args[-1]
                callee = target.child_by_field_name("function") if target.type == "call_expression" else target
                mounts.append([literal, squeeze(text(callee), 60), node.start_point.row + 1])
        elif kind in STRINGS:
            size = node.end_byte - node.start_byte
            if 4 < size < 240:
                value = text(node)
                if value[1] == "/" and value[2:3].isalpha() or "/api/" in value and " " not in value:
                    if node.parent is None or node.parent.type not in {"import_statement", "export_statement", "literal_type"}:
                        call = node.parent
                        while call is not None and call.type not in {"call_expression", "statement_block", "new_expression"}:
                            call = call.parent
                        around = text(call)[:900] if call is not None and call.type != "statement_block" else ""
                        verb = re.search(r"method:\s*['\"](\w+)['\"]", around)
                        shown = value[value.find("/api/"):] if "/api/" in value else value
                        urls.append([owner(), url_pattern(shown), node.start_point.row + 1, verb.group(1).upper() if verb else "GET"])
        elif kind == "identifier" and node.parent is not None and node.parent.type in {"arguments", "jsx_expression", "pair", "array", "object", "ternary_expression", "shorthand_property_identifier"}:
            name = text(node)
            if name in imported:
                calls.append([owner(), "ref", name, node.start_point.row + 1, "", start])
    return {"functions": functions, "calls": calls, "urls": urls, "routes": routes, "mounts": mounts, "states": states, "fields": fields, "values": values}


def constructed(value: Any | None, text: Any) -> str:
    """Type behind `new Player()`, or `createPlayer()` kept as a call."""
    if value is None:
        return ""
    if value.type == "new_expression":
        return text(value.child_by_field_name("constructor")).rsplit(".", 1)[-1]
    if value.type == "await_expression" and value.named_children:
        value = value.named_children[0]
    if value.type == "call_expression":
        function = value.child_by_field_name("function")
        if function is not None and function.type == "identifier":
            return text(function) + "()"
    return ""


def plain_type(annotation: str) -> str:
    match = re.fullmatch(r":?\s*(?:Readonly<)?([A-Z]\w*)(?:<.*>)?>?(?:\s*\|\s*(?:null|undefined))*", annotation.strip(), re.S)
    return match.group(1) if match else ""


def line_functions(facts: dict[str, Any], first: int, last: int) -> list[list[Any]]:
    """Calls written between two lines, in source order."""
    calls = facts["calls"]
    lines = [call[3] for call in calls]
    if lines != sorted(lines):
        return [call for call in calls if first <= call[3] <= last]
    return calls[bisect.bisect_left(lines, first):bisect.bisect_right(lines, last)]


WRAPPED = re.compile(r"^(?:&\s*(?:'\w+\s+)?(?:mut\s+)?|(?:\w+::)*(?:Option|Box|Arc|Rc|Mutex|RwLock|RefCell|Cell|OnceLock)<)")
PORT = re.compile(r"\b(Sync|Unbounded)?(Sender|Receiver)<")


def rust_type(value: str) -> str:
    """`Option<Arc<Mutex<Store>>>` and `&mut Store` are both a Store."""
    value = value.strip()
    while (found := WRAPPED.match(value)):
        value = value[found.end():]
    match = re.match(r"(?:\w+::)*([A-Z]\w*)", value)
    return match.group(1) if match else ""


def port(value: str) -> list[str] | None:
    """What a `Sender<T>` or `Receiver<T>` carries, however deep the type hides it."""
    found = PORT.search(value)
    if not found:
        return None
    depth, start = 1, found.end()
    for index in range(start, len(value)):
        depth += (value[index] == "<") - (value[index] == ">" and value[index - 1] != "-")
        if depth == 0:
            return [found.group(2), re.sub(r"\s+", " ", value[start:index]).strip()]
    return None


def rust(nodes: list[Any], raw: bytes) -> dict[str, Any]:
    """The same shape as `javascript`, plus what runs beside the main thread: spawns, channels, messages."""
    def text(node: Any) -> str:
        return raw[node.start_byte:node.end_byte].decode("utf-8", errors="replace") if node is not None else ""

    functions: list[list[Any]] = []
    calls: list[list[Any]] = []
    fields: dict[str, str] = {}
    values: dict[str, str] = {}
    spawns: list[list[Any]] = []  # owner, line, start byte, end byte, kind, name
    channels: list[list[Any]] = []  # owner, line, sender name, receiver name, type
    ports: dict[str, dict[str, str]] = {}  # field or parameter -> what it sends, what it receives
    sends: list[list[Any]] = []  # owner, line, base, argument, start byte
    receives: list[list[Any]] = []  # owner, line, base, start byte
    enums: dict[str, list[str]] = {}
    variants: list[list[Any]] = []  # owner, line, enum, variant, matched, start byte
    stack: list[tuple[int, int]] = []
    types: list[tuple[int, str]] = []
    skip = 0

    def owner() -> int:
        return stack[-1][1] if stack else -1

    def note(name: str, type_name: str) -> None:
        values[name] = type_name if values.get(name, type_name) == type_name else "?"

    def carry(name: str, kind: str) -> None:
        found = port(kind)
        if found and name:
            sides = ports.setdefault(name, {})
            sides[found[0]] = found[1] if sides.get(found[0], found[1]) == found[1] else "?"

    for node in nodes:
        kind, start = node.type, node.start_byte
        if start < skip:
            continue
        while stack and start >= stack[-1][0]:
            stack.pop()
        while types and start >= types[-1][0]:
            types.pop()
        line = node.start_point.row + 1
        if kind == "mod_item" and node.child_by_field_name("body") is not None:
            before = node.prev_named_sibling
            if text(node.child_by_field_name("name")) in {"tests", "test"} or before is not None and before.type == "attribute_item" and "cfg(test)" in text(before):
                skip = node.end_byte
        elif kind in {"impl_item", "trait_item"}:
            types.append((node.end_byte, rust_type(text(node.child_by_field_name("type") or node.child_by_field_name("name"))) or "impl"))
        elif kind == "function_item":
            name = text(node.child_by_field_name("name"))
            functions.append([(types[-1][1] + "." if types else "") + name, line, node.end_point.row + 1, start, node.end_byte])
            stack.append((node.end_byte, len(functions) - 1))
        elif kind == "struct_item":
            name = text(node.child_by_field_name("name"))
            for item in getattr(node.child_by_field_name("body"), "named_children", []):
                if item.type == "field_declaration":
                    key, value = text(item.child_by_field_name("name")), text(item.child_by_field_name("type"))
                    if rust_type(value):
                        fields[name + "." + key] = rust_type(value)
                    carry(key, value)
        elif kind == "enum_item":
            enums[text(node.child_by_field_name("name"))] = [text(item.child_by_field_name("name")) for item in getattr(node.child_by_field_name("body"), "named_children", []) if item.type == "enum_variant"]
        elif kind == "parameter":
            name, value = text(node.child_by_field_name("pattern")).removeprefix("mut ").strip(), text(node.child_by_field_name("type"))
            carry(name, value)
            if name.isidentifier() and rust_type(value):
                note(name, rust_type(value))
        elif kind == "let_declaration":
            pattern, value = text(node.child_by_field_name("pattern")).removeprefix("mut ").strip(), node.child_by_field_name("value")
            made = text(value)[:300] if value is not None else ""
            pair = re.fullmatch(r"\(\s*(?:mut\s+)?(\w+)\s*,\s*(?:mut\s+)?(\w+)\s*\)", pattern)
            channel = re.match(r"(?:\w+::)*(?:\w*channel|bounded|unbounded)(?:::<(.+?)>)?\s*\(", made, re.S)
            if pair and channel:
                declared = port(text(node.child_by_field_name("type")))
                channels.append([owner(), line, pair.group(1), pair.group(2), channel.group(1) or (declared[1] if declared else "")])
            elif pattern.isidentifier():
                type_name = rust_type(text(node.child_by_field_name("type")))
                built = re.match(r"(?:\w+::)*([A-Z]\w*)(?:::(?:new|open|load|start|default|with_\w+|from_\w+)\b|\s*\{)", made)
                if type_name or built:
                    note(pattern, type_name or built.group(1))
        elif kind == "for_expression":
            receives.append([owner(), line, squeeze(text(node.child_by_field_name("value")), 80), start])
        elif kind == "scoped_identifier" or kind == "scoped_type_identifier":
            parts = re.sub(r"\s+", "", text(node)).split("::")
            if len(parts) >= 2 and parts[-2][:1].isupper() and parts[-1][:1].isupper():
                up, matched = node.parent, False
                while up is not None and up.type not in {"block", "match_arm", "arguments", "let_declaration"}:
                    if up.type.endswith("_pattern"):
                        matched = True
                        break
                    up = up.parent
                variants.append([owner(), line, parts[-2], parts[-1], int(matched), start])
        elif kind == "call_expression":
            function, arguments = node.child_by_field_name("function"), node.child_by_field_name("arguments")
            if function is not None and function.type == "generic_function":
                function = function.child_by_field_name("function")
            if function is None:
                continue
            args = arguments.named_children if arguments is not None else []
            base, member = "", text(function)
            if function.type == "field_expression":
                whole = text(function.child_by_field_name("value"))
                literal = re.match(r"\(?([A-Z]\w*)\s*\{", whole)  # Room { … }.run()
                base, member = literal.group(1) if literal else re.sub(r"\bself\b", "this", squeeze(whole, 90)), text(function.child_by_field_name("field"))
            elif function.type == "scoped_identifier":
                parts = re.sub(r"\s+", "", member).split("::")
                whole, base, member = member, "this" if parts[-2] == "Self" else parts[-2], parts[-1]
            elif function.type != "identifier":
                continue
            else:
                whole = ""
            calls.append([owner(), base, member, line, "", start])
            span = [arguments.start_byte, arguments.end_byte] if arguments is not None else [start, start]
            if member == "spawn" and (whole.endswith("thread::spawn") or whole == "thread" or "thread::Builder" in whole or "Builder::new" in whole and "thread" in raw[max(0, start - 60):start + 60].decode("utf-8", "replace")):
                name = re.search(r"\.name\(\s*\"([^\"]+)\"", whole)
                spawns.append([owner(), line, *span, "thread", name.group(1) if name else ""])
            elif member in {"spawn_blocking", "background_spawn"} or member == "spawn" and re.search(r"background_executor|rayon|pool", whole):
                spawns.append([owner(), line, *span, "pool", ""])
            elif member == "spawn" and re.match(r"(?:tokio|async_std|smol|tauri::async_runtime)\b", whole):
                spawns.append([owner(), line, *span, "task", ""])
            elif member in {"send", "try_send", "blocking_send", "unbounded_send"} and function.type == "field_expression" and len(args) == 1:
                sends.append([owner(), line, squeeze(whole, 90), squeeze(text(args[0]), 60), start])
            elif member in {"recv", "try_recv", "recv_timeout", "blocking_recv", "try_iter", "iter", "recv_deadline"} and function.type == "field_expression":
                receives.append([owner(), line, squeeze(whole, 90), start])
    # `let shared = this.shared.clone()`: a local copy keeps the name of its field.
    kinds: dict[str, set[str]] = {}
    for key, type_name in fields.items():
        kinds.setdefault(key.split(".")[1], set()).add(type_name)
    for key, found in kinds.items():
        if len(found) == 1:
            values.setdefault(key, next(iter(found)))
    return {"functions": functions, "calls": calls, "urls": [], "routes": [], "mounts": [], "states": [], "fields": fields, "values": values,
            "spawns": spawns, "channels": channels, "ports": ports, "sends": sends, "receives": receives, "enums": enums, "variants": variants}
