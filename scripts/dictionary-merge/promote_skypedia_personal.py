#!/usr/bin/env python3
"""
LookEng Phase 4D-2 — Personal Production SkyPedia Promotion & Pack Builder
==========================================================================
Streams the verified Clean Core dataset (`data-sources/offline-dictionary-core/packages/`)
and promotes ALL 171,357 valid extracted SkyPedia English-Vietnamese senses
(`data-sources/skypediacode-en-vi/entries.jsonl`) additively into a personal
production package tree:
  data-sources/offline-dictionary-personal-4d2/packages/

Boundaries & Guarantees:
- Never modifies `data-sources/offline-dictionary-core/`, raw upstream sources,
  `dictionary_en_vi.db`, `entries.jsonl`, `ingestion_report.json`, or `TraTuDB`.
- Retains `legalHoldStatus: "hold_unresolved_license"` on SkyPedia contributions and
  attaches explicit `ownerPrivateUseOverride` (`scope: "private_personal_use_only"`,
  `publicRedistributionApproved: false`). Does NOT claim upstream GPLv2/HND license clearance.
- Additive-only merge: never overwrites Clean Core primary meanings or definitions.
- Exact 171,357 sense accounting: `addedNewSenses + mergedDuplicateSenses === 171,357`.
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

sys.path.insert(0, str(Path(__file__).resolve().parent))
import merge_prototype as mp  # noqa: E402
import build_offline_packs as bop  # noqa: E402

ROOT = mp.ROOT
DATA_SOURCES = mp.DATA_SOURCES
CLEAN_CORE_PKG_DIR = DATA_SOURCES / "offline-dictionary-core" / "packages"
SKYPEDIA_DIR = DATA_SOURCES / "skypediacode-en-vi"
SKYPEDIA_DB = SKYPEDIA_DIR / "dictionary_en_vi.db"
SKYPEDIA_ENTRIES = SKYPEDIA_DIR / "entries.jsonl"
SKYPEDIA_REPORT = SKYPEDIA_DIR / "staging" / "ingestion_report.json"

OUT_ROOT = DATA_SOURCES / "offline-dictionary-personal-4d2"
OUT_PKG_DIR = OUT_ROOT / "packages"
OUT_PACKS_DIR = OUT_PKG_DIR / "packs"
PUBLIC_DICT_PACK_DIR = ROOT / "public" / "dict-pack"

EXPECTED_SOURCES = {
    "dictionary_en_vi.db": {
        "path": SKYPEDIA_DB,
        "bytes": 44953600,
        "sha256": "0166ecc317694b8cc210b634689b42302a7a4b11188c8810df31f5b5a90cd791",
    },
    "entries.jsonl": {
        "path": SKYPEDIA_ENTRIES,
        "bytes": 151463622,
        "sha256": "c09b328f31be233cd441a8cbf97158bd1fdb913454f9e0ca59b25cb4acdf9e01",
    },
    "ingestion_report.json": {
        "path": SKYPEDIA_REPORT,
        "bytes": 1631,
        "sha256": "578f2a54cb455368527d28a1e170b02fc31152161614f6b1bb9f1ff86c25f91b",
    },
}

DATASET_VERSION = "4D2.1.0-personal-skypedia"
PACK_VERSION = "4D2.1.0"
SHARD_SCHEMA_VERSION = "lookeng-offline-pack-4b0.v1"
PACKS_SCHEMA_VERSION = "lookeng-offline-packs-4b3b.v1"
IDB_HEADROOM_MULTIPLIER = 1.5

OWNER_PRIVATE_USE_OVERRIDE = {
    "authorizedByOwner": True,
    "scope": "private_personal_use_only",
    "publicRedistributionApproved": False,
    "heldSource": "skypediacode-en-vi",
    "upstreamHoldStatus": "hold_unresolved_license",
    "reason": (
        "Project owner explicitly authorized private personal-use override of unresolved "
        "OVDP (GPLv2), Ho Ngoc Duc, and g2p_en IPA provenance hold."
    ),
}

SOURCE_ATTRIBUTION_META = {
    **bop.SOURCE_ATTRIBUTION_META,
    "skypediacode-en-vi": {
        "name": "SkyPedia EN–VI (skypediacode/english-vietnamese-dictionary)",
        "repo": "skypediacode-en-vi",
        "url": "https://github.com/skypediacode/english-vietnamese-dictionary",
        "license": "CC-BY-SA-4.0 (Private Personal Use Override · Unresolved Hold)",
        "legalHoldStatus": "hold_unresolved_license",
        "privateUseOverride": True,
        "publicRedistributionApproved": False,
    },
}


def nfc(s: str) -> str:
    return unicodedata.normalize("NFC", s)


def normalize_meaning_comparison_key(raw: str | None) -> str:
    if not isinstance(raw, str):
        return ""
    text = (
        nfc(raw)
        .replace("’", "'")
        .replace("‘", "'")
        .replace("“", '"')
        .replace("”", '"')
    )
    text = re.sub(r"\s+", " ", text).strip().lower()
    text = re.sub(r"[.;,!]+$", "", text).strip()
    return text


def verify_source_files() -> dict[str, dict[str, Any]]:
    verified: dict[str, dict[str, Any]] = {}
    for label, spec in EXPECTED_SOURCES.items():
        path: Path = spec["path"]
        if not path.exists():
            raise FileNotFoundError(f"Missing required SkyPedia source file: {path}")
        actual_bytes = path.stat().st_size
        actual_sha = mp.sha256_file(path)
        if actual_bytes != spec["bytes"] or actual_sha != spec["sha256"]:
            raise RuntimeError(
                f"Integrity mismatch on {label}: bytes={actual_bytes} (expected {spec['bytes']}), "
                f"sha256={actual_sha} (expected {spec['sha256']})"
            )
        verified[label] = {
            "path": str(path.relative_to(ROOT)),
            "bytes": actual_bytes,
            "sha256": actual_sha,
        }
    return verified


def build_adaptive_shards_to_dir(
    items: list[tuple[str, str]],
    out_dir: Path,
    rel_prefix: str,
    shard_id_prefix: str,
    kind: str,
    target_max_records: int,
    allow_cross_letter_merge: bool,
    pack_id: str | None = None,
) -> list[dict[str, Any]]:
    prefix_tag = "e" if kind == "entries" else "i"
    decorated: list[tuple[str, str, str]] = []
    for word, line in items:
        norm = nfc(word).strip().lower()
        decorated.append((bop.compute_routing_key(norm), norm, line))
    decorated.sort(key=lambda x: (x[0], x[1]))

    groups: list[tuple[str, str, list[str], str, str]] = []
    if allow_cross_letter_merge and len(decorated) <= target_max_records:
        min_k = decorated[0][0]
        max_k = decorated[-1][0]
        sp = "!" if min_k.startswith("!") else min_k[:1]
        ep = "!" if max_k.startswith("!") else max_k[:1]
        groups.append(
            (
                f"{shard_id_prefix}{prefix_tag}-all",
                f"{prefix_tag}-all.jsonl.gz",
                [r[2] for r in decorated],
                sp,
                ep,
            )
        )
    else:
        by_first: dict[str, list[tuple[str, str, str]]] = defaultdict(list)
        for d in decorated:
            by_first[bop.get_prefix_bucket(d[0], 1)].append(d)

        atomic_chunks: list[tuple[str, list[tuple[str, str, str]]]] = []
        for p1 in sorted(by_first.keys()):
            g1 = by_first[p1]
            if p1 == "!" or len(g1) <= target_max_records:
                atomic_chunks.append((p1, g1))
                continue
            by_second: dict[str, list[tuple[str, str, str]]] = defaultdict(list)
            for d in g1:
                by_second[bop.get_prefix_bucket(d[0], 2)].append(d)
            for p2 in sorted(by_second.keys()):
                g2 = by_second[p2]
                if len(p2) < 2 or len(g2) <= target_max_records:
                    atomic_chunks.append((p2, g2))
                    continue
                by_third: dict[str, list[tuple[str, str, str]]] = defaultdict(list)
                for d in g2:
                    by_third[bop.get_prefix_bucket(d[0], 3)].append(d)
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
                    f"{shard_id_prefix}{prefix_tag}-{slug}",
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

    out_dir.mkdir(parents=True, exist_ok=True)
    metas: list[dict[str, Any]] = []
    for shard_id, filename, lines, p_start, p_end in groups:
        raw_bytes = "".join(lines).encode("utf-8")
        gz_bytes = bop.gzip_deterministic(raw_bytes)
        raw_sha = bop.sha256_bytes(raw_bytes)
        gz_sha = bop.sha256_bytes(gz_bytes)
        out_path = out_dir / filename
        out_path.write_bytes(gz_bytes)

        all_keys = [
            bop.compute_routing_key(
                json.loads(ln)["normalizedHeadword" if kind == "entries" else "normalizedVariant"]
            )
            for ln in lines
        ]
        meta: dict[str, Any] = {
            "shardId": shard_id,
            "kind": kind,
            "relativePath": f"{rel_prefix}/{filename}",
            "prefixStart": p_start,
            "prefixEnd": p_end,
            "minKey": min(all_keys),
            "maxKey": max(all_keys),
            "recordCount": len(lines),
            "uncompressedBytes": len(raw_bytes),
            "gzipBytes": len(gz_bytes),
            "uncompressedSha256": raw_sha,
            "gzipSha256": gz_sha,
        }
        if pack_id is not None:
            meta["packId"] = pack_id
        metas.append(meta)

    return metas


def merge_skypedia_into_clean_core() -> dict[str, Any]:
    print("Phase 4D-2 Step 1: Verifying Clean Core + SkyPedia source integrity...")
    sources_verified = verify_source_files()

    core_shard_manifest_path = CLEAN_CORE_PKG_DIR / "shard-manifest.json"
    if not core_shard_manifest_path.exists():
        raise FileNotFoundError(f"Missing Clean Core manifest: {core_shard_manifest_path}")
    core_shard_manifest = json.loads(core_shard_manifest_path.read_text(encoding="utf-8"))

    print("Phase 4D-2 Step 2: Streaming Clean Core entries & inflections...")
    entries: list[dict[str, Any]] = []
    bucket_index: dict[tuple[str, str], list[int]] = defaultdict(list)
    used_entry_ids: set[str] = set()
    used_sense_ids: set[str] = set()
    clean_core_entry_count = 0
    clean_core_lexical_count = 0
    clean_core_sense_count = 0

    # For sense comparison inside each entry index: map comparisonKey -> senseIndex
    sense_cmp_by_entry: list[dict[str, int]] = []

    for sh in core_shard_manifest["entryShards"]:
        gz_path = CLEAN_CORE_PKG_DIR / sh["relativePath"]
        raw = gzip.decompress(gz_path.read_bytes()).decode("utf-8")
        for line in raw.splitlines():
            if not line.strip():
                continue
            obj = json.loads(line)
            clean_core_entry_count += 1
            used_entry_ids.add(obj["id"])
            clean_core_sense_count += len(obj.get("senses", []))
            for s in obj.get("senses", []):
                used_sense_ids.add(s["id"])

            cmp_map: dict[str, int] = {}
            if obj.get("recordType") == "lexical":
                clean_core_lexical_count += 1
                idx = len(entries)
                b_key = (obj["normalizedHeadword"], obj.get("partOfSpeech") or "untagged")
                bucket_index[b_key].append(idx)
                for s_idx, s in enumerate(obj.get("senses", [])):
                    mk = normalize_meaning_comparison_key(s.get("meaningVi"))
                    if mk and mk not in cmp_map:
                        cmp_map[mk] = s_idx
                    for vm in s.get("vietnameseMeanings", []):
                        vmk = normalize_meaning_comparison_key(vm.get("text"))
                        if vmk and vmk not in cmp_map:
                            cmp_map[vmk] = s_idx

            entries.append(obj)
            sense_cmp_by_entry.append(cmp_map)

    inflections: list[dict[str, Any]] = []
    for sh in core_shard_manifest["inflectionShards"]:
        gz_path = CLEAN_CORE_PKG_DIR / sh["relativePath"]
        raw = gzip.decompress(gz_path.read_bytes()).decode("utf-8")
        for line in raw.splitlines():
            if not line.strip():
                continue
            inflections.append(json.loads(line))

    print(
        f"  Loaded Clean Core: {clean_core_entry_count:,} entries "
        f"({clean_core_sense_count:,} senses), {len(inflections):,} inflections."
    )

    print("Phase 4D-2 Step 3: Streaming all 171,357 SkyPedia senses (additive merge)...")
    sky_total = 0
    added_new_senses = 0
    merged_duplicate_senses = 0
    new_entries_created = 0
    enriched_clean_core_entries: set[str] = set()
    synthetic_examples_tagged = 0
    natural_examples_added = 0
    pronunciations_added = 0
    pronunciations_corroborated = 0
    seen_word_def_ids: set[int] = set()

    with SKYPEDIA_ENTRIES.open("r", encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            rec = json.loads(line)
            sky_total += 1

            src_ids = rec["sourceIds"]
            wd_id = int(src_ids["wordDefinitionId"])
            if wd_id in seen_word_def_ids:
                raise RuntimeError(f"Duplicate SkyPedia wordDefinitionId encountered: {wd_id}")
            seen_word_def_ids.add(wd_id)

            headword = nfc(rec["headword"]).strip()
            norm_head = mp.normalize_headword_key(rec.get("normalizedHeadword") or headword)
            canonical_pos = mp.normalize_canonical_pos(rec.get("partOfSpeech"))
            raw_pos = rec.get("rawPartOfSpeech") or rec.get("partOfSpeech")
            meaning_vi = nfc(rec.get("meaningVi") or "").strip()
            raw_meaning_vi = rec.get("meaningVi") or ""
            def_en = nfc(rec["definitionEn"]).strip() if rec.get("definitionEn") else None
            example_en = nfc(rec["exampleEn"]).strip() if rec.get("exampleEn") else None
            example_vi = nfc(rec["exampleVi"]).strip() if rec.get("exampleVi") else None

            flags = ["SKY-08_UNRESOLVED_PROVENANCE_HOLD", "OWNER_PRIVATE_USE_OVERRIDE"]
            source_method = "physics_curated" if def_en else "legacy_db"

            ex_tier: str | None = None
            is_synth_ex = False
            if example_en:
                if mp.is_synthetic_skypedia_example(example_en):
                    is_synth_ex = True
                    ex_tier = "synthetic_template"
                    flags.append("SKY-01_SYNTHETIC_TEMPLATE_EXAMPLE")
                    synthetic_examples_tagged += 1
                elif def_en:
                    ex_tier = "curated_physics"
                    natural_examples_added += 1
                else:
                    ex_tier = "natural_or_unverified"
                    natural_examples_added += 1

            prons_raw = list(rec.get("pronunciations") or [])
            if not prons_raw and rec.get("ipa"):
                p_ids = src_ids.get("pronunciationIds") or []
                prons_raw = [{"id": p_ids[0] if p_ids else wd_id, "ipa": rec["ipa"], "region": None}]

            if prons_raw:
                flags.append("SKY-02_IPA_SYNTHETIC_G2P_UNKNOWN")

            source_record_id = f"skypedia-wd:{wd_id}"
            sky_ref = {
                "sourceRepo": "skypediacode-en-vi",
                "sourceRecordId": source_record_id,
                "originalRecordId": rec["id"],
                "license": "CC-BY-SA-4.0 (Private Personal Use Override · Unresolved Hold)",
                "originalPartOfSpeech": raw_pos,
                "legalHoldStatus": "hold_unresolved_license",
                "sourceMethod": source_method,
                "llmConfidence": None,
                "flags": list(flags),
                "sourceIds": src_ids,
            }

            b_key = (norm_head, canonical_pos or "untagged")
            candidate_indices = bucket_index.get(b_key, [])
            is_existing_clean_core_entry = False

            if candidate_indices:
                target_idx = candidate_indices[0]
                if len(candidate_indices) > 1:
                    exact_match = next(
                        (i for i in candidate_indices if entries[i]["headword"] == headword),
                        None,
                    )
                    if exact_match is not None:
                        target_idx = exact_match
                    else:
                        low_match = next(
                            (i for i in candidate_indices if entries[i]["headword"] == norm_head),
                            None,
                        )
                        if low_match is not None:
                            target_idx = low_match
                entry = entries[target_idx]
                is_existing_clean_core_entry = any(
                    r.get("sourceRepo") in ("thichhoc-dict", "koreader-en-vi")
                    for r in entry.get("sourceRefs", [])
                )
            else:
                if canonical_pos == "proper_noun" or (
                    headword != headword.lower() and headword.lower() != norm_head
                ):
                    case_bucket = headword
                elif canonical_pos == "idiom" and headword != headword.lower():
                    case_bucket = headword
                else:
                    case_bucket = norm_head

                base_anchor = f"{norm_head}\0{case_bucket}\0{canonical_pos or 'untagged'}"
                entry_id = mp.deterministic_sha1_id("le4d2:entry", base_anchor)
                if entry_id in used_entry_ids:
                    sfx = 2
                    while f"{entry_id}:{sfx}" in used_entry_ids:
                        sfx += 1
                    entry_id = f"{entry_id}:{sfx}"
                used_entry_ids.add(entry_id)

                entry = {
                    "id": entry_id,
                    "recordType": "lexical",
                    "headword": case_bucket,
                    "normalizedHeadword": norm_head,
                    "displayForms": [case_bucket],
                    "headwordAliases": [],
                    "partOfSpeech": canonical_pos,
                    "originalPartOfSpeech": [raw_pos] if raw_pos else [],
                    "senses": [],
                    "pronunciations": [],
                    "sourceRefs": [],
                    "qualityFlags": [],
                    "legalHoldStatuses": ["hold_unresolved_license"],
                    "containsUnresolvedProvenance": True,
                    "ownerPrivateUseOverride": dict(OWNER_PRIVATE_USE_OVERRIDE),
                    "freqTier": None,
                    "freq": None,
                    "license": "CC-BY-SA-4.0 (Private Personal Use Override · Unresolved Hold)",
                }
                target_idx = len(entries)
                entries.append(entry)
                sense_cmp_by_entry.append({})
                bucket_index[b_key].append(target_idx)
                new_entries_created += 1

            # Tag entry provenance & private-use override metadata
            entry["containsUnresolvedProvenance"] = True
            if "hold_unresolved_license" not in entry["legalHoldStatuses"]:
                entry["legalHoldStatuses"].append("hold_unresolved_license")
            if "ownerPrivateUseOverride" not in entry:
                entry["ownerPrivateUseOverride"] = dict(OWNER_PRIVATE_USE_OVERRIDE)
            if is_existing_clean_core_entry:
                enriched_clean_core_entries.add(entry["id"])

            for df in [headword, *(rec.get("variants") or [])]:
                df_clean = nfc(df).strip()
                if df_clean and df_clean not in entry["displayForms"]:
                    entry["displayForms"].append(df_clean)

            if raw_pos and raw_pos not in entry["originalPartOfSpeech"]:
                entry["originalPartOfSpeech"].append(raw_pos)

            if all(r.get("sourceRecordId") != source_record_id for r in entry["sourceRefs"]):
                entry["sourceRefs"].append(sky_ref)

            for fl in flags:
                if fl not in entry["qualityFlags"]:
                    entry["qualityFlags"].append(fl)

            # Merge pronunciations cleanly
            for p_raw in prons_raw:
                ipa_str = nfc(p_raw.get("ipa") or "").strip()
                if not ipa_str:
                    continue
                phonemic = mp.normalize_phonemic_ipa(ipa_str)
                raw_reg = (p_raw.get("region") or "").strip() or None
                reg = mp.map_skypedia_region(raw_reg)
                pron_rec_id = f"skypedia-pron:{p_raw.get('id') or wd_id}"

                existing_p = next(
                    (
                        ep
                        for ep in entry["pronunciations"]
                        if ep.get("region") == reg and ep.get("phonemicNormalized") == phonemic
                    ),
                    None,
                )
                if existing_p is not None:
                    if "skypediacode-en-vi" not in existing_p["sourceRepos"]:
                        existing_p["sourceRepos"].append("skypediacode-en-vi")
                    if pron_rec_id not in existing_p["sourceRecordIds"]:
                        existing_p["sourceRecordIds"].append(pron_rec_id)
                    if raw_reg and raw_reg not in existing_p.get("rawRegions", []):
                        existing_p.setdefault("rawRegions", []).append(raw_reg)
                    pronunciations_corroborated += 1
                else:
                    entry["pronunciations"].append(
                        {
                            "ipa": ipa_str,
                            "phonemicNormalized": phonemic,
                            "region": reg,
                            "rawRegions": [raw_reg] if raw_reg else [],
                            "sourceRepos": ["skypediacode-en-vi"],
                            "sourceRecordIds": [pron_rec_id],
                            "isSyntheticG2P": "unknown",
                        }
                    )
                    pronunciations_added += 1

            # Conservative exact-normalized duplicate sense detection
            comp_key = normalize_meaning_comparison_key(meaning_vi)
            cmp_map = sense_cmp_by_entry[target_idx]
            matched_s_idx = cmp_map.get(comp_key) if comp_key else None

            example_obj = (
                {
                    "textEn": example_en,
                    "textVi": example_vi or None,
                    "sourceRepo": "skypediacode-en-vi",
                    "sourceRecordId": source_record_id,
                    "qualityTier": ex_tier,
                    "isSyntheticExample": is_synth_ex,
                }
                if example_en and ex_tier
                else None
            )

            if matched_s_idx is not None:
                # Duplicate sense -> enrich without overwriting primary clean-core fields
                merged_duplicate_senses += 1
                sense = entry["senses"][matched_s_idx]

                if not any(
                    vm.get("sourceRepo") == "skypediacode-en-vi"
                    and normalize_meaning_comparison_key(vm.get("text")) == comp_key
                    for vm in sense["vietnameseMeanings"]
                ):
                    sense["vietnameseMeanings"].append(
                        {
                            "text": meaning_vi,
                            "rawText": raw_meaning_vi,
                            "sourceRepo": "skypediacode-en-vi",
                            "sourceRecordId": source_record_id,
                            "trustTier": 3,
                            "isPrimary": False,
                            "isSelfEchoMeaning": False,
                        }
                    )

                if def_en and not any(
                    (ed.get("text") or "").strip().lower() == def_en.lower()
                    for ed in sense["englishDefinitions"]
                ):
                    sense["englishDefinitions"].append(
                        {
                            "text": def_en,
                            "sourceRepo": "skypediacode-en-vi",
                            "sourceRecordId": source_record_id,
                            "alignmentStatus": "skypedia_physics",
                        }
                    )
                    if not sense.get("definitionEn"):
                        sense["definitionEn"] = def_en

                if example_obj and not any(
                    (ex.get("textEn") or "").strip().lower() == example_en.lower()
                    for ex in sense["examples"]
                ):
                    sense["examples"].append(example_obj)

                if all(r.get("sourceRecordId") != source_record_id for r in sense["sourceRefs"]):
                    sense["sourceRefs"].append(sky_ref)
                sense["confidenceProvenance"].append(
                    {
                        "sourceRepo": "skypediacode-en-vi",
                        "sourceRecordId": source_record_id,
                        "sourceMethod": source_method,
                        "llmConfidence": None,
                    }
                )
                sense["agreementCount"] = len({r["sourceRepo"] for r in sense["sourceRefs"]})
                for fl in flags:
                    if fl not in sense["qualityFlags"]:
                        sense["qualityFlags"].append(fl)
            else:
                # Distinct new sense
                added_new_senses += 1
                sense_id = mp.deterministic_sha1_id(
                    "le4d2:sense", f"{entry['id']}\0{wd_id}\0{comp_key}"
                )
                if sense_id in used_sense_ids:
                    sfx = 2
                    while f"{sense_id}:{sfx}" in used_sense_ids:
                        sfx += 1
                    sense_id = f"{sense_id}:{sfx}"
                used_sense_ids.add(sense_id)

                new_sense_idx = len(entry["senses"])
                new_sense: dict[str, Any] = {
                    "id": sense_id,
                    "meaningVi": meaning_vi,
                    "vietnameseMeanings": [
                        {
                            "text": meaning_vi,
                            "rawText": raw_meaning_vi,
                            "sourceRepo": "skypediacode-en-vi",
                            "sourceRecordId": source_record_id,
                            "trustTier": 3,
                            "isPrimary": True,
                            "isSelfEchoMeaning": False,
                        }
                    ],
                    "definitionEn": def_en,
                    "englishDefinitions": (
                        [
                            {
                                "text": def_en,
                                "sourceRepo": "skypediacode-en-vi",
                                "sourceRecordId": source_record_id,
                                "alignmentStatus": "skypedia_physics",
                            }
                        ]
                        if def_en
                        else []
                    ),
                    "unalignedDefinitionsEn": [],
                    "examples": [example_obj] if example_obj else [],
                    "agreementCount": 1,
                    "trustTier": 3,
                    "confidenceProvenance": [
                        {
                            "sourceRepo": "skypediacode-en-vi",
                            "sourceRecordId": source_record_id,
                            "sourceMethod": source_method,
                            "llmConfidence": None,
                        }
                    ],
                    "sourceRefs": [sky_ref],
                    "qualityFlags": list(flags),
                    "isSelfEchoMeaning": False,
                    "isIsolatedOutlier": False,
                    "isSupplemental": bool(is_existing_clean_core_entry),
                }
                entry["senses"].append(new_sense)
                if comp_key and comp_key not in cmp_map:
                    cmp_map[comp_key] = new_sense_idx

    if added_new_senses + merged_duplicate_senses != sky_total or sky_total != 171357:
        raise RuntimeError(
            f"Sense accounting failure: {added_new_senses} + {merged_duplicate_senses} != {sky_total}"
        )

    print(
        f"  Promoted {sky_total:,} SkyPedia senses: {added_new_senses:,} new senses added, "
        f"{merged_duplicate_senses:,} duplicates merged, {new_entries_created:,} new entries created, "
        f"{len(enriched_clean_core_entries):,} Clean Core entries enriched."
    )

    # Sort entries deterministically
    entries.sort(
        key=lambda e: (
            e["normalizedHeadword"],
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

    print("Phase 4D-2 Step 4: Building prefix shards & content-type packs...")
    if OUT_PKG_DIR.exists():
        shutil.rmtree(OUT_PKG_DIR)
    OUT_PKG_DIR.mkdir(parents=True, exist_ok=True)

    entry_items = [(e["normalizedHeadword"], json.dumps(e, ensure_ascii=False) + "\n") for e in entries]
    infl_items = [
        (inf["normalizedVariant"], json.dumps(inf, ensure_ascii=False) + "\n") for inf in inflections
    ]

    entry_shards = build_adaptive_shards_to_dir(
        entry_items,
        OUT_PKG_DIR / "entries",
        "entries",
        "",
        "entries",
        target_max_records=1600,
        allow_cross_letter_merge=False,
    )
    infl_shards = build_adaptive_shards_to_dir(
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
        "ownerPrivateUseOverride": dict(OWNER_PRIVATE_USE_OVERRIDE),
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
    shard_manifest_bytes = (
        json.dumps(shard_manifest, ensure_ascii=False, indent=2) + "\n"
    ).encode("utf-8")
    (OUT_PKG_DIR / "shard-manifest.json").write_bytes(shard_manifest_bytes)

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
                "tổng hợp từ thichhoc-dict, KOReader EN–VI và SkyPedia EN–VI (chế độ cá nhân)."
            ),
            "classificationRule": "recordType === 'attribution_meta' || (wordCount === 1 && partOfSpeech !== 'phrase')",
            "classificationConfidence": "high",
            "recommendedDefault": True,
            "mergeSmall": False,
        },
        {
            "packId": "phrasal-verbs-open",
            "displayName": "Cụm động từ mở rộng (Phân loại quy tắc)",
            "description": (
                f"{fmt_vi_num(len(seg_entries['phrasal-verbs-open']))} cụm động từ ứng viên "
                f"({fmt_vi_num(seg_senses['phrasal-verbs-open'])} nghĩa, {fmt_vi_num(len(seg_infls['phrasal-verbs-open']))} biến thể). "
                "Trích xuất theo quy tắc từ nguồn mở & SkyPedia (chế độ cá nhân), bổ sung cho bộ cụm từ chuẩn sẵn có trong app."
            ),
            "classificationRule": "partOfSpeech === 'verb' && wordCount in [2,3] && hasBroadParticle(tokens)",
            "classificationConfidence": "heuristic_medium",
            "recommendedDefault": False,
            "mergeSmall": True,
        },
        {
            "packId": "expressions-koreader",
            "displayName": "Cụm giao tiếp & Tục ngữ (KOReader & SkyPedia)",
            "description": (
                f"{fmt_vi_num(len(seg_entries['expressions-koreader']))} mục từ gắn nhãn phrase "
                f"({fmt_vi_num(seg_senses['expressions-koreader'])} nghĩa) từ KOReader EN–VI và SkyPedia EN–VI (chế độ cá nhân)."
            ),
            "classificationRule": "partOfSpeech === 'phrase'",
            "classificationConfidence": "native_pos_heterogeneous",
            "recommendedDefault": False,
            "mergeSmall": True,
        },
        {
            "packId": "extended-multiword",
            "displayName": "Từ ghép, Thuật ngữ & Mở rộng đa từ",
            "description": (
                f"{fmt_vi_num(len(seg_entries['extended-multiword']))} mục đa từ "
                f"({fmt_vi_num(seg_senses['extended-multiword'])} nghĩa) gồm danh từ ghép, thành ngữ, danh từ riêng và thuật ngữ từ Clean Core & SkyPedia (chế độ cá nhân)."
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
        e_shards = build_adaptive_shards_to_dir(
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
            build_adaptive_shards_to_dir(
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

        pack_attribution = {
            "license": "CC BY-SA 4.0",
            "excludedSources": [],
            "privateUsePromotedHolds": ["skypediacode-en-vi"] if has_sky else [],
            "ownerPrivateUseOverride": dict(OWNER_PRIVATE_USE_OVERRIDE) if has_sky else None,
            "attributionNotice": (
                f"Personal private-use build combining {', '.join(repos)}. "
                "Clean Core (thichhoc-dict, koreader-en-vi) is CC BY-SA 4.0. "
                "skypediacode-en-vi retains hold_unresolved_license (OVDP GPLv2 / Ho Ngoc Duc / g2p_en) "
                "and is included strictly under owner private-use override — NOT approved for public redistribution."
                if has_sky
                else f"Adapted from {' & '.join(repos)} under CC BY-SA 4.0."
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
        "ownerPrivateUseOverride": dict(OWNER_PRIVATE_USE_OVERRIDE),
        "attributionNotice": (
            "Personal private-use production build combining Clean Core (thichhoc-dict & koreader-en-vi, CC BY-SA 4.0) "
            "with skypediacode-en-vi (171,357 senses). Upstream OVDP (GPLv2), Ho Ngoc Duc, and g2p_en provenance "
            "questions remain unresolved (hold_unresolved_license); included strictly under explicit owner private-use override "
            "and NOT approved for public redistribution."
        ),
        "sources": [SOURCE_ATTRIBUTION_META[r] for r in sorted(all_repos)],
    }

    full_pack = {
        "packId": "full-offline-dictionary",
        "displayName": "Toàn bộ từ điển offline Anh–Việt",
        "description": (
            f"Gói gộp toàn bộ {fmt_vi_num(full_entry_count)} mục từ, {fmt_vi_num(full_sense_count)} nghĩa "
            f"và {fmt_vi_num(full_infl_count)} biến thể từ Clean Core & SkyPedia (bản sử dụng cá nhân, không lưu trùng lặp)."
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
        "privatePersonalUsePromotion": dict(OWNER_PRIVATE_USE_OVERRIDE),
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
                "status": "deferred_unreliable_in_clean_core",
                "cleanCoreTaggedCount": 0,
                "reason": "Clean-core không có nhãn POS 'idiom'; thành ngữ SkyPedia (1.515 mục) đã được gộp vào gói mở rộng đa từ, còn app tích hợp sẵn 50 thành ngữ EN và 30 tục ngữ offline trong bundle.",
                "futureRequirement": "Giữ cấu trúc phân gói ổn định; có thể tách gói thành ngữ riêng nếu chuẩn hóa toàn bộ POS.",
            },
            {
                "categoryId": "collocations",
                "proposedName": "Collocations (Cụm từ cố định)",
                "status": "deferred_unreliable_in_clean_core",
                "cleanCoreTaggedCount": 0,
                "reason": "Clean-core không có nhãn POS 'collocation'. App đã tích hợp sẵn 100 collocations offline trong bundle.",
                "futureRequirement": "Cần bộ dữ liệu collocation sư phạm tương thích CC BY-SA.",
            },
        ],
    }

    packs_manifest_bytes = (
        json.dumps(final_packs_manifest, ensure_ascii=False, indent=2) + "\n"
    ).encode("utf-8")
    (OUT_PKG_DIR / "packs-manifest.json").write_bytes(packs_manifest_bytes)

    report = {
        "phase": "4D-2",
        "scope": "private_personal_use_only",
        "publicRedistributionApproved": False,
        "datasetVersion": DATASET_VERSION,
        "packVersion": PACK_VERSION,
        "sourcesVerified": sources_verified,
        "cleanCoreBaseline": {
            "entriesTotal": clean_core_entry_count,
            "lexicalEntries": clean_core_lexical_count,
            "sensesTotal": clean_core_sense_count,
            "inflectionsTotal": total_inflections,
        },
        "skypediaPromotion": {
            "totalValidSensesProcessed": sky_total,
            "addedNewSenses": added_new_senses,
            "mergedDuplicateSenses": merged_duplicate_senses,
            "accountingCheckPassed": (added_new_senses + merged_duplicate_senses == sky_total == 171357),
            "newEntriesCreated": new_entries_created,
            "cleanCoreEntriesEnriched": len(enriched_clean_core_entries),
            "syntheticExamplesTagged": synthetic_examples_tagged,
            "naturalOrCuratedExamplesAdded": natural_examples_added,
            "pronunciationsAdded": pronunciations_added,
            "pronunciationsCorroborated": pronunciations_corroborated,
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
    (OUT_ROOT / "promotion-report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    # Verify raw upstream sources remain untouched post-build
    verify_source_files()
    return report


def sync_to_public() -> dict[str, Any]:
    shard_manifest_src = OUT_PKG_DIR / "shard-manifest.json"
    packs_manifest_src = OUT_PKG_DIR / "packs-manifest.json"
    shard_manifest = json.loads(shard_manifest_src.read_text(encoding="utf-8"))
    packs_manifest = json.loads(packs_manifest_src.read_text(encoding="utf-8"))

    for sub in ("entries", "inflections", "packs"):
        sub_dir = PUBLIC_DICT_PACK_DIR / sub
        if sub_dir.exists():
            shutil.rmtree(sub_dir)
        if sub in ("entries", "inflections"):
            sub_dir.mkdir(parents=True, exist_ok=True)

    PUBLIC_DICT_PACK_DIR.mkdir(parents=True, exist_ok=True)
    shutil.copy2(shard_manifest_src, PUBLIC_DICT_PACK_DIR / "shard-manifest.json")
    shutil.copy2(packs_manifest_src, PUBLIC_DICT_PACK_DIR / "packs-manifest.json")

    def copy_verify(rel_path: str, expected_sha: str, expected_bytes: int) -> int:
        src = OUT_PKG_DIR / rel_path
        dst = PUBLIC_DICT_PACK_DIR / rel_path
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)
        actual_sha = mp.sha256_file(dst)
        actual_size = dst.stat().st_size
        if actual_sha != expected_sha or actual_size != expected_bytes:
            raise RuntimeError(f"Checksum/size mismatch copying {rel_path}")
        return actual_size

    prefix_shards = 0
    for sh in shard_manifest["entryShards"] + shard_manifest["inflectionShards"]:
        copy_verify(sh["relativePath"], sh["gzipSha256"], sh["gzipBytes"])
        prefix_shards += 1

    pack_shards = 0
    for p in packs_manifest["packs"]:
        for sh in p.get("shards", []):
            copy_verify(sh["relativePath"], sh["gzipSha256"], sh["gzipBytes"])
            pack_shards += 1

    return {
        "datasetVersion": shard_manifest["datasetVersion"],
        "prefixShardsSynced": prefix_shards,
        "packShardsSynced": pack_shards,
        "shardManifestSha256": mp.sha256_file(PUBLIC_DICT_PACK_DIR / "shard-manifest.json"),
        "packsManifestSha256": mp.sha256_file(PUBLIC_DICT_PACK_DIR / "packs-manifest.json"),
    }


if __name__ == "__main__":
    try:
        report = merge_skypedia_into_clean_core()
        if "--sync" in sys.argv:
            sync_info = sync_to_public()
            report["sync"] = sync_info
        print(json.dumps(report, ensure_ascii=False, indent=2))
    except Exception as exc:
        print(f"ERROR in Phase 4D-2 promotion: {exc}", file=sys.stderr)
        sys.exit(1)
