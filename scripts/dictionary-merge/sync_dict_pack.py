#!/usr/bin/env python3
"""
LookEng Phase 4B-1 / 4B-3B — Reproducible Dictionary Pack Runtime Sync Script
==============================================================================
Copies the validated prefix-sharded packages AND content-type packs from:
  data-sources/offline-dictionary-core/packages/
to the runtime-served static directory:
  public/dict-pack/

Verifies every shard's gzip SHA-256 checksum, byte size, shard-manifest.json,
and packs-manifest.json integrity. Does NOT add shards to Workbox precache
(excluded via workbox.globIgnores).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE_DIRS = {
    "public-6d6": ROOT / "data-sources" / "offline-dictionary-public-6d6" / "packages",
    "personal-6d5": ROOT / "data-sources" / "offline-dictionary-personal-6d5" / "packages",
    "personal-6c": ROOT / "data-sources" / "offline-dictionary-personal-6c" / "packages",
    "personal-6b": ROOT / "data-sources" / "offline-dictionary-personal-6b" / "packages",
    "personal-6a": ROOT / "data-sources" / "offline-dictionary-personal-6a" / "packages",
    "personal-4d2": ROOT / "data-sources" / "offline-dictionary-personal-4d2" / "packages",
    "clean-core": ROOT / "data-sources" / "offline-dictionary-core" / "packages",
}
SRC_PKG_DIR = SOURCE_DIRS["public-6d6"]
DEST_PACK_DIR = ROOT / "public" / "dict-pack"


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def copy_and_verify_shard(
    src_pkg_dir: Path, rel_path: str, expected_sha: str, expected_bytes: int
) -> int:
    src_file = src_pkg_dir / rel_path
    dest_file = DEST_PACK_DIR / rel_path
    if not src_file.exists():
        raise FileNotFoundError(f"Missing source shard: {src_file}")

    actual_src_sha = sha256_file(src_file)
    if actual_src_sha != expected_sha:
        raise ValueError(f"Source checksum mismatch on {rel_path}: {actual_src_sha} != {expected_sha}")
    if src_file.stat().st_size != expected_bytes:
        raise ValueError(f"Source byte size mismatch on {rel_path}")

    dest_file.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src_file, dest_file)
    actual_dest_sha = sha256_file(dest_file)
    if actual_dest_sha != expected_sha:
        raise ValueError(f"Copied checksum mismatch on {rel_path}: {actual_dest_sha} != {expected_sha}")
    if dest_file.stat().st_size != expected_bytes:
        raise ValueError(f"Copied byte size mismatch on {rel_path}")
    return dest_file.stat().st_size


def sync_dict_pack(src_pkg_dir: Path = SRC_PKG_DIR) -> dict[str, object]:
    manifest_src = src_pkg_dir / "shard-manifest.json"
    if not manifest_src.exists():
        raise FileNotFoundError(f"Missing source shard-manifest.json: {manifest_src}")

    manifest = json.loads(manifest_src.read_bytes().decode("utf-8"))

    # Remove stale target shards before clean copy
    for sub in ("entries", "inflections", "packs"):
        sub_dir = DEST_PACK_DIR / sub
        if sub_dir.exists():
            shutil.rmtree(sub_dir)
        if sub in ("entries", "inflections"):
            sub_dir.mkdir(parents=True, exist_ok=True)

    DEST_PACK_DIR.mkdir(parents=True, exist_ok=True)
    shutil.copy2(manifest_src, DEST_PACK_DIR / "shard-manifest.json")

    all_shards = list(manifest["entryShards"]) + list(manifest["inflectionShards"])
    copied = 0
    total_gzip_bytes = 0
    for sh in all_shards:
        total_gzip_bytes += copy_and_verify_shard(
            src_pkg_dir, sh["relativePath"], sh["gzipSha256"], sh["gzipBytes"]
        )
        copied += 1

    packs_manifest_src = src_pkg_dir / "packs-manifest.json"
    pack_shards_copied = 0
    pack_gzip_bytes = 0
    packs_manifest_sha = None
    if packs_manifest_src.exists():
        packs_manifest = json.loads(packs_manifest_src.read_bytes().decode("utf-8"))
        shutil.copy2(packs_manifest_src, DEST_PACK_DIR / "packs-manifest.json")
        for pack in packs_manifest["packs"]:
            for sh in pack.get("shards", []):
                pack_gzip_bytes += copy_and_verify_shard(
                    src_pkg_dir, sh["relativePath"], sh["gzipSha256"], sh["gzipBytes"]
                )
                pack_shards_copied += 1
        packs_manifest_sha = sha256_file(DEST_PACK_DIR / "packs-manifest.json")

    return {
        "datasetVersion": manifest["datasetVersion"],
        "schemaVersion": manifest["schemaVersion"],
        "copiedShards": copied,
        "entryShards": len(manifest["entryShards"]),
        "inflectionShards": len(manifest["inflectionShards"]),
        "totalGzipBytes": total_gzip_bytes,
        "manifestSha256": sha256_file(DEST_PACK_DIR / "shard-manifest.json"),
        "packShardsCopied": pack_shards_copied,
        "packGzipBytes": pack_gzip_bytes,
        "packsManifestSha256": packs_manifest_sha,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Sync validated LookEng offline dictionary assets to public/dict-pack/")
    parser.add_argument(
        "--source",
        choices=sorted(SOURCE_DIRS.keys()),
        default="public-6d6",
        help="Dataset package directory to sync (default: public-6d6).",
    )
    args = parser.parse_args()
    try:
        info = sync_dict_pack(SOURCE_DIRS[args.source])
        print(
            f"Synced {info['copiedShards']} prefix shards ({info['entryShards']} entries, "
            f"{info['inflectionShards']} inflections, {info['totalGzipBytes']:,} gzip bytes) "
            f"and {info['packShardsCopied']} pack shards ({info['packGzipBytes']:,} gzip bytes) "
            f"to public/dict-pack/ (datasetVersion={info['datasetVersion']})"
        )
    except Exception as exc:
        print(f"ERROR syncing dict-pack: {exc}", file=sys.stderr)
        sys.exit(1)
