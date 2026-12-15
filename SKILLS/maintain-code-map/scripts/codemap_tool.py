#!/usr/bin/env python3
"""Query what depends on a module and which tests reference it, from current source."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys
from typing import Any

_SCRIPTS = str(Path(__file__).resolve().parent)
if _SCRIPTS not in sys.path:
    sys.path.insert(0, _SCRIPTS)

from codemap_common import CodemapError
from codemap_inventory import changed_files, policy, repo_root
from codemap_model import impact
from codemap_live import live_model


def command_impact(args: argparse.Namespace) -> dict[str, Any]:
    repo = repo_root(args.repo)
    settings = policy(repo, args.scope, args.exclude, args.inventory)
    model = live_model(repo, settings)
    queries = args.module or []
    if args.changed:
        queries = sorted(set(queries) | set(changed_files(repo, include_untracked=settings['inventory'] == 'working-tree')))
    return impact(model, queries, depth=args.depth, direction=args.direction, limit=args.limit)


def report_markdown(result: dict[str, Any]) -> str:
    if result.get('kind') == 'possible-static-impact':
        lines = ['# Possible static impact', '', 'Roots: ' + (', '.join(result['roots']) or 'none'), '']
        for route in result['paths']:
            # A callers query walks against the edge. Keep the root first and show the actual dependency.
            path = [f"`{route['path'][0]}`"]
            for node, hop in zip(route['path'][1:], route['hops'], strict=True):
                arrow = '->' if hop['to'] == node else '<-'
                path.append(f"{arrow} `{node}`")
            hop = route['hops'][-1]
            location = hop['evidence']['locations'][0]
            lines.append(f"- {' '.join(path)} ({hop['type']}, {location['path']}:{location['start_line']})")
        lines += ['', '## Related tests', ''] + (['- `' + item['path'] + '`' for item in result['tests']] or ['None found.'])
        coverage = result['coverage']
        lines += ['', f"Coverage: {coverage['status']}, {coverage['analyzed_files']} of {coverage['included_files']} files analyzed. Truncated: {result['truncated']}."]
        if result['missing']:
            lines.append('Not analyzed: ' + ', '.join(result['missing']))
        if coverage['omitted_untracked']:
            lines.append(f"Omitted untracked files: {len(coverage['omitted_untracked'])}.")
        return '\n'.join(lines) + '\n'
    return '```json\n' + json.dumps(result, indent=2, ensure_ascii=False) + '\n```\n'


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    query = commands.add_parser('impact', help='show dependents and related tests; writes nothing in the repository')
    query.add_argument('--repo', default='.')
    query.add_argument('--module', action='append')
    query.add_argument('--changed', action='store_true')
    query.add_argument('--depth', type=int, default=1)
    query.add_argument('--direction', choices=('callers', 'callees', 'both'), default='callers')
    query.add_argument('--limit', type=int, default=40)
    query.add_argument('--format', choices=('json', 'markdown'), default='markdown')
    query.add_argument('--scope', action='append', help='repository-relative path prefix to analyze; repeatable')
    query.add_argument('--exclude', action='append', help='repository-relative path prefix to skip; repeatable')
    query.add_argument('--inventory', choices=('tracked', 'working-tree'))
    return parser


def main() -> int:
    args = build_parser().parse_args()
    try:
        if not args.module and not args.changed:
            raise CodemapError('impact requires --module or --changed')
        result = command_impact(args)
        print(report_markdown(result) if args.format == 'markdown' else json.dumps(result, indent=2, ensure_ascii=False))
        return 0
    except (CodemapError, OSError, ValueError, KeyError, TypeError) as error:
        print(json.dumps({'ok': False, 'error': str(error)}))
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
