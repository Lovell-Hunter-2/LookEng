#!/usr/bin/env python3
"""
LookEng Phase 4B-0 — Clean Core Prefix-Sharded Packaging & Benchmark Script
==========================================================================
Packages data-sources/offline-dictionary-core/{canonical-entries.jsonl,
canonical-inflections.jsonl} into adaptive, balanced prefix-sharded gzip
(.jsonl.gz) bundles under data-sources/offline-dictionary-core/packages/.

Verifies round-trip gzip decompression, SHA-256 checksums, JSONL validity,
and zero-gap prefix routing for every shard. Does NOT modify runtime or Workbox.
"""

from __future__ import annotations

import gzip
import hashlib
import io
import json
import re
import statistics
import sys
import unicodedata
from collections import defaultdict
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
CORE_DIR = ROOT / "data-sources" / "offline-dictionary-core"
PKG_DIR = CORE_DIR / "packages"

ASCII_ALPHA_START_RE = re.compile(r"^[a-z]")
NON_ALPHA_RE = re.compile(r"[^a-z]")


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def compute_routing_key(normalized_word: str) -> str:
    norm = unicodedata.normalize("NFC", normalized_word).strip().lower()
    if not norm:
        return "!"
    if ASCII_ALPHA_START_RE.match(norm):
        letters = NON_ALPHA_RE.sub("", norm)
        return letters or "!"
    return f"!{norm}"


def get_prefix_bucket(route_key: str, depth: int) -> str:
    if route_key.startswith("!"):
        return "!"
    return route_key[:depth]


def build_adaptive_prefix_shards(
    items: list[tuple[str, str]],
    kind: str,
    target_max_records: int = 1600,
) -> list[dict[str, Any]]:
    """
    items: list of (routingSourceWord, rawJsonLine)
    """
    prefix_tag = "e" if kind == "entries" else "i"
    decorated: list[tuple[str, str, str]] = []
    for word, line in items:
        norm = unicodedata.normalize("NFC", word).strip().lower()
        rkey = compute_routing_key(norm)
        decorated.append((rkey, norm, line))

    decorated.sort(key=lambda x: (x[0], x[1]))

    by_first: dict[str, list[tuple[str, str, str]]] = defaultdict(list)
    for d in decorated:
        by_first[get_prefix_bucket(d[0], 1)].append(d)

    atomic_chunks: list[tuple[str, list[tuple[str, str, str]]]] = []
    for p1 in sorted(by_first.keys()):
        g1 = by_first[p1]
        if p1 == "!" or len(g1) <= target_max_records:
            atomic_chunks.append((p1, g1))
            continue

        by_second: dict[str, list[tuple[str, str, str]]] = defaultdict(list)
        for d in g1:
            by_second[get_prefix_bucket(d[0], 2)].append(d)

        for p2 in sorted(by_second.keys()):
            g2 = by_second[p2]
            if len(p2) < 2 or len(g2) <= target_max_records:
                atomic_chunks.append((p2, g2))
                continue

            by_third: dict[str, list[tuple[str, str, str]]] = defaultdict(list)
            for d in g2:
                by_third[get_prefix_bucket(d[0], 3)].append(d)
            for p3 in sorted(by_third.keys()):
                atomic_chunks.append((p3, by_third[p3]))

    shards: list[dict[str, Any]] = []
    cur_rows: list[tuple[str, str, str]] = []
    start_prefix = ""
    end_prefix = ""
    cur_first = ""

    def flush() -> None:
        nonlocal cur_rows, start_prefix, end_prefix, cur_first
        if not cur_rows:
            return
        label_s = "other" if start_prefix == "!" else start_prefix
        label_e = "other" if end_prefix == "!" else end_prefix
        slug = label_s if label_s == label_e else f"{label_s}-{label_e}"
        shards.append(
            {
                "shardId": f"{prefix_tag}-{slug}",
                "prefixStart": start_prefix,
                "prefixEnd": end_prefix,
                "minKey": cur_rows[0][0],
                "maxKey": cur_rows[-1][0],
                "lines": [r[2] for r in cur_rows],
                "words": [r[1] for r in cur_rows],
            }
        )
        cur_rows = []
        start_prefix = ""
        end_prefix = ""
        cur_first = ""

    for chunk_prefix, chunk_rows in atomic_chunks:
        c_first = chunk_prefix[0]
        if cur_rows and (
            c_first != cur_first or len(cur_rows) + len(chunk_rows) > target_max_records
        ):
            flush()
        if not cur_rows:
            start_prefix = chunk_prefix
            cur_first = c_first
        end_prefix = chunk_prefix
        cur_rows.extend(chunk_rows)

    flush()
    return shards


def resolve_shard_for_term(shards: list[dict[str, Any]], normalized_term: str) -> dict[str, Any]:
    rkey = compute_routing_key(normalized_term)
    lo, hi = 0, len(shards) - 1
    match_idx = 0
    while lo <= hi:
        mid = (lo + hi) // 2
        if shards[mid]["prefixStart"] <= rkey:
            match_idx = mid
            lo = mid + 1
        else:
            hi = mid - 1
    return shards[match_idx]


def gzip_deterministic(raw_bytes: bytes) -> bytes:
    buf = io.BytesIO()
    with gzip.GzipFile(fileobj=buf, mode="wb", compresslevel=9, mtime=0) as gz:
        gz.write(raw_bytes)
    return buf.getvalue()


def write_and_verify_shards(
    shards: list[dict[str, Any]], kind: str
) -> list[dict[str, Any]]:
    kind_dir = PKG_DIR / kind
    kind_dir.mkdir(parents=True, exist_ok=True)
    metas: list[dict[str, Any]] = []

    for sh in shards:
        raw_text = "".join(sh["lines"])
        raw_bytes = raw_text.encode("utf-8")
        gz_bytes = gzip_deterministic(raw_bytes)
        raw_sha = sha256_bytes(raw_bytes)
        gz_sha = sha256_bytes(gz_bytes)

        rel_path = f"{kind}/{sh['shardId']}.jsonl.gz"
        out_file = PKG_DIR / rel_path
        out_file.write_bytes(gz_bytes)

        # Round-trip verify written file
        read_gz = out_file.read_bytes()
        assert sha256_bytes(read_gz) == gz_sha, f"Gzip SHA mismatch on {rel_path}"
        decompressed = gzip.decompress(read_gz)
        assert sha256_bytes(decompressed) == raw_sha, f"Decompressed SHA mismatch on {rel_path}"
        lines = [l for l in decompressed.decode("utf-8").splitlines() if l.strip()]
        assert len(lines) == len(sh["lines"]), f"Line count mismatch on {rel_path}"
        for line in lines:
            json.loads(line)

        metas.append(
            {
                "shardId": sh["shardId"],
                "kind": kind,
                "relativePath": rel_path,
                "prefixStart": sh["prefixStart"],
                "prefixEnd": sh["prefixEnd"],
                "minKey": sh["minKey"],
                "maxKey": sh["maxKey"],
                "recordCount": len(sh["lines"]),
                "uncompressedBytes": len(raw_bytes),
                "gzipBytes": len(gz_bytes),
                "uncompressedSha256": raw_sha,
                "gzipSha256": gz_sha,
            }
        )
    return metas


def summarize_group(metas: list[dict[str, Any]]) -> dict[str, Any]:
    total_raw = sum(m["uncompressedBytes"] for m in metas)
    total_gz = sum(m["gzipBytes"] for m in metas)
    gz_sizes = [m["gzipBytes"] for m in metas]
    largest = max(metas, key=lambda m: m["gzipBytes"])
    smallest = min(metas, key=lambda m: m["gzipBytes"])
    return {
        "shardCount": len(metas),
        "totalRecords": sum(m["recordCount"] for m in metas),
        "totalUncompressedBytes": total_raw,
        "totalGzipBytes": total_gz,
        "compressionRatio": round(total_gz / total_raw, 4) if total_raw else 0,
        "averageGzipBytes": round(statistics.mean(gz_sizes)),
        "medianGzipBytes": round(statistics.median(gz_sizes)),
        "largestShard": {
            "shardId": largest["shardId"],
            "gzipBytes": largest["gzipBytes"],
            "uncompressedBytes": largest["uncompressedBytes"],
            "recordCount": largest["recordCount"],
        },
        "smallestShard": {
            "shardId": smallest["shardId"],
            "gzipBytes": smallest["gzipBytes"],
            "uncompressedBytes": smallest["uncompressedBytes"],
            "recordCount": smallest["recordCount"],
        },
    }


def compact_entry_projection(e: dict[str, Any]) -> dict[str, Any]:
    """Runtime-ready compact projection preserving lookups, POS, IPA, defs, trust tier & source IDs."""
    return {
        "id": e["id"],
        "t": 1 if e["recordType"] == "attribution_meta" else 0,
        "w": e["headword"],
        "n": e["normalizedHeadword"],
        "df": e["displayForms"] if e["displayForms"] != [e["headword"]] else None,
        "p": e["partOfSpeech"],
        "op": e["originalPartOfSpeech"],
        "s": [
            {
                "id": s["id"],
                "vi": s["meaningVi"],
                "en": s["definitionEn"],
                "ed": [
                    {"t": d["text"], "r": d["sourceRepo"], "id": d["sourceRecordId"]}
                    for d in s["englishDefinitions"]
                ],
                "ag": s["agreementCount"],
                "tr": s["trustTier"],
                "sr": [
                    {
                        "r": r["sourceRepo"],
                        "id": r["sourceRecordId"],
                        "m": r["sourceMethod"],
                        "c": r["llmConfidence"],
                    }
                    for r in s["sourceRefs"]
                ],
                "se": s["isSelfEchoMeaning"] or None,
            }
            for s in e["senses"]
        ],
        "ipa": [
            {"p": p["ipa"], "reg": p["region"], "r": p["sourceRepos"]}
            for p in e["pronunciations"]
        ],
        "ft": e["freqTier"],
        "l": "CC BY-SA 4.0",
    }


def main() -> None:
    if PKG_DIR.exists():
        for sub in ("entries", "inflections"):
            d = PKG_DIR / sub
            if d.exists():
                for f in d.glob("*.jsonl.gz"):
                    f.unlink()
    PKG_DIR.mkdir(parents=True, exist_ok=True)

    print("Loading clean-core entries & inflections...")
    entry_items: list[tuple[str, str]] = []
    compact_entries_bytes = 0
    compact_entries_gz_sample = []
    compact_by_sample_words: dict[str, dict[str, Any]] = {}

    with (CORE_DIR / "canonical-entries.jsonl").open("r", encoding="utf-8") as f:
        for line in f:
            obj = json.loads(line)
            entry_items.append((obj["normalizedHeadword"], line))
            c_line = json.dumps(compact_entry_projection(obj), ensure_ascii=False) + "\n"
            compact_entries_bytes += len(c_line.encode("utf-8"))
            compact_entries_gz_sample.append((obj["normalizedHeadword"], c_line))

    infl_items: list[tuple[str, str]] = []
    with (CORE_DIR / "canonical-inflections.jsonl").open("r", encoding="utf-8") as f:
        for line in f:
            obj = json.loads(line)
            infl_items.append((obj["normalizedVariant"], line))

    print("Building adaptive prefix shards (targetMaxRecords=1600)...")
    entry_shards = build_adaptive_prefix_shards(entry_items, "entries", target_max_records=1600)
    infl_shards = build_adaptive_prefix_shards(infl_items, "inflections", target_max_records=2200)

    # Verify 100% routing accuracy on entries & inflections
    for sh in entry_shards:
        for w in sh["words"]:
            resolved = resolve_shard_for_term(entry_shards, w)
            assert resolved["shardId"] == sh["shardId"], f"Entry route mismatch {w}: {resolved['shardId']} != {sh['shardId']}"

    for sh in infl_shards:
        for w in sh["words"]:
            resolved = resolve_shard_for_term(infl_shards, w)
            assert resolved["shardId"] == sh["shardId"], f"Infl route mismatch {w}: {resolved['shardId']} != {sh['shardId']}"

    print(f"Writing & verifying {len(entry_shards)} entry shards and {len(infl_shards)} inflection shards...")
    entry_metas = write_and_verify_shards(entry_shards, "entries")
    infl_metas = write_and_verify_shards(infl_shards, "inflections")

    # Also benchmark compact runtime projection gzip size in memory (without writing duplicate disk tree)
    compact_shards = build_adaptive_prefix_shards(
        compact_entries_gz_sample, "entries", target_max_records=1600
    )
    compact_gz_total = 0
    compact_shard_sizes: dict[str, int] = {}
    for csh in compact_shards:
        raw_b = "".join(csh["lines"]).encode("utf-8")
        gz_b = gzip_deterministic(raw_b)
        compact_gz_total += len(gz_b)
        compact_shard_sizes[csh["shardId"]] = len(gz_b)

    # Representative common-word shard measurements
    sample_terms = ["the", "make", "study", "stop", "acorn", "cooperate", "zebra", "thichhoc"]
    sample_word_shards = {}
    for term in sample_terms:
        esh = resolve_shard_for_term(entry_metas, term)
        ish = resolve_shard_for_term(infl_metas, term)
        sample_word_shards[term] = {
            "entryShardId": esh["shardId"],
            "entryShardGzipBytes": esh["gzipBytes"],
            "entryShardUncompressedBytes": esh["uncompressedBytes"],
            "entryShardRecords": esh["recordCount"],
            "compactProjectedGzipBytes": compact_shard_sizes.get(esh["shardId"]),
            "inflectionShardId": ish["shardId"],
            "inflectionShardGzipBytes": ish["gzipBytes"],
            "inflectionShardRecords": ish["recordCount"],
        }

    entry_summary = summarize_group(entry_metas)
    infl_summary = summarize_group(infl_metas)
    all_metas = entry_metas + infl_metas

    shard_manifest = {
        "schemaVersion": "lookeng-offline-pack-4b0.v1",
        "datasetVersion": "4B0.1.0-clean-core",
        "license": "CC BY-SA 4.0",
        "shardingStrategy": {
            "algorithm": "adaptive-lexicographic-prefix-bucketing",
            "entryTargetMaxRecords": 1600,
            "inflectionTargetMaxRecords": 2200,
            "compression": "gzip-level-9",
            "workboxPrecache": False,
        },
        "benchmarkSummary": {
            "entries": entry_summary,
            "inflections": infl_summary,
            "combined": {
                "totalShards": len(all_metas),
                "totalUncompressedBytes": entry_summary["totalUncompressedBytes"]
                + infl_summary["totalUncompressedBytes"],
                "totalGzipBytes": entry_summary["totalGzipBytes"] + infl_summary["totalGzipBytes"],
                "compactRuntimeEntriesProjectedUncompressedBytes": compact_entries_bytes,
                "compactRuntimeEntriesProjectedGzipBytes": compact_gz_total,
            },
            "sampleCommonWords": sample_word_shards,
        },
        "entryShards": entry_metas,
        "inflectionShards": infl_metas,
    }

    manifest_bytes = (
        json.dumps(shard_manifest, ensure_ascii=False, indent=2) + "\n"
    ).encode("utf-8")
    manifest_path = PKG_DIR / "shard-manifest.json"
    manifest_path.write_bytes(manifest_bytes)
    manifest_sha = sha256_bytes(manifest_bytes)

    # Update clean-core manifest.json with packaging benchmark summary & hashes
    core_manifest_path = CORE_DIR / "manifest.json"
    core_manifest = json.loads(core_manifest_path.read_text(encoding="utf-8"))
    core_manifest["packagingBenchmark"] = {
        "shardManifestPath": "packages/shard-manifest.json",
        "shardManifestBytes": len(manifest_bytes),
        "shardManifestSha256": manifest_sha,
        **shard_manifest["benchmarkSummary"],
    }
    core_manifest_path.write_text(
        json.dumps(core_manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    print("Packaging & benchmark completed:")
    print(f"  Total shards: {len(all_metas)} ({len(entry_metas)} entries + {len(infl_metas)} inflections)")
    print(
        f"  Entries: {entry_summary['totalUncompressedBytes'] / (1024*1024):.2f} MiB raw -> "
        f"{entry_summary['totalGzipBytes'] / (1024*1024):.2f} MiB gzip "
        f"(compact projected: {compact_gz_total / (1024*1024):.2f} MiB gzip)"
    )
    print(
        f"  Inflections: {infl_summary['totalUncompressedBytes'] / (1024*1024):.2f} MiB raw -> "
        f"{infl_summary['totalGzipBytes'] / (1024*1024):.2f} MiB gzip"
    )
    print(f"  shard-manifest.json: {len(manifest_bytes):,} bytes, sha256={manifest_sha}")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        sys.exit(1)
