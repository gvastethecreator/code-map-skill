#!/usr/bin/env python3
"""Build a complete, syntax-backed repository model without publishing it."""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import pickle
import sys
import tempfile
import time
from typing import Any

_SCRIPTS = str(Path(__file__).resolve().parent)
if _SCRIPTS not in sys.path:
    sys.path.insert(0, _SCRIPTS)

from codemap_common import CodemapError
from codemap_inventory import analyzer_signature, content_snapshot, digest, policy, repo_root, scan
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


CACHE_DAYS = 30


def cache_directory() -> Path:
    """Per-user, never inside a repository: the cache is a pickle and must not come from a checkout."""
    base = os.environ.get('LOCALAPPDATA') if os.name == 'nt' else os.environ.get('XDG_CACHE_HOME')
    return (Path(base) if base else Path.home() / '.cache') / 'maintain-code-map'


def live_model(repo: Path, generated_at: str) -> dict[str, Any]:
    """Model the current source for a query. Parse only changed files; write nothing in the repository."""
    scanned = scan(repo, policy(repo))
    cache_path = cache_directory() / (digest(str(repo)) + '.pickle')
    signature = analyzer_signature()
    try:
        saved_signature, cached = pickle.loads(cache_path.read_bytes())
    except Exception:  # A missing, truncated or incompatible cache only costs a full parse.
        saved_signature, cached = None, {}
    if saved_signature != signature:
        cached = {}
    parsed = {}
    for item in scanned.files:
        if item['state'] != 'present':
            continue
        path = item['path']
        hit = cached.get(path)
        if hit is not None and hit.digest == item['digest']:
            parsed[path] = hit
            continue
        try:
            raw = (repo / path).read_bytes()
        except OSError:  # Another process removed the file after the scan.
            item.update(state='missing', digest=None, size=0)
            continue
        parsed[path] = parse_file(path, raw)
    if not parsed:
        raise CodemapError('no readable source or document inventory in the selected scope')
    if any(cached.get(path) is not value for path, value in parsed.items()) or cached.keys() != parsed.keys():
        save_cache(cache_path, (signature, parsed))
    relations, gaps, triggers = analyze(parsed)
    return build_model(repo, scanned, parsed, relations, gaps, triggers, generated_at)


def save_cache(path: Path, value: Any) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=path.parent, suffix='.tmp', delete=False) as stream:
            stream.write(pickle.dumps(value, protocol=pickle.HIGHEST_PROTOCOL))
        os.replace(stream.name, path)
        oldest = time.time() - CACHE_DAYS * 86400
        for entry in path.parent.iterdir():
            if entry.stat().st_mtime < oldest:
                entry.unlink()
    except OSError:  # Concurrent queries may hold the file on Windows. The answer does not depend on it.
        return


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
