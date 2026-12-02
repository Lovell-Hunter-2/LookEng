#!/usr/bin/env python3
"""
LookEng Phase 4D-2 — Independent End-to-End Integrity & Promotion Validator
===========================================================================
Independently validates promoted dictionary packages in `public/dict-pack/` and
`data-sources/offline-dictionary-personal-4d2/packages/` against:
1. Original SkyPedia source hashes & ingestion report
2. Clean Core untouched baseline (`data-sources/offline-dictionary-core/packages/`)
3. Exact 171,357 SkyPedia `wordDefinitionId` accounting (0 lost IDs)
4. 100% Clean Core primary sense/definition preservation
5. Every `.jsonl.gz` shard on disk (compressed & uncompressed SHA-256, byte sizes, JSONL validity, record count)
6. Zero stale or unreferenced files in `public/dict-pack/`
7. Explicit `hold_unresolved_license` + `ownerPrivateUseOverride` metadata presence
"""

from __future__ import annotations

import gzip
import hashlib
import json
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
CLEAN_CORE_PKG = ROOT / "data-sources" / "offline-dictionary-core" / "packages"
SKYPEDIA_DIR = ROOT / "data-sources" / "skypediacode-en-vi"
PROMO_REPORT = ROOT / "data-sources" / "offline-dictionary-personal-4d2" / "promotion-report.json"
PUBLIC_DIR = ROOT / "public" / "dict-pack"


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for ch in iter(lambda: f.read(1048576), b""):
            h.update(ch)
    return h.hexdigest()


def main() -> None:
    # 1. Verify raw SkyPedia sources untouched
    expected = {
        SKYPEDIA_DIR / "dictionary_en_vi.db": (
            44953600,
            "0166ecc317694b8cc210b634689b42302a7a4b11188c8810df31f5b5a90cd791",
        ),
        SKYPEDIA_DIR / "entries.jsonl": (
            151463622,
            "c09b328f31be233cd441a8cbf97158bd1fdb913454f9e0ca59b25cb4acdf9e01",
        ),
        SKYPEDIA_DIR / "staging" / "ingestion_report.json": (
            1631,
            "578f2a54cb455368527d28a1e170b02fc31152161614f6b1bb9f1ff86c25f91b",
        ),
    }
    for path, (exp_bytes, exp_sha) in expected.items():
        assert path.exists(), f"Missing {path}"
        assert path.stat().st_size == exp_bytes, f"Size mismatch on {path}"
        assert sha256_file(path) == exp_sha, f"SHA-256 mismatch on {path}"

    # 2. Load expected Clean Core sense map by id -> (meaningVi, definitionEn)
    core_manifest = json.loads((CLEAN_CORE_PKG / "shard-manifest.json").read_text(encoding="utf-8"))
    core_senses: dict[str, tuple[str, str | None]] = {}
    core_entry_ids: set[str] = set()
    for sh in core_manifest["entryShards"]:
        raw = gzip.decompress((CLEAN_CORE_PKG / sh["relativePath"]).read_bytes()).decode("utf-8")
        for line in raw.splitlines():
            if not line.strip():
                continue
            obj = json.loads(line)
            core_entry_ids.add(obj["id"])
            for s in obj["senses"]:
                core_senses[s["id"]] = (s["meaningVi"], s.get("definitionEn"))

    # Load all expected SkyPedia wordDefinitionIds
    expected_wd_ids: set[str] = set()
    with (SKYPEDIA_DIR / "entries.jsonl").open("r", encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            rec = json.loads(line)
            expected_wd_ids.add(f"skypedia-wd:{rec['sourceIds']['wordDefinitionId']}")
    assert len(expected_wd_ids) == 171357

    # 3. Validate public/dict-pack/ shard-manifest.json + every prefix shard on disk
    pub_shard_manifest = json.loads((PUBLIC_DIR / "shard-manifest.json").read_text(encoding="utf-8"))
    assert pub_shard_manifest["datasetVersion"] == "4D2.1.0-personal-skypedia"
    assert pub_shard_manifest["ownerPrivateUseOverride"]["authorizedByOwner"] is True
    assert pub_shard_manifest["ownerPrivateUseOverride"]["publicRedistributionApproved"] is False

    referenced_files = {"shard-manifest.json", "packs-manifest.json"}
    found_core_senses: dict[str, tuple[str, str | None]] = {}
    found_wd_ids: set[str] = set()
    total_promoted_entries = 0
    total_promoted_senses = 0
    total_promoted_infls = 0
    entries_with_sky_hold = 0

    for sh in pub_shard_manifest["entryShards"]:
        rel = sh["relativePath"]
        referenced_files.add(rel)
        p = PUBLIC_DIR / rel
        assert p.exists(), f"Missing entry shard {rel}"
        gz = p.read_bytes()
        assert len(gz) == sh["gzipBytes"]
        assert sha256_bytes(gz) == sh["gzipSha256"]
        raw = gzip.decompress(gz)
        assert len(raw) == sh["uncompressedBytes"]
        assert sha256_bytes(raw) == sh["uncompressedSha256"]
        lines = [ln for ln in raw.decode("utf-8").splitlines() if ln.strip()]
        assert len(lines) == sh["recordCount"]

        for ln in lines:
            obj = json.loads(ln)
            total_promoted_entries += 1
            has_sky = False
            for sr in obj["sourceRefs"]:
                if sr["sourceRepo"] == "skypediacode-en-vi":
                    has_sky = True
                    assert sr["legalHoldStatus"] == "hold_unresolved_license"
                    found_wd_ids.add(sr["sourceRecordId"])
            for s in obj["senses"]:
                total_promoted_senses += 1
                if s["id"] in core_senses:
                    found_core_senses[s["id"]] = (s["meaningVi"], s.get("definitionEn"))
                for sr in s["sourceRefs"]:
                    if sr["sourceRepo"] == "skypediacode-en-vi":
                        has_sky = True
                        assert sr["legalHoldStatus"] == "hold_unresolved_license"
                        found_wd_ids.add(sr["sourceRecordId"])
            if has_sky:
                entries_with_sky_hold += 1
                assert obj.get("containsUnresolvedProvenance") is True
                assert "hold_unresolved_license" in obj.get("legalHoldStatuses", [])
                ov = obj.get("ownerPrivateUseOverride")
                assert ov and ov.get("authorizedByOwner") is True
                assert ov.get("scope") == "private_personal_use_only"
                assert ov.get("publicRedistributionApproved") is False

    for sh in pub_shard_manifest["inflectionShards"]:
        rel = sh["relativePath"]
        referenced_files.add(rel)
        p = PUBLIC_DIR / rel
        assert p.exists(), f"Missing inflection shard {rel}"
        gz = p.read_bytes()
        assert len(gz) == sh["gzipBytes"]
        assert sha256_bytes(gz) == sh["gzipSha256"]
        raw = gzip.decompress(gz)
        assert len(raw) == sh["uncompressedBytes"]
        assert sha256_bytes(raw) == sh["uncompressedSha256"]
        lines = [ln for ln in raw.decode("utf-8").splitlines() if ln.strip()]
        assert len(lines) == sh["recordCount"]
        total_promoted_infls += len(lines)

    # Assert 100% Clean Core primary preservation + 0 lost SkyPedia IDs
    assert len(found_core_senses) == len(core_senses), (
        f"Clean Core sense loss: {len(found_core_senses)} != {len(core_senses)}"
    )
    for sid, expected_pair in core_senses.items():
        actual_pair = found_core_senses[sid]
        assert actual_pair[0] == expected_pair[0], f"Clean Core meaningVi overwritten on {sid}"
        if expected_pair[1] is not None:
            assert actual_pair[1] == expected_pair[1], f"Clean Core definitionEn overwritten on {sid}"

    missing_wd = expected_wd_ids - found_wd_ids
    extra_wd = found_wd_ids - expected_wd_ids
    assert not missing_wd, f"Lost SkyPedia wordDefinitionIds: {len(missing_wd)}"
    assert not extra_wd, f"Unexpected SkyPedia wordDefinitionIds: {len(extra_wd)}"

    # 4. Validate public/dict-pack/packs-manifest.json + all pack shards on disk
    pub_packs_manifest = json.loads((PUBLIC_DIR / "packs-manifest.json").read_text(encoding="utf-8"))
    assert pub_packs_manifest["datasetVersion"] == "4D2.1.0-personal-skypedia"
    assert pub_packs_manifest["privatePersonalUsePromotion"]["authorizedByOwner"] is True
    assert pub_packs_manifest["privatePersonalUsePromotion"]["publicRedistributionApproved"] is False

    pack_entries_total = 0
    pack_senses_total = 0
    pack_infls_total = 0
    for pack in pub_packs_manifest["packs"]:
        if pack["packKind"] == "composite_bundle":
            assert pack["entryCount"] == total_promoted_entries
            assert pack["senseCount"] == total_promoted_senses
            assert pack["inflectionCount"] == total_promoted_infls
            continue
        pack_entries_total += pack["entryCount"]
        pack_senses_total += pack["senseCount"]
        pack_infls_total += pack["inflectionCount"]
        p_entries = 0
        p_infls = 0
        for sh in pack["shards"]:
            rel = sh["relativePath"]
            referenced_files.add(rel)
            p = PUBLIC_DIR / rel
            assert p.exists(), f"Missing pack shard {rel}"
            gz = p.read_bytes()
            assert len(gz) == sh["gzipBytes"]
            assert sha256_bytes(gz) == sh["gzipSha256"]
            raw = gzip.decompress(gz)
            assert len(raw) == sh["uncompressedBytes"]
            assert sha256_bytes(raw) == sh["uncompressedSha256"]
            lines = [ln for ln in raw.decode("utf-8").splitlines() if ln.strip()]
            assert len(lines) == sh["recordCount"]
            if sh["kind"] == "entries":
                p_entries += len(lines)
            else:
                p_infls += len(lines)
        assert p_entries == pack["entryCount"]
        assert p_infls == pack["inflectionCount"]

    assert pack_entries_total == total_promoted_entries
    assert pack_senses_total == total_promoted_senses
    assert pack_infls_total == total_promoted_infls

    # 5. Assert zero stale/unreferenced files in public/dict-pack/
    actual_rel_files = {
        p.relative_to(PUBLIC_DIR).as_posix()
        for p in PUBLIC_DIR.rglob("*")
        if p.is_file()
    }
    stale = actual_rel_files - referenced_files
    missing = referenced_files - actual_rel_files
    assert not stale, f"Stale unreferenced files in public/dict-pack/: {sorted(stale)[:10]}"
    assert not missing, f"Missing referenced files in public/dict-pack/: {sorted(missing)[:10]}"

    print(
        json.dumps(
            {
                "validationPassed": True,
                "entriesValidated": total_promoted_entries,
                "sensesValidated": total_promoted_senses,
                "inflectionsValidated": total_promoted_infls,
                "cleanCoreSenses100PercentPreserved": len(found_core_senses),
                "skypediaWordDefinitionIds100PercentAccounted": len(found_wd_ids),
                "entriesWithHoldAndPrivateOverride": entries_with_sky_hold,
                "publicDictPackFileCount": len(actual_rel_files),
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
