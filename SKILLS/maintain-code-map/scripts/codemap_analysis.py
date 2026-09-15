"""Syntax extraction and conservative module resolution. No source is executed."""

from __future__ import annotations

import ast
from collections import defaultdict
from dataclasses import dataclass, field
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
    status: str = "analyzed"

    def location(self, symbol: str, start: int, end: int, **extra: Any) -> dict[str, Any]:
        return {"path": self.path, "symbol": symbol, "start_line": start, "end_line": end,
                "extractor": self.extractor, "source_digest": hashlib.sha256(self.raw).hexdigest(), **extra}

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


def shadows(node: Any, name: str, raw: bytes) -> bool:
    parent = node.parent
    while parent is not None:
        if parent.type in {"function_declaration", "function_expression", "arrow_function", "method_definition"}:
            parameters = parent.child_by_field_name("parameters") or parent.child_by_field_name("parameter")
            if parameters and any(text(item, raw) == name for item in tree_nodes(parameters) if item.type in {"identifier", "shorthand_property_identifier_pattern"}):
                return True
        if parent.type == "statement_block":
            for item in tree_nodes(parent):
                if item.type == "variable_declarator" and text(item.child_by_field_name("name"), raw) == name:
                    return True
        parent = parent.parent
    return False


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
    for node in nodes:
        name = node.child_by_field_name("name")
        if top_level(node) and name and node.type in {"function_declaration", "generator_function_declaration", "class_declaration", "variable_declarator", "interface_declaration", "type_alias_declaration", "enum_declaration"}:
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
        if type_only:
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
    for node in nodes:
        if node.type != "call_expression":
            continue
        function = node.child_by_field_name("function")
        arguments = node.child_by_field_name("arguments")
        args = arguments.named_children if arguments else []
        name = text(function, raw)
        if name in {"require", "import"}:
            if name == "require" and (name in parsed.definitions or shadows(node, name, raw)):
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
            if shadows(node, base, raw):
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

    def location(node: ast.AST, kind: str) -> dict[str, Any]:
        return parsed.location(ast.get_source_segment(source, node) or "", node.lineno, node.end_lineno, kind=kind)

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
                bound = {arg.arg for arg in [*enclosing.args.posonlyargs, *enclosing.args.args, *enclosing.args.kwonlyargs]}
                bound.update(item.id for item in ast.walk(enclosing) if isinstance(item, ast.Name) and isinstance(item.ctx, ast.Store))
                blocked = base in bound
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


def parse_other_tree(parsed: Parsed, root: Any, language: str) -> None:
    for node in tree_nodes(root):
        name = node.child_by_field_name("name")
        if name and node.type in {"function_declaration", "function_item", "class_declaration", "struct_item", "enum_item", "method_declaration", "interface_declaration"}:
            parsed.definitions[text(name, parsed.raw)] = tree_location(parsed, name, kind="definition")
        if language == "go" and node.type == "import_spec":
            path = node.child_by_field_name("path")
            value = literal(path, parsed.raw)
            if value:
                parsed.imports.append({"specifier": value, "location": tree_location(parsed, node, kind="import"), "type_only": False})
        elif language == "rust" and node.type in {"use_declaration", "mod_item"}:
            path = node.child_by_field_name("argument") or node.child_by_field_name("name")
            value = text(path, parsed.raw)
            if value:
                parsed.imports.append({"specifier": value, "location": tree_location(parsed, node, kind="import"), "type_only": False})
        elif language == "c_sharp" and node.type == "using_directive":
            candidates = [item for item in node.named_children if item.type in {"identifier", "qualified_name", "alias_qualified_name"}]
            if candidates:
                parsed.imports.append({"specifier": text(candidates[-1], parsed.raw), "location": tree_location(parsed, node, kind="import"), "type_only": True})
    parsed.gap("call-resolution-not-supported", language)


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
            mods = [p for p in self.files if PurePosixPath(p).name == "go.mod" and (not posixpath.dirname(p) or source.startswith(posixpath.dirname(p) + "/"))]
            if mods:
                mod = max(mods, key=len)
                match = re.search(r"(?m)^module\s+(\S+)", self.parsed[mod].raw.decode())
                if match and (specifier == match.group(1) or specifier.startswith(match.group(1) + "/")):
                    target_dir = posixpath.normpath(posixpath.join(posixpath.dirname(mod), specifier[len(match.group(1)):].lstrip("/")))
                    targets = sorted(p for p in self.files if p.endswith(".go") and posixpath.dirname(p) == target_dir)
                    return targets, None if targets else "unresolved-local-import"
            return ["external:go:" + specifier], None
        if suffix == ".rs":
            if "{" in specifier or "*" in specifier:
                return [], "rust-grouped-import-not-resolved"
            parts = specifier.split("::")
            if parts[0] in {"crate", "self", "super"}:
                base = "src" if parts[0] == "crate" else directory if parts[0] == "self" else posixpath.dirname(directory)
                for count in range(len(parts), 1, -1):
                    target = self.candidate(posixpath.join(base, *parts[1:count]))
                    if target:
                        return [target], None
                return [], "unresolved-local-import"
            target = self.candidate(posixpath.join(directory, parts[0]))
            return ([target], None) if target else (["external:rust:" + parts[0]], None)
        if suffix == ".cs":
            # A using directive imports a namespace; it does not prove a call to a class.
            return [], "csharp-namespace-resolution-not-supported"
        clean = specifier.split("?", 1)[0].split("#", 1)[0] if not specifier.startswith("#") else specifier
        if clean.startswith("."):
            target = self.candidate(posixpath.join(directory, clean))
            return ([target], None) if target else ([], "unresolved-local-import")
        if suffix in JS_EXTENSIONS:
            configs = [p for p in self.files if PurePosixPath(p).name in {"tsconfig.json", "jsconfig.json"} and (not posixpath.dirname(p) or source.startswith(posixpath.dirname(p) + "/"))]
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


def analyze(parsed: dict[str, Parsed]) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    resolver = Resolver(parsed)
    relations: list[dict[str, Any]] = []
    unresolved: list[dict[str, Any]] = []
    triggers: list[dict[str, Any]] = []
    resolved_bindings: dict[tuple[str, str], tuple[str, str]] = {}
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
            if len(targets) == 1 and not reason:
                resolved_bindings[(path, name)] = (targets[0], imported)
    for path, item in parsed.items():
        for call in item.calls:
            binding = resolved_bindings.get((path, call["name"]))
            if binding:
                target, imported = binding
                target_symbol = call["member"] or (call["name"] if imported == "*" else imported)
                if call["member"] and imported != "*" and (PurePosixPath(path).suffix in JS_EXTENSIONS or PurePosixPath(target).stem != imported):
                    unresolved.append({"path": path, "line": call["location"]["start_line"], "reference": call["name"], "reason": "object-member-call-not-resolved"})
                    continue
                if not target.startswith("external:") and PurePosixPath(target).suffix in JS_EXTENSIONS:
                    target_symbol = parsed[target].exports.get(target_symbol, "<unresolved-export>")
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
            target, symbol = binding if binding else (path, trigger["handler"])
            if binding and not target.startswith("external:") and PurePosixPath(target).suffix in JS_EXTENSIONS:
                symbol = parsed[target].exports.get(symbol, "<unresolved-export>")
            if target.startswith("external:") or symbol not in parsed[target].definitions:
                unresolved.append({"path": path, "line": trigger["location"]["start_line"], "reference": trigger["handler"], "reason": "trigger-handler-not-resolved"})
                continue
            triggers.append({**trigger, "path": path, "handler_path": target, "handler_symbol": symbol})
    return relations, sorted(unresolved, key=lambda item: (item["path"], item["line"], item["reason"])), triggers
