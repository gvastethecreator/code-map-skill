#!/usr/bin/env python3
"""Build a complete, syntax-backed repository model without publishing it."""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import sys
from typing import Any

_SCRIPTS = str(Path(__file__).resolve().parent)
if _SCRIPTS not in sys.path:
    sys.path.insert(0, _SCRIPTS)

from codemap_common import CodemapError
from codemap_inventory import content_snapshot, digest, policy, repo_root, scan
from codemap_analysis import analyze, parse_file
from codemap_model import build_model


def generate(repo: Path, generated_at: str, *, scopes: list[str] | None = None,
             exclusions: list[str] | None = None, inventory: str | None = None,
             settings: dict[str, Any] | None = None) -> tuple[dict[str, Any], dict[str, Any]]:
    repo = repo_root(repo)
    settings = settings or policy(repo, scopes, exclusions, inventory)
    scanned = scan(repo, settings)
    parsed = {}
    for item in scanned.files:
        if item['state'] == 'present':
            parsed[item['path']] = parse_file(item['path'], (repo / item['path']).read_bytes())
    if not parsed:
        raise CodemapError('no readable source or document inventory in the selected scope')
    relations, gaps, triggers = analyze(parsed)
    model = build_model(repo, scanned, parsed, relations, gaps, triggers, generated_at)
    after = scan(repo, settings)
    if digest(content_snapshot(scanned.files)) != digest(content_snapshot(after.files)):
        raise CodemapError('source changed during analysis; build the map again after edits finish')
    summary = {'repo': str(repo), 'inventory': settings['inventory'], 'nodes': len(model['nodes']),
               'edges': len(model['edges']), 'flows': len(model['flows']),
               'coverage': model['coverage']['status'], 'unresolved': len(model['coverage']['unresolved_references']),
               'analyzed_files': model['coverage']['analyzed_files'], 'document_only': scanned.document_only}
    return model, summary


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo', default='.')
    parser.add_argument('--output', required=True)
    parser.add_argument('--generated-at')
    parser.add_argument('--scope', action='append')
    parser.add_argument('--exclude', action='append')
    parser.add_argument('--inventory', choices=('tracked', 'working-tree'))
    args = parser.parse_args()
    try:
        repo = repo_root(args.repo)
        output = (repo / args.output).resolve()
        if not output.is_relative_to((repo / 'docs/codemap').resolve()):
            raise CodemapError('output must stay under docs/codemap')
        if output.parent == (repo / 'docs/codemap').resolve():
            raise CodemapError('generate into staging, then use build/publish for the public artifact set')
        model, summary = generate(repo, args.generated_at or datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
                                  scopes=args.scope, exclusions=args.exclude, inventory=args.inventory)
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(json.dumps(model, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
        print(json.dumps({'ok': True, **summary}))
        return 0
    except (CodemapError, OSError) as error:
        print(json.dumps({'ok': False, 'error': str(error)}))
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
