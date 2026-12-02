#!/usr/bin/env python3
"""
LookEng Phase 4B-3B — Production Content-Type Offline Pack Builder
==================================================================
Builds disjoint content-type shard packages and the finalized production
`packs-manifest.json` strictly from the verified Clean Core packages in:
  data-sources/offline-dictionary-core/packages/

Preserves 100% of original canonical JSONL entries/inflections, excludes
skypediacode-en-vi, computes all sizes & SHA-256 digests directly from actual
generated `.jsonl.gz` files, and outputs to:
  data-sources/offline-dictionary-core/packages/packs/
  data-sources/offline-dictionary-core/packages/packs-manifest.json
"""

from __future__ import annotations

import gzip
import hashlib
import io
import json
import math
import re
import shutil
import sys
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
PKG_DIR = ROOT / "data-sources" / "offline-dictionary-core" / "packages"
PACKS_DIR = PKG_DIR / "packs"
PACK_VERSION = "4B3B.1.0"
PACKS_SCHEMA_VERSION = "lookeng-offline-packs-4b3b.v1"
IDB_HEADROOM_MULTIPLIER = 1.5

ASCII_ALPHA_START_RE = re.compile(r"^[a-z]")
NON_ALPHA_RE = re.compile(r"[^a-z]")

PARTICLES_STRICT = {
    "about", "across", "after", "ahead", "along", "apart", "around", "aside",
    "away", "back", "behind", "by", "down", "forth", "forward", "in", "into",
    "off", "on", "out", "over", "round", "through", "to", "together", "under",
    "up", "upon",
}
PARTICLES_BROAD = PARTICLES_STRICT | {
    "against", "at", "for", "from", "of", "onto", "past", "toward", "towards",
    "with", "without", "within", "between", "among", "before", "above", "below",
    "near", "inside", "outside",
}

SOURCE_ATTRIBUTION_META = {
    "thichhoc-dict": {
        "name": "Từ điển Anh–Việt thichhoc.com (thichhoc-dict)",
        "repo": "thichhoc-dict",
        "url": "https://github.com/thichhoc-org/thichhoc-dict",
        "license": "CC BY-SA 4.0 (Adapted)",
    },
    "koreader-en-vi": {
        "name": "KOReader EN–VI (DanielGregorini/koreader-dicts)",
        "repo": "koreader-en-vi",
        "url": "https://github.com/DanielGregorini/koreader-dicts",
        "license": "CC BY-SA 4.0 (Adapted)",
    },
}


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


def gzip_deterministic(raw_bytes: bytes) -> bytes:
    buf = io.BytesIO()
    with gzip.GzipFile(fileobj=buf, mode="wb", compresslevel=9, mtime=0) as gz:
        gz.write(raw_bytes)
    return buf.getvalue()


def partition_and_write_shards(
    items: list[tuple[str, str]],
    pack_id: str,
    kind: str,
    target_max_records: int,
    allow_cross_letter_merge: bool,
) -> list[dict[str, Any]]:
    prefix_tag = "e" if kind == "entries" else "i"
    decorated: list[tuple[str, str, str]] = []
    for word, line in items:
        norm = unicodedata.normalize("NFC", word).strip().lower()
        decorated.append((compute_routing_key(norm), norm, line))
    decorated.sort(key=lambda x: (x[0], x[1]))

    groups: list[tuple[str, str, list[str], str, str]] = []
    if allow_cross_letter_merge and len(decorated) <= target_max_records:
        min_k = decorated[0][0]
        max_k = decorated[-1][0]
        sp = "!" if min_k.startswith("!") else min_k[:1]
        ep = "!" if max_k.startswith("!") else max_k[:1]
        groups.append((f"{pack_id}:{prefix_tag}-all", f"{prefix_tag}-all.jsonl.gz", [r[2] for r in decorated], sp, ep))
    else:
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

        cur: list[tuple[str, str, str]] = []
        sp = ""
        ep = ""
        cf = ""

        def flush() -> None:
            nonlocal cur, sp, ep, cf
            if not cur:
                return
            ls = "other" if sp == "!" else sp
            le = "other" if ep == "!" else ep
            slug = ls if ls == le else f"{ls}-{le}"
            groups.append(
                (
                    f"{pack_id}:{prefix_tag}-{slug}",
                    f"{prefix_tag}-{slug}.jsonl.gz",
                    [r[2] for r in cur],
                    sp,
                    ep,
                )
            )
            cur = []
            sp = ""
            ep = ""
            cf = ""

        for cp, crows in atomic_chunks:
            cfirst = cp[0]
            if cur and (
                (not allow_cross_letter_merge and cfirst != cf)
                or len(cur) + len(crows) > target_max_records
            ):
                flush()
            if not cur:
                sp = cp
                cf = cfirst
            ep = cp
            cur.extend(crows)
        flush()

    out_dir = PACKS_DIR / pack_id / kind
    out_dir.mkdir(parents=True, exist_ok=True)
    metas: list[dict[str, Any]] = []

    for shard_id, filename, lines, p_start, p_end in groups:
        raw_bytes = "".join(lines).encode("utf-8")
        gz_bytes = gzip_deterministic(raw_bytes)
        raw_sha = sha256_bytes(raw_bytes)
        gz_sha = sha256_bytes(gz_bytes)
        rel_path = f"packs/{pack_id}/{kind}/{filename}"
        out_path = PKG_DIR / rel_path
        out_path.write_bytes(gz_bytes)

        # Round-trip verify written file on disk
        disk_gz = out_path.read_bytes()
        assert len(disk_gz) == len(gz_bytes)
        assert sha256_bytes(disk_gz) == gz_sha
        dec = gzip.decompress(disk_gz)
        assert len(dec) == len(raw_bytes)
        assert sha256_bytes(dec) == raw_sha
        parsed_lines = [l for l in dec.decode("utf-8").splitlines() if l.strip()]
        assert len(parsed_lines) == len(lines)

        min_key = compute_routing_key(
            json.loads(parsed_lines[0])["normalizedHeadword" if kind == "entries" else "normalizedVariant"]
        )
        max_key = compute_routing_key(
            json.loads(parsed_lines[-1])["normalizedHeadword" if kind == "entries" else "normalizedVariant"]
        )
        # Recompute exact min/max routing key across all records in shard
        all_keys = [
            compute_routing_key(
                json.loads(ln)["normalizedHeadword" if kind == "entries" else "normalizedVariant"]
            )
            for ln in parsed_lines
        ]
        min_key = min(all_keys)
        max_key = max(all_keys)

        metas.append(
            {
                "shardId": shard_id,
                "packId": pack_id,
                "kind": kind,
                "relativePath": rel_path,
                "prefixStart": p_start,
                "prefixEnd": p_end,
                "minKey": min_key,
                "maxKey": max_key,
                "recordCount": len(parsed_lines),
                "uncompressedBytes": len(raw_bytes),
                "gzipBytes": len(gz_bytes),
                "uncompressedSha256": raw_sha,
                "gzipSha256": gz_sha,
            }
        )

    return metas


def assert_clean_core_entry(obj: dict[str, Any]) -> None:
    if obj.get("containsUnresolvedProvenance") is True:
        raise ValueError(f"Unresolved provenance rejected: {obj.get('id')}")
    for ref in obj.get("sourceRefs", []):
        if ref.get("sourceRepo") == "skypediacode-en-vi":
            raise ValueError(f"Excluded skypediacode rejected: {obj.get('id')}")


def build_offline_packs() -> dict[str, Any]:
    shard_manifest_path = PKG_DIR / "shard-manifest.json"
    if not shard_manifest_path.exists():
        raise FileNotFoundError(f"Missing {shard_manifest_path}")
    shard_manifest = json.loads(shard_manifest_path.read_text(encoding="utf-8"))
    dataset_version = shard_manifest["datasetVersion"]

    # Clean rebuild of packages/packs/
    if PACKS_DIR.exists():
        shutil.rmtree(PACKS_DIR)
    PACKS_DIR.mkdir(parents=True, exist_ok=True)

    seg_entries: dict[str, list[tuple[str, str]]] = defaultdict(list)
    seg_infls: dict[str, list[tuple[str, str]]] = defaultdict(list)
    seg_senses: Counter[str] = Counter()
    seg_repos: dict[str, set[str]] = defaultdict(set)
    entry_to_seg: dict[str, str] = {}
    seen_entry_ids: set[str] = set()
    seen_infl_ids: set[str] = set()

    for sh in shard_manifest["entryShards"]:
        gz_path = PKG_DIR / sh["relativePath"]
        raw = gzip.decompress(gz_path.read_bytes()).decode("utf-8")
        for line in raw.splitlines():
            if not line.strip():
                continue
            obj = json.loads(line)
            assert_clean_core_entry(obj)
            eid = obj["id"]
            if eid in seen_entry_ids:
                raise ValueError(f"Duplicate canonical entry id {eid}")
            seen_entry_ids.add(eid)

            norm = obj["normalizedHeadword"]
            pos = obj.get("partOfSpeech")
            tokens = [t for t in re.split(r"\s+", norm) if t]
            wc = len(tokens)

            if obj.get("recordType") == "attribution_meta":
                seg = "core-single-word"
            elif pos == "phrase":
                seg = "expressions-koreader"
            elif wc == 1:
                seg = "core-single-word"
            elif (
                pos == "verb"
                and wc in (2, 3)
                and (tokens[-1] in PARTICLES_BROAD or (wc == 3 and tokens[1] in PARTICLES_BROAD))
            ):
                seg = "phrasal-verbs-open"
            else:
                seg = "extended-multiword"

            entry_to_seg[eid] = seg
            seg_entries[seg].append((norm, line + "\n"))
            seg_senses[seg] += len(obj.get("senses", []))
            for ref in obj.get("sourceRefs", []):
                repo = ref.get("sourceRepo")
                if repo in SOURCE_ATTRIBUTION_META:
                    seg_repos[seg].add(repo)

    for sh in shard_manifest["inflectionShards"]:
        gz_path = PKG_DIR / sh["relativePath"]
        raw = gzip.decompress(gz_path.read_bytes()).decode("utf-8")
        for line in raw.splitlines():
            if not line.strip():
                continue
            obj = json.loads(line)
            if obj.get("sourceRepo") == "skypediacode-en-vi":
                raise ValueError(f"Excluded skypediacode inflection rejected: {obj.get('id')}")
            iid = obj["id"]
            if iid in seen_infl_ids:
                raise ValueError(f"Duplicate canonical inflection id {iid}")
            seen_infl_ids.add(iid)

            target_id = obj["canonicalEntryId"]
            if target_id not in entry_to_seg:
                raise ValueError(f"Orphan inflection {iid} -> {target_id}")
            seg = entry_to_seg[target_id]
            seg_infls[seg].append((obj["normalizedVariant"], line + "\n"))

    pack_configs = [
        {
            "packId": "core-single-word",
            "displayName": "Từ điển cốt lõi Anh–Việt (Từ đơn)",
            "description": "Toàn bộ từ vựng tiếng Anh 1 từ (danh từ, động từ, tính từ, trạng từ, giới từ, IPA và biến thể chia thì/số nhiều) từ thichhoc-dict & KOReader (CC BY-SA 4.0).",
            "classificationRule": "recordType === 'attribution_meta' || (wordCount === 1 && partOfSpeech !== 'phrase')",
            "classificationConfidence": "high",
            "recommendedDefault": True,
            "mergeSmall": False,
        },
        {
            "packId": "phrasal-verbs-open",
            "displayName": "Cụm động từ mở rộng (Phân loại quy tắc)",
            "description": "2.138 cụm động từ ứng viên (động từ 2–3 từ kết hợp tiểu từ/giới từ như give up, wake up, account for) kèm 7.204 biến thể. Trích xuất theo quy tắc từ nguồn mở, bổ sung cho bộ cụm từ chuẩn sẵn có trong app.",
            "classificationRule": "partOfSpeech === 'verb' && wordCount in [2,3] && hasBroadParticle(tokens)",
            "classificationConfidence": "heuristic_medium",
            "recommendedDefault": False,
            "mergeSmall": True,
        },
        {
            "packId": "expressions-koreader",
            "displayName": "Cụm giao tiếp & Tục ngữ (KOReader)",
            "description": "318 mục từ gắn nhãn phrase nguyên bản từ KOReader EN–VI (tục ngữ, cụm giao tiếp cố định, viết tắt như by the way, about to).",
            "classificationRule": "partOfSpeech === 'phrase'",
            "classificationConfidence": "native_pos_heterogeneous",
            "recommendedDefault": False,
            "mergeSmall": True,
        },
        {
            "packId": "extended-multiword",
            "displayName": "Từ ghép, Thuật ngữ & Mở rộng đa từ",
            "description": "64.517 mục đa từ gồm danh từ ghép thông dụng (ice cream, high school, credit card), danh từ riêng và thuật ngữ khoa học/sinh học WordNet.",
            "classificationRule": "wordCount >= 2 && partOfSpeech !== 'phrase' && !in(phrasal-verbs-open)",
            "classificationConfidence": "high_mixed_domain",
            "recommendedDefault": False,
            "mergeSmall": False,
        },
    ]

    packs_out: list[dict[str, Any]] = []
    all_shard_ids_seen: set[str] = set()
    all_repos: set[str] = set()

    for cfg in pack_configs:
        pid = cfg["packId"]
        e_shards = partition_and_write_shards(
            seg_entries[pid], pid, "entries", 1600, cfg["mergeSmall"]
        )
        i_shards = partition_and_write_shards(
            seg_infls[pid], pid, "inflections", 2200, cfg["mergeSmall"]
        )
        shards = e_shards + i_shards
        for sh in shards:
            assert sh["shardId"] not in all_shard_ids_seen, f"Duplicate shardId {sh['shardId']}"
            all_shard_ids_seen.add(sh["shardId"])

        raw_bytes_total = sum(sh["uncompressedBytes"] for sh in shards)
        gz_bytes_total = sum(sh["gzipBytes"] for sh in shards)
        idb_est = math.ceil(raw_bytes_total * IDB_HEADROOM_MULTIPLIER)
        repos = sorted(seg_repos[pid])
        all_repos.update(repos)

        pack_obj = {
            "packId": pid,
            "displayName": cfg["displayName"],
            "description": cfg["description"],
            "packKind": "base_segment",
            "classificationRule": cfg["classificationRule"],
            "classificationConfidence": cfg["classificationConfidence"],
            "recommendedDefault": cfg["recommendedDefault"],
            "datasetVersion": dataset_version,
            "packVersion": PACK_VERSION,
            "license": shard_manifest["license"],
            "entryCount": len(seg_entries[pid]),
            "senseCount": seg_senses[pid],
            "inflectionCount": len(seg_infls[pid]),
            "requiredShardIds": [sh["shardId"] for sh in shards],
            "dependencies": [],
            "compressedSizeBytes": gz_bytes_total,
            "uncompressedSizeBytes": raw_bytes_total,
            "estimatedStorageSizeBytes": idb_est,
            "shardCount": len(shards),
            "sha256": sha256_bytes(json.dumps(shards, sort_keys=True).encode("utf-8")),
            "attribution": {
                "license": shard_manifest["license"],
                "excludedSources": ["skypediacode-en-vi"],
                "attributionNotice": f"Adapted from {' & '.join(repos)} under CC BY-SA 4.0.",
                "sources": [SOURCE_ATTRIBUTION_META[r] for r in repos],
            },
            "shards": shards,
        }
        packs_out.append(pack_obj)

    # Composite Full Offline Dictionary pack referencing the 4 base packs without duplicate storage
    full_required_shards: list[str] = []
    for p in packs_out:
        full_required_shards.extend(p["requiredShardIds"])
    full_raw = sum(p["uncompressedSizeBytes"] for p in packs_out)
    full_gz = sum(p["compressedSizeBytes"] for p in packs_out)
    full_pack = {
        "packId": "full-offline-dictionary",
        "displayName": "Toàn bộ từ điển offline Anh–Việt",
        "description": "Gói gộp toàn bộ 160.234 mục từ, 189.091 nghĩa và 212.543 biến thể từ tất cả các gói thành phần (tự động bỏ qua dữ liệu đã cài, không lưu trùng lặp).",
        "packKind": "composite_bundle",
        "classificationRule": "union(core-single-word, phrasal-verbs-open, expressions-koreader, extended-multiword)",
        "classificationConfidence": "exact_clean_core_union",
        "recommendedDefault": False,
        "datasetVersion": dataset_version,
        "packVersion": PACK_VERSION,
        "license": shard_manifest["license"],
        "entryCount": sum(p["entryCount"] for p in packs_out),
        "senseCount": sum(p["senseCount"] for p in packs_out),
        "inflectionCount": sum(p["inflectionCount"] for p in packs_out),
        "requiredShardIds": full_required_shards,
        "dependencies": [p["packId"] for p in packs_out],
        "compressedSizeBytes": full_gz,
        "uncompressedSizeBytes": full_raw,
        "estimatedStorageSizeBytes": sum(p["estimatedStorageSizeBytes"] for p in packs_out),
        "shardCount": len(full_required_shards),
        "sha256": sha256_bytes(json.dumps([p["sha256"] for p in packs_out], sort_keys=True).encode("utf-8")),
        "attribution": {
            "license": shard_manifest["license"],
            "excludedSources": ["skypediacode-en-vi"],
            "attributionNotice": "Adapted from thichhoc-dict & KOReader EN-VI under CC BY-SA 4.0.",
            "sources": [SOURCE_ATTRIBUTION_META[r] for r in sorted(all_repos)],
        },
        "shards": [],
    }
    packs_out.append(full_pack)

    # Verify exact lossless totals
    assert full_pack["entryCount"] == len(seen_entry_ids)
    assert full_pack["inflectionCount"] == len(seen_infl_ids)

    final_manifest = {
        "schemaVersion": PACKS_SCHEMA_VERSION,
        "datasetVersion": dataset_version,
        "packVersion": PACK_VERSION,
        "license": shard_manifest["license"],
        "activePayloadFormat": "canonical_entry_jsonl_gz",
        "attribution": full_pack["attribution"],
        "sizeEstimationMethodology": {
            "compressedSizeBytes": "Exact byte sum of generated gzip (level=9, mtime=0) shard files in packages/packs/",
            "uncompressedSizeBytes": "Exact UTF-8 JSONL uncompressed byte sum verified against uncompressedSha256",
            "estimatedStorageSizeBytes": "Math.ceil(uncompressedSizeBytes * 1.5) matching IMPORT_HEADROOM_MULTIPLIER in src/services/offlineDictionary/engine.ts",
        },
        "packs": packs_out,
        "deferredCategories": [
            {
                "categoryId": "idioms",
                "proposedName": "Idioms (Thành ngữ)",
                "status": "deferred_unreliable_in_clean_core",
                "cleanCoreTaggedCount": 0,
                "reason": "Clean-core không có nhãn POS 'idiom'; thành ngữ phân tán trong noun/verb/phrase/adverb. App đã tích hợp sẵn 50 thành ngữ EN và 30 tục ngữ offline trong bundle.",
                "futureRequirement": "Cần nguồn mở sạch có cấu trúc POS idiom ở Phase 4B-4.",
            },
            {
                "categoryId": "collocations",
                "proposedName": "Collocations (Cụm từ cố định)",
                "status": "deferred_unreliable_in_clean_core",
                "cleanCoreTaggedCount": 0,
                "reason": "Clean-core không có nhãn POS 'collocation'; chỉ phủ 16/100 collocation sư phạm của LookEng. App đã tích hợp sẵn 100 collocations offline trong bundle.",
                "futureRequirement": "Cần bộ dữ liệu collocation sư phạm tương thích CC BY-SA ở Phase 4B-4.",
            },
        ],
    }

    manifest_path = PKG_DIR / "packs-manifest.json"
    manifest_bytes = (json.dumps(final_manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    manifest_path.write_bytes(manifest_bytes)

    return {
        "manifestPath": str(manifest_path),
        "manifestBytes": len(manifest_bytes),
        "manifestSha256": sha256_bytes(manifest_bytes),
        "totalUniqueShards": len(all_shard_ids_seen),
        "fullEntryCount": full_pack["entryCount"],
        "fullSenseCount": full_pack["senseCount"],
        "fullInflectionCount": full_pack["inflectionCount"],
        "fullCompressedBytes": full_pack["compressedSizeBytes"],
    }


if __name__ == "__main__":
    try:
        res = build_offline_packs()
        print(json.dumps(res, indent=2))
    except Exception as exc:
        print(f"ERROR building offline packs: {exc}", file=sys.stderr)
        sys.exit(1)
