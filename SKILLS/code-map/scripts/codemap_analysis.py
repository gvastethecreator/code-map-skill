"""Syntax extraction and conservative module resolution. No source is executed."""

from __future__ import annotations

import ast
from collections import defaultdict
from dataclasses import dataclass, field
import functools
import hashlib
import importlib
import json
from pathlib import Path, PurePosixPath
import posixpath
import re
import sys
from typing import Any, Iterator
import xml.etree.ElementTree as ET

from codemap_common import CodemapError, is_skill_doc
import codemap_facts

JS_EXTENSIONS = {".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"}
TREE_LANGUAGES = {".ts": "typescript", ".tsx": "tsx", ".mts": "typescript", ".cts": "typescript", ".js": "javascript", ".jsx": "javascript", ".mjs": "javascript", ".cjs": "javascript", ".cs": "c_sharp", ".go": "go", ".rs": "rust"}
MAX_SOURCE_BYTES = 2_000_000


@dataclass
class Parsed:
    path: str
    extractor: str
    raw: bytes
    imports: list[dict[str, Any]] = field(default_factory=list)
    calls: list[dict[str, Any]] = field(default_factory=list)
    definitions: dict[str, dict[str, Any]] = field(default_factory=dict)
    exports: dict[str, str] = field(default_factory=dict)
    triggers: list[dict[str, Any]] = field(default_factory=list)
    gaps: list[dict[str, Any]] = field(default_factory=list)
    bindings: dict[str, tuple[str, str]] = field(default_factory=dict)
    reexports: dict[str, tuple[str, str]] = field(default_factory=dict)
    type_reexports: dict[str, tuple[str, str]] = field(default_factory=dict)  # public names, never followed as calls
    star_exports: list[str] = field(default_factory=list)
    package: str = ""
    namespaces: set[str] = field(default_factory=set)
    types: dict[str, str] = field(default_factory=dict)
    usings: list[str] = field(default_factory=list)
    global_usings: list[str] = field(default_factory=list)
    enums: set[str] = field(default_factory=set)
    type_refs: dict[str, dict[str, Any]] = field(default_factory=dict)
    facts: dict[str, Any] = field(default_factory=dict)
    status: str = "analyzed"
    digest: str = field(init=False, default="")

    def __post_init__(self) -> None:
        self.digest = hashlib.sha256(self.raw).hexdigest()

    def location(self, symbol: str, start: int, end: int, **extra: Any) -> dict[str, Any]:
        return {"path": self.path, "symbol": symbol, "start_line": start, "end_line": end,
                "extractor": self.extractor, "source_digest": self.digest, **extra}

    def gap(self, reason: str, symbol: str = "", line: int = 1) -> None:
        self.gaps.append({"path": self.path, "line": line, "reference": symbol, "reason": reason})


def tree_nodes(root: Any) -> Iterator[Any]:
    stack = [root]
    while stack:
        node = stack.pop()
        if node.type == "comment":
            continue
        yield node
        stack.extend(reversed(node.named_children))


def text(node: Any | None, raw: bytes) -> str:
    return raw[node.start_byte:node.end_byte].decode("utf-8", errors="replace") if node is not None else ""


def literal(node: Any | None, raw: bytes) -> str | None:
    if node is None or node.type not in {"string", "string_literal", "interpreted_string_literal", "raw_string_literal", "template_string"}:
        return None
    if any(child.type == "template_substitution" for child in node.named_children):
        return None
    value = text(node, raw)
    try:
        if value.startswith("`"):
            return value[1:-1]
        parsed = ast.literal_eval(value)
        return parsed if isinstance(parsed, str) else None
    except (ValueError, SyntaxError):
        return None


def tree_location(parsed: Parsed, node: Any, **extra: Any) -> dict[str, Any]:
    return parsed.location(text(node, parsed.raw), node.start_point.row + 1, node.end_point.row + 1, **extra)


def owner(node: Any, raw: bytes) -> str:
    parent = node.parent
    while parent is not None:
        if parent.type in {"function_declaration", "generator_function_declaration", "method_declaration", "function_item"}:
            return text(parent.child_by_field_name("name"), raw) or "<anonymous>"
        if parent.type in {"arrow_function", "function_expression"}:
            binding = parent.parent
            return text(binding.child_by_field_name("name"), raw) if binding and binding.type == "variable_declarator" else f"@{parent.start_point.row + 1}"
        parent = parent.parent
    return "<module>"


def top_level(node: Any) -> bool:
    parent = node.parent
    while parent is not None:
        if parent.type in {"function_declaration", "function_expression", "arrow_function", "class_body", "method_definition"}:
            return False
        parent = parent.parent
    return True


def shadows(node: Any, name: str, raw: bytes, cache: dict[tuple[str, int, int], set[str]] | None = None) -> bool:
    cache = {} if cache is None else cache
    parent = node.parent
    while parent is not None:
        key = (parent.type, parent.start_byte, parent.end_byte)
        if parent.type in {"function_declaration", "function_expression", "arrow_function", "method_definition"}:
            if key not in cache:
                parameters = parent.child_by_field_name("parameters") or parent.child_by_field_name("parameter")
                cache[key] = {text(item, raw) for item in tree_nodes(parameters) if item.type in {"identifier", "shorthand_property_identifier_pattern"}} if parameters else set()
            if name in cache[key]:
                return True
        if parent.type == "statement_block":
            if key not in cache:
                cache[key] = {text(item.child_by_field_name("name"), raw) for item in tree_nodes(parent) if item.type == "variable_declarator"}
            if name in cache[key]:
                return True
        parent = parent.parent
    return False


@functools.lru_cache(maxsize=None)
def parser_for(language: str) -> Any:
    try:
        from tree_sitter import Language, Parser
        package = "typescript" if language in {"typescript", "tsx"} else language
        grammar = importlib.import_module("tree_sitter_" + package)
        factory = getattr(grammar, "language_" + language) if package == "typescript" else grammar.language
        return Parser(Language(factory()))
    except ImportError as error:
        raise CodemapError("syntax dependencies are missing; install the skill's requirements.txt with this Python interpreter") from error


def parse_javascript(parsed: Parsed, root: Any) -> None:
    raw = parsed.raw
    nodes = list(tree_nodes(root))
    parsed.facts = codemap_facts.javascript(nodes, raw)
    for node in nodes:
        name = node.child_by_field_name("name")
        if name and node.type in {"function_declaration", "generator_function_declaration", "class_declaration", "variable_declarator", "interface_declaration", "type_alias_declaration", "enum_declaration"} and top_level(node):
            symbol = text(name, raw)
            if name.type not in {"object_pattern", "array_pattern"}:
                parsed.definitions[symbol] = tree_location(parsed, name, kind="definition")
        if node.type == "export_statement" and node.child_by_field_name("source") is None:
            declaration = node.child_by_field_name("declaration")
            if declaration:
                declarations = [declaration] if declaration.type != "lexical_declaration" else declaration.named_children
                for entry in declarations:
                    declared = entry.child_by_field_name("name")
                    if declared:
                        symbol = text(declared, raw)
                        parsed.exports["default" if text(node, raw).startswith("export default ") else symbol] = symbol
            for clause in node.named_children:
                if clause.type == "export_clause":
                    for entry in clause.named_children:
                        name = entry.child_by_field_name("name")
                        alias = entry.child_by_field_name("alias") or name
                        if name and alias:
                            parsed.exports[text(alias, raw)] = text(name, raw)
        if node.type not in {"import_statement", "export_statement"}:
            continue
        source = node.child_by_field_name("source")
        specifier = literal(source, raw)
        if specifier is None:
            continue
        location = tree_location(parsed, node, kind="import")
        type_only = text(node, raw).lstrip().startswith(("import type ", "export type "))
        parsed.imports.append({"specifier": specifier, "location": location, "type_only": type_only})
        clauses = [item for item in node.named_children if item.type == "export_clause"]
        for entry in (item for clause in clauses for item in clause.named_children):
            name = entry.child_by_field_name("name")
            if name and (type_only or text(entry, raw).startswith("type ")):
                parsed.type_reexports[text(entry.child_by_field_name("alias") or name, raw)] = (specifier, text(name, raw))
        if type_only:
            continue
        if node.type == "export_statement":
            namespace = next((item for item in node.named_children if item.type == "namespace_export"), None)
            if namespace:
                identifier = next((item for item in namespace.named_children if item.type in {"identifier", "string"}), None)
                if identifier:
                    parsed.reexports[text(identifier, raw)] = (specifier, "*")
            elif not clauses:
                parsed.star_exports.append(specifier)
            for clause in clauses:
                for entry in clause.named_children:
                    name = entry.child_by_field_name("name")
                    alias = entry.child_by_field_name("alias") or name
                    if name and alias and not text(entry, raw).startswith("type "):
                        parsed.reexports[text(alias, raw)] = (specifier, text(name, raw))
            continue
        for part in node.named_children:
            if part.type != "import_clause":
                continue
            for clause in part.named_children:
                if clause.type == "identifier":
                    parsed.bindings[text(clause, raw)] = (specifier, "default")
                elif clause.type == "namespace_import":
                    identifier = next((item for item in clause.named_children if item.type == "identifier"), None)
                    if identifier:
                        parsed.bindings[text(identifier, raw)] = (specifier, "*")
                elif clause.type == "named_imports":
                    for item in clause.named_children:
                        imported = item.child_by_field_name("name")
                        alias = item.child_by_field_name("alias") or imported
                        if imported and alias and not type_only and not text(item, raw).startswith("type "):
                            parsed.bindings[text(alias, raw)] = (specifier, text(imported, raw))
    scopes: dict[tuple[str, int, int], set[str]] = {}
    for node in nodes:
        if node.type != "call_expression":
            continue
        function = node.child_by_field_name("function")
        arguments = node.child_by_field_name("arguments")
        args = arguments.named_children if arguments else []
        name = text(function, raw)
        if name in {"require", "import"}:
            if name == "require" and (name in parsed.definitions or shadows(node, name, raw, scopes)):
                parsed.gap("shadowed-require", name, node.start_point.row + 1)
                continue
            specifier = literal(args[0], raw) if args else None
            if specifier is None:
                parsed.gap("dynamic-import", text(node, raw), node.start_point.row + 1)
                continue
            parsed.imports.append({"specifier": specifier, "location": tree_location(parsed, node, kind="import"), "type_only": False})
            declaration = node.parent
            if declaration and declaration.type == "variable_declarator":
                binding = declaration.child_by_field_name("name")
                if binding.type == "identifier":
                    parsed.bindings[text(binding, raw)] = (specifier, "*")
                elif binding.type == "object_pattern":
                    for item in binding.named_children:
                        key = item.child_by_field_name("key") or item
                        value = item.child_by_field_name("value") or item
                        parsed.bindings[text(value, raw)] = (specifier, text(key, raw))
            continue
        if function is None:
            continue
        base = text(function.child_by_field_name("object"), raw) if function.type == "member_expression" else name
        member = text(function.child_by_field_name("property"), raw) if function.type == "member_expression" else ""
        if base in parsed.bindings or name in parsed.definitions:
            if shadows(node, base, raw, scopes):
                parsed.gap("shadowed-call-binding", name, node.start_point.row + 1)
            else:
                parsed.calls.append({"name": base, "member": member, "owner": owner(node, raw), "location": tree_location(parsed, node, kind="call")})
        if member.lower() in {"get", "post", "put", "patch", "delete", "options", "head", "use"} and len(args) >= 2:
            route = literal(args[0], raw)
            handler = text(args[-1], raw)
            if route is not None and args[-1].type == "identifier" and (handler in parsed.definitions or handler in parsed.bindings):
                parsed.triggers.append({"label": f"route registration {member.upper()} {route}", "handler": handler,
                                        "location": tree_location(parsed, node, kind="trigger"), "kind": "route-registration"})


def parse_python(parsed: Parsed) -> None:
    source = parsed.raw.decode("utf-8-sig")
    root = ast.parse(source, filename=parsed.path)
    lines = re.findall(r"[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$", source)
    scopes: dict[int, set[str]] = {}

    def segment(node: ast.AST) -> str:
        """Equivalent to ast.get_source_segment without re-splitting the source per node."""
        if getattr(node, "end_lineno", None) is None or node.end_col_offset is None:
            return ""
        first, last = node.lineno - 1, node.end_lineno - 1
        if first == last:
            return lines[first].encode()[node.col_offset:node.end_col_offset].decode()
        return "".join([lines[first].encode()[node.col_offset:].decode(), *lines[first + 1:last], lines[last].encode()[:node.end_col_offset].decode()])

    def location(node: ast.AST, kind: str) -> dict[str, Any]:
        return parsed.location(segment(node), node.lineno, node.end_lineno, kind=kind)

    for node in root.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            parsed.definitions[node.name] = location(node, "definition")
    parents = {child: node for node in ast.walk(root) for child in ast.iter_child_nodes(node)}
    for node in ast.walk(root):
        if isinstance(node, ast.Import):
            for alias in node.names:
                parsed.imports.append({"specifier": alias.name, "location": location(node, "import"), "type_only": False})
                if parents.get(node) is root:
                    parsed.bindings[alias.asname or alias.name.split(".")[0]] = (alias.name, "*")
        elif isinstance(node, ast.ImportFrom):
            module = "." * node.level + (node.module or "")
            for alias in node.names:
                parsed.imports.append({"specifier": module, "imported": alias.name, "location": location(node, "import"), "type_only": False})
                if parents.get(node) is root and alias.name != "*":
                    parsed.bindings[alias.asname or alias.name] = (module, alias.name)
        elif isinstance(node, ast.Call):
            base = node.func.id if isinstance(node.func, ast.Name) else node.func.value.id if isinstance(node.func, ast.Attribute) and isinstance(node.func.value, ast.Name) else ""
            if base not in parsed.bindings and base not in parsed.definitions:
                continue
            enclosing = parents.get(node)
            blocked = False
            while enclosing is not None and not isinstance(enclosing, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
                enclosing = parents.get(enclosing)
            if enclosing is not None:
                if id(enclosing) not in scopes:
                    bound = {arg.arg for arg in [*enclosing.args.posonlyargs, *enclosing.args.args, *enclosing.args.kwonlyargs]}
                    bound.update(item.id for item in ast.walk(enclosing) if isinstance(item, ast.Name) and isinstance(item.ctx, ast.Store))
                    scopes[id(enclosing)] = bound
                blocked = base in scopes[id(enclosing)]
            if blocked:
                parsed.gap("shadowed-call-binding", base, node.lineno)
                continue
            parsed.calls.append({"name": base, "member": node.func.attr if isinstance(node.func, ast.Attribute) else "",
                                 "owner": getattr(enclosing, "name", "<module>"), "location": location(node, "call")})
    for node in root.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            for decorator in node.decorator_list:
                if isinstance(decorator, ast.Call) and isinstance(decorator.func, ast.Attribute) and decorator.func.attr in {"get", "post", "put", "patch", "delete", "route"} and decorator.args and isinstance(decorator.args[0], ast.Constant) and isinstance(decorator.args[0].value, str):
                    parsed.triggers.append({"label": f"route registration {decorator.func.attr.upper()} {decorator.args[0].value}", "handler": node.name, "location": location(decorator, "trigger"), "kind": "route-registration"})
        if isinstance(node, ast.If) and isinstance(node.test, ast.Compare) and isinstance(node.test.left, ast.Name) and node.test.left.id == "__name__" and len(node.test.ops) == 1 and isinstance(node.test.ops[0], ast.Eq) and len(node.test.comparators) == 1 and isinstance(node.test.comparators[0], ast.Constant) and node.test.comparators[0].value == "__main__":
            for statement in node.body:
                if isinstance(statement, ast.Expr) and isinstance(statement.value, ast.Call) and isinstance(statement.value.func, ast.Name):
                    parsed.triggers.append({"label": "Python __main__", "handler": statement.value.func.id, "location": location(node.test, "trigger"), "kind": "main-guard"})


def rust_use_paths(value: str) -> list[str]:
    """Expand `a::{b, c::{d as e, self}, f::*}` into plain module paths."""
    return [path for path, _ in rust_use_bindings(value)]


def rust_use_bindings(value: str) -> list[tuple[str, str | None]]:
    """Expand a use tree into (path, bound name); globs bind no name."""
    value = re.sub(r"\s+as\s+", "@", value)
    value = re.sub(r"\s+", "", value)

    def split(body: str) -> list[str]:
        parts, depth, start = [], 0, 0
        for index, char in enumerate(body):
            depth += char == "{"
            depth -= char == "}"
            if char == "," and depth == 0:
                parts.append(body[start:index])
                start = index + 1
        parts.append(body[start:])
        return [part for part in parts if part]

    def leaf(path: str) -> tuple[str, str | None]:
        path, _, alias = path.partition("@")
        if path == "*" or path.endswith("::*"):
            return path.removesuffix("*").removesuffix("::"), None
        path = path.removesuffix("::self")
        return path, alias or path.rsplit("::", 1)[-1]

    def expand(path: str) -> list[str]:
        if "{" not in path:
            return [path]
        start = path.index("{")
        prefix, body = path[:start], path[start + 1:path.rindex("}")]
        return [prefix.rstrip(":") + item.removeprefix("self") if item.split("@", 1)[0] == "self" else prefix + item for part in split(body) for item in expand(part)]

    return [(path, alias) for path, alias in map(leaf, expand(value)) if path]


def rust_file_path(node: Any, value: str) -> str:
    """Rewrite `super` that only leaves inline `mod x { }` blocks to the file's own module."""
    inline = 0
    parent = node.parent
    while parent is not None:
        inline += parent.type == "mod_item" and parent.child_by_field_name("body") is not None
        parent = parent.parent
    segments, depth = value.split("::"), inline
    while depth and segments and segments[0] == "super":
        segments, depth = segments[1:], depth - 1
    if depth < inline and (not segments or segments[0] != "super"):
        segments = ["self", *segments]
    return "::".join(segments)


def go_type(node: Any | None, raw: bytes) -> str:
    """Local named type of a Go type or value expression, or empty."""
    while node is not None and node.type in {"pointer_type", "unary_expression", "parenthesized_expression"}:
        node = node.child_by_field_name("operand") or (node.named_children[-1] if node.named_children else None)
    if node is not None and node.type == "composite_literal":
        node = node.child_by_field_name("type")
    return text(node, raw) if node is not None and node.type == "type_identifier" else ""


def go_scope_types(function: Any, raw: bytes) -> dict[str, str]:
    types: dict[str, str | None] = {}

    def bind(name: str, kind: str) -> None:
        types[name] = kind if types.get(name, kind) == kind else None

    for item in tree_nodes(function):
        if item.type == "parameter_declaration":
            kind = go_type(item.child_by_field_name("type"), raw)
            for name in (child for child in item.named_children if child.type == "identifier"):
                bind(text(name, raw), kind)
        elif item.type == "var_spec":
            kind = go_type(item.child_by_field_name("type"), raw)
            values = item.child_by_field_name("value")
            names = [child for child in item.named_children if child.type == "identifier"]
            for index, name in enumerate(names):
                bind(text(name, raw), kind or (go_type(values.named_children[index], raw) if values and index < len(values.named_children) else ""))
        elif item.type == "short_var_declaration":
            left, right = item.child_by_field_name("left"), item.child_by_field_name("right")
            for index, name in enumerate(left.named_children if left else []):
                value = right.named_children[index] if right and index < len(right.named_children) else None
                bind(text(name, raw), go_type(value, raw))
    return {name: kind or "" for name, kind in types.items()}


def parse_other_tree(parsed: Parsed, root: Any, language: str) -> None:
    raw = parsed.raw
    nodes = list(tree_nodes(root))
    if language == "rust":
        parsed.facts = codemap_facts.rust(nodes, raw)
    for node in nodes:
        name = node.child_by_field_name("name")
        if name and node.type in {"function_declaration", "function_item", "class_declaration", "struct_item", "enum_item", "method_declaration", "interface_declaration"}:
            parsed.definitions[text(name, raw)] = tree_location(parsed, name, kind="definition")
            if node.type == "enum_item":
                parsed.enums.add(text(name, raw))
        if language == "go" and node.type == "import_spec":
            path = node.child_by_field_name("path")
            value = literal(path, raw)
            if value:
                parsed.imports.append({"specifier": value, "location": tree_location(parsed, node, kind="import"), "type_only": False})
                alias = text(node.child_by_field_name("name"), raw) or value.rsplit("/", 1)[-1]
                if alias not in {"_", "."}:
                    parsed.bindings[alias] = (value, "*")
        elif language == "go" and node.type == "method_declaration" and name:
            receiver = node.child_by_field_name("receiver")
            declaration = next((item for item in receiver.named_children if item.type == "parameter_declaration"), None) if receiver else None
            kind = go_type(declaration.child_by_field_name("type"), raw) if declaration else ""
            if kind:
                parsed.definitions[f"{kind}.{text(name, raw)}"] = tree_location(parsed, name, kind="definition")
        elif language == "rust" and node.type == "use_declaration":
            for value, alias in rust_use_bindings(text(node.child_by_field_name("argument"), raw)):
                value = rust_file_path(node, value)
                parsed.imports.append({"specifier": value, "location": tree_location(parsed, node, kind="import"), "type_only": False})
                if alias and alias != "_":
                    parsed.bindings[alias] = (value, "*")
        elif language == "rust" and node.type == "mod_item":
            value = text(node.child_by_field_name("name"), raw)
            if value and node.child_by_field_name("body") is None:
                parsed.imports.append({"specifier": value, "location": tree_location(parsed, node, kind="import"), "type_only": False})
                parsed.bindings.setdefault(value, ("self::" + value, "*"))
    if language == "go":
        parse_go_calls(parsed, root, nodes)
    elif language == "rust":
        parse_rust_calls(parsed, nodes)
    else:
        parse_csharp(parsed, nodes)


def parse_go_calls(parsed: Parsed, root: Any, nodes: list[Any]) -> None:
    raw = parsed.raw
    package = next((item for item in root.named_children if item.type == "package_clause"), None)
    parsed.package = text(package, raw).split()[-1] if package is not None else ""
    scopes: dict[tuple[int, int], dict[str, str]] = {}
    for node in nodes:
        if node.type != "call_expression" or (function := node.child_by_field_name("function")) is None:
            continue
        enclosing = node.parent
        while enclosing is not None and enclosing.type not in {"function_declaration", "method_declaration", "func_literal"}:
            enclosing = enclosing.parent
        key = (enclosing.start_byte, enclosing.end_byte) if enclosing is not None else (0, 0)
        if key not in scopes:
            scopes[key] = go_scope_types(enclosing, raw) if enclosing is not None else {}
        local = scopes[key]
        call = {"owner": owner(node, raw), "location": tree_location(parsed, node, kind="call")}
        if function.type == "selector_expression":
            base, member = text(function.child_by_field_name("operand"), raw), text(function.child_by_field_name("field"), raw)
            if base in local and base in parsed.bindings:
                parsed.gap("shadowed-call-binding", base, node.start_point.row + 1)
                continue
            if base in local:
                if local[base]:
                    parsed.calls.append({**call, "name": base, "member": "", "package_symbol": f"{local[base]}.{member}"})
                continue
            if base in parsed.bindings:
                parsed.calls.append({**call, "name": base, "member": member})
        elif function.type == "identifier" and (name := text(function, raw)) not in local:
            if name in parsed.definitions:
                parsed.calls.append({**call, "name": name, "member": ""})
            else:
                parsed.calls.append({**call, "name": name, "member": "", "package_symbol": name})
    if parsed.package == "main" and "main" in parsed.definitions:
        parsed.triggers.append({"label": "Go main", "handler": "main", "location": tree_location(parsed, package, kind="trigger"), "kind": "main-function"})


def parse_rust_calls(parsed: Parsed, nodes: list[Any]) -> None:
    raw = parsed.raw
    for node in nodes:
        if node.type != "call_expression" or (function := node.child_by_field_name("function")) is None:
            continue
        call = {"owner": owner(node, raw), "location": tree_location(parsed, node, kind="call")}
        if function.type == "identifier":
            name = text(function, raw)
            if name in parsed.bindings:
                path = parsed.bindings[name][0]
                parsed.calls.append({**call, "name": name, "member": "", "specifier": path, "symbol": path.rsplit("::", 1)[-1]})
            elif name in parsed.definitions:
                parsed.calls.append({**call, "name": name, "member": ""})
        elif function.type == "scoped_identifier":
            segments = re.sub(r"\s+", "", text(function, raw)).split("::")
            if "<" in text(function, raw) or len(segments) < 2:
                continue
            head = segments[0]
            if head in {"crate", "self", "super"}:
                specifier = rust_file_path(node, "::".join(segments))
            elif head in parsed.bindings:
                specifier = "::".join([parsed.bindings[head][0], *segments[1:]])
            else:
                continue
            parsed.calls.append({**call, "name": head, "member": segments[-1], "specifier": specifier, "symbol": segments[-1], "owner_type": segments[-2]})
    if "main" in parsed.definitions and (PurePosixPath(parsed.path).name == "main.rs" or "/bin/" in "/" + parsed.path):
        location = parsed.definitions["main"]
        parsed.triggers.append({"label": "Rust main", "handler": "main", "location": {**location, "kind": "trigger"}, "kind": "main-function"})


CSHARP_TYPES = {"class_declaration", "struct_declaration", "interface_declaration", "record_declaration", "record_struct_declaration", "enum_declaration"}


def csharp_type_name(node: Any | None, raw: bytes) -> str:
    if node is None:
        return ""
    if node.type == "generic_name":
        node = next((item for item in node.named_children if item.type == "identifier"), None)
    elif node.type == "nullable_type":
        return csharp_type_name(node.named_children[0] if node.named_children else None, raw)
    elif node.type == "qualified_name":
        node = node.child_by_field_name("name")
    return text(node, raw) if node is not None and node.type == "identifier" else ""


def csharp_namespace(node: Any, raw: bytes, file_namespace: str) -> str:
    parts = []
    parent = node.parent
    while parent is not None:
        if parent.type == "namespace_declaration":
            parts.append(text(parent.child_by_field_name("name"), raw))
        parent = parent.parent
    return ".".join(item for item in [file_namespace, *reversed(parts)] if item)


def parse_csharp(parsed: Parsed, nodes: list[Any]) -> None:
    raw = parsed.raw
    file_scoped = next((item for item in nodes if item.type == "file_scoped_namespace_declaration"), None)
    file_namespace = text(file_scoped.child_by_field_name("name"), raw) if file_scoped is not None else ""
    parsed.namespaces = {file_namespace} if file_namespace else set()
    variables: dict[str, str | None] = {}

    def bind(name: str, kind: str) -> None:
        if kind:
            variables[name] = kind if variables.get(name, kind) == kind else None

    for node in nodes:
        if node.type == "namespace_declaration":
            outer = csharp_namespace(node, raw, file_namespace)
            parsed.namespaces.add(".".join(item for item in (outer, text(node.child_by_field_name("name"), raw)) if item))
        elif node.type in CSHARP_TYPES and (name := node.child_by_field_name("name")) is not None:
            type_name = text(name, raw)
            parsed.types[type_name] = csharp_namespace(node, raw, file_namespace)
            parsed.definitions[type_name] = tree_location(parsed, name, kind="definition")
        elif node.type in {"method_declaration", "constructor_declaration"} and (name := node.child_by_field_name("name")) is not None:
            container = node.parent
            while container is not None and container.type not in CSHARP_TYPES:
                container = container.parent
            if container is not None:
                parsed.definitions[f"{text(container.child_by_field_name('name'), raw)}.{text(name, raw)}"] = tree_location(parsed, name, kind="definition")
        elif node.type == "using_directive":
            if any(item.type == "name_equals" for item in node.named_children) or text(node, raw).lstrip().startswith(("using static", "global using static")):
                parsed.gap("csharp-alias-or-static-using-not-resolved", text(node, raw).strip(), node.start_point.row + 1)
                continue
            candidates = [item for item in node.named_children if item.type in {"identifier", "qualified_name"}]
            if candidates:
                parsed.usings.append(text(candidates[-1], raw))
                if text(node, raw).lstrip().startswith("global "):
                    parsed.global_usings.append(text(candidates[-1], raw))
                parsed.imports.append({"specifier": text(candidates[-1], raw), "location": tree_location(parsed, node, kind="import"), "type_only": True})
        elif node.type == "variable_declaration":
            kind = node.child_by_field_name("type")
            for declarator in (item for item in node.named_children if item.type == "variable_declarator"):
                value = next((item for item in declarator.named_children if item.type == "object_creation_expression"), None)
                declared = csharp_type_name(value.child_by_field_name("type"), raw) if kind is not None and kind.type == "implicit_type" and value is not None else csharp_type_name(kind, raw)
                bind(text(declarator.child_by_field_name("name"), raw), declared)
        elif node.type == "parameter":
            bind(text(node.child_by_field_name("name"), raw), csharp_type_name(node.child_by_field_name("type"), raw))
        elif node.type == "property_declaration":
            bind(text(node.child_by_field_name("name"), raw), csharp_type_name(node.child_by_field_name("type"), raw))
    for node in nodes:
        if node.type == "identifier" and node.parent is not None and node.parent.type not in CSHARP_TYPES | {"namespace_declaration", "qualified_name", "using_directive", "variable_declarator", "parameter", "method_declaration"}:
            parsed.type_refs.setdefault(text(node, raw), tree_location(parsed, node, kind="type-reference"))
        if node.type != "invocation_expression" or (function := node.child_by_field_name("function")) is None:
            continue
        call = {"owner": owner(node, raw), "location": tree_location(parsed, node, kind="call")}
        if function.type == "member_access_expression":
            target, member = function.child_by_field_name("expression"), text(function.child_by_field_name("name"), raw)
            base = text(target, raw).removeprefix("this.")
            if base in variables:
                if variables[base]:
                    parsed.calls.append({**call, "name": base, "member": member, "csharp_type": variables[base]})
                else:
                    parsed.gap("ambiguous-variable-type", base, node.start_point.row + 1)
            elif target is not None and target.type == "identifier":
                parsed.calls.append({**call, "name": base, "member": member, "csharp_type": base})
        elif function.type == "identifier" and text(function, raw) != "nameof":
            container = node.parent
            while container is not None and container.type not in CSHARP_TYPES:
                container = container.parent
            if container is not None:
                parsed.calls.append({**call, "name": text(function, raw), "member": text(function, raw), "csharp_type": text(container.child_by_field_name("name"), raw)})


def parse_file(path: str, raw: bytes) -> Parsed:
    suffix = PurePosixPath(path).suffix.lower()
    language = TREE_LANGUAGES.get(suffix)
    extractor = "python-ast" if suffix == ".py" else f"tree-sitter-{language}" if language else "inventory"
    parsed = Parsed(path, extractor, raw)
    if len(raw) > MAX_SOURCE_BYTES:
        parsed.status = "too-large"
        parsed.gap("source-size-limit")
        return parsed
    try:
        if suffix == ".py":
            parse_python(parsed)
        elif language:
            tree = parser_for(language).parse(raw)
            if tree.root_node.has_error:
                parsed.status = "parse-error"
                error = next((item for item in tree_nodes(tree.root_node) if item.is_error or item.is_missing), tree.root_node)
                parsed.gap("syntax-error", text(error, raw)[:160], error.start_point.row + 1)
                return parsed
            if suffix in JS_EXTENSIONS:
                parse_javascript(parsed, tree.root_node)
            else:
                parse_other_tree(parsed, tree.root_node, language)
        elif PurePosixPath(path).name == "package.json":
            parsed.extractor = "json-manifest"
            manifest = json.loads(raw)
            if not isinstance(manifest, dict):
                raise ValueError("manifest must contain an object")
            for key in ("main", "module", "types", "bin"):
                values = manifest.get(key, {})
                if isinstance(values, str):
                    values = {key: values}
                if isinstance(values, dict):
                    for value in values.values():
                        if isinstance(value, str):
                            parsed.imports.append({"specifier": "./" + value.removeprefix("./"), "location": parsed.location(value, 1, len(raw.splitlines()), kind="manifest-entry", field=key), "type_only": key == "types"})
        elif suffix == ".csproj":
            parsed.extractor = "xml-project"
            root = ET.fromstring(raw)
            for item in root.iter():
                if item.tag.rsplit("}", 1)[-1] == "ProjectReference" and item.get("Include"):
                    value = item.get("Include").replace("\\", "/")
                    parsed.imports.append({"specifier": value if value.startswith(".") else "./" + value, "location": parsed.location(item.get("Include"), 1, len(raw.splitlines()), kind="project-reference"), "type_only": False})
        elif is_skill_doc(path):
            parsed.extractor = "skill-links"
            content = raw.decode("utf-8-sig")
            # Only explicit local Markdown links establish a document reference.
            for index, line in enumerate(content.splitlines(), 1):
                for match in re.finditer(r"\[[^\]]+\]\(([^\s)]+SKILL\.md)(?:#[^)]*)?\)", line):
                    value = match.group(1)
                    if "://" not in value:
                        parsed.imports.append({"specifier": value if value.startswith(".") else "./" + value, "location": parsed.location(match.group(0), index, index, kind="skill-link"), "type_only": False})
        elif PurePosixPath(path).name.lower().startswith(("tsconfig", "jsconfig")) or PurePosixPath(path).name.lower() in {"go.mod", "cargo.toml", "pyproject.toml", "requirements.txt"}:
            parsed.status = "configuration"
            parsed.extractor = "configuration"
        else:
            parsed.status = "unsupported"
            parsed.gap("unsupported-language", suffix or "no-extension")
    except (SyntaxError, UnicodeError, ValueError, ET.ParseError) as error:
        parsed.status = "parse-error"
        parsed.gap("syntax-error", str(error)[:180], getattr(error, "lineno", 1) or 1)
    return parsed


def jsonc(raw: bytes) -> dict[str, Any]:
    """Remove JSONC comments outside strings, preserving strings and line structure."""
    value = raw.decode("utf-8-sig")
    out: list[str] = []
    index = 0
    quoted = False
    while index < len(value):
        char = value[index]
        if quoted:
            out.append(char)
            if char == "\\" and index + 1 < len(value):
                index += 1
                out.append(value[index])
            elif char == '"':
                quoted = False
        elif char == '"':
            quoted = True
            out.append(char)
        elif value[index:index + 2] == "//":
            end = value.find("\n", index)
            index = len(value) if end < 0 else end - 1
        elif value[index:index + 2] == "/*":
            end = value.find("*/", index + 2)
            if end < 0:
                raise ValueError("unterminated JSONC comment")
            out.append("\n" * value[index:end].count("\n"))
            index = end + 1
        else:
            out.append(char)
        index += 1
    cleaned = "".join(out)
    out, quoted, escaped = [], False, False
    for index, char in enumerate(cleaned):
        if quoted:
            out.append(char)
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                quoted = False
        elif char == '"':
            quoted = True
            out.append(char)
        elif char != "," or not cleaned[index + 1:].lstrip().startswith(("}", "]")):
            out.append(char)
    result = json.loads("".join(out))
    if not isinstance(result, dict):
        raise ValueError("configuration must contain an object")
    return result


class Resolver:
    def __init__(self, parsed: dict[str, Parsed]):
        self.parsed = parsed
        self.files = set(parsed)
        self.configs: dict[str, dict[str, Any]] = {}
        self.packages: dict[str, str] = {}
        self.gaps: list[dict[str, Any]] = []
        self.memo: dict[tuple[str, str, str, str], tuple[list[str], str | None]] = {}
        self.tsconfigs = sorted(p for p in self.files if PurePosixPath(p).name in {"tsconfig.json", "jsconfig.json"})
        self.cargo_dirs = [posixpath.dirname(p) for p in self.files if PurePosixPath(p).name == "Cargo.toml"]
        # `use other_crate::x` stays inside the repository when a manifest here declares that crate.
        self.crates: dict[str, str] = {}
        for path in self.files:
            if PurePosixPath(path).name == "Cargo.toml":
                for section, name in re.findall(r'(?ms)^\[(package|lib)\][^\[]*?^name\s*=\s*"([^"]+)"', parsed[path].raw.decode("utf-8", errors="replace")):
                    self.crates[name.replace("-", "_")] = posixpath.join(posixpath.dirname(path), "src")
        self.gomods: dict[str, str | None] = {}
        self.by_dir: dict[str, list[str]] = defaultdict(list)
        for path in sorted(self.files):
            self.by_dir[posixpath.dirname(path)].append(path)
            if PurePosixPath(path).name == "go.mod":
                match = re.search(r"(?m)^module\s+(\S+)", parsed[path].raw.decode("utf-8", errors="replace"))
                self.gomods[path] = match.group(1) if match else None
        self.cs_types: dict[tuple[str, str], list[str]] = defaultdict(list)
        self.cs_namespaces: set[str] = set()
        self.cs_global_usings: set[str] = set()
        for path, item in parsed.items():
            for namespace in item.namespaces:
                self.cs_namespaces.update(".".join(namespace.split(".")[:count]) for count in range(1, namespace.count(".") + 2))
            for name, namespace in item.types.items():
                self.cs_types[(namespace, name)].append(path)
            self.cs_global_usings.update(item.global_usings)
        for path, item in parsed.items():
            if PurePosixPath(path).name == "package.json":
                try:
                    name = json.loads(item.raw).get("name")
                    if name:
                        self.packages[name] = path
                except (ValueError, AttributeError):
                    pass

    def config(self, path: str, visiting: set[str] | None = None) -> dict[str, Any]:
        if path in self.configs:
            return self.configs[path]
        visiting = set(visiting or ())
        if path in visiting:
            raise ValueError("cyclic tsconfig extends")
        visiting.add(path)
        data = jsonc(self.parsed[path].raw)
        parent: dict[str, Any] = {}
        if data.get("extends"):
            if not isinstance(data["extends"], str) or not data["extends"].startswith("."):
                raise ValueError("package or multiple tsconfig extends are not supported")
            inherited = posixpath.normpath(posixpath.join(posixpath.dirname(path), data["extends"]))
            if not inherited.endswith(".json"):
                inherited += ".json"
            if inherited not in self.parsed:
                raise ValueError(f"tsconfig base is outside the inventory: {inherited}")
            parent = self.config(inherited, visiting)
        options = data.get("compilerOptions", {})
        if not isinstance(options, dict):
            raise ValueError("compilerOptions must be an object")
        directory = posixpath.dirname(path)
        base = posixpath.normpath(posixpath.join(directory, options["baseUrl"])) if "baseUrl" in options else parent.get("base", directory)
        result = {"base": base, "paths_base": base if "baseUrl" in options else directory, "paths": options.get("paths", parent.get("paths", {})), "base_url_set": "baseUrl" in options or parent.get("base_url_set", False)}
        if "paths" not in options and parent:
            result["paths_base"] = parent["paths_base"]
        if not isinstance(result["paths"], dict):
            raise ValueError("compilerOptions.paths must be an object")
        self.configs[path] = result
        return result

    def candidate(self, value: str) -> str | None:
        value = posixpath.normpath(value)
        if value.startswith("../") or value.startswith("/"):
            return None
        candidates = [value]
        suffix = PurePosixPath(value).suffix
        if suffix in {".js", ".jsx", ".mjs", ".cjs"}:
            base = str(PurePosixPath(value).with_suffix(""))
            candidates = [base + extension for extension in (".ts", ".tsx", ".mts", ".cts")] + candidates
        candidates.extend(value + extension for extension in (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".rs", ".csproj"))
        candidates.extend(value + "/index" + extension for extension in (".ts", ".tsx", ".js", ".jsx"))
        candidates.extend((value + "/__init__.py", value + "/mod.rs"))
        return next((candidate for candidate in candidates if candidate in self.files), None)

    def resolve(self, source: str, specifier: str, imported: str = "") -> tuple[list[str], str | None]:
        key = (posixpath.dirname(source), "_test.go" if source.endswith("_test.go") else PurePosixPath(source).suffix.lower(), specifier, imported)
        if key not in self.memo:
            self.memo[key] = self._resolve(source, specifier, imported)
        targets, reason = self.memo[key]
        return list(targets), reason

    def _resolve(self, source: str, specifier: str, imported: str = "") -> tuple[list[str], str | None]:
        suffix = PurePosixPath(source).suffix.lower()
        directory = posixpath.dirname(source)
        if suffix == ".py":
            level = len(specifier) - len(specifier.lstrip("."))
            module = specifier.lstrip(".").replace(".", "/")
            base_dir = directory if level else ""
            for _ in range(max(0, level - 1)):
                base_dir = posixpath.dirname(base_dir)
            base = posixpath.normpath(posixpath.join(base_dir, module))
            candidates = [base, "src/" + base]
            if imported:
                candidates = [base + "/" + imported, "src/" + base + "/" + imported] + candidates
            for candidate in candidates:
                target = self.candidate(candidate)
                if target:
                    return [target], None
            if level:
                return [], "unresolved-local-import"
            return ["external:python:" + specifier.split(".")[0]], None
        if suffix == ".go":
            mods = [p for p in self.gomods if not posixpath.dirname(p) or source.startswith(posixpath.dirname(p) + "/")]
            if mods:
                mod = max(mods, key=len)
                module = self.gomods[mod]
                if module and (specifier == module or specifier.startswith(module + "/")):
                    target_dir = posixpath.normpath(posixpath.join(posixpath.dirname(mod), specifier[len(module):].lstrip("/")))
                    targets = [p for p in self.by_dir.get("" if target_dir == "." else target_dir, []) if p.endswith(".go") and (source.endswith("_test.go") or not p.endswith("_test.go"))]
                    return targets, None if targets else "unresolved-local-import"
            return ["external:go:" + specifier], None
        if suffix == ".rs":
            if "{" in specifier or "*" in specifier:
                return [], "rust-grouped-import-not-resolved"
            parts = specifier.split("::")
            crate_root = self.rust_crate_root(source)
            module = self.rust_module_dir(source, crate_root)
            if parts[0] in {"crate", "self", "super"}:
                base = crate_root if parts[0] == "crate" else module
                rest = parts[1:]
                if parts[0] == "super":
                    while rest and rest[0] == "super":
                        rest = rest[1:]
                        base = posixpath.dirname(base) if base != crate_root else base
                    base = posixpath.dirname(base) if base != crate_root else base
                for count in range(len(rest), -1, -1):
                    target = self.rust_module_file(posixpath.join(base, *rest[:count]) if count else base, crate_root)
                    if target:
                        return [target], None
                return [], "unresolved-local-import"
            for count in range(len(parts), 0, -1):
                target = self.rust_module_file(posixpath.join(module, *parts[:count]), crate_root)
                if target:
                    return [target], None
            if parts[0] in self.crates and self.crates[parts[0]] != crate_root:
                root = self.crates[parts[0]]
                for count in range(len(parts), 0, -1):
                    target = self.rust_module_file(posixpath.join(root, *parts[1:count]), root)
                    if target:
                        return [target], None
            return ["external:rust:" + parts[0]], None
        if suffix == ".cs":
            # A using directive only opens a namespace; type references create the edges.
            return ([], None) if specifier in self.cs_namespaces else (["external:csharp:" + specifier.split(".")[0]], None)
        clean = specifier.split("?", 1)[0].split("#", 1)[0] if not specifier.startswith("#") else specifier
        if clean.startswith("."):
            target = self.candidate(posixpath.join(directory, clean))
            return ([target], None) if target else ([], "unresolved-local-import")
        if suffix in JS_EXTENSIONS:
            configs = [p for p in self.tsconfigs if not posixpath.dirname(p) or source.startswith(posixpath.dirname(p) + "/")]
            if configs:
                try:
                    config = self.config(max(configs, key=len))
                    mappings = sorted(config["paths"].items(), key=lambda item: (-len(item[0].split("*", 1)[0]), item[0]))
                    for pattern, replacements in mappings:
                        prefix, star, tail = pattern.partition("*")
                        if (not star and clean != pattern) or (star and (not clean.startswith(prefix) or not clean.endswith(tail))):
                            continue
                        middle = clean[len(prefix):len(clean) - len(tail) if tail else None] if star else ""
                        if not isinstance(replacements, list) or not all(isinstance(item, str) for item in replacements):
                            return [], "invalid-path-alias"
                        for replacement in replacements:
                            target = self.candidate(posixpath.join(config["paths_base"], replacement.replace("*", middle)))
                            if target:
                                return [target], None
                        return [], "unresolved-path-alias"
                    if config["base_url_set"]:
                        target = self.candidate(posixpath.join(config["base"], clean))
                        if target:
                            return [target], None
                except (ValueError, KeyError, TypeError) as error:
                    return [], "invalid-tsconfig: " + str(error)
            package_name = "/".join(clean.split("/")[:2]) if clean.startswith("@") else clean.split("/")[0]
            if package_name in self.packages:
                manifest_path = self.packages[package_name]
                manifest = json.loads(self.parsed[manifest_path].raw)
                subpath = clean[len(package_name):].lstrip("/")
                exports = manifest.get("exports")
                entry = exports if isinstance(exports, str) and not subpath else exports.get("./" + subpath if subpath else ".") if isinstance(exports, dict) else subpath or manifest.get("module") or manifest.get("main") or "index"
                if not isinstance(entry, str):
                    return [], "conditional-package-exports-not-resolved"
                target = self.candidate(posixpath.join(posixpath.dirname(manifest_path), entry))
                return ([target], None) if target else ([], "unresolved-workspace-package")
            if clean.startswith(("@/", "~/", "#")):
                return [], "unconfigured-local-alias"
            return ["external:javascript:" + package_name], None
        return [], "unresolved-reference"

    def rust_crate_root(self, source: str) -> str:
        manifests = [directory for directory in self.cargo_dirs if not directory or source.startswith(directory + "/")]
        return posixpath.join(max(manifests, key=len), "src") if manifests else "src"

    def rust_module_dir(self, source: str, crate_root: str) -> str:
        """Directory that holds the child modules of `source`."""
        path = PurePosixPath(source)
        if path.name in {"mod.rs", "lib.rs", "main.rs"} or posixpath.dirname(source) == posixpath.join(crate_root, "bin"):
            return posixpath.dirname(source)
        return posixpath.join(posixpath.dirname(source), path.stem)

    def rust_module_file(self, module: str, crate_root: str) -> str | None:
        module = posixpath.normpath(module)
        candidates = [module + ".rs", module + "/mod.rs"]
        if module == posixpath.normpath(crate_root):
            candidates = [module + "/lib.rs", module + "/main.rs"]
        return next((candidate for candidate in candidates if candidate in self.files), None)

    def csharp_types(self, source: str, name: str) -> list[str]:
        """Files declaring `name` in a namespace visible from `source`."""
        item = self.parsed[source]
        visible = {""} | set(item.usings) | self.cs_global_usings
        for namespace in item.namespaces | set(item.types.values()):
            parts = namespace.split(".")
            visible.update(".".join(parts[:count]) for count in range(1, len(parts) + 1))
        return sorted({path for namespace in visible for path in self.cs_types.get((namespace, name), [])})

    def go_package_files(self, source: str) -> list[str]:
        package, test = self.parsed[source].package, source.endswith("_test.go")
        return [path for path in self.by_dir.get(posixpath.dirname(source), []) if path.endswith(".go") and self.parsed[path].package == package and (test or not path.endswith("_test.go"))]


def analyze(parsed: dict[str, Parsed]) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]], Any]:
    resolver = Resolver(parsed)
    relations: list[dict[str, Any]] = []
    unresolved: list[dict[str, Any]] = []
    triggers: list[dict[str, Any]] = []
    resolved_bindings: dict[tuple[str, str], tuple[list[str], str]] = {}

    def single(source: str, specifier: str) -> str | None:
        targets, reason = resolver.resolve(source, specifier)
        return targets[0] if len(targets) == 1 and not reason and not targets[0].startswith("external:") else None

    def exported(target: str, name: str, seen: frozenset[tuple[str, str]] = frozenset()) -> tuple[str, str] | None:
        """Follow local exports, import-then-export aliases, and re-exports to a defining file."""
        if (target, name) in seen or len(seen) > 16 or PurePosixPath(target).suffix not in JS_EXTENSIONS:
            return None
        seen = seen | {(target, name)}
        item = parsed[target]
        local = item.exports.get(name)
        if local in item.definitions:
            return target, local
        if local in item.bindings:
            specifier, imported = item.bindings[local]
            following = single(target, specifier)
            return exported(following, imported, seen) if following and imported != "*" else None
        if name in item.reexports:
            specifier, imported = item.reexports[name]
            following = single(target, specifier)
            return exported(following, imported, seen) if following and imported != "*" else None
        if local is None and name != "default":
            found = {result for specifier in item.star_exports if (following := single(target, specifier)) and (result := exported(following, name, seen))}
            if len(found) == 1:
                return found.pop()
        return None

    def bound(target: str, symbol: str) -> tuple[str, str]:
        if target.startswith("external:") or PurePosixPath(target).suffix not in JS_EXTENSIONS:
            return target, symbol
        return exported(target, symbol) or (target, "<unresolved-export>")

    for path, item in parsed.items():
        unresolved.extend(item.gaps)
        for reference in item.imports:
            targets, reason = resolver.resolve(path, reference["specifier"], reference.get("imported", ""))
            if reason:
                unresolved.append({"path": path, "line": reference["location"]["start_line"], "reference": reference["specifier"], "reason": reason})
            for target in targets:
                kind = "reads" if reference["location"]["kind"] in {"skill-link", "manifest-entry"} else "imports"
                relations.append({"from": path, "to": target, "type": kind, "type_only": reference["type_only"],
                                  "location": {**reference["location"], "resolved_target": target}})
        for name, (specifier, imported) in item.bindings.items():
            targets, reason = resolver.resolve(path, specifier, imported)
            if targets and not reason and (len(targets) == 1 or PurePosixPath(path).suffix == ".go"):
                resolved_bindings[(path, name)] = (targets, imported)
    def call_edge(path: str, call: dict[str, Any], target: str, symbol: str) -> None:
        relations.append({"from": path, "to": target, "type": "calls", "type_only": False,
                          "source_symbol": call["owner"], "target_symbol": symbol,
                          "location": {**call["location"], "resolved_target": target, "target_symbol": symbol}})

    def missing(path: str, call: dict[str, Any], reason: str = "call-target-symbol-not-resolved") -> None:
        unresolved.append({"path": path, "line": call["location"]["start_line"], "reference": call["name"], "reason": reason})

    def resolve_special(path: str, call: dict[str, Any]) -> bool:
        if "specifier" in call:
            targets, reason = resolver.resolve(path, call["specifier"])
            for _ in range(8):
                if reason or len(targets) != 1 or targets[0].startswith("external:"):
                    break
                item = parsed[targets[0]]
                if call["symbol"] in item.definitions or call.get("owner_type") in item.enums:
                    break
                owner_type = call.get("owner_type")
                if owner_type in item.bindings and owner_type not in item.definitions:
                    following = item.bindings[owner_type][0] + "::" + call["symbol"]
                elif call["symbol"] in item.bindings:
                    following = item.bindings[call["symbol"]][0]
                else:
                    break
                targets, reason = resolver.resolve(targets[0], following)
            if reason or len(targets) != 1:
                missing(path, call, reason or "call-target-symbol-not-resolved")
            elif targets[0].startswith("external:"):
                call_edge(path, call, targets[0], call["symbol"])
            elif call["symbol"] in parsed[targets[0]].definitions:
                call_edge(path, call, targets[0], call["symbol"])
            elif call.get("owner_type") not in parsed[targets[0]].enums:
                missing(path, call)
            return True
        if "package_symbol" in call:
            symbol = call["package_symbol"]
            defining = [candidate for candidate in resolver.go_package_files(path) if symbol in parsed[candidate].definitions]
            if len(defining) == 1:
                call_edge(path, call, defining[0], symbol)
            elif len(defining) > 1:
                missing(path, call)
            return True
        if "csharp_type" in call:
            files = resolver.csharp_types(path, call["csharp_type"])
            symbol = f"{call['csharp_type']}.{call['member']}"
            defining = [candidate for candidate in files if symbol in parsed[candidate].definitions]
            if len(defining) == 1:
                call_edge(path, call, defining[0], symbol)
            elif files:
                missing(path, call)
            return True
        return False

    def namespace_file(target: str, name: str, seen: frozenset[tuple[str, str]] = frozenset()) -> str | None:
        """File behind a namespace re-export such as `export * as ns from`."""
        if target not in parsed or (target, name) in seen or len(seen) > 16 or PurePosixPath(target).suffix not in JS_EXTENSIONS:
            return None
        seen = seen | {(target, name)}
        item = parsed[target]
        local = item.exports.get(name)
        pair = item.bindings.get(local) if local else item.reexports.get(name)
        if pair is None and local is None and name != "default":
            found = {result for specifier in item.star_exports if (following := single(target, specifier)) and (result := namespace_file(following, name, seen))}
            return found.pop() if len(found) == 1 else None
        if pair is None or not (following := single(target, pair[0])):
            return None
        return following if pair[1] == "*" else namespace_file(following, pair[1], seen)

    for path, item in parsed.items():
        if path.endswith(".cs"):
            for name, location in item.type_refs.items():
                for target in resolver.csharp_types(path, name):
                    if target != path:
                        relations.append({"from": path, "to": target, "type": "imports", "type_only": True,
                                          "location": {**location, "resolved_target": target}})
        for call in item.calls:
            if resolve_special(path, call):
                continue
            binding = resolved_bindings.get((path, call["name"]))
            if binding and call["member"] and binding[1] != "*" and len(binding[0]) == 1 and PurePosixPath(path).suffix in JS_EXTENSIONS and (namespace := namespace_file(binding[0][0], binding[1])):
                target, symbol = bound(namespace, call["member"])
                if symbol in parsed[target].definitions:
                    call_edge(path, call, target, symbol)
                else:
                    missing(path, call)
                continue
            if binding:
                targets, imported = binding
                target_symbol = call["member"] or (call["name"] if imported == "*" else imported)
                if len(targets) > 1:
                    defining = [candidate for candidate in targets if target_symbol in parsed[candidate].definitions]
                    if len(defining) != 1:
                        unresolved.append({"path": path, "line": call["location"]["start_line"], "reference": call["name"], "reason": "call-target-symbol-not-resolved"})
                        continue
                    targets = defining
                target = targets[0]
                if call["member"] and imported != "*" and (PurePosixPath(path).suffix in JS_EXTENSIONS or PurePosixPath(target).stem != imported):
                    unresolved.append({"path": path, "line": call["location"]["start_line"], "reference": call["name"], "reason": "object-member-call-not-resolved"})
                    continue
                target, target_symbol = bound(target, target_symbol)
            elif call["name"] in item.definitions:
                target, target_symbol = path, call["name"]
            else:
                continue
            if not target.startswith("external:") and target_symbol not in parsed[target].definitions:
                unresolved.append({"path": path, "line": call["location"]["start_line"], "reference": call["name"], "reason": "call-target-symbol-not-resolved"})
                continue
            relations.append({"from": path, "to": target, "type": "calls", "type_only": False,
                              "source_symbol": call["owner"], "target_symbol": target_symbol,
                              "location": {**call["location"], "resolved_target": target, "target_symbol": target_symbol}})
        for trigger in item.triggers:
            binding = resolved_bindings.get((path, trigger["handler"]))
            if binding and len(binding[0]) == 1:
                target, symbol = bound(binding[0][0], binding[1])
            elif binding:
                target, symbol = "external:unresolved", trigger["handler"]
            else:
                target, symbol = path, trigger["handler"]
            if target.startswith("external:") or symbol not in parsed[target].definitions:
                unresolved.append({"path": path, "line": trigger["location"]["start_line"], "reference": trigger["handler"], "reason": "trigger-handler-not-resolved"})
                continue
            triggers.append({**trigger, "path": path, "handler_path": target, "handler_symbol": symbol})

    def lookup(path: str, name: str, member: str = "") -> tuple[str, str] | None:
        """Defining file and symbol behind an imported name, or `member` of an imported namespace."""
        binding = resolved_bindings.get((path, name))
        if not binding or len(binding[0]) != 1 or binding[0][0].startswith("external:"):
            return None
        target, imported = binding[0][0], binding[1]
        if imported == "*":
            return bound(target, member) if member else (target, "*")
        return bound(target, imported)

    return relations, sorted(unresolved, key=lambda item: (item["path"], item["line"], item["reason"])), triggers, lookup
