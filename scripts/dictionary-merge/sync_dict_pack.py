#!/usr/bin/env python3
"""
LookEng Phase 4B-1 — Reproducible Dictionary Pack Runtime Sync Script
====================================================================
Copies the validated Phase 4B-0 prefix-sharded packages from:
  data-sources/offline-dictionary-core/packages/
to the runtime-served static directory:
  public/dict-pack/

Verifies every shard's gzip SHA-256 checksum and shard-manifest.json integrity.
Does NOT add shards to Workbox precache (excluded via workbox.globIgnores).
"""

from __future__ import annotations

import hashlib
import json
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC_PKG_DIR = ROOT / "data-sources" / "offline-dictionary-core" / "packages"
DEST_PACK_DIR = ROOT / "public" / "dict-pack"


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def sync_dict_pack() -> dict[str, object]:
    manifest_src = SRC_PKG_DIR / "shard-manifest.json"
    if not manifest_src.exists():
        raise FileNotFoundError(f"Missing source shard-manifest.json: {manifest_src}")

    manifest_bytes = manifest_src.read_bytes()
    manifest = json.loads(manifest_bytes.decode("utf-8"))

    # Remove stale target shards if re-syncing
    for sub in ("entries", "inflections"):
        sub_dir = DEST_PACK_DIR / sub
        if sub_dir.exists():
            shutil.rmtree(sub_dir)
        sub_dir.mkdir(parents=True, exist_ok=True)

    DEST_PACK_DIR.mkdir(parents=True, exist_ok=True)
    shutil.copy2(manifest_src, DEST_PACK_DIR / "shard-manifest.json")

    all_shards = list(manifest["entryShards"]) + list(manifest["inflectionShards"])
    copied = 0
    total_gzip_bytes = 0

    for sh in all_shards:
        rel_path = sh["relativePath"]
        src_file = SRC_PKG_DIR / rel_path
        dest_file = DEST_PACK_DIR / rel_path
        if not src_file.exists():
            raise FileNotFoundError(f"Missing source shard: {src_file}")

        expected_sha = sh["gzipSha256"]
        actual_src_sha = sha256_file(src_file)
        if actual_src_sha != expected_sha:
            raise ValueError(f"Source checksum mismatch on {rel_path}: {actual_src_sha} != {expected_sha}")

        dest_file.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src_file, dest_file)
        actual_dest_sha = sha256_file(dest_file)
        if actual_dest_sha != expected_sha:
            raise ValueError(f"Copied checksum mismatch on {rel_path}: {actual_dest_sha} != {expected_sha}")

        copied += 1
        total_gzip_bytes += dest_file.stat().st_size

    summary = {
        "datasetVersion": manifest["datasetVersion"],
        "schemaVersion": manifest["schemaVersion"],
        "copiedShards": copied,
        "entryShards": len(manifest["entryShards"]),
        "inflectionShards": len(manifest["inflectionShards"]),
        "totalGzipBytes": total_gzip_bytes,
        "manifestSha256": sha256_file(DEST_PACK_DIR / "shard-manifest.json"),
    }
    return summary


if __name__ == "__main__":
    try:
        info = sync_dict_pack()
        print(
            f"Synced {info['copiedShards']} shards ({info['entryShards']} entries, "
            f"{info['inflectionShards']} inflections, {info['totalGzipBytes']:,} gzip bytes) "
            f"to public/dict-pack/ (datasetVersion={info['datasetVersion']})"
        )
    except Exception as exc:
        print(f"ERROR syncing dict-pack: {exc}", file=sys.stderr)
        sys.exit(1)
