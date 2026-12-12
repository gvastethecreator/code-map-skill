#!/usr/bin/env python3
"""Inspect, build, review, and publish source-backed code maps."""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import subprocess
import sys
from typing import Any

_SCRIPTS = str(Path(__file__).resolve().parent)
if _SCRIPTS not in sys.path:
    sys.path.insert(0, _SCRIPTS)

from codemap_common import CodemapError, render_html
from codemap_inventory import CONFIG_PATH, SCHEMA_VERSION, analyzer_signature, changed_files, content_snapshot, digest, policy, read_config, repo_root, run_git, scan, working_tree_dirty
from codemap_model import change_summary, impact, semantic_diff
from codemap_artifacts import read_generation, read_json, render_markdown, validate_directory, write_views
from codemap_publish import ARTIFACTS, WriterLock, assert_readable, publish_locked, recover, write_atomic, write_json
from generate_repository_map import generate


def utc_now() -> str:
    return datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def resolve_inside(repo: Path, value: str) -> Path:
    path = Path(value)
    resolved = (path if path.is_absolute() else repo / path).resolve()
    if not resolved.is_relative_to(repo):
        raise CodemapError(f'path escapes repository: {value}')
    return resolved


def resolve_output(repo: Path, value: str) -> Path:
    output = resolve_inside(repo, value)
    if not output.is_relative_to((repo / 'docs/codemap').resolve()):
        raise CodemapError('output must stay under docs/codemap')
    return output


def status_report(repo: str | Path, lock: str = 'docs/codemap/codemap.lock',
                  scopes: list[str] | None = None, exclusions: list[str] | None = None,
                  inventory: str | None = None) -> dict[str, Any]:
    report, _ = _status_and_model(repo_root(repo), lock, scopes, exclusions, inventory)
    return report


def _status_and_model(repo: Path, lock: str, scopes: list[str] | None = None,
                      exclusions: list[str] | None = None, inventory: str | None = None
                      ) -> tuple[dict[str, Any], dict[str, Any] | None]:
    lock_path = resolve_inside(repo, lock)
    assert_readable(lock_path.parent)
    previous = read_json(lock_path) if lock_path.is_file() else None
    schema_changed = bool(previous and previous.get('schema_version') != SCHEMA_VERSION)
    if previous and not schema_changed:
        saved = previous['inventory']['policy']
        settings = policy(repo, scopes if scopes is not None else saved['scope'],
                          exclusions if exclusions is not None else saved['exclude'], inventory or saved['inventory'])
    else:
        settings = policy(repo, scopes, exclusions, inventory)
    current = scan(repo, settings)
    old_files = previous.get('inventory', {}).get('files', []) if previous and not schema_changed else []
    old = {item['path']: item for item in content_snapshot(old_files)}
    new = {item['path']: item for item in content_snapshot(current.files)}
    added, removed = sorted(new.keys() - old.keys()), sorted(old.keys() - new.keys())
    changed = sorted(path for path in old.keys() & new.keys() if old[path] != new[path])
    configuration_changed = bool(previous and not schema_changed and settings != previous['inventory']['policy'])
    analyzer_changed = bool(previous and previous.get('analysis') != analyzer_signature())
    integrity_error = None
    model = None
    if previous and not schema_changed:
        try:
            model, verified = read_generation(lock_path.parent)
            if verified != previous:
                raise CodemapError('generation changed during scan; retry')
        except CodemapError as error:
            model = None
            integrity_error = str(error)
    reasons = []
    for active, reason in ((previous is None, 'missing-lock'), (schema_changed, 'schema'), (analyzer_changed, 'analyzer'),
                           (configuration_changed, 'configuration'), (bool(added or removed or changed), 'source'),
                           (bool(integrity_error), 'artifact-integrity')):
        if active:
            reasons.append(reason)
    # Rename detection is exact-content evidence, never a filename similarity guess.
    renamed = []
    for source in removed:
        matches = [target for target in added if old[source].get('digest') and old[source]['digest'] == new[target].get('digest')]
        if len(matches) == 1:
            renamed.append({'from': source, 'to': matches[0]})
    return {'ok': True, 'lock_found': previous is not None, 'stale': bool(reasons), 'reasons': reasons,
            'changed_modules': changed, 'new_modules': added, 'removed_modules': removed,
            'renamed_modules': renamed, 'stale_modules': sorted({*changed, *added, *removed}),
            'schema_changed': schema_changed, 'analyzer_changed': analyzer_changed, 'configuration_changed': configuration_changed,
            'source_commit_changed': not previous or previous.get('source_commit') != run_git(repo, 'rev-parse', 'HEAD').strip(),
            'dirty_state_changed': not previous or previous.get('working_tree_dirty') != working_tree_dirty(repo),
            'inventory': settings, 'omitted_untracked': current.omitted_untracked, 'integrity_error': integrity_error}, model


def capture_review(repo: Path, staging: Path, target: Path, changes: dict[str, Any]) -> list[str]:
    review = target / '.review'
    review.mkdir(parents=True, exist_ok=True)
    write_json(review / 'architecture.json', changes)
    paths = [(review / 'architecture.json').relative_to(repo).as_posix()]
    for name in ARTIFACTS:
        before = str(target / name) if (target / name).is_file() else os.devnull
        result = subprocess.run(['git', 'diff', '--no-index', '--no-ext-diff', '--', before, str(staging / name)],
                                capture_output=True, check=False)
        if result.returncode not in (0, 1):
            raise CodemapError('cannot capture artifact diff: ' + result.stderr.decode('utf-8', errors='replace'))
        destination = review / (name + '.diff')
        write_atomic(destination, result.stdout)
        paths.append(destination.relative_to(repo).as_posix())
    return paths


def build_and_publish(repo: str | Path, *, generated_at: str | None = None,
                      staging: str = 'docs/codemap/.staging', target: str = 'docs/codemap',
                      model: dict[str, Any] | None = None, publish: bool = False,
                      scopes: list[str] | None = None, exclusions: list[str] | None = None,
                      inventory: str | None = None) -> dict[str, Any]:
    repo = repo_root(repo)
    target_path, staging_path = resolve_output(repo, target), resolve_output(repo, staging)
    if target_path == staging_path or target_path.is_relative_to(staging_path):
        raise CodemapError('staging must differ from and not contain the publication target')
    with WriterLock(target_path):
        assert_readable(target_path)
        if staging_path.exists() and any(path.name not in ARTIFACTS for path in staging_path.iterdir()):
            raise CodemapError('staging contains unexpected files; choose an empty staging directory')
        freshness = status_report(repo, str(target_path / 'codemap.lock'))
        stamp = generated_at or utc_now()
        expected = None
        if model is None:
            model, summary = generate(repo, stamp, scopes=scopes, exclusions=exclusions, inventory=inventory)
            expected = model
        else:
            if model.get('schema_version') != SCHEMA_VERSION:
                raise CodemapError('model schema changed; regenerate from source')
            stamp = model['generated_at']
            summary = {'nodes': len(model['nodes']), 'edges': len(model['edges']), 'flows': len(model['flows'])}
        before = None
        if (target_path / 'codemap.json').is_file():
            candidate = read_json(target_path / 'codemap.json')
            if candidate.get('schema_version') == SCHEMA_VERSION:
                before = candidate
        changes = semantic_diff(before, model)
        model['changes'] = change_summary(changes)
        staging_path.mkdir(parents=True, exist_ok=True)
        write_views(repo, staging_path, model)
        def validate(directory: Path, **options):
            return validate_directory(repo, directory, expected_model=expected, **options)
        result = validate(staging_path)
        review = capture_review(repo, staging_path, target_path, changes)
        result.update(summary=summary, stale_before=freshness, review=review)
        if not publish:
            return {**result, 'staging': staging_path.relative_to(repo).as_posix(), 'published': []}
        published = publish_locked(staging_path, target_path, validate)
        return {**result, **published}


def publish_staging(repo: Path, staging: Path, target: Path) -> dict[str, Any]:
    with WriterLock(target):
        return publish_locked(staging, target, lambda directory, **options: validate_directory(repo, directory, **options))


def command_impact(args: argparse.Namespace) -> dict[str, Any]:
    repo = repo_root(args.repo)
    model_path = resolve_inside(repo, args.json)
    freshness, model = _status_and_model(repo, str(model_path.parent / 'codemap.lock'))
    if model is None:
        raise CodemapError(freshness['integrity_error'] or 'missing or incompatible map lock; rebuild the four artifacts')
    queries = args.module or []
    if args.changed:
        queries = sorted(set(queries) | set(changed_files(repo, include_untracked=model['inventory']['policy']['inventory'] == 'working-tree')))
    result = impact(model, queries, depth=args.depth, direction=args.direction, limit=args.limit)
    result['freshness'] = freshness
    return result


def report_markdown(result: dict[str, Any]) -> str:
    if result.get('kind') == 'possible-static-impact':
        lines = ['# Possible static impact', '', 'Roots: ' + ', '.join(result['roots']), '']
        for route in result['paths']:
            # A callers query walks against the edge. Keep the root first and show the actual dependency.
            path = [f"`{route['path'][0]}`"]
            for node, hop in zip(route['path'][1:], route['hops'], strict=True):
                arrow = '->' if hop['to'] == node else '<-'
                path.append(f"{arrow} `{node}`")
            lines.append('- ' + ' '.join(path))
            for hop in route['hops']:
                location = hop['evidence']['locations'][0]
                lines.append(f"  - {hop['type']}: `{location['path']}:{location['start_line']}`")
        lines += ['', '## Related tests', ''] + ['- `' + item['path'] + '`' for item in result['tests']]
        lines += ['', f"Coverage: {result['coverage']['status']}. Truncated: {result['truncated']}."]
        if result['missing']:
            lines.append('Not in this generation: ' + ', '.join(result['missing']))
        freshness = result.get('freshness', {})
        if freshness.get('stale'):
            lines.append('Stale map: ' + ', '.join(freshness['reasons']) + '. Check current source.')
        if freshness.get('omitted_untracked'):
            lines.append(f"Omitted untracked files: {len(freshness['omitted_untracked'])}.")
        return '\n'.join(lines) + '\n'
    return '```json\n' + json.dumps(result, indent=2, ensure_ascii=False) + '\n```\n'


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    def command(name, help_text):
        entry = commands.add_parser(name, help=help_text)
        entry.add_argument('--repo', default='.')
        return entry
    def scan_options(entry):
        entry.add_argument('--scope', action='append')
        entry.add_argument('--exclude', action='append')
        entry.add_argument('--inventory', choices=('tracked', 'working-tree'))
    status = command('status', 'report source, policy, analyzer, and artifact drift')
    status.add_argument('--lock', default='docs/codemap/codemap.lock')
    scan_options(status)
    build = command('build', 'stage and validate four artifacts; capture review diffs')
    build.add_argument('--generated-at')
    build.add_argument('--staging', default='docs/codemap/.staging')
    build.add_argument('--target', default='docs/codemap')
    mode = build.add_mutually_exclusive_group()
    mode.add_argument('--publish', action='store_true', help='publish after validation and diff capture')
    mode.add_argument('--no-publish', action='store_true', help='leave reviewed artifacts in staging (default)')
    scan_options(build)
    publish = command('publish', 'publish a validated staging generation with recovery')
    publish.add_argument('--staging', default='docs/codemap/.staging')
    publish.add_argument('--target', default='docs/codemap')
    recovery = command('recover', 'recover an interrupted publication after its writer exits')
    recovery.add_argument('--target', default='docs/codemap')
    validation = command('validate', 'validate integrity and syntax-backed source evidence')
    validation.add_argument('--dir', default='docs/codemap')
    query = command('impact', 'explain possible transitive impact and related tests')
    query.add_argument('--json', default='docs/codemap/codemap.json')
    query.add_argument('--module', action='append')
    query.add_argument('--changed', action='store_true')
    query.add_argument('--depth', type=int, default=3)
    query.add_argument('--direction', choices=('callers', 'callees', 'both'), default='callers')
    query.add_argument('--limit', type=int, default=100)
    query.add_argument('--format', choices=('json', 'markdown'), default='json')
    comparison = command('diff', 'compare architecture identities, boundaries, and cycles')
    comparison.add_argument('--before', required=True)
    comparison.add_argument('--after', required=True)
    comparison.add_argument('--output')
    for name in ('markdown', 'render', 'lock'):
        view = command(name, 'debug a staged model; validate and publish all four together')
        view.add_argument('--json', required=True)
        view.add_argument('--output', required=True)
    return parser


def main() -> int:
    args = build_parser().parse_args()
    try:
        repo = repo_root(args.repo)
        if args.command == 'status':
            result = status_report(repo, args.lock, args.scope, args.exclude, args.inventory)
        elif args.command == 'build':
            result = build_and_publish(repo, generated_at=args.generated_at, staging=args.staging, target=args.target,
                                       publish=args.publish, scopes=args.scope, exclusions=args.exclude, inventory=args.inventory)
        elif args.command == 'publish':
            result = publish_staging(repo, resolve_output(repo, args.staging), resolve_output(repo, args.target))
        elif args.command == 'recover':
            result = recover(resolve_output(repo, args.target))
        elif args.command == 'validate':
            result = validate_directory(repo, resolve_output(repo, args.dir))
        elif args.command == 'impact':
            if not args.module and not args.changed:
                raise CodemapError('impact requires --module or --changed')
            result = command_impact(args)
        elif args.command == 'diff':
            before, after = read_json(resolve_inside(repo, args.before)), read_json(resolve_inside(repo, args.after))
            if any(model.get('schema_version') != SCHEMA_VERSION for model in (before, after)):
                raise CodemapError('diff requires current-schema models; regenerate older maps')
            result = semantic_diff(before, after)
            if args.output:
                output = resolve_output(repo, args.output)
                if output.name.casefold() in ARTIFACTS or output == (repo / CONFIG_PATH).resolve():
                    raise CodemapError('diff output must not replace a generation artifact or its configuration')
                write_json(output, result)
        else:
            model = read_json(resolve_inside(repo, args.json))
            if model.get('schema_version') != SCHEMA_VERSION:
                raise CodemapError('model schema changed; regenerate from source')
            output = resolve_output(repo, args.output)
            if output.parent == (repo / "docs/codemap").resolve():
                raise CodemapError("debug views must stay in staging; use publish for the four public artifacts")
            if args.command == 'lock':
                if output.name != 'codemap.lock':
                    raise CodemapError('lock output must be named codemap.lock')
                write_views(repo, output.parent, model)
            else:
                content = render_markdown(model, repo.name) if args.command == 'markdown' else render_html(model, repo.name)
                write_atomic(output, content.encode())
            result = {'ok': True, 'output': output.relative_to(repo).as_posix()}
        print(report_markdown(result) if getattr(args, 'format', 'json') == 'markdown' else json.dumps(result, indent=2, ensure_ascii=False))
        return 0
    except (CodemapError, OSError, ValueError, KeyError, TypeError) as error:
        print(json.dumps({'ok': False, 'error': str(error)}))
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
