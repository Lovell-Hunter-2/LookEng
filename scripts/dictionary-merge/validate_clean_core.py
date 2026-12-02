#!/usr/bin/env python3
"""
LookEng Phase 4B-0 — Automated Clean Core & Packaging Verification Script
========================================================================
Validates:
  - Zero Skypediacode contributions, sourceRefs, flags, or legal holds
  - All source references resolve to real IDs in thichhoc-dict / koreader-en-vi
  - Zero duplicate canonical IDs, zero invalid JSONL, zero residual HTML
  - Zero orphaned inflections; every lemma & canonicalEntryId resolves
  - en:thichhoc:meta preserved verbatim
  - Attribution and license files present
  - Shard manifest consistency + gzip decompression + SHA-256 verification
  - Original 3 source datasets and Phase 4A outputs remain 100% unmodified
"""

from __future__ import annotations

import gzip
import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA_SOURCES = ROOT / "data-sources"
CORE_DIR = DATA_SOURCES / "offline-dictionary-core"
PKG_DIR = CORE_DIR / "packages"
PHASE4A_DIR = DATA_SOURCES / "merge-prototype-4a"

REQUIRED_CORE_FILES = [
    "canonical-entries.jsonl",
    "canonical-inflections.jsonl",
    "manifest.json",
    "LICENSE",
    "ATTRIBUTION.md",
    "CLEAN_CORE_REPORT.md",
    "QUARANTINE_REPORT.md",
    "source-integrity.json",
    "OFFLINE_PACKAGING_PROPOSAL.md",
]

HTML_TAG_RE = re.compile(r"<[a-zA-Z/][^>]*>")
BRAILLE_RE = re.compile(r"[\u2800-\u28FF]")


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> None:
    missing = [f for f in REQUIRED_CORE_FILES if not (CORE_DIR / f).exists()]
    assert not missing, f"Missing required clean-core files: {missing}"
    for lic in ("LICENSE-THICHHOC.txt", "ATTRIBUTION-THICHHOC.md", "LICENSE-KOREADER.txt", "ATTRIBUTION-KOREADER.md"):
        assert (CORE_DIR / lic).exists(), f"Missing upstream license/attribution copy: {lic}"

    # 1. Verify original 3 source datasets & Phase 4A artifacts remain untouched
    src_expected = {
        DATA_SOURCES / "skypediacode-en-vi" / "entries.jsonl": "2e55e57c8879465b2d0fa367e451a618a4be10a8aad91c354a5b215e2914852e",
        DATA_SOURCES / "thichhoc-dict" / "entries.jsonl": "3868b9521a5d76a13b557400bcbb88957868db0ae7ac5be286c95ae1e15ee1c0",
        DATA_SOURCES / "koreader-en-vi" / "entries.jsonl": "d61e366793518e917e0b4e99f4fbc98dda8a2c9eba0ec39cd482141c80a76c2f",
    }
    for path, exp in src_expected.items():
        assert sha256_file(path) == exp, f"Source modified unexpectedly: {path}"

    phase4a_manifest = json.loads((PHASE4A_DIR / "manifest.json").read_text(encoding="utf-8"))
    for fname in ("canonical-entries.jsonl", "canonical-inflections.jsonl", "quarantined-records.jsonl"):
        assert (
            sha256_file(PHASE4A_DIR / fname) == phase4a_manifest["artifacts"][fname]["sha256"]
        ), f"Phase 4A file modified unexpectedly: {fname}"

    # 2. Load valid source IDs from thichhoc-dict and koreader-en-vi
    valid_ids: dict[str, set[str]] = {"thichhoc-dict": set(), "koreader-en-vi": set()}
    for repo, path in (
        ("thichhoc-dict", DATA_SOURCES / "thichhoc-dict" / "entries.jsonl"),
        ("koreader-en-vi", DATA_SOURCES / "koreader-en-vi" / "entries.jsonl"),
    ):
        with path.open("r", encoding="utf-8") as f:
            for line in f:
                valid_ids[repo].add(json.loads(line)["id"])

    # 3. Validate canonical-entries.jsonl
    entry_ids: set[str] = set()
    sense_ids: set[str] = set()
    entry_norm_by_id: dict[str, str] = {}
    meta_found = False
    residual_html = 0

    with (CORE_DIR / "canonical-entries.jsonl").open("r", encoding="utf-8") as f:
        for line in f:
            e = json.loads(line)
            eid = e["id"]
            assert eid not in entry_ids, f"Duplicate entry ID: {eid}"
            entry_ids.add(eid)
            entry_norm_by_id[eid] = e["normalizedHeadword"]
            assert not e.get("containsUnresolvedProvenance"), f"Unresolved provenance flag in clean core: {eid}"
            assert e.get("legalHoldStatuses") == ["cc_by_sa_4_0_compatible"], f"Bad legalHoldStatuses on {eid}"
            assert not e.get("headwordAliases") or e.get("recordType") == "attribution_meta", f"Unexpected aliases on {eid}"

            if e.get("recordType") == "attribution_meta" and e.get("originalId") == "en:thichhoc:meta":
                meta_found = True

            for fl in e.get("qualityFlags", []):
                assert not fl.startswith("SKY-"), f"Skypedia flag {fl} leaked into {eid}"

            assert e["sourceRefs"], f"Empty sourceRefs on {eid}"
            for sr in e["sourceRefs"]:
                repo = sr["sourceRepo"]
                assert repo in valid_ids, f"Forbidden sourceRepo {repo} in {eid}"
                assert sr["sourceRecordId"] in valid_ids[repo], f"Unresolved sourceRecordId {sr['sourceRecordId']}"

            for p in e["pronunciations"]:
                assert all(r in valid_ids for r in p["sourceRepos"]), f"Forbidden pron repo in {eid}"

            for s in e["senses"]:
                sid = s["id"]
                assert sid not in sense_ids, f"Duplicate sense ID: {sid}"
                sense_ids.add(sid)
                assert not s["examples"], f"Unexpected example in clean core on {eid}"
                if HTML_TAG_RE.search(s["meaningVi"]) or (
                    s["definitionEn"] and HTML_TAG_RE.search(s["definitionEn"])
                ):
                    residual_html += 1
                for vm in s["vietnameseMeanings"]:
                    assert vm["sourceRepo"] in valid_ids
                for ed in s["englishDefinitions"]:
                    assert ed["sourceRepo"] in valid_ids

    assert meta_found, "en:thichhoc:meta missing from clean core"
    assert residual_html == 0, f"Found {residual_html} senses with residual HTML"

    # 4. Validate canonical-inflections.jsonl
    infl_ids: set[str] = set()
    with (CORE_DIR / "canonical-inflections.jsonl").open("r", encoding="utf-8") as f:
        for line in f:
            inf = json.loads(line)
            iid = inf["id"]
            assert iid not in infl_ids, f"Duplicate inflection ID: {iid}"
            infl_ids.add(iid)
            assert inf["sourceRepo"] in valid_ids
            assert inf["canonicalEntryId"] in entry_ids, f"Orphaned inflection {iid}"
            assert inf["normalizedLemma"] == entry_norm_by_id[inf["canonicalEntryId"]]
            assert not BRAILLE_RE.search(inf["displayVariant"])
            for srid in inf["sourceRecordIds"]:
                assert srid in valid_ids[inf["sourceRepo"]]

    # 5. Validate shard-manifest.json & every .jsonl.gz shard
    shard_manifest = json.loads((PKG_DIR / "shard-manifest.json").read_text(encoding="utf-8"))
    total_sharded_entries = 0
    total_sharded_infls = 0

    for sh in shard_manifest["entryShards"]:
        p = PKG_DIR / sh["relativePath"]
        assert p.exists(), f"Missing entry shard: {p}"
        gz_data = p.read_bytes()
        assert hashlib.sha256(gz_data).hexdigest() == sh["gzipSha256"]
        raw_data = gzip.decompress(gz_data)
        assert hashlib.sha256(raw_data).hexdigest() == sh["uncompressedSha256"]
        lines = [l for l in raw_data.decode("utf-8").splitlines() if l.strip()]
        assert len(lines) == sh["recordCount"]
        total_sharded_entries += len(lines)

    for sh in shard_manifest["inflectionShards"]:
        p = PKG_DIR / sh["relativePath"]
        assert p.exists(), f"Missing inflection shard: {p}"
        gz_data = p.read_bytes()
        assert hashlib.sha256(gz_data).hexdigest() == sh["gzipSha256"]
        raw_data = gzip.decompress(gz_data)
        assert hashlib.sha256(raw_data).hexdigest() == sh["uncompressedSha256"]
        lines = [l for l in raw_data.decode("utf-8").splitlines() if l.strip()]
        assert len(lines) == sh["recordCount"]
        total_sharded_infls += len(lines)

    assert total_sharded_entries == len(entry_ids), f"Entry shard total {total_sharded_entries} != {len(entry_ids)}"
    assert total_sharded_infls == len(infl_ids), f"Inflection shard total {total_sharded_infls} != {len(infl_ids)}"

    manifest = json.loads((CORE_DIR / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["counts"]["canonicalEntriesTotal"] == len(entry_ids)
    assert manifest["counts"]["canonicalInflectionsTotal"] == len(infl_ids)
    assert manifest["counts"]["uniqueNormalizedHeadwords"] == 151262

    print("ALL PHASE 4B-0 CLEAN CORE & PACKAGING CHECKS PASSED:")
    print(f"  entries={len(entry_ids):,}, uniqueHeadwords=151,262, senses={len(sense_ids):,}, inflections={len(infl_ids):,}")
    print(f"  entryShards={len(shard_manifest['entryShards'])}, inflectionShards={len(shard_manifest['inflectionShards'])}")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"VALIDATION FAILED: {exc}", file=sys.stderr)
        sys.exit(1)
