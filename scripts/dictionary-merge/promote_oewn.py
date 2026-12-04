#!/usr/bin/env python3
"""
LookEng Phase 6B — Open English WordNet 2025+ Promotion & Offline Pack Builder
==============================================================================
Additively merges the validated Open English WordNet 2025+ staging records
(`data-sources/open-english-wordnet/staging/canonical_entries.jsonl` and
`canonical_inflections.jsonl`) into the verified Phase 6A personal production
package tree (`data-sources/offline-dictionary-personal-6a/packages/`) without
modifying 6A, 4D2, Clean Core, raw OEWN 2025+ snapshots, or TraTuDB.

Outputs:
  data-sources/offline-dictionary-personal-6b/packages/
  data-sources/offline-dictionary-personal-6b/promotion-report.json
"""

from __future__ import annotations

import gzip
import json
import math
import re
import shutil
import sys
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_offline_packs as bop  # noqa: E402
import merge_prototype as mp  # noqa: E402
import promote_englishcue as pe  # noqa: E402
import promote_skypedia_personal as psp  # noqa: E402

ROOT = mp.ROOT
DATA_SOURCES = mp.DATA_SOURCES
BASE_6A_PKG_DIR = DATA_SOURCES / "offline-dictionary-personal-6a" / "packages"
OEWN_DIR = DATA_SOURCES / "open-english-wordnet"
OEWN_MANIFEST = OEWN_DIR / "manifest.json"
OEWN_STAGED_ENTRIES = OEWN_DIR / "staging" / "canonical_entries.jsonl"
OEWN_STAGED_INFLS = OEWN_DIR / "staging" / "canonical_inflections.jsonl"

OUT_ROOT = DATA_SOURCES / "offline-dictionary-personal-6b"
OUT_PKG_DIR = OUT_ROOT / "packages"
OUT_PACKS_DIR = OUT_PKG_DIR / "packs"

DATASET_VERSION = "6B.1.0-personal-oewn"
PACK_VERSION = "6B.1.0"
SHARD_SCHEMA_VERSION = psp.SHARD_SCHEMA_VERSION
PACKS_SCHEMA_VERSION = psp.PACKS_SCHEMA_VERSION
IDB_HEADROOM_MULTIPLIER = psp.IDB_HEADROOM_MULTIPLIER

SEMANTIC_REL_CAPS = {
    "synonyms": 8,
    "antonyms": 6,
    "hypernyms": 4,
    "hyponyms": 8,
    "meronyms": 6,
    "holonyms": 4,
    "related": 8,
}

SOURCE_ATTRIBUTION_META = {
    **pe.SOURCE_ATTRIBUTION_META,
    "open-english-wordnet": {
        "name": "Open English WordNet 2025+ (derived from Princeton WordNet)",
        "repo": "open-english-wordnet",
        "url": "https://en-word.net",
        "license": "CC BY 4.0",
    },
}


def verify_raw_oewn_archive() -> dict[str, Any]:
    if not OEWN_MANIFEST.exists():
        raise FileNotFoundError(f"Missing OEWN manifest: {OEWN_MANIFEST}")
    manifest = json.loads(OEWN_MANIFEST.read_text(encoding="utf-8"))
    raw_meta = manifest["rawArchive"]
    raw_path = OEWN_DIR / raw_meta["relativePath"]
    if not raw_path.exists():
        raise FileNotFoundError(f"Missing OEWN raw zip: {raw_path}")
    actual_bytes = raw_path.stat().st_size
    actual_sha = mp.sha256_file(raw_path)
    if actual_bytes != raw_meta["bytes"] or actual_sha != raw_meta["sha256"]:
        raise RuntimeError(
            f"OEWN raw archive integrity mismatch: bytes={actual_bytes} vs {raw_meta['bytes']}, "
            f"sha={actual_sha} vs {raw_meta['sha256']}"
        )
    return {
        "edition": manifest["edition"],
        "path": str(raw_path.relative_to(ROOT)),
        "bytes": actual_bytes,
        "sha256": actual_sha,
        "resolvedDownloadUrl": manifest["resolvedDownloadUrl"],
    }


def normalize_en_cmp(raw: str | None) -> str:
    return psp.normalize_meaning_comparison_key(raw)


def merge_semantic_relations_dict(
    existing: dict[str, list[str]] | None,
    incoming: dict[str, list[str]] | None,
    exclude_norm: str,
) -> dict[str, list[str]] | None:
    if not existing and not incoming:
        return None
    out: dict[str, list[str]] = {}
    for key, cap in SEMANTIC_REL_CAPS.items():
        merged: list[str] = []
        seen: set[str] = {exclude_norm}
        for src in (existing, incoming):
            if not src:
                continue
            vals = src.get(key)
            if not isinstance(vals, list):
                continue
            for item in vals:
                if not isinstance(item, str):
                    continue
                cleaned = item.strip()
                if not cleaned:
                    continue
                low = cleaned.lower()
                if low in seen:
                    continue
                seen.add(low)
                merged.append(cleaned)
                if len(merged) >= cap:
                    break
            if len(merged) >= cap:
                break
        if merged:
            out[key] = merged
    return out or None


def strip_internal_staging_keys(obj: dict[str, Any]) -> dict[str, Any]:
    return {
        k: v
        for k, v in obj.items()
        if k not in ("_targetExisting6a", "senseEnrichments")
    }


def promote_oewn_into_6b() -> dict[str, Any]:
    print("Phase 6B Promotion Step 1: Verifying OEWN 2025+ archive & 6A baseline...")
    raw_verified = verify_raw_oewn_archive()

    base_manifest_path = BASE_6A_PKG_DIR / "shard-manifest.json"
    if not base_manifest_path.exists():
        raise FileNotFoundError(f"Missing 6A shard-manifest.json: {base_manifest_path}")
    base_manifest = json.loads(base_manifest_path.read_text(encoding="utf-8"))

    if not OEWN_STAGED_ENTRIES.exists():
        raise FileNotFoundError(f"Missing staged OEWN entries: {OEWN_STAGED_ENTRIES}")

    print("Phase 6B Promotion Step 2: Loading 6A entries & inflections...")
    entries: list[dict[str, Any]] = []
    entry_idx_by_id: dict[str, int] = {}
    entry_idx_by_exact: dict[tuple[str, str], int] = {}
    entry_idx_by_lower_norm: dict[tuple[str, str], int] = {}
    used_sense_ids: set[str] = set()
    en_defs_by_entry: list[set[str]] = []

    base_sense_count = 0
    for sh in base_manifest["entryShards"]:
        gz_path = BASE_6A_PKG_DIR / sh["relativePath"]
        raw = gzip.decompress(gz_path.read_bytes()).decode("utf-8")
        for line in raw.splitlines():
            if not line.strip():
                continue
            obj = json.loads(line)
            idx = len(entries)
            entry_idx_by_id[obj["id"]] = idx
            if obj.get("recordType") == "lexical":
                hw = obj["headword"]
                nh = obj["normalizedHeadword"]
                pos = obj.get("partOfSpeech") or "other"
                exact_k = (hw, pos)
                if exact_k not in entry_idx_by_exact:
                    entry_idx_by_exact[exact_k] = idx
                if not hw[:1].isupper():
                    low_k = (nh, pos)
                    if low_k not in entry_idx_by_lower_norm:
                        entry_idx_by_lower_norm[low_k] = idx

            en_set: set[str] = set()
            for s in obj.get("senses", []):
                base_sense_count += 1
                used_sense_ids.add(s["id"])
                dk = normalize_en_cmp(s.get("definitionEn"))
                if dk:
                    en_set.add(dk)
                for ed in s.get("englishDefinitions", []):
                    edk = normalize_en_cmp(ed.get("text"))
                    if edk:
                        en_set.add(edk)

            entries.append(obj)
            en_defs_by_entry.append(en_set)

    base_entry_count = len(entries)

    inflections: list[dict[str, Any]] = []
    used_infl_ids: set[str] = set()
    seen_infl_pairs: set[tuple[str, str]] = set()
    for sh in base_manifest["inflectionShards"]:
        gz_path = BASE_6A_PKG_DIR / sh["relativePath"]
        raw = gzip.decompress(gz_path.read_bytes()).decode("utf-8")
        for line in raw.splitlines():
            if not line.strip():
                continue
            obj = json.loads(line)
            used_infl_ids.add(obj["id"])
            seen_infl_pairs.add((obj["normalizedVariant"], obj["canonicalEntryId"]))
            inflections.append(obj)

    base_infl_count = len(inflections)
    print(
        f"  Loaded 6A baseline: {base_entry_count:,} entries, "
        f"{base_sense_count:,} senses, {base_infl_count:,} inflections."
    )

    print("Phase 6B Promotion Step 3: Merging OEWN 2025+ staged entries & relations additively...")
    staged_entries_read = 0
    existing_entries_enriched = 0
    new_entries_created = 0
    added_new_senses = 0
    existing_senses_enriched = 0
    skipped_duplicate_senses = 0
    id_remap: dict[str, str] = {}

    with OEWN_STAGED_ENTRIES.open("r", encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            staged = json.loads(line)
            staged_entries_read += 1

            hw = staged["headword"]
            nh = staged["normalizedHeadword"]
            pos = staged.get("partOfSpeech") or "other"

            target_idx = entry_idx_by_id.get(staged["id"])
            if target_idx is None:
                target_idx = entry_idx_by_exact.get((hw, pos))
            if target_idx is None and not hw[:1].isupper():
                target_idx = entry_idx_by_lower_norm.get((nh, pos))

            if target_idx is not None:
                target = entries[target_idx]
                if staged["id"] != target["id"]:
                    id_remap[staged["id"]] = target["id"]
                existing_entries_enriched += 1

                for df in staged.get("displayForms", []):
                    if df and df not in target["displayForms"]:
                        target["displayForms"].append(df)

                for op in staged.get("originalPartOfSpeech", []):
                    if op and op not in target["originalPartOfSpeech"]:
                        target["originalPartOfSpeech"].append(op)

                existing_ref_keys = {
                    (r.get("sourceRepo"), r.get("sourceRecordId"))
                    for r in target.get("sourceRefs", [])
                }
                for ref in staged.get("sourceRefs", []):
                    rk = (ref.get("sourceRepo"), ref.get("sourceRecordId"))
                    if rk not in existing_ref_keys:
                        target["sourceRefs"].append(ref)
                        existing_ref_keys.add(rk)

                existing_prons = {
                    (p.get("region"), p.get("phonemicNormalized") or p.get("ipa"))
                    for p in target.get("pronunciations", [])
                }
                for pr in staged.get("pronunciations", []):
                    pk = (pr.get("region"), pr.get("phonemicNormalized") or pr.get("ipa"))
                    if pk not in existing_prons:
                        target["pronunciations"].append(pr)
                        existing_prons.add(pk)

                # Append net-new distinct senses first so enrichments can match both 6A and earlier OEWN senses
                en_set = en_defs_by_entry[target_idx]
                for s in staged.get("senses", []):
                    dk = normalize_en_cmp(s.get("definitionEn"))
                    if dk and dk in en_set:
                        skipped_duplicate_senses += 1
                        continue
                    if dk:
                        en_set.add(dk)

                    sense_id = s["id"]
                    if sense_id in used_sense_ids:
                        sfx = 2
                        while f"{sense_id}:{sfx}" in used_sense_ids:
                            sfx += 1
                        sense_id = f"{sense_id}:{sfx}"
                    used_sense_ids.add(sense_id)
                    sense_copy = dict(s)
                    sense_copy["id"] = sense_id
                    sense_copy["isSupplemental"] = True
                    target["senses"].append(sense_copy)
                    added_new_senses += 1

                # Apply enrichments (examples, semanticRelations, provenance) to matching senses
                enrichments = staged.get("senseEnrichments", [])
                if enrichments:
                    sense_by_def_cmp: dict[str, list[dict[str, Any]]] = defaultdict(list)
                    for s in target.get("senses", []):
                        dk = normalize_en_cmp(s.get("definitionEn"))
                        if dk:
                            sense_by_def_cmp[dk].append(s)
                        for ed in s.get("englishDefinitions", []):
                            edk = normalize_en_cmp(ed.get("text"))
                            if edk:
                                sense_by_def_cmp[edk].append(s)

                    for enr in enrichments:
                        match_key = enr.get("matchDefCmp") or ""
                        matched_senses = sense_by_def_cmp.get(match_key, [])
                        if not matched_senses:
                            continue
                        ts = matched_senses[0]

                        ex_list = ts.setdefault("examples", [])
                        seen_ex = {
                            ex.get("textEn", "").strip().lower()
                            for ex in ex_list
                            if isinstance(ex.get("textEn"), str)
                        }
                        for ex in enr.get("examples", []):
                            if len(ex_list) >= 5:
                                break
                            ek = (ex.get("textEn") or "").strip().lower()
                            if ek and ek not in seen_ex:
                                ex_list.append(ex)
                                seen_ex.add(ek)

                        in_sem = enr.get("semanticRelations")
                        if in_sem:
                            merged_sem = merge_semantic_relations_dict(
                                ts.get("semanticRelations"),
                                in_sem,
                                target["normalizedHeadword"],
                            )
                            if merged_sem:
                                ts["semanticRelations"] = merged_sem

                        s_ref = enr.get("sourceRef")
                        if isinstance(s_ref, dict):
                            s_refs = ts.setdefault("sourceRefs", [])
                            s_ref_keys = {
                                (r.get("sourceRepo"), r.get("sourceRecordId")) for r in s_refs
                            }
                            srk = (s_ref.get("sourceRepo"), s_ref.get("sourceRecordId"))
                            if srk not in s_ref_keys:
                                s_refs.append(s_ref)
                            prov = ts.setdefault("confidenceProvenance", [])
                            prov_keys = {
                                (p.get("sourceRepo"), p.get("sourceRecordId")) for p in prov
                            }
                            if srk not in prov_keys:
                                prov.append(
                                    {
                                        "sourceRepo": s_ref.get("sourceRepo"),
                                        "sourceRecordId": s_ref.get("sourceRecordId"),
                                        "sourceMethod": s_ref.get("sourceMethod", "other"),
                                        "llmConfidence": s_ref.get("llmConfidence"),
                                    }
                                )
                            ts["agreementCount"] = max(
                                ts.get("agreementCount", 1),
                                len({r.get("sourceRepo") for r in s_refs if r.get("sourceRepo")}),
                            )

                        existing_senses_enriched += 1
            else:
                new_entry = strip_internal_staging_keys(staged)
                if not new_entry.get("senses"):
                    continue
                if new_entry["id"] in entry_idx_by_id:
                    raise RuntimeError(f"Duplicate new entry id {new_entry['id']}")

                en_set = set()
                new_senses: list[dict[str, Any]] = []
                for s in new_entry.get("senses", []):
                    dk = normalize_en_cmp(s.get("definitionEn"))
                    if dk:
                        en_set.add(dk)
                    sid = s["id"]
                    if sid in used_sense_ids:
                        sfx = 2
                        while f"{sid}:{sfx}" in used_sense_ids:
                            sfx += 1
                        sid = f"{sid}:{sfx}"
                    used_sense_ids.add(sid)
                    sc = dict(s)
                    sc["id"] = sid
                    sc["isSupplemental"] = False
                    new_senses.append(sc)
                    added_new_senses += 1
                new_entry["senses"] = new_senses

                enrichments = staged.get("senseEnrichments", [])
                if enrichments:
                    new_sense_by_def: dict[str, list[dict[str, Any]]] = defaultdict(list)
                    for s in new_entry["senses"]:
                        dk = normalize_en_cmp(s.get("definitionEn"))
                        if dk:
                            new_sense_by_def[dk].append(s)
                    for enr in enrichments:
                        matched = new_sense_by_def.get(enr.get("matchDefCmp") or "", [])
                        if not matched:
                            continue
                        ts = matched[0]
                        ex_list = ts.setdefault("examples", [])
                        seen_ex = {
                            ex.get("textEn", "").strip().lower()
                            for ex in ex_list
                            if isinstance(ex.get("textEn"), str)
                        }
                        for ex in enr.get("examples", []):
                            if len(ex_list) >= 5:
                                break
                            ek = (ex.get("textEn") or "").strip().lower()
                            if ek and ek not in seen_ex:
                                ex_list.append(ex)
                                seen_ex.add(ek)
                        in_sem = enr.get("semanticRelations")
                        if in_sem:
                            merged_sem = merge_semantic_relations_dict(
                                ts.get("semanticRelations"),
                                in_sem,
                                new_entry["normalizedHeadword"],
                            )
                            if merged_sem:
                                ts["semanticRelations"] = merged_sem

                idx = len(entries)
                entry_idx_by_id[new_entry["id"]] = idx
                exact_k = (new_entry["headword"], new_entry.get("partOfSpeech") or "other")
                if exact_k not in entry_idx_by_exact:
                    entry_idx_by_exact[exact_k] = idx
                if not new_entry["headword"][:1].isupper():
                    low_k = (
                        new_entry["normalizedHeadword"],
                        new_entry.get("partOfSpeech") or "other",
                    )
                    if low_k not in entry_idx_by_lower_norm:
                        entry_idx_by_lower_norm[low_k] = idx
                entries.append(new_entry)
                en_defs_by_entry.append(en_set)
                new_entries_created += 1

    added_inflections = 0
    skipped_orphan_inflections = 0
    if OEWN_STAGED_INFLS.exists():
        with OEWN_STAGED_INFLS.open("r", encoding="utf-8") as f:
            for line in f:
                if not line.strip():
                    continue
                inf = json.loads(line)
                eid = id_remap.get(inf["canonicalEntryId"], inf["canonicalEntryId"])
                if eid not in entry_idx_by_id:
                    skipped_orphan_inflections += 1
                    continue
                inf["canonicalEntryId"] = eid
                pair = (inf["normalizedVariant"], eid)
                if inf["id"] in used_infl_ids or pair in seen_infl_pairs:
                    continue
                used_infl_ids.add(inf["id"])
                seen_infl_pairs.add(pair)
                inflections.append(inf)
                added_inflections += 1

    print(
        f"  Merged {staged_entries_read:,} OEWN canonical records: "
        f"{existing_entries_enriched:,} 6A entries enriched, {new_entries_created:,} new entries, "
        f"{added_new_senses:,} new senses added, {existing_senses_enriched:,} existing senses enriched, "
        f"{skipped_duplicate_senses:,} duplicate senses skipped, {added_inflections:,} new inflections."
    )

    # Sort deterministically, keeping common entries ahead of proper_noun within same normalizedHeadword
    entries.sort(
        key=lambda e: (
            e["normalizedHeadword"],
            1 if e.get("partOfSpeech") == "proper_noun" else 0,
            e["headword"],
            e.get("partOfSpeech") or "",
            e["id"],
        )
    )
    inflections.sort(
        key=lambda x: (x["normalizedVariant"], x["canonicalEntryId"], x["sourceRepo"])
    )

    total_entries = len(entries)
    total_senses = sum(len(e.get("senses", [])) for e in entries)
    total_inflections = len(inflections)

    print("Phase 6B Promotion Step 4: Building prefix shards & content-type packs in 6B...")
    if OUT_PKG_DIR.exists():
        shutil.rmtree(OUT_PKG_DIR)
    OUT_PKG_DIR.mkdir(parents=True, exist_ok=True)

    entry_items = [(e["normalizedHeadword"], json.dumps(e, ensure_ascii=False) + "\n") for e in entries]
    infl_items = [
        (inf["normalizedVariant"], json.dumps(inf, ensure_ascii=False) + "\n") for inf in inflections
    ]

    entry_shards = psp.build_adaptive_shards_to_dir(
        entry_items,
        OUT_PKG_DIR / "entries",
        "entries",
        "",
        "entries",
        target_max_records=1600,
        allow_cross_letter_merge=False,
    )
    infl_shards = psp.build_adaptive_shards_to_dir(
        infl_items,
        OUT_PKG_DIR / "inflections",
        "inflections",
        "",
        "inflections",
        target_max_records=2200,
        allow_cross_letter_merge=False,
    )

    shard_manifest = {
        "schemaVersion": SHARD_SCHEMA_VERSION,
        "datasetVersion": DATASET_VERSION,
        "license": "CC BY-SA 4.0",
        "ownerPrivateUseOverride": dict(psp.OWNER_PRIVATE_USE_OVERRIDE),
        "privateUsePromotedHolds": ["skypediacode-en-vi"],
        "shardingStrategy": {
            "algorithm": "adaptive-lexicographic-prefix-bucketing",
            "entryTargetMaxRecords": 1600,
            "inflectionTargetMaxRecords": 2200,
            "compression": "gzip-level-9",
            "workboxPrecache": False,
        },
        "benchmarkSummary": {
            "entries": {
                "shardCount": len(entry_shards),
                "totalRecords": total_entries,
                "totalUncompressedBytes": sum(s["uncompressedBytes"] for s in entry_shards),
                "totalGzipBytes": sum(s["gzipBytes"] for s in entry_shards),
            },
            "inflections": {
                "shardCount": len(infl_shards),
                "totalRecords": total_inflections,
                "totalUncompressedBytes": sum(s["uncompressedBytes"] for s in infl_shards),
                "totalGzipBytes": sum(s["gzipBytes"] for s in infl_shards),
            },
        },
        "entryShards": entry_shards,
        "inflectionShards": infl_shards,
    }
    (OUT_PKG_DIR / "shard-manifest.json").write_bytes(
        (json.dumps(shard_manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    )

    # Partition into the 4 disjoint base segments + 1 composite bundle
    seg_entries: dict[str, list[tuple[str, str]]] = defaultdict(list)
    seg_infls: dict[str, list[tuple[str, str]]] = defaultdict(list)
    seg_senses: Counter[str] = Counter()
    seg_repos: dict[str, set[str]] = defaultdict(set)
    entry_to_seg: dict[str, str] = {}

    for e, (_, raw_line) in zip(entries, entry_items):
        eid = e["id"]
        norm = e["normalizedHeadword"]
        pos = e.get("partOfSpeech")
        tokens = [t for t in re.split(r"\s+", norm) if t]
        wc = len(tokens)

        if e.get("recordType") == "attribution_meta":
            seg = "core-single-word"
        elif pos == "phrase":
            seg = "expressions-koreader"
        elif wc == 1:
            seg = "core-single-word"
        elif (
            pos == "verb"
            and wc in (2, 3)
            and (tokens[-1] in bop.PARTICLES_BROAD or (wc == 3 and tokens[1] in bop.PARTICLES_BROAD))
        ):
            seg = "phrasal-verbs-open"
        else:
            seg = "extended-multiword"

        entry_to_seg[eid] = seg
        seg_entries[seg].append((norm, raw_line))
        seg_senses[seg] += len(e.get("senses", []))
        for ref in e.get("sourceRefs", []):
            repo = ref.get("sourceRepo")
            if repo in SOURCE_ATTRIBUTION_META:
                seg_repos[seg].add(repo)

    for inf, (_, raw_line) in zip(inflections, infl_items):
        seg = entry_to_seg[inf["canonicalEntryId"]]
        seg_infls[seg].append((inf["normalizedVariant"], raw_line))

    def fmt_vi_num(n: int) -> str:
        return f"{n:,}".replace(",", ".")

    pack_configs = [
        {
            "packId": "core-single-word",
            "displayName": "Từ điển cốt lõi Anh–Việt (Từ đơn)",
            "description": (
                f"{fmt_vi_num(len(seg_entries['core-single-word']))} mục từ đơn tiếng Anh "
                f"({fmt_vi_num(seg_senses['core-single-word'])} nghĩa, {fmt_vi_num(len(seg_infls['core-single-word']))} biến thể chia thì/số nhiều) "
                "tổng hợp từ thichhoc-dict, KOReader EN–VI, EnglishCue (CC BY 4.0), Open English WordNet 2025+ (CC BY 4.0) và SkyPedia EN–VI (chế độ cá nhân)."
            ),
            "classificationRule": "recordType === 'attribution_meta' || (wordCount === 1 && partOfSpeech !== 'phrase')",
            "classificationConfidence": "high",
            "recommendedDefault": True,
            "mergeSmall": False,
        },
        {
            "packId": "phrasal-verbs-open",
            "displayName": "Cụm động từ mở rộng (Phân loại quy tắc & EnglishCue)",
            "description": (
                f"{fmt_vi_num(len(seg_entries['phrasal-verbs-open']))} cụm động từ ứng viên "
                f"({fmt_vi_num(seg_senses['phrasal-verbs-open'])} nghĩa, {fmt_vi_num(len(seg_infls['phrasal-verbs-open']))} biến thể). "
                "Trích xuất từ nguồn mở, EnglishCue (CC BY 4.0), Open English WordNet 2025+ (CC BY 4.0) & SkyPedia (chế độ cá nhân)."
            ),
            "classificationRule": "partOfSpeech === 'verb' && wordCount in [2,3] && hasBroadParticle(tokens)",
            "classificationConfidence": "heuristic_medium",
            "recommendedDefault": False,
            "mergeSmall": True,
        },
        {
            "packId": "expressions-koreader",
            "displayName": "Cụm giao tiếp, Tục ngữ & Cụm theo chủ đề",
            "description": (
                f"{fmt_vi_num(len(seg_entries['expressions-koreader']))} mục từ gắn nhãn phrase "
                f"({fmt_vi_num(seg_senses['expressions-koreader'])} nghĩa) từ KOReader EN–VI, EnglishCue (CC BY 4.0) và SkyPedia EN–VI (chế độ cá nhân)."
            ),
            "classificationRule": "partOfSpeech === 'phrase'",
            "classificationConfidence": "native_pos_heterogeneous",
            "recommendedDefault": False,
            "mergeSmall": True,
        },
        {
            "packId": "extended-multiword",
            "displayName": "Từ ghép, Thành ngữ, Collocations & Mở rộng đa từ",
            "description": (
                f"{fmt_vi_num(len(seg_entries['extended-multiword']))} mục đa từ "
                f"({fmt_vi_num(seg_senses['extended-multiword'])} nghĩa) gồm danh từ ghép, thành ngữ, collocations EnglishCue (CC BY 4.0), thuật ngữ từ Open English WordNet 2025+ (CC BY 4.0) & SkyPedia (chế độ cá nhân)."
            ),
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
        e_shards = psp.build_adaptive_shards_to_dir(
            seg_entries[pid],
            OUT_PACKS_DIR / pid / "entries",
            f"packs/{pid}/entries",
            f"{pid}:",
            "entries",
            target_max_records=1600,
            allow_cross_letter_merge=cfg["mergeSmall"],
            pack_id=pid,
        )
        i_shards = (
            psp.build_adaptive_shards_to_dir(
                seg_infls[pid],
                OUT_PACKS_DIR / pid / "inflections",
                f"packs/{pid}/inflections",
                f"{pid}:",
                "inflections",
                target_max_records=2200,
                allow_cross_letter_merge=cfg["mergeSmall"],
                pack_id=pid,
            )
            if seg_infls[pid]
            else []
        )
        shards = e_shards + i_shards
        for sh in shards:
            assert sh["shardId"] not in all_shard_ids_seen
            all_shard_ids_seen.add(sh["shardId"])

        raw_bytes_total = sum(sh["uncompressedBytes"] for sh in shards)
        gz_bytes_total = sum(sh["gzipBytes"] for sh in shards)
        idb_est = math.ceil(raw_bytes_total * IDB_HEADROOM_MULTIPLIER)
        repos = sorted(seg_repos[pid])
        all_repos.update(repos)
        has_sky = "skypediacode-en-vi" in repos
        has_oewn = "open-english-wordnet" in repos

        pack_attribution = {
            "license": "CC BY-SA 4.0",
            "excludedSources": [],
            "privateUsePromotedHolds": ["skypediacode-en-vi"] if has_sky else [],
            "ownerPrivateUseOverride": dict(psp.OWNER_PRIVATE_USE_OVERRIDE) if has_sky else None,
            "attributionNotice": (
                f"Personal private-use build combining {', '.join(repos)}. "
                "Clean Core (thichhoc-dict, koreader-en-vi) is CC BY-SA 4.0; EnglishCue Datasets are CC BY 4.0 (https://englishcue.app/datasets)"
                + (
                    "; Open English WordNet 2025+ is CC BY 4.0 (https://en-word.net, derived from Princeton WordNet)"
                    if has_oewn
                    else ""
                )
                + ". skypediacode-en-vi retains hold_unresolved_license (OVDP GPLv2 / Ho Ngoc Duc / g2p_en) "
                "and is included strictly under owner private-use override — NOT approved for public redistribution."
                if has_sky
                else f"Adapted from {' & '.join(repos)} under CC BY-SA 4.0 / CC BY 4.0."
            ),
            "sources": [SOURCE_ATTRIBUTION_META[r] for r in repos],
        }

        packs_out.append(
            {
                "packId": pid,
                "displayName": cfg["displayName"],
                "description": cfg["description"],
                "packKind": "base_segment",
                "classificationRule": cfg["classificationRule"],
                "classificationConfidence": cfg["classificationConfidence"],
                "recommendedDefault": cfg["recommendedDefault"],
                "datasetVersion": DATASET_VERSION,
                "packVersion": PACK_VERSION,
                "license": "CC BY-SA 4.0",
                "entryCount": len(seg_entries[pid]),
                "senseCount": seg_senses[pid],
                "inflectionCount": len(seg_infls[pid]),
                "requiredShardIds": [sh["shardId"] for sh in shards],
                "dependencies": [],
                "compressedSizeBytes": gz_bytes_total,
                "uncompressedSizeBytes": raw_bytes_total,
                "estimatedStorageSizeBytes": idb_est,
                "shardCount": len(shards),
                "sha256": bop.sha256_bytes(json.dumps(shards, sort_keys=True).encode("utf-8")),
                "attribution": pack_attribution,
                "shards": shards,
            }
        )

    full_required_shards: list[str] = []
    for p in packs_out:
        full_required_shards.extend(p["requiredShardIds"])
    full_entry_count = sum(p["entryCount"] for p in packs_out)
    full_sense_count = sum(p["senseCount"] for p in packs_out)
    full_infl_count = sum(p["inflectionCount"] for p in packs_out)

    full_attribution = {
        "license": "CC BY-SA 4.0",
        "excludedSources": [],
        "privateUsePromotedHolds": ["skypediacode-en-vi"],
        "ownerPrivateUseOverride": dict(psp.OWNER_PRIVATE_USE_OVERRIDE),
        "attributionNotice": (
            "Personal private-use production build combining Clean Core (thichhoc-dict & koreader-en-vi, CC BY-SA 4.0), "
            "EnglishCue Datasets (CC BY 4.0, https://englishcue.app/datasets), "
            "Open English WordNet 2025+ (CC BY 4.0, https://en-word.net; derived from Princeton WordNet), "
            "and skypediacode-en-vi (171,357 senses). Upstream OVDP (GPLv2), Ho Ngoc Duc, and g2p_en provenance questions remain "
            "unresolved (hold_unresolved_license); included strictly under explicit owner private-use override and NOT approved for public redistribution."
        ),
        "sources": [SOURCE_ATTRIBUTION_META[r] for r in sorted(all_repos)],
    }

    full_pack = {
        "packId": "full-offline-dictionary",
        "displayName": "Toàn bộ từ điển offline Anh–Việt",
        "description": (
            f"Gói gộp toàn bộ {fmt_vi_num(full_entry_count)} mục từ, {fmt_vi_num(full_sense_count)} nghĩa "
            f"và {fmt_vi_num(full_infl_count)} biến thể từ Clean Core, EnglishCue (CC BY 4.0), Open English WordNet 2025+ (CC BY 4.0) & SkyPedia (bản sử dụng cá nhân, không lưu trùng lặp)."
        ),
        "packKind": "composite_bundle",
        "classificationRule": "union(core-single-word, phrasal-verbs-open, expressions-koreader, extended-multiword)",
        "classificationConfidence": "exact_clean_core_union",
        "recommendedDefault": False,
        "datasetVersion": DATASET_VERSION,
        "packVersion": PACK_VERSION,
        "license": "CC BY-SA 4.0",
        "entryCount": full_entry_count,
        "senseCount": full_sense_count,
        "inflectionCount": full_infl_count,
        "requiredShardIds": full_required_shards,
        "dependencies": [p["packId"] for p in packs_out],
        "compressedSizeBytes": sum(p["compressedSizeBytes"] for p in packs_out),
        "uncompressedSizeBytes": sum(p["uncompressedSizeBytes"] for p in packs_out),
        "estimatedStorageSizeBytes": sum(p["estimatedStorageSizeBytes"] for p in packs_out),
        "shardCount": len(full_required_shards),
        "sha256": bop.sha256_bytes(
            json.dumps([p["sha256"] for p in packs_out], sort_keys=True).encode("utf-8")
        ),
        "attribution": full_attribution,
        "shards": [],
    }
    packs_out.append(full_pack)

    final_packs_manifest = {
        "schemaVersion": PACKS_SCHEMA_VERSION,
        "datasetVersion": DATASET_VERSION,
        "packVersion": PACK_VERSION,
        "license": "CC BY-SA 4.0",
        "activePayloadFormat": "canonical_entry_jsonl_gz",
        "privatePersonalUsePromotion": dict(psp.OWNER_PRIVATE_USE_OVERRIDE),
        "attribution": full_attribution,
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
                "status": "enriched_in_extended_multiword_and_bundle",
                "cleanCoreTaggedCount": 0,
                "reason": "Clean-core không có nhãn POS 'idiom'; thành ngữ SkyPedia (1.515 mục) và 255 thành ngữ EnglishCue (CC BY 4.0) đã được gộp vào gói mở rộng đa từ và lớp tra cứu thông minh của app.",
                "futureRequirement": "Giữ cấu trúc 5 gói ổn định; có thể tách gói thành ngữ riêng nếu chuẩn hóa toàn bộ POS.",
            },
            {
                "categoryId": "collocations",
                "proposedName": "Collocations (Cụm từ cố định)",
                "status": "enriched_in_extended_multiword_and_bundle",
                "cleanCoreTaggedCount": 0,
                "reason": "Clean-core không có nhãn POS 'collocation'; 429 collocations EnglishCue (CC BY 4.0) đã được tích hợp vào gói mở rộng đa từ và tra cứu collocation theo từ gốc trong app.",
                "futureRequirement": "Giữ cấu trúc 5 gói ổn định để không phá vỡ nâng cấp/cập nhật trên thiết bị người dùng.",
            },
        ],
    }

    (OUT_PKG_DIR / "packs-manifest.json").write_bytes(
        (json.dumps(final_packs_manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    )

    report = {
        "phase": "6B",
        "scope": "private_personal_use_only",
        "publicRedistributionApproved": False,
        "datasetVersion": DATASET_VERSION,
        "packVersion": PACK_VERSION,
        "rawOewnVerified": raw_verified,
        "baseline6A": {
            "entriesTotal": base_entry_count,
            "sensesTotal": base_sense_count,
            "inflectionsTotal": base_infl_count,
        },
        "oewnPromotion": {
            "stagedCanonicalRecordsProcessed": staged_entries_read,
            "existing6aEntriesEnriched": existing_entries_enriched,
            "newEntriesCreated": new_entries_created,
            "addedNewSenses": added_new_senses,
            "existingSensesEnriched": existing_senses_enriched,
            "skippedDuplicateSenses": skipped_duplicate_senses,
            "addedInflections": added_inflections,
            "skippedOrphanInflections": skipped_orphan_inflections,
        },
        "promotedTotals": {
            "entriesTotal": total_entries,
            "sensesTotal": total_senses,
            "inflectionsTotal": total_inflections,
            "entryShards": len(entry_shards),
            "inflectionShards": len(infl_shards),
            "packShardsTotal": len(all_shard_ids_seen),
            "fullCompressedSizeBytes": full_pack["compressedSizeBytes"],
            "fullUncompressedSizeBytes": full_pack["uncompressedSizeBytes"],
            "fullEstimatedStorageSizeBytes": full_pack["estimatedStorageSizeBytes"],
        },
        "packsSummary": [
            {
                "packId": p["packId"],
                "entryCount": p["entryCount"],
                "senseCount": p["senseCount"],
                "inflectionCount": p["inflectionCount"],
                "shardCount": p["shardCount"],
                "compressedSizeBytes": p["compressedSizeBytes"],
                "uncompressedSizeBytes": p["uncompressedSizeBytes"],
            }
            for p in packs_out
        ],
    }
    OUT_ROOT.mkdir(parents=True, exist_ok=True)
    (OUT_ROOT / "promotion-report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    verify_raw_oewn_archive()
    return report


if __name__ == "__main__":
    try:
        res = promote_oewn_into_6b()
        print(json.dumps(res, ensure_ascii=False, indent=2))
    except Exception as exc:
        print(f"ERROR in Phase 6B promotion: {exc}", file=sys.stderr)
        sys.exit(1)
