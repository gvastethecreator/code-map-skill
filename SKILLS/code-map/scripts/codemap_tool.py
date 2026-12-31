#!/usr/bin/env python3
"""Map a repository from its current source: a page for agents, an animated view for people, and queries."""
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
from codemap_live import cache_directory, live_analysis, live_model
from codemap_project import describe
from codemap_brief import brief
from codemap_trace import trace
from codemap_view import KINDS, page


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


def inventory(command: argparse.ArgumentParser) -> None:
    command.add_argument('--repo', default='.')
    command.add_argument('--scope', action='append', help='repository-relative path prefix to analyze; repeatable')
    command.add_argument('--exclude', action='append', help='repository-relative path prefix to skip; repeatable')
    command.add_argument('--inventory', choices=('tracked', 'working-tree'))


def project(args: argparse.Namespace) -> dict[str, Any]:
    repo = repo_root(args.repo)
    return describe(live_analysis(repo, policy(repo, args.scope, args.exclude, args.inventory)))


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    page = commands.add_parser('map', help='print the agent map; writes nothing unless --out is given')
    inventory(page)
    page.add_argument('--out', help='file for a saved copy')
    follow = commands.add_parser('trace', help='follow a request, a table, a file or a game screen from one end to the other')
    inventory(follow)
    follow.add_argument('what', nargs='+', help="a route such as 'POST /api/jobs/:id/retry', a table, a file, or a screen name; several are answered in one run")
    view = commands.add_parser('view', help='write one offline HTML picture chosen by what the project is')
    inventory(view)
    view.add_argument('--out', help='HTML file; by default a per-user folder outside the repository')
    view.add_argument('--kind', choices=sorted(KINDS), help='another picture the project has evidence for')
    query = commands.add_parser('impact', help='show dependents and related tests; writes nothing in the repository')
    inventory(query)
    query.add_argument('--module', action='append')
    query.add_argument('--changed', action='store_true')
    query.add_argument('--depth', type=int, default=1)
    query.add_argument('--direction', choices=('callers', 'callees', 'both'), default='callers')
    query.add_argument('--limit', type=int, default=40)
    query.add_argument('--format', choices=('json', 'markdown'), default='markdown')
    return parser


def main() -> int:
    args = build_parser().parse_args()
    sys.stdout.reconfigure(encoding='utf-8')
    try:
        if args.command == 'map':
            text = brief(project(args))
            if args.out:
                Path(args.out).write_text(text, encoding='utf-8', newline='\n')
                text = f'{Path(args.out).resolve()}\n'
            print(text, end='')
            return 0
        if args.command == 'view':
            found = project(args)
            kind, html = page(found, args.kind)
            target = Path(args.out) if args.out else cache_directory().parent / 'code-map-views' / f"{found['name']}-{kind}.html"
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(html, encoding='utf-8', newline='\n')
            print(target.resolve())
            print(f'{kind}: {KINDS[kind]}. Chosen because ' + next(item['why'] for item in found['kinds'] if item['kind'] == kind))
            for item in found['kinds']:
                if item['kind'] != kind:
                    print(f"Also possible: --kind {item['kind']} ({item['why']})")
            return 0
        if args.command == 'trace':
            found = project(args)
            print('\n'.join(trace(found, what) for what in args.what), end='')
            return 0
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
