"""Model the current source with a per-user parse cache. Writes nothing in the repository."""

from __future__ import annotations

from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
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
from codemap_inventory import analyzer_signature, digest, scan
from codemap_analysis import Parsed, analyze, parse_file
from codemap_model import build_model


CACHE_DAYS = 30
# Below this, starting processes costs more than it saves.
PARALLEL_FILES = 80


@dataclass
class Analysis:
    repo: Path
    scanned: Any
    parsed: dict[str, Parsed]
    relations: list[dict[str, Any]]
    lookup: Any
    model: dict[str, Any]


def cache_directory() -> Path:
    """Per-user, never inside a repository: the cache is a pickle and must not come from a checkout."""
    base = os.environ.get('LOCALAPPDATA') if os.name == 'nt' else os.environ.get('XDG_CACHE_HOME')
    return (Path(base) if base else Path.home() / '.cache') / 'code-map'


def live_model(repo: Path, settings: dict[str, Any]) -> dict[str, Any]:
    return live_analysis(repo, settings).model


def parse_all(pending: dict[str, bytes]) -> dict[str, Parsed]:
    if len(pending) < PARALLEL_FILES:
        return {path: parse_file(path, raw) for path, raw in pending.items()}
    # Largest first: one long file must not start last.
    order = sorted(pending, key=lambda path: -len(pending[path]))
    workers = max(2, min(6, (os.cpu_count() or 4) // 2))
    with ProcessPoolExecutor(workers) as pool:
        return dict(zip(order, pool.map(parse_file, order, [pending[path] for path in order], chunksize=4)))


def live_analysis(repo: Path, settings: dict[str, Any]) -> Analysis:
    """Analyze the current source. Parse only changed files."""
    scanned = scan(repo, settings)
    cache_path = cache_directory() / (digest(str(repo)) + '.pickle')
    signature = analyzer_signature()
    try:
        saved_signature, cached = pickle.loads(cache_path.read_bytes())
    except Exception:  # A missing, truncated or incompatible cache only costs a full parse.
        saved_signature, cached = None, {}
    if saved_signature != signature:
        cached = {}
    parsed: dict[str, Parsed] = {}
    pending: dict[str, bytes] = {}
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
        pending[path] = raw
    parsed.update(parse_all(pending))
    if not parsed:
        raise CodemapError('no readable source or document inventory in the selected scope')
    if any(cached.get(path) is not value for path, value in parsed.items()) or cached.keys() != parsed.keys():
        save_cache(cache_path, (signature, parsed))
    relations, gaps, triggers, lookup = analyze(parsed)
    model = build_model(scanned, parsed, relations, gaps, triggers)
    return Analysis(repo, scanned, parsed, relations, lookup, model)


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
