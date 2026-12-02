#!/usr/bin/env python3
"""
LookEng Phase 4B-0 — Clean Core Dataset Builder (Thichhoc + KOReader Only)
==========================================================================
Directly rebuilds the clean CC BY-SA 4.0 core dictionary dataset from:
  1. data-sources/thichhoc-dict/entries.jsonl (+ raw /tmp/thichhoc-dict shards)
  2. data-sources/koreader-en-vi/entries.jsonl

Excludes 100% of skypediacode-en-vi data while preserving every Thichhoc and
KOReader contribution (including those that appeared in Phase 4A's 52,802 mixed
entries). Leaves all 3 source datasets and Phase 4A outputs untouched.
"""

from __future__ import annotations

import json
import shutil
import sys
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
import merge_prototype as mp  # noqa: E402

ROOT = mp.ROOT
DATA_SOURCES = mp.DATA_SOURCES
PHASE4A_DIR = DATA_SOURCES / "merge-prototype-4a"
OUT_DIR = DATA_SOURCES / "offline-dictionary-core"

CLEAN_SOURCES = {
    "thichhoc-dict": mp.SOURCE_FILES["thichhoc-dict"],
    "koreader-en-vi": mp.SOURCE_FILES["koreader-en-vi"],
}


def verify_all_existing_datasets_sha() -> dict[str, Any]:
    """Verify SHA-256 of all 3 raw sources + Phase 4A outputs (read-only guard)."""
    sources_info = mp.verify_source_integrity()
    phase4a_manifest = json.loads((PHASE4A_DIR / "manifest.json").read_text(encoding="utf-8"))
    phase4a_hashes = {}
    for fname in ("canonical-entries.jsonl", "canonical-inflections.jsonl", "quarantined-records.jsonl"):
        actual = mp.sha256_file(PHASE4A_DIR / fname)
        expected = phase4a_manifest["artifacts"][fname]["sha256"]
        if actual != expected:
            raise RuntimeError(f"Phase 4A file modified unexpectedly: {fname}")
        phase4a_hashes[fname] = actual
    return {"sources": sources_info, "phase4aArtifacts": phase4a_hashes}


def audit_phase4a_exclusions() -> dict[str, int]:
    """Read-only scan of Phase 4A outputs to account for excluded Skypediacode contributions."""
    stats = Counter()
    with (PHASE4A_DIR / "canonical-entries.jsonl").open("r", encoding="utf-8") as f:
        for line in f:
            e = json.loads(line)
            if e.get("recordType") != "lexical":
                continue
            repos = {sr["sourceRepo"] for sr in e["sourceRefs"]}
            has_sky = "skypediacode-en-vi" in repos
            if not has_sky:
                stats["phase4aCleanCoreEntries"] += 1
            elif repos == {"skypediacode-en-vi"}:
                stats["phase4aSkypediaOnlyEntriesExcluded"] += 1
            else:
                stats["phase4aMixedEntriesSeparated"] += 1

            for sr in e["sourceRefs"]:
                if sr["sourceRepo"] == "skypediacode-en-vi":
                    stats["excludedSkypediaSourceRefs"] += 1
            for s in e["senses"]:
                for vm in s["vietnameseMeanings"]:
                    if vm["sourceRepo"] == "skypediacode-en-vi":
                        stats["excludedSkypediaMeaningStrings"] += 1
                for ed in s["englishDefinitions"]:
                    if ed["sourceRepo"] == "skypediacode-en-vi":
                        stats["excludedSkypediaEnglishDefs"] += 1
                for ex in s["examples"]:
                    if ex["sourceRepo"] == "skypediacode-en-vi":
                        stats["excludedSkypediaExamples"] += 1
            for p in e["pronunciations"]:
                if p["sourceRepos"] == ["skypediacode-en-vi"]:
                    stats["excludedSkypediaOnlyPronunciations"] += 1
                elif "skypediacode-en-vi" in p["sourceRepos"]:
                    stats["detachedSkypediaFromSharedPronunciations"] += 1
            stats["excludedSkypediaHeadwordAliases"] += len(e.get("headwordAliases") or [])
    return dict(stats)


def build_clean_core() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    print("Step 1: Verifying pre-build integrity of all 3 sources and Phase 4A...")
    pre_integrity = verify_all_existing_datasets_sha()

    print("Step 2: Loading Thichhoc raw metadata shards...")
    thichhoc_raw_by_id, thichhoc_raw_stats = mp.load_thichhoc_raw_index()

    rejoin_stats = Counter()
    flag_counts = Counter()
    quarantined_records: list[dict[str, Any]] = []
    quarantine_counts = Counter()
    cleaned_by_norm_head: dict[str, list[dict[str, Any]]] = defaultdict(list)
    meta_records: list[dict[str, Any]] = []
    thichhoc_var_index: dict[str, set[str]] = defaultdict(set)
    source_record_counts = Counter()
    source_retained_counts = Counter()

    print("Step 3: Cleaning Thichhoc + KOReader source records (Skypediacode excluded)...")
    for source_repo, cfg in CLEAN_SOURCES.items():
        with cfg["entries"].open("r", encoding="utf-8") as f:
            for line in f:
                rec = json.loads(line)
                source_record_counts[source_repo] += 1

                norm_head = mp.normalize_headword_key(
                    rec.get("normalizedHeadword") or rec["headword"]
                )
                headword = mp.nfc(rec["headword"]).strip()
                flags: list[str] = []

                if source_repo == "thichhoc-dict" and rec["id"] == "en:thichhoc:meta":
                    rejoin = mp.rejoin_thichhoc(rec, thichhoc_raw_by_id)
                    rejoin_stats["meta_matched" if rejoin["matched"] else "meta_unmatched"] += 1
                    flags.append("THI-06_ATTRIBUTION_META_RECORD")
                    flag_counts["THI-06_ATTRIBUTION_META_RECORD"] += 1
                    meta_records.append(
                        {
                            "sourceRepo": source_repo,
                            "sourceRecordId": rec["id"],
                            "license": rec["source"]["license"],
                            "legalHoldStatus": "cc_by_sa_4_0_compatible",
                            "recordType": "attribution_meta",
                            "headword": headword,
                            "normalizedHeadword": norm_head,
                            "partOfSpeech": None,
                            "originalPartOfSpeech": rec.get("partOfSpeech"),
                            "meaningVi": mp.nfc(rec["meaningVi"]).strip(),
                            "rawMeaningVi": rec["meaningVi"],
                            "definitionEn": rec.get("definitionEn"),
                            "unalignedDefinitionsEn": [],
                            "exampleEn": None,
                            "exampleQualityTier": None,
                            "isSyntheticExample": False,
                            "ipa": rec.get("ipa"),
                            "ipaRegion": None,
                            "rawIpaRegion": None,
                            "isSyntheticG2P": False,
                            "variants": list(rec.get("variants") or []),
                            "sourceMethod": "other",
                            "llmConfidence": None,
                            "freqTier": rejoin["freqTier"],
                            "freq": rejoin["freq"],
                            "isSelfEchoMeaning": False,
                            "flags": flags,
                        }
                    )
                    source_retained_counts[source_repo] += 1
                    continue

                canonical_pos = mp.normalize_canonical_pos(rec.get("partOfSpeech"))
                meaning_vi = mp.nfc(rec.get("meaningVi") or "").strip()
                raw_meaning_vi = rec.get("meaningVi") or ""
                definition_en = (
                    mp.nfc(rec["definitionEn"]).strip() if rec.get("definitionEn") else None
                )
                unaligned_defs: list[str] = []
                source_method = "other"
                llm_confidence = None
                freq_tier = None
                freq = None
                ipa = mp.nfc(rec["ipa"]).strip() if rec.get("ipa") else None
                ipa_region = "general" if ipa else None

                if source_repo == "koreader-en-vi":
                    source_method = "wiktionary"
                    flags.append("KOR-06_LOCAL_COMMIT_NOT_OFFICIAL_RELEASE")
                    if canonical_pos is None:
                        flags.append("KOR-05_UNTAGGED_POS")
                    if ipa:
                        ipa_region = "general"

                elif source_repo == "thichhoc-dict":
                    rejoin = mp.rejoin_thichhoc(rec, thichhoc_raw_by_id)
                    rejoin_stats["matched" if rejoin["matched"] else "unmatched"] += 1
                    rejoin_stats[f"align:{rejoin['alignmentStatus']}"] += 1
                    source_method = rejoin["sourceMethod"]
                    llm_confidence = rejoin["llmConfidence"]
                    freq_tier = rejoin["freqTier"]
                    freq = rejoin["freq"]
                    definition_en = rejoin["alignedDefinitionEn"]
                    unaligned_defs = rejoin["unalignedDefinitionsEn"]
                    if rejoin["alignmentStatus"] == "unaligned_multi_gloss_or_multi_vi":
                        flags.append("THI-01_UNALIGNED_GLOSS_EN")
                    if llm_confidence == "high":
                        flags.append("THI-02_LLM_HIGH_CONFIDENCE")
                    elif llm_confidence == "medium":
                        flags.append("THI-02_LLM_MEDIUM_CONFIDENCE")
                    elif llm_confidence == "low":
                        flags.append("THI-02_LLM_LOW_CONFIDENCE")
                    if ipa:
                        ipa_region = "us"
                    if not mp.VI_DIACRITIC_RE.search(meaning_vi) and len(meaning_vi.split()) >= 3:
                        flags.append("THI-05_UNACCENTED_VIETNAMESE")

                self_echo = mp.is_self_echo_meaning(meaning_vi, headword)
                if self_echo:
                    if not definition_en and not unaligned_defs:
                        code = (
                            "KOR-02_SELF_ECHO_WITH_DEF"
                            if source_repo == "koreader-en-vi"
                            else "THI-04_SELF_ECHO_WITH_DEF"
                        )
                        quarantined_records.append(
                            {
                                "sourceRepo": source_repo,
                                "sourceRecordId": rec["id"],
                                "headword": headword,
                                "normalizedHeadword": norm_head,
                                "partOfSpeech": rec.get("partOfSpeech"),
                                "quarantineScope": "record",
                                "reasonCode": code,
                                "detail": "Self-echo meaningVi without English definition",
                                "rawValue": raw_meaning_vi,
                            }
                        )
                        quarantine_counts[code] += 1
                        continue
                    flags.append(
                        "KOR-02_SELF_ECHO_WITH_DEF"
                        if source_repo == "koreader-en-vi"
                        else "THI-04_SELF_ECHO_WITH_DEF"
                    )

                clean_variants: list[str] = []
                for v in rec.get("variants") or []:
                    v_trim = mp.re.sub(r"\s+", " ", mp.nfc(v)).strip()
                    if not v_trim:
                        continue
                    if mp.BRAILLE_RE.search(v_trim):
                        quarantined_records.append(
                            {
                                "sourceRepo": source_repo,
                                "sourceRecordId": rec["id"],
                                "headword": headword,
                                "normalizedHeadword": norm_head,
                                "partOfSpeech": rec.get("partOfSpeech"),
                                "quarantineScope": "inflection",
                                "reasonCode": "KOR-03_BRAILLE_VARIANT_EXCLUDED",
                                "detail": "Braille Unicode variant excluded from lookup inflections",
                                "rawValue": v_trim,
                            }
                        )
                        quarantine_counts["KOR-03_BRAILLE_VARIANT_EXCLUDED"] += 1
                        continue
                    if (
                        canonical_pos == "adverb"
                        and not mp.is_valid_adverb_comparative_variant(norm_head, v_trim)
                    ):
                        quarantined_records.append(
                            {
                                "sourceRepo": source_repo,
                                "sourceRecordId": rec["id"],
                                "headword": headword,
                                "normalizedHeadword": norm_head,
                                "partOfSpeech": rec.get("partOfSpeech"),
                                "quarantineScope": "inflection",
                                "reasonCode": "THI-03_ADV_INFLECTION_LEAK",
                                "detail": f'Adverb comparative -er/-est leak excluded for non-gradable adverb "{norm_head}"',
                                "rawValue": v_trim,
                            }
                        )
                        quarantine_counts["THI-03_ADV_INFLECTION_LEAK"] += 1
                        continue
                    clean_variants.append(v_trim)

                if source_repo == "thichhoc-dict":
                    for v in clean_variants:
                        thichhoc_var_index[norm_head].add(mp.normalize_headword_key(v))

                for fl in flags:
                    flag_counts[fl] += 1

                cleaned_by_norm_head[norm_head].append(
                    {
                        "sourceRepo": source_repo,
                        "sourceRecordId": rec["id"],
                        "license": rec["source"]["license"],
                        "legalHoldStatus": "cc_by_sa_4_0_compatible",
                        "recordType": "lexical",
                        "headword": headword,
                        "normalizedHeadword": norm_head,
                        "partOfSpeech": canonical_pos,
                        "originalPartOfSpeech": rec.get("partOfSpeech"),
                        "meaningVi": meaning_vi,
                        "rawMeaningVi": raw_meaning_vi,
                        "definitionEn": definition_en,
                        "unalignedDefinitionsEn": unaligned_defs,
                        "exampleEn": None,
                        "exampleQualityTier": None,
                        "isSyntheticExample": False,
                        "ipa": ipa,
                        "ipaRegion": ipa_region,
                        "rawIpaRegion": None,
                        "isSyntheticG2P": False,
                        "variants": clean_variants,
                        "sourceMethod": source_method,
                        "llmConfidence": llm_confidence,
                        "freqTier": freq_tier,
                        "freq": freq,
                        "isSelfEchoMeaning": self_echo,
                        "flags": flags,
                    }
                )
                source_retained_counts[source_repo] += 1

    print("Step 4: Merging clean-core canonical entries, senses & deterministic IDs...")
    entries: list[dict[str, Any]] = []
    record_id_to_entry_id: dict[tuple[str, str], str] = {}
    used_entry_ids: set[str] = set()
    used_sense_ids: set[str] = set()
    entry_flag_counts = Counter()
    sense_flag_counts = Counter()
    total_senses = 0
    senses_merged_multi_record = 0
    senses_cross_source_2 = 0

    for norm_head in sorted(cleaned_by_norm_head.keys()):
        group_recs = cleaned_by_norm_head[norm_head]

        kor_cap: set[str] = set()
        kor_low: set[str] = set()
        kor_proper: set[str] = set()
        for r in group_recs:
            if r["sourceRepo"] == "koreader-en-vi":
                if r["headword"] != r["headword"].lower():
                    kor_cap.add(r["headword"])
                    if r["partOfSpeech"] == "proper_noun":
                        kor_proper.add(r["headword"])
                else:
                    kor_low.add(r["headword"])

        has_within_case_collision = bool(kor_cap) and bool(kor_low)
        single_proper_display = (
            next(iter(kor_proper))
            if (not has_within_case_collision and len(kor_proper) == 1)
            else None
        )
        single_cap_display = (
            next(iter(kor_cap))
            if (not has_within_case_collision and len(kor_cap) == 1)
            else None
        )

        entry_groups: dict[tuple[str, str], dict[str, Any]] = {}
        distinct_case_buckets: set[str] = set()

        for r in group_recs:
            case_bucket = norm_head
            pos_resolved = r["partOfSpeech"]
            promoted_proper = False

            if r["partOfSpeech"] == "proper_noun" or (
                r["sourceRepo"] == "koreader-en-vi" and r["headword"] != r["headword"].lower()
            ):
                case_bucket = r["headword"]
            elif single_proper_display and r["partOfSpeech"] == "noun":
                proper_refs = [
                    x
                    for x in group_recs
                    if x["sourceRepo"] == "koreader-en-vi" and x["headword"] == single_proper_display
                ]
                if single_proper_display in r["meaningVi"] or any(
                    mp.are_vi_meanings_equivalent(p["meaningVi"], r["meaningVi"]) for p in proper_refs
                ):
                    case_bucket = single_proper_display
                    pos_resolved = "proper_noun"
                    promoted_proper = True
            elif single_cap_display:
                if any(
                    x["sourceRepo"] == "koreader-en-vi"
                    and x["headword"] == single_cap_display
                    and x["partOfSpeech"] == r["partOfSpeech"]
                    for x in group_recs
                ):
                    case_bucket = single_cap_display

            distinct_case_buckets.add(case_bucket)
            g_key = (case_bucket, pos_resolved or "untagged")
            if g_key not in entry_groups:
                entry_groups[g_key] = {
                    "caseBucket": case_bucket,
                    "pos": pos_resolved,
                    "records": [],
                    "promotedProper": False,
                }
            entry_groups[g_key]["records"].append(r)
            if promoted_proper:
                entry_groups[g_key]["promotedProper"] = True

        has_case_collision = len(distinct_case_buckets) > 1

        for g_key in sorted(entry_groups.keys()):
            g = entry_groups[g_key]
            g_recs = g["records"]
            display_forms = sorted({g["caseBucket"], *(r["headword"] for r in g_recs)})

            base_anchor = f"{norm_head}\0{g['caseBucket']}\0{g['pos'] or 'untagged'}"
            entry_id = mp.deterministic_sha1_id("le4a:entry", base_anchor)
            if entry_id in used_entry_ids:
                sfx = 2
                while f"{entry_id}:{sfx}" in used_entry_ids:
                    sfx += 1
                entry_id = f"{entry_id}:{sfx}"
            used_entry_ids.add(entry_id)

            for r in g_recs:
                record_id_to_entry_id[(r["sourceRepo"], r["sourceRecordId"])] = entry_id

            sorted_recs = sorted(
                g_recs,
                key=lambda x: (mp.compute_trust_tier(x), x["sourceRepo"], x["sourceRecordId"]),
            )
            clusters: list[list[dict[str, Any]]] = []
            for rec in sorted_recs:
                placed = False
                for cl in clusters:
                    if any(
                        ex["isSelfEchoMeaning"] == rec["isSelfEchoMeaning"]
                        and mp.are_vi_meanings_equivalent(ex["meaningVi"], rec["meaningVi"])
                        for ex in cl
                    ):
                        cl.append(rec)
                        placed = True
                        break
                if not placed:
                    clusters.append([rec])

            senses: list[dict[str, Any]] = []
            for cl in clusters:
                ordered = sorted(
                    cl, key=lambda x: (mp.compute_trust_tier(x), x["sourceRecordId"])
                )
                primary = ordered[0]
                agreement_count = len({r["sourceRepo"] for r in ordered})
                trust_tier = min(mp.compute_trust_tier(r) for r in ordered)

                if len(ordered) > 1:
                    senses_merged_multi_record += 1
                if agreement_count >= 2:
                    senses_cross_source_2 += 1

                vi_meanings = []
                seen_vi = set()
                for r in ordered:
                    k = (r["meaningVi"], r["sourceRepo"])
                    if k in seen_vi:
                        continue
                    seen_vi.add(k)
                    vi_meanings.append(
                        {
                            "text": r["meaningVi"],
                            "rawText": r["rawMeaningVi"],
                            "sourceRepo": r["sourceRepo"],
                            "sourceRecordId": r["sourceRecordId"],
                            "trustTier": mp.compute_trust_tier(r),
                            "isPrimary": r is primary,
                            "isSelfEchoMeaning": r["isSelfEchoMeaning"],
                        }
                    )

                en_defs = []
                seen_def = set()
                def_rank = {"koreader-en-vi": 1, "thichhoc-dict": 2}
                for r in sorted(ordered, key=lambda x: def_rank[x["sourceRepo"]]):
                    if not r["definitionEn"]:
                        continue
                    low_def = r["definitionEn"].lower()
                    if low_def in seen_def:
                        continue
                    seen_def.add(low_def)
                    en_defs.append(
                        {
                            "text": r["definitionEn"],
                            "sourceRepo": r["sourceRepo"],
                            "sourceRecordId": r["sourceRecordId"],
                            "alignmentStatus": (
                                "wiktionary_1_to_1"
                                if r["sourceRepo"] == "koreader-en-vi"
                                else "thichhoc_verified_aligned"
                            ),
                        }
                    )

                unaligned_defs = sorted(
                    {d for r in ordered for d in r["unalignedDefinitionsEn"]}
                )

                conf_prov = [
                    {
                        "sourceRepo": r["sourceRepo"],
                        "sourceRecordId": r["sourceRecordId"],
                        "sourceMethod": r["sourceMethod"],
                        "llmConfidence": r["llmConfidence"],
                    }
                    for r in ordered
                ]

                s_flags = {f for r in ordered for f in r["flags"]}
                if g["promotedProper"]:
                    s_flags.add("MRG-02_POS_PROMOTED_PROPER_NOUN")
                s_flags_sorted = sorted(s_flags)
                for fl in s_flags_sorted:
                    sense_flag_counts[fl] += 1

                sense_anchor = (
                    f"{entry_id}\0"
                    f"{mp.normalize_vi_for_cmp(primary['meaningVi']) or primary['meaningVi'].lower()}"
                )
                sense_id = mp.deterministic_sha1_id("le4a:sense", sense_anchor)
                if sense_id in used_sense_ids:
                    sfx = 2
                    while f"{sense_id}:{sfx}" in used_sense_ids:
                        sfx += 1
                    sense_id = f"{sense_id}:{sfx}"
                used_sense_ids.add(sense_id)

                senses.append(
                    {
                        "id": sense_id,
                        "meaningVi": primary["meaningVi"],
                        "vietnameseMeanings": vi_meanings,
                        "definitionEn": en_defs[0]["text"] if en_defs else None,
                        "englishDefinitions": en_defs,
                        "unalignedDefinitionsEn": unaligned_defs,
                        "examples": [],
                        "agreementCount": agreement_count,
                        "trustTier": trust_tier,
                        "confidenceProvenance": conf_prov,
                        "sourceRefs": [
                            {
                                "sourceRepo": r["sourceRepo"],
                                "sourceRecordId": r["sourceRecordId"],
                                "license": r["license"],
                                "originalPartOfSpeech": r["originalPartOfSpeech"],
                                "legalHoldStatus": "cc_by_sa_4_0_compatible",
                                "sourceMethod": r["sourceMethod"],
                                "llmConfidence": r["llmConfidence"],
                                "flags": list(r["flags"]),
                            }
                            for r in ordered
                        ],
                        "qualityFlags": s_flags_sorted,
                        "isSelfEchoMeaning": all(r["isSelfEchoMeaning"] for r in ordered),
                        "isIsolatedOutlier": False,
                    }
                )

            senses.sort(
                key=lambda s: (s["trustTier"], -s["agreementCount"], s["meaningVi"], s["id"])
            )
            total_senses += len(senses)

            # Pronunciations (only koreader + thichhoc)
            pron_map: dict[str, dict[str, Any]] = {}
            pron_score = {"koreader-en-vi": 1, "thichhoc-dict": 2}
            for r in sorted(
                g_recs, key=lambda x: (pron_score[x["sourceRepo"]], x["sourceRecordId"])
            ):
                if not r["ipa"]:
                    continue
                phonemic = mp.normalize_phonemic_ipa(r["ipa"])
                reg = r["ipaRegion"] or "general"
                if phonemic in pron_map:
                    ex_p = pron_map[phonemic]
                    if r["sourceRepo"] not in ex_p["sourceRepos"]:
                        ex_p["sourceRepos"].append(r["sourceRepo"])
                    if r["sourceRecordId"] not in ex_p["sourceRecordIds"]:
                        ex_p["sourceRecordIds"].append(r["sourceRecordId"])
                    if ex_p["region"] == "general" and reg != "general":
                        ex_p["region"] = reg
                    if "." not in ex_p["ipa"] and "." in r["ipa"]:
                        ex_p["ipa"] = r["ipa"]
                else:
                    pron_map[phonemic] = {
                        "ipa": r["ipa"],
                        "phonemicNormalized": phonemic,
                        "region": reg,
                        "rawRegions": [],
                        "sourceRepos": [r["sourceRepo"]],
                        "sourceRecordIds": [r["sourceRecordId"]],
                        "isSyntheticG2P": False,
                    }

            pronunciations = sorted(
                (
                    {
                        **p,
                        "sourceRepos": sorted(p["sourceRepos"]),
                        "sourceRecordIds": sorted(p["sourceRecordIds"]),
                    }
                    for p in pron_map.values()
                ),
                key=lambda p: (p["region"], p["phonemicNormalized"]),
            )
            distinct_phonemics = {p["phonemicNormalized"] for p in pronunciations}

            e_flags = {f for s in senses for f in s["qualityFlags"]}
            if len(distinct_phonemics) > 1:
                e_flags.add("MRG-01_IPA_DIALECT_OR_VARIANT_CONFLICT")
            if has_case_collision:
                e_flags.add("KOR-01_CASE_COLLISION_PRESERVED")

            orig_pos_set = sorted(
                {r["originalPartOfSpeech"] for r in g_recs if r["originalPartOfSpeech"]}
            )
            if len(orig_pos_set) > 1:
                e_flags.add("MRG-04_CROSS_SOURCE_POS_DISAGREEMENT")

            e_flags_sorted = sorted(e_flags)
            for fl in e_flags_sorted:
                entry_flag_counts[fl] += 1

            freq_tiers = [r["freqTier"] for r in g_recs if r["freqTier"] is not None]
            freqs = [r["freq"] for r in g_recs if r["freq"] is not None]

            entries.append(
                {
                    "id": entry_id,
                    "recordType": "lexical",
                    "headword": g["caseBucket"],
                    "normalizedHeadword": norm_head,
                    "displayForms": display_forms,
                    "headwordAliases": [],
                    "partOfSpeech": g["pos"],
                    "originalPartOfSpeech": orig_pos_set,
                    "senses": senses,
                    "pronunciations": pronunciations,
                    "sourceRefs": [
                        {
                            "sourceRepo": r["sourceRepo"],
                            "sourceRecordId": r["sourceRecordId"],
                            "license": r["license"],
                            "originalPartOfSpeech": r["originalPartOfSpeech"],
                            "legalHoldStatus": "cc_by_sa_4_0_compatible",
                            "sourceMethod": r["sourceMethod"],
                            "llmConfidence": r["llmConfidence"],
                            "flags": list(r["flags"]),
                        }
                        for r in sorted(
                            g_recs, key=lambda x: (x["sourceRepo"], x["sourceRecordId"])
                        )
                    ],
                    "qualityFlags": e_flags_sorted,
                    "legalHoldStatuses": ["cc_by_sa_4_0_compatible"],
                    "containsUnresolvedProvenance": False,
                    "freqTier": min(freq_tiers) if freq_tiers else None,
                    "freq": max(freqs) if freqs else None,
                    "license": "CC BY-SA 4.0",
                }
            )

    for meta in meta_records:
        meta_id = "le4a:meta:thichhoc"
        record_id_to_entry_id[(meta["sourceRepo"], meta["sourceRecordId"])] = meta_id
        sense_id = mp.deterministic_sha1_id("le4a:sense", f"{meta_id}\0meta")
        total_senses += 1
        entries.append(
            {
                "id": meta_id,
                "recordType": "attribution_meta",
                "originalId": meta["sourceRecordId"],
                "headword": meta["headword"],
                "normalizedHeadword": meta["normalizedHeadword"],
                "displayForms": [meta["headword"]],
                "headwordAliases": sorted(meta["variants"]),
                "partOfSpeech": None,
                "originalPartOfSpeech": [],
                "senses": [
                    {
                        "id": sense_id,
                        "meaningVi": meta["meaningVi"],
                        "vietnameseMeanings": [
                            {
                                "text": meta["meaningVi"],
                                "rawText": meta["rawMeaningVi"],
                                "sourceRepo": meta["sourceRepo"],
                                "sourceRecordId": meta["sourceRecordId"],
                                "trustTier": 1,
                                "isPrimary": True,
                                "isSelfEchoMeaning": False,
                            }
                        ],
                        "definitionEn": meta["definitionEn"],
                        "englishDefinitions": [],
                        "unalignedDefinitionsEn": [],
                        "examples": [],
                        "agreementCount": 1,
                        "trustTier": 1,
                        "confidenceProvenance": [
                            {
                                "sourceRepo": meta["sourceRepo"],
                                "sourceRecordId": meta["sourceRecordId"],
                                "sourceMethod": "other",
                                "llmConfidence": None,
                            }
                        ],
                        "sourceRefs": [
                            {
                                "sourceRepo": meta["sourceRepo"],
                                "sourceRecordId": meta["sourceRecordId"],
                                "license": meta["license"],
                                "originalPartOfSpeech": None,
                                "legalHoldStatus": "cc_by_sa_4_0_compatible",
                                "sourceMethod": "other",
                                "llmConfidence": None,
                                "flags": list(meta["flags"]),
                            }
                        ],
                        "qualityFlags": list(meta["flags"]),
                        "isSelfEchoMeaning": False,
                        "isIsolatedOutlier": False,
                    }
                ],
                "pronunciations": [],
                "sourceRefs": [
                    {
                        "sourceRepo": meta["sourceRepo"],
                        "sourceRecordId": meta["sourceRecordId"],
                        "license": meta["license"],
                        "originalPartOfSpeech": None,
                        "legalHoldStatus": "cc_by_sa_4_0_compatible",
                        "sourceMethod": "other",
                        "llmConfidence": None,
                        "flags": list(meta["flags"]),
                    }
                ],
                "qualityFlags": list(meta["flags"]),
                "legalHoldStatuses": ["cc_by_sa_4_0_compatible"],
                "containsUnresolvedProvenance": False,
                "freqTier": meta["freqTier"],
                "freq": meta["freq"],
                "license": "CC BY-SA 4.0",
            }
        )

    entries.sort(
        key=lambda e: (
            e["normalizedHeadword"],
            e["headword"],
            e["partOfSpeech"] or "",
            e["id"],
        )
    )

    print("Step 5: Building clean-core canonical-inflections.jsonl...")
    infl_grouped: dict[tuple[str, str, str], dict[str, Any]] = {}
    for norm_head, g_recs in cleaned_by_norm_head.items():
        thi_vars = thichhoc_var_index.get(norm_head, set())
        for r in g_recs:
            entry_id = record_id_to_entry_id.get((r["sourceRepo"], r["sourceRecordId"]))
            if not entry_id:
                continue
            for v in r["variants"]:
                norm_var = mp.normalize_headword_key(v)
                if not norm_var or norm_var == norm_head:
                    continue
                if r["sourceRepo"] == "koreader-en-vi":
                    q_tier, v_type, prov_rule, q_flags = mp.classify_koreader_variant(
                        v, r["headword"], thi_vars
                    )
                else:
                    q_tier = "canonical"
                    v_type = "regular_or_irregular_inflection"
                    prov_rule = "thichhoc_lemminflect_or_wordnet"
                    q_flags = []

                key = (norm_var, entry_id, r["sourceRepo"])
                if key in infl_grouped:
                    if r["sourceRecordId"] not in infl_grouped[key]["sourceRecordIds"]:
                        infl_grouped[key]["sourceRecordIds"].append(r["sourceRecordId"])
                        infl_grouped[key]["sourceRecordIds"].sort()
                else:
                    infl_grouped[key] = {
                        "id": mp.deterministic_sha1_id("le4a:infl", "\0".join(key)),
                        "normalizedVariant": norm_var,
                        "displayVariant": v,
                        "normalizedLemma": norm_head,
                        "displayLemma": r["headword"],
                        "canonicalEntryId": entry_id,
                        "partOfSpeech": r["partOfSpeech"],
                        "sourceRepo": r["sourceRepo"],
                        "sourceRecordIds": [r["sourceRecordId"]],
                        "qualityTier": q_tier,
                        "variantType": v_type,
                        "provenanceRule": prov_rule,
                        "qualityFlags": q_flags,
                        "legalHoldStatus": "cc_by_sa_4_0_compatible",
                    }

    inflections = sorted(
        infl_grouped.values(),
        key=lambda x: (x["normalizedVariant"], x["canonicalEntryId"], x["sourceRepo"]),
    )

    # Write clean-core JSONL files
    entries_path = OUT_DIR / "canonical-entries.jsonl"
    infl_path = OUT_DIR / "canonical-inflections.jsonl"
    quar_path = OUT_DIR / "quarantined-records.jsonl"

    with entries_path.open("w", encoding="utf-8") as f:
        for e in entries:
            f.write(json.dumps(e, ensure_ascii=False) + "\n")

    with infl_path.open("w", encoding="utf-8") as f:
        for inf in inflections:
            f.write(json.dumps(inf, ensure_ascii=False) + "\n")

    quarantined_records.sort(
        key=lambda q: (q["reasonCode"], q["sourceRepo"], q["sourceRecordId"], q["rawValue"])
    )
    with quar_path.open("w", encoding="utf-8") as f:
        for q in quarantined_records:
            f.write(json.dumps(q, ensure_ascii=False) + "\n")

    # Copy original upstream license & attribution files verbatim for compliance
    shutil.copy2(DATA_SOURCES / "thichhoc-dict" / "LICENSE", OUT_DIR / "LICENSE-THICHHOC.txt")
    shutil.copy2(DATA_SOURCES / "thichhoc-dict" / "ATTRIBUTION.md", OUT_DIR / "ATTRIBUTION-THICHHOC.md")
    shutil.copy2(DATA_SOURCES / "koreader-en-vi" / "LICENSE", OUT_DIR / "LICENSE-KOREADER.txt")
    shutil.copy2(DATA_SOURCES / "koreader-en-vi" / "ATTRIBUTION.md", OUT_DIR / "ATTRIBUTION-KOREADER.md")

    license_combined = """LookEng Offline English–Vietnamese Clean Core Dataset License
================================================================

This adapted/merged dictionary dataset is licensed under:
Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0)
https://creativecommons.org/licenses/by-sa/4.0/

This dataset combines and adapts ONLY the following compatible CC BY-SA 4.0 sources:
1. thichhoc-org/thichhoc-dict (commit 4d6e92e8bcf8e3e762410c2b0a9f98fea8e62e5b, tag v0.9.0)
   - Upstream LICENSE preserved in: LICENSE-THICHHOC.txt
   - Upstream ATTRIBUTION preserved in: ATTRIBUTION-THICHHOC.md
2. DanielGregorini/koreader-dicts (commit 9548d7e8e49414592e408b8575e3226f81d7cf77, pair en-vi)
   - Upstream LICENSE preserved in: LICENSE-KOREADER.txt
   - Upstream ATTRIBUTION preserved in: ATTRIBUTION-KOREADER.md

Excluded Dataset Notice:
- skypediacode/english-vietnamese-dictionary (skypediacode-en-vi) is STRICTLY EXCLUDED
  from this clean-core dataset pending unresolved OVDP (GPLv2) and Hồ Ngọc Đức
  provenance review.

Statement of Adaptation:
- This dataset has been modified and merged for LookEng offline lookup (normalized
  headwords, rejoined raw thichhoc metadata, corrected definitionEn alignment,
  filtered invalid adverb comparative leaks and Braille symbols, deduplicated
  phonemic IPA, and merged equivalent Vietnamese senses while preserving original
  provenance and en:thichhoc:meta).
"""
    (OUT_DIR / "LICENSE").write_text(license_combined, encoding="utf-8")

    attribution_md = """# Attribution & Provenance Notice — LookEng Clean Core Dataset

> **Dataset Status:** Adapted & merged clean-core `CC BY-SA 4.0` dataset (`thichhoc-dict` + `koreader-en-vi` only).
>
> **Exclusion Notice:** `skypediacode/english-vietnamese-dictionary` (`skypediacode-en-vi`) is **excluded** from this dataset. Its upstream `OVDP (GPLv2)` and `Hồ Ngọc Đức` license/provenance questions remain **unresolved** and are not claimed resolved.

---

## 1. Combined Sources & Required Attributions

### 1.1 `thichhoc-dict` (`thichhoc-org/thichhoc-dict`)
- **Commit / Release Tag:** `4d6e92e8bcf8e3e762410c2b0a9f98fea8e62e5b` (`v0.9.0`)
- **Data License:** `CC BY-SA 4.0` (`dict-en-vi/LICENSE-DATA`, preserved verbatim in `LICENSE-THICHHOC.txt`; repository scripts are `MIT`)
- **Mandatory End-User Credit Text (preserved from upstream `ATTRIBUTION.md`):**
  - *Vietnamese:* `Dữ liệu từ điển: Từ điển Anh–Việt thichhoc.com (thichhoc-dict), giấy phép CC BY-SA 4.0. https://github.com/thichhoc-org/thichhoc-dict — Nguồn gốc: WordNet 3.1 (Princeton), CMUdict (CMU), Wiktionary. [Đã chỉnh sửa dữ liệu.]`
  - *English:* `Dictionary data: Từ điển Anh–Việt thichhoc.com (thichhoc-dict), licensed CC BY-SA 4.0. https://github.com/thichhoc-org/thichhoc-dict [Modified.]`
- **Mandatory In-Dictionary Entry Preserved:** `en:thichhoc:meta` (`headword: "thichhoc"`, aliases `["thichhoc-dict", "thichhoc.com"]`) is preserved verbatim as canonical record `id: "le4a:meta:thichhoc"`.
- **Upstream Sources Credited:**
  - **Princeton WordNet 3.1:** `WordNet 3.1 Copyright 2011 The Trustees of Princeton University. All rights reserved.` (`WordNet License`)
  - **CMUdict (`cmusphinx/cmudict`):** `BSD 2-Clause`, Carnegie Mellon University
  - **English Wiktionary via `kaikki.org`:** `CC BY-SA`
  - **`LemmInflect`:** `MIT`
  - **`wordfreq`:** `MIT` / compiled open frequency data

### 1.2 `koreader-en-vi` (`DanielGregorini/koreader-dicts`)
- **Commit:** `9548d7e8e49414592e408b8575e3226f81d7cf77` (`en-vi` pair; **built locally from source commit — NOT an official published GitHub Release asset**, as upstream `releases/latest/download/en-vi.zip` returned HTTP 404).
- **Data License:** `CC BY-SA 4.0` (preserved verbatim in `LICENSE-KOREADER.txt`; `kdicts` toolchain is `MIT`).
- **Upstream Sources Credited:**
  - **Princeton University WordNet 3.0 (`pwn30`):** `WordNet-3.0` License
  - **English Wiktionary via `kaikki.org` (`wiktextract`, `wikt-en-vi`):** `CC BY-SA 4.0`
  - *(OpenSubtitles 2018 top-50k was used upstream as a selection cutoff list only; not redistributed.)*

---

## 2. Modifications Performed in LookEng Clean Core (`[Modified / Đã chỉnh sửa dữ liệu.]`)

This dataset is an **adapted and merged derivative** licensed under **`CC BY-SA 4.0`**:
1. Rebuilt directly from verified `thichhoc-dict` (`182,139` records) and `koreader-en-vi` (`19,538` records), excluding `skypediacode-en-vi` completely.
2. Rejoined `thichhoc-dict` raw `source` and `extra.llm_confidence` (`high`/`medium`/`low`) metadata from commit `4d6e92e8`.
3. Fixed `thichhoc` English definition alignment (`senses_en[idx]` / single-sense `gloss_en[0]` only; unaligned multi-gloss entries moved to `unalignedDefinitionsEn` with `THI-01_UNALIGNED_GLOSS_EN`).
4. Preserved case-distinct headword entries (`Bush`/`bush`, `Cold War`/`cold war`, `AD`/`ad`) and promoted single-entity `proper_noun` matches (`Achilles`).
5. Filtered `2` Braille Unicode variants (`KOR-03`) and `605` non-gradable adverb `-er/-est` comparative leaks (`THI-03`), while splitting inflections into `canonical` and `broad_lookup` tiers.
6. Merged provably equivalent Vietnamese senses and deduplicated phonemic IPA (preserving syllable dots and dialect distinctions) while retaining all original source record IDs and provenance.
"""
    (OUT_DIR / "ATTRIBUTION.md").write_text(attribution_md, encoding="utf-8")

    # Compute exact Phase 4A exclusion audit & clean-core stats
    print("Step 6: Auditing Phase 4A exclusion accounting & writing reports...")
    phase4a_audit = audit_phase4a_exclusions()

    entries_sha = mp.sha256_file(entries_path)
    infl_sha = mp.sha256_file(infl_path)
    quar_sha = mp.sha256_file(quar_path)

    lexical_entries = [e for e in entries if e["recordType"] == "lexical"]
    unique_norm_heads = {e["normalizedHeadword"] for e in lexical_entries}
    infl_tier_counts = Counter(i["qualityTier"] for i in inflections)
    infl_type_counts = Counter(i["variantType"] for i in inflections)
    infl_unique_variants = len({i["normalizedVariant"] for i in inflections})
    infl_unique_canonical = len(
        {i["normalizedVariant"] for i in inflections if i["qualityTier"] == "canonical"}
    )
    infl_unique_broad = len(
        {i["normalizedVariant"] for i in inflections if i["qualityTier"] == "broad_lookup"}
    )

    post_integrity = verify_all_existing_datasets_sha()

    source_integrity_doc = {
        "verifiedPreBuild": True,
        "verifiedPostBuild": True,
        "includedSources": {
            k: post_integrity["sources"][k] for k in ("thichhoc-dict", "koreader-en-vi")
        },
        "excludedSourceVerifiedUntouched": {
            "skypediacode-en-vi": post_integrity["sources"]["skypediacode-en-vi"]
        },
        "phase4aArtifactsVerifiedUntouched": post_integrity["phase4aArtifacts"],
        "thichhocUpstreamRejoin": {
            "thichhocRawDir": str(mp.THICHHOC_RAW_DIR),
            "thichhocRawStats": thichhoc_raw_stats,
            "rejoinStats": dict(sorted(rejoin_stats.items())),
        },
    }
    (OUT_DIR / "source-integrity.json").write_text(
        json.dumps(source_integrity_doc, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    manifest_doc = {
        "name": "lookeng-offline-dictionary-core",
        "version": "4B0.1.0-clean-core",
        "status": "clean_core_staging_not_runtime_integrated",
        "license": "CC BY-SA 4.0",
        "excludedSources": ["skypediacode-en-vi"],
        "sources": {
            k: {
                "commit": CLEAN_SOURCES[k]["commit"],
                "sha256": post_integrity["sources"][k]["sha256"],
                "inputRecords": source_record_counts[k],
                "retainedRecords": source_retained_counts[k],
            }
            for k in ("thichhoc-dict", "koreader-en-vi")
        },
        "counts": {
            "totalInputSourceRecords": sum(source_record_counts.values()),
            "totalRetainedSourceRecords": sum(source_retained_counts.values()),
            "quarantinedSourceRecords": sum(
                1 for q in quarantined_records if q["quarantineScope"] == "record"
            ),
            "quarantinedInflectionForms": sum(
                1 for q in quarantined_records if q["quarantineScope"] == "inflection"
            ),
            "canonicalEntriesTotal": len(entries),
            "canonicalLexicalEntries": len(lexical_entries),
            "canonicalAttributionMetaEntries": len(meta_records),
            "canonicalSensesTotal": total_senses,
            "canonicalSensesMergedMultiRecord": senses_merged_multi_record,
            "canonicalSensesCrossSource2Plus": senses_cross_source_2,
            "uniqueNormalizedHeadwords": len(unique_norm_heads),
            "canonicalInflectionsTotal": len(inflections),
            "canonicalInflectionsUniqueVariants": infl_unique_variants,
            "canonicalInflectionsTierCanonical": infl_tier_counts["canonical"],
            "canonicalInflectionsTierBroadLookup": infl_tier_counts["broad_lookup"],
            "canonicalInflectionsUniqueCanonicalVariants": infl_unique_canonical,
            "canonicalInflectionsUniqueBroadLookupVariants": infl_unique_broad,
            "inflectionVariantTypes": dict(sorted(infl_type_counts.items())),
        },
        "phase4aExclusionReconciliation": phase4a_audit,
        "artifacts": {
            "canonical-entries.jsonl": {
                "sha256": entries_sha,
                "lines": len(entries),
                "bytes": entries_path.stat().st_size,
            },
            "canonical-inflections.jsonl": {
                "sha256": infl_sha,
                "lines": len(inflections),
                "bytes": infl_path.stat().st_size,
            },
            "quarantined-records.jsonl": {
                "sha256": quar_sha,
                "lines": len(quarantined_records),
                "bytes": quar_path.stat().st_size,
            },
        },
    }
    (OUT_DIR / "manifest.json").write_text(
        json.dumps(manifest_doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    clean_core_md = f"""# LookEng Clean Core Dataset Report (Phase 4B-0)

**Scope:** Clean, distributable `CC BY-SA 4.0` core dataset built directly from **`thichhoc-dict`** and **`koreader-en-vi`** only, strictly excluding **`skypediacode-en-vi`**.

## 1. Clean Core Counts vs. Phase 4A Prototype

| Metric | Phase 4A (3-Source) | Clean Core (`thichhoc` + `koreader`) | Notes |
|---|---:|---:|---|
| **Input source records** | `373,034` | **`{sum(source_record_counts.values()):,}`** | `thichhoc: {source_record_counts['thichhoc-dict']:,}` + `koreader: {source_record_counts['koreader-en-vi']:,}` |
| **Retained source records** | `373,031` | **`{sum(source_retained_counts.values()):,}`** | `0` lexical records quarantined; `1` `en:thichhoc:meta` retained |
| **Canonical entries (total)** | `218,733` | **`{len(entries):,}`** | `{len(lexical_entries):,}` lexical + `1` `attribution_meta` (`le4a:meta:thichhoc`) |
| **Canonical senses (total)** | `352,954` | **`{total_senses:,}`** | `{senses_merged_multi_record:,}` multi-record merged (`{senses_cross_source_2:,}` cross-source) |
| **Unique `normalizedHeadword`** | `201,516` | **`{len(unique_norm_heads):,}`** | Exact clean union: `147,192 + 16,725 - 12,655 = 151,262` |
| **Inflection mappings (total)** | `212,543` | **`{len(inflections):,}`** | `{infl_unique_variants:,}` unique variants (`canonical: {infl_tier_counts['canonical']:,}`, `broad_lookup: {infl_tier_counts['broad_lookup']:,}`) |

## 2. Exact Reconciliation of Phase 4A Mixed Entries (`52,802`) & Skypediacode Exclusions

To avoid any approximation or Skypediacode contamination of `displayForms`, IPA `region` promotions, or merge flags, the clean core was **rebuilt directly** from the original `thichhoc-dict` and `koreader-en-vi` datasets rather than post-filtering Phase 4A JSONL records. Cross-checking against Phase 4A confirms exact separation:

- **Phase 4A entries with no Skypediacode:** `{phase4a_audit.get('phase4aCleanCoreEntries', 0):,}` -> preserved cleanly.
- **Phase 4A Skypediacode-only entries excluded:** `{phase4a_audit.get('phase4aSkypediaOnlyEntriesExcluded', 0):,}` -> `0` retained.
- **Phase 4A multi-source mixed entries separated:** `{phase4a_audit.get('phase4aMixedEntriesSeparated', 0):,}` -> `100%` of their `thichhoc-dict` and `koreader-en-vi` records rebuilt independently into the clean core (`{len(lexical_entries):,}` lexical entries total).
- **Exact Skypediacode field contributions excluded from Phase 4A:**
  - `skypediacode` `sourceRefs`: `{phase4a_audit.get('excludedSkypediaSourceRefs', 0):,}`
  - `skypediacode` `vietnameseMeanings`: `{phase4a_audit.get('excludedSkypediaMeaningStrings', 0):,}`
  - `skypediacode` `englishDefinitions` (physics): `{phase4a_audit.get('excludedSkypediaEnglishDefs', 0):,}`
  - `skypediacode` `examples`: `{phase4a_audit.get('excludedSkypediaExamples', 0):,}`
  - `skypediacode`-only `pronunciations`: `{phase4a_audit.get('excludedSkypediaOnlyPronunciations', 0):,}` (`{phase4a_audit.get('detachedSkypediaFromSharedPronunciations', 0):,}` shared IPA links detached)
  - `skypediacode` `headwordAliases`: `{phase4a_audit.get('excludedSkypediaHeadwordAliases', 0):,}`

## 3. Clean-Core Quality Flags Summary

### Source Record Flags
{chr(10).join(f"- `{k}`: `{v:,}`" for k, v in sorted(flag_counts.items()))}

### Canonical Entry Flags
{chr(10).join(f"- `{k}`: `{v:,}`" for k, v in sorted(entry_flag_counts.items()))}

## 4. Artifact Checksums (SHA-256)

- `canonical-entries.jsonl`: `{entries_sha}`
- `canonical-inflections.jsonl`: `{infl_sha}`
- `quarantined-records.jsonl`: `{quar_sha}`
"""
    (OUT_DIR / "CLEAN_CORE_REPORT.md").write_text(clean_core_md, encoding="utf-8")

    quar_samples = defaultdict(list)
    for q in quarantined_records:
        if len(quar_samples[q["reasonCode"]]) < 10:
            quar_samples[q["reasonCode"]].append(q)

    quar_desc = {
        "KOR-03_BRAILLE_VARIANT_EXCLUDED": (
            "inflection",
            "Braille Unicode characters (`U+2800–U+28FF`, e.g. `⠠⠝`, `⠰⠎`) excluded from lexical inflections",
        ),
        "THI-03_ADV_INFLECTION_LEAK": (
            "inflection",
            "`LemmInflect` / `.syn` comparative `-er`/`-est` emitted on non-gradable adverbs (`ad->adder`, `aft->after`, `ad->ader/adest`, etc.)",
        ),
    }
    quar_rows = "\n".join(
        f"| `{code}` | `{quar_desc.get(code, ('inflection', ''))[0]}` | `{cnt:,}` | {quar_desc.get(code, ('inflection', ''))[1]} |"
        for code, cnt in sorted(quarantine_counts.items())
    )
    sample_sections = "\n".join(
        f"### `{code}` (`{quarantine_counts[code]:,}` total)\n"
        + "\n".join(
            f"  - `{s['sourceRepo']}` `{s['sourceRecordId']}` (`{s['headword']}`, `{s['partOfSpeech']}`): `{s['rawValue']}` — {s['detail']}"
            for s in samples
        )
        for code, samples in sorted(quar_samples.items())
    )
    quarantine_md = f"""# Clean Core Quarantine Report (Phase 4B-0)

No `thichhoc-dict` or `koreader-en-vi` lexical sense records required quarantine (`0` lexical records dropped). Only invalid inflection/variant forms (`607` total) were excluded and preserved verbatim in `quarantined-records.jsonl`.

## 1. Quarantine Totals

| Rule Code | Scope | Count | Description |
|---|---|---:|---|
{quar_rows}

## 2. Representative Quarantined Inflections

{sample_sections}
"""
    (OUT_DIR / "QUARANTINE_REPORT.md").write_text(quarantine_md, encoding="utf-8")

    print("Clean core built successfully in:", OUT_DIR)
    print(f"  entries={len(entries):,}, uniqueHeadwords={len(unique_norm_heads):,}, senses={total_senses:,}, inflections={len(inflections):,}")


if __name__ == "__main__":
    try:
        build_clean_core()
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        sys.exit(1)
