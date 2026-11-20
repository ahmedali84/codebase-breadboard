#!/usr/bin/env python3
"""Managed Graphify AST indexer for the Breadboard DSH plugin.

Runs deterministic, zero-LLM code AST extraction and community clustering with
directed edges (`directed=True`), keeping all caches and output strictly inside
DSH plugin storage so target workspaces stay clean.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path


def progress(msg: str) -> None:
    print(f"PROGRESS:{msg}", file=sys.stderr, flush=True)


def load_extra_excludes(ignore_file: str | None) -> list[str]:
    if not ignore_file:
        return []
    p = Path(ignore_file)
    if not p.is_file():
        return []
    patterns: list[str] = []
    for raw in p.read_text(encoding="utf-8-sig").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("./"):
            line = line[2:]
        line = line.lstrip("/").rstrip("/")
        if line:
            patterns.append(line)
    return patterns


def main() -> int:
    parser = argparse.ArgumentParser(description="Breadboard Graphify AST indexer")
    parser.add_argument("--repo", required=True, help="Absolute path to target workspace")
    parser.add_argument("--cache-dir", required=True, help="Plugin-owned cache directory")
    parser.add_argument("--out", required=True, help="Output graph.json path")
    parser.add_argument("--resolution", type=float, default=1.0, help="Clustering resolution")
    parser.add_argument("--commit", default="", help="Current git HEAD commit SHA if available")
    parser.add_argument("--ignore-file", default="", help="Optional ignore file path")
    args = parser.parse_args()

    t0 = time.monotonic()
    repo_root = Path(args.repo).resolve()
    cache_dir = Path(args.cache_dir).resolve()
    out_path = Path(args.out).resolve()
    cache_dir.mkdir(parents=True, exist_ok=True)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    if not repo_root.is_dir():
        print(json.dumps({"ok": False, "error": f"Workspace directory not found: {repo_root}"}))
        return 1

    try:
        from graphify.build import build_from_json
        from graphify.cluster import cluster
        from graphify.detect import detect
        from graphify.export import to_json
        from graphify.extract import collect_files, extract
    except Exception as exc:
        print(json.dumps({"ok": False, "missing_graphify": True, "error": str(exc)}))
        return 2

    extra_excludes = load_extra_excludes(args.ignore_file or None)

    progress("Scanning workspace files...")
    detected = detect(
        repo_root,
        extra_excludes=extra_excludes or None,
        cache_root=cache_dir,
        gitignore=True,
    )

    code_entries = detected.get("files", {}).get("code", [])
    code_files: list[Path] = []
    for entry in code_entries:
        p = Path(entry)
        if not p.is_absolute():
            p = repo_root / p
        if p.is_dir():
            code_files.extend(collect_files(p, root=repo_root))
        elif p.is_file():
            code_files.append(p)

    # Deduplicate while preserving deterministic order
    seen_paths: set[Path] = set()
    unique_files: list[Path] = []
    for p in code_files:
        rp = p.resolve()
        if rp not in seen_paths:
            seen_paths.add(rp)
            unique_files.append(p)

    if not unique_files:
        elapsed_ms = int((time.monotonic() - t0) * 1000)
        print(
            json.dumps(
                {
                    "ok": True,
                    "empty": True,
                    "detectedCodeFiles": 0,
                    "nodeCount": 0,
                    "edgeCount": 0,
                    "communityCount": 0,
                    "durationMs": elapsed_ms,
                }
            )
        )
        return 0

    progress(f"Extracting AST from {len(unique_files)} code files...")
    extraction = extract(unique_files, cache_root=cache_dir, root=repo_root)

    if not extraction.get("nodes"):
        elapsed_ms = int((time.monotonic() - t0) * 1000)
        print(
            json.dumps(
                {
                    "ok": True,
                    "empty": True,
                    "detectedCodeFiles": len(unique_files),
                    "nodeCount": 0,
                    "edgeCount": 0,
                    "communityCount": 0,
                    "durationMs": elapsed_ms,
                }
            )
        )
        return 0

    progress("Building directed graph & detecting communities...")
    G = build_from_json(extraction, directed=True, root=repo_root)
    communities = cluster(G, resolution=args.resolution)

    progress("Writing directed graph index...")
    commit = args.commit.strip() or None
    to_json(G, communities, str(out_path), force=True, built_at_commit=commit)

    elapsed_ms = int((time.monotonic() - t0) * 1000)
    print(
        json.dumps(
            {
                "ok": True,
                "empty": False,
                "detectedCodeFiles": len(unique_files),
                "nodeCount": G.number_of_nodes(),
                "edgeCount": G.number_of_edges(),
                "communityCount": len(communities),
                "durationMs": elapsed_ms,
            }
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
