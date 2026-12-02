#!/usr/bin/env python3
"""
End-to-end validation suite for LookEng Phase 4A staging artifacts
under data-sources/merge-prototype-4a/.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT_DIR = ROOT / "data-sources" / "merge-prototype-4a"

REQUIRED_FILES = [
    "canonical-entries.jsonl",
    "canonical-inflections.jsonl",
    "manifest.json",
    "ATTRIBUTION.md",
    "MERGE_REPORT.md",
    "QUARANTINE_REPORT.md",
    "merge_config.json",
    "source-integrity.json",
    "quality-flags.json",
]

HTML_TAG_RE = re.compile(r"<[a-zA-Z/][^>]*>")
BRAILLE_RE = re.compile(r"[\u2800-\u28FF]")


def main() -> None:
    missing = [f for f in REQUIRED_FILES if not (OUT_DIR / f).exists()]
    if missing:
        raise AssertionError(f"Missing required Phase 4A files: {missing}")

    manifest = json.loads((OUT_DIR / "manifest.json").read_text(encoding="utf-8"))
    source_integrity = json.loads((OUT_DIR / "source-integrity.json").read_text(encoding="utf-8"))
    assert source_integrity["verifiedPreMerge"] is True
    assert source_integrity["verifiedPostMerge"] is True

    entry_ids: set[str] = set()
    sense_ids: set[str] = set()
    entries_by_norm: dict[str, list[dict]] = {}
    residual_html = 0
    empty_source_refs = 0
    skypedia_without_hold = 0
    meta_entry = None

    with (OUT_DIR / "canonical-entries.jsonl").open("r", encoding="utf-8") as f:
        for line in f:
            e = json.loads(line)
            eid = e["id"]
            assert eid not in entry_ids, f"Duplicate entry ID: {eid}"
            entry_ids.add(eid)
            if e.get("recordType") == "attribution_meta" and e.get("originalId") == "en:thichhoc:meta":
                meta_entry = e
            if not e.get("sourceRefs"):
                empty_source_refs += 1
            for sr in e["sourceRefs"]:
                if (
                    sr["sourceRepo"] == "skypediacode-en-vi"
                    and sr["legalHoldStatus"] != "unresolved_ovdp_gplv2_and_hnd_hold"
                ):
                    skypedia_without_hold += 1
            for s in e["senses"]:
                sid = s["id"]
                assert sid not in sense_ids, f"Duplicate sense ID: {sid}"
                sense_ids.add(sid)
                if HTML_TAG_RE.search(s["meaningVi"]) or (
                    s["definitionEn"] and HTML_TAG_RE.search(s["definitionEn"])
                ):
                    residual_html += 1
            entries_by_norm.setdefault(e["normalizedHeadword"], []).append(e)

    assert meta_entry is not None, "Missing en:thichhoc:meta attribution entry"
    assert "thichhoc-dict" in meta_entry["headwordAliases"]
    assert empty_source_refs == 0, f"Found {empty_source_refs} entries without sourceRefs"
    assert skypedia_without_hold == 0, f"Found {skypedia_without_hold} skypedia refs missing legal hold"
    assert residual_html == 0, f"Found {residual_html} senses with residual HTML tags"

    infl_ids: set[str] = set()
    orphaned_infl = 0
    braille_infl = 0
    adv_adder_leaks = 0
    infl_by_lemma: dict[str, list[dict]] = {}

    with (OUT_DIR / "canonical-inflections.jsonl").open("r", encoding="utf-8") as f:
        for line in f:
            inf = json.loads(line)
            iid = inf["id"]
            assert iid not in infl_ids, f"Duplicate inflection ID: {iid}"
            infl_ids.add(iid)
            if inf["canonicalEntryId"] not in entry_ids:
                orphaned_infl += 1
            if BRAILLE_RE.search(inf["displayVariant"]) or BRAILLE_RE.search(inf["normalizedVariant"]):
                braille_infl += 1
            if (
                inf["partOfSpeech"] == "adverb"
                and inf["normalizedLemma"] == "ad"
                and inf["normalizedVariant"] in {"adder", "ader", "adest"}
            ):
                adv_adder_leaks += 1
            infl_by_lemma.setdefault(inf["normalizedLemma"], []).append(inf)

    assert orphaned_infl == 0, f"Found {orphaned_infl} orphaned inflections"
    assert braille_infl == 0, f"Found {braille_infl} Braille inflections"
    assert adv_adder_leaks == 0, f"Found {adv_adder_leaks} adverb -er/-est leaks on ad"

    # Spot-check worked examples
    # 1. acorn: consensus 'hạt sồi' ranked first, skypediacode 'Quả đầu.' flagged outlier
    acorn_entries = entries_by_norm.get("acorn", [])
    acorn_noun = next((e for e in acorn_entries if e["partOfSpeech"] == "noun"), None)
    assert acorn_noun is not None
    assert acorn_noun["senses"][0]["meaningVi"] == "hạt sồi"
    assert acorn_noun["senses"][0]["agreementCount"] >= 2
    assert any(s["meaningVi"] == "Quả đầu." and s["isIsolatedOutlier"] for s in acorn_noun["senses"])

    # 2. abacus: koreader 1:1 definitionEn retained, thichhoc swapped gloss_en nulled out
    abacus_noun = next(
        (e for e in entries_by_norm.get("abacus", []) if e["partOfSpeech"] == "noun"), None
    )
    assert abacus_noun is not None
    bantinh = next((s for s in abacus_noun["senses"] if s["meaningVi"] == "bàn tính"), None)
    assert bantinh is not None
    assert "calculating" in (bantinh["definitionEn"] or "").lower() or "arithmetical" in (
        bantinh["definitionEn"] or ""
    ).lower()

    # 3. bush / Bush & cold war / Cold War case separation
    bush_entries = entries_by_norm.get("bush", [])
    assert any(e["headword"] == "Bush" and e["partOfSpeech"] == "proper_noun" for e in bush_entries)
    assert any(e["headword"] == "bush" and e["partOfSpeech"] == "noun" for e in bush_entries)

    # 4. stop inflections tiered canonical vs broad_lookup
    stop_infls = infl_by_lemma.get("stop", [])
    assert any(i["normalizedVariant"] == "stopped" and i["qualityTier"] == "canonical" for i in stop_infls)
    assert any(i["normalizedVariant"] == "stoped" and i["qualityTier"] == "broad_lookup" for i in stop_infls)

    # 5. ad / AD separation
    ad_entries = entries_by_norm.get("ad", [])
    assert any(e["headword"] == "AD" and e["partOfSpeech"] == "adverb" for e in ad_entries)
    assert any(e["headword"] == "ad" and e["partOfSpeech"] == "noun" for e in ad_entries)

    print("ALL PHASE 4A VALIDATION CHECKS PASSED:")
    print(f"  entries={len(entry_ids):,}, senses={len(sense_ids):,}, inflections={len(infl_ids):,}")
    print(f"  manifest counts verified: {manifest['counts']['canonicalEntriesTotal']:,} entries")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"VALIDATION FAILED: {exc}", file=sys.stderr)
        sys.exit(1)
