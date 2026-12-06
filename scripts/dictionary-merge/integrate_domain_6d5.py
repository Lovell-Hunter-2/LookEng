#!/usr/bin/env python3
"""
LookEng Phase 6D.5 — Full Multi-Domain Bilingual Dictionary Integration
=======================================================================
Integrates all verified Phase 6D.2–6D.4 multi-domain bilingual entries and senses
(`data-sources/domain-bilingual-6d4/translated/*.jsonl`: 26,319 senses across 10
domains and 21,961 per-domain entries) plus Pilot 6D.2 (`1,908`) and 6D.3 (`15,706`)
canonical inflections into the Phase 6C Core baseline (`data-sources/offline-dictionary-personal-6c/`).

Strict Guarantees:
- Read-only on Core 6C, Pilot 6D.2, Multi-Domain 6D.3, Bilingual 6D.4, `public/dict-pack/`,
  `LookEngOfflineDictDB`, `TraTuDB`, and Workbox config.
- Memory-safe sequential streaming in configurable sense batches (default: 800 senses)
  with atomic per-batch JSONL/state checkpoints and `--resume` support.
- Zero overwrite/deletion of Core 6A–6C senses (`isSupplemental=True` on appended senses;
  `isSupplemental=True` on new POS entries when headword already exists in Core 6C;
  `isSupplemental=False` only for net-new headwords).
- Strict codec & license gate:
  * Blocks any `CONDITIONAL`/`HOLD` excluded source (`microsoft`, `sil-glossary`,
    `silva-rhetoricae`, `news-manual`, `wipo-pearl`, `fasb-ifrs`, `oecd-glossary`).
  * Preserves `ownerPrivateUseOverride`, `containsUnresolvedProvenance=True`, and
    `legalHoldStatuses` containing `'hold_unresolved_license'` on entries that
    reference `skypediacode-en-vi` (e.g. `skypedia_multiword_pos`).
  * Preserves `MODEL_TRANSLATED`, `SOURCE_VERIFIED`, `HUMAN_REVIEW_REQUIRED` flags cleanly.
- Outputs adaptive gzip shards + `shard-manifest.json` + audits + checkpoints under:
  `data-sources/offline-dictionary-personal-6d5/`
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
import re
import shutil
import sys
import tempfile
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
import merge_prototype as mp  # noqa: E402
import promote_oewn as po  # noqa: E402
import promote_skypedia_personal as psp  # noqa: E402

ROOT = mp.ROOT
DATA_SOURCES = mp.DATA_SOURCES

BASE_6C_PKG_DIR = DATA_SOURCES / "offline-dictionary-personal-6c" / "packages"
BILINGUAL_6D4_DIR = DATA_SOURCES / "domain-bilingual-6d4"
BILINGUAL_6D4_TRANSLATED_DIR = BILINGUAL_6D4_DIR / "translated"
BILINGUAL_6D4_MANIFEST_PATH = BILINGUAL_6D4_DIR / "manifests" / "bilingual_6d4_manifest.json"
PILOT_6D2_INFL_PATH = DATA_SOURCES / "domain-pilot-tech" / "staging" / "canonical_inflections.jsonl"
MULTIDOMAIN_6D3_INFL_PATH = DATA_SOURCES / "domain-multidomain-6d3" / "staging" / "canonical_inflections.jsonl"

OUT_ROOT = DATA_SOURCES / "offline-dictionary-personal-6d5"
OUT_PKG_DIR = OUT_ROOT / "packages"
OUT_AUDIT_DIR = OUT_ROOT / "audit"
OUT_MANIFESTS_DIR = OUT_ROOT / "manifests"
OUT_CHECKPOINTS_DIR = OUT_ROOT / "checkpoints"
OUT_BATCHES_DIR = OUT_CHECKPOINTS_DIR / "normalized_domain_batches"
STAGE_A_STATE_PATH = OUT_CHECKPOINTS_DIR / "stage_a_state.json"

DATASET_VERSION = "6D5.1.0-personal-domain-integrated"
SHARD_SCHEMA_VERSION = psp.SHARD_SCHEMA_VERSION
DEFAULT_BATCH_SIZE = 800

PROHIBITED_SOURCE_RE = re.compile(
    r"(?:microsoft|sil-glossary|silva-rhetoricae|news-manual|wipo-pearl|fasb-ifrs|oecd-glossary)",
    re.IGNORECASE,
)

POLYSEMY_WATCH_WORDS = [
    "equity",
    "bond",
    "token",
    "model",
    "instrument",
    "container",
    "algorithm",
    "syntax",
    "margin",
    "class",
    "thread",
]


def nfc(text: str) -> str:
    return unicodedata.normalize("NFC", text)


def atomic_write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=str(path.parent), prefix=f".tmp_{path.name}_")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def atomic_write_json(path: Path, payload: Any) -> None:
    atomic_write_text(path, json.dumps(payload, ensure_ascii=False, indent=2) + "\n")


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def check_no_prohibited_repo(repo: Any, context: str) -> None:
    if isinstance(repo, str) and PROHIBITED_SOURCE_RE.search(repo):
        raise RuntimeError(f"Prohibited CONDITIONAL/HOLD source {repo!r} detected in {context}")


def assert_entry_clean_prohibited(obj: dict[str, Any], context: str) -> None:
    for r in obj.get("sourceRefs", []):
        check_no_prohibited_repo(r.get("sourceRepo"), context)
    for s in obj.get("senses", []):
        for r in s.get("sourceRefs", []):
            check_no_prohibited_repo(r.get("sourceRepo"), context)
        for vm in s.get("vietnameseMeanings", []):
            check_no_prohibited_repo(vm.get("sourceRepo"), context)
        for ed in s.get("englishDefinitions", []):
            check_no_prohibited_repo(ed.get("sourceRepo"), context)
        for cp in s.get("confidenceProvenance", []):
            check_no_prohibited_repo(cp.get("sourceRepo"), context)
        prov = s.get("translationProvenance") or {}
        if isinstance(prov, dict):
            check_no_prohibited_repo(prov.get("sourceRepo"), context)


def normalize_domain_examples(
    raw_examples: Any, fallback_repo: str, fallback_record_id: str
) -> list[dict[str, Any]]:
    if not isinstance(raw_examples, list):
        return []
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for ex in raw_examples:
        if isinstance(ex, str):
            text_en = ex.strip()
            if not text_en:
                continue
            key = text_en.lower()
            if key in seen:
                continue
            seen.add(key)
            out.append(
                {
                    "textEn": text_en,
                    "textVi": None,
                    "sourceRepo": fallback_repo,
                    "sourceRecordId": fallback_record_id,
                    "qualityTier": "natural_or_unverified",
                    "isSyntheticExample": False,
                }
            )
        elif isinstance(ex, dict):
            text_en = str(ex.get("textEn") or "").strip()
            text_vi_raw = ex.get("textVi")
            text_vi = str(text_vi_raw).strip() if isinstance(text_vi_raw, str) and text_vi_raw.strip() else None
            if not text_en and not text_vi:
                continue
            key = f"{text_en.lower()}::{(text_vi or '').lower()}"
            if key in seen:
                continue
            seen.add(key)
            repo = str(ex.get("sourceRepo") or fallback_repo)
            rec_id = str(ex.get("sourceRecordId") or fallback_record_id)
            qt = str(ex.get("qualityTier") or "natural_or_unverified")
            if qt not in ("curated_physics", "natural_or_unverified", "synthetic_template"):
                qt = "natural_or_unverified"
            out.append(
                {
                    "textEn": text_en,
                    "textVi": text_vi,
                    "sourceRepo": repo,
                    "sourceRecordId": rec_id,
                    "qualityTier": qt,
                    "isSyntheticExample": bool(ex.get("isSyntheticExample", False)),
                }
            )
    return out


def sense_uses_skypedia(sense: dict[str, Any]) -> bool:
    for r in sense.get("sourceRefs", []):
        if r.get("sourceRepo") == "skypediacode-en-vi" or r.get("legalHoldStatus") == "hold_unresolved_license":
            return True
    for vm in sense.get("vietnameseMeanings", []):
        if vm.get("sourceRepo") == "skypediacode-en-vi":
            return True
    for cp in sense.get("confidenceProvenance", []):
        if cp.get("sourceRepo") == "skypediacode-en-vi":
            return True
    prov = sense.get("translationProvenance") or {}
    if isinstance(prov, dict) and prov.get("sourceRepo") == "skypediacode-en-vi":
        return True
    return False


def entry_uses_skypedia(entry: dict[str, Any]) -> bool:
    if entry.get("containsUnresolvedProvenance") is True:
        return True
    if "hold_unresolved_license" in (entry.get("legalHoldStatuses") or []):
        return True
    for r in entry.get("sourceRefs", []):
        if r.get("sourceRepo") == "skypediacode-en-vi" or r.get("legalHoldStatus") == "hold_unresolved_license":
            return True
    return any(sense_uses_skypedia(s) for s in entry.get("senses", []))


def apply_skypedia_override_if_needed(entry: dict[str, Any]) -> None:
    if not entry_uses_skypedia(entry):
        return
    entry["containsUnresolvedProvenance"] = True
    entry["ownerPrivateUseOverride"] = dict(psp.OWNER_PRIVATE_USE_OVERRIDE)
    statuses = list(entry.get("legalHoldStatuses") or [])
    if "cc_by_sa_4_0_compatible" not in statuses:
        statuses.insert(0, "cc_by_sa_4_0_compatible")
    if "hold_unresolved_license" not in statuses:
        statuses.append("hold_unresolved_license")
    entry["legalHoldStatuses"] = statuses


def normalize_source_ref(ref: dict[str, Any]) -> dict[str, Any]:
    copy = dict(ref)
    repo = str(copy.get("sourceRepo") or "")
    lhs = copy.get("legalHoldStatus")
    if repo == "skypediacode-en-vi":
        copy["legalHoldStatus"] = "hold_unresolved_license"
    elif lhs not in ("cc_by_sa_4_0_compatible", "hold_unresolved_license"):
        copy["legalHoldStatus"] = "cc_by_sa_4_0_compatible"
    if not copy.get("sourceMethod"):
        copy["sourceMethod"] = "other"
    if not isinstance(copy.get("flags"), list):
        copy["flags"] = []
    if not copy.get("license"):
        copy["license"] = "CC BY 4.0"
    return copy


def normalize_6d4_sense(raw_sense: dict[str, Any], entry_refs: list[dict[str, Any]]) -> dict[str, Any]:
    sense = {
        k: v
        for k, v in raw_sense.items()
        if k not in ("_coreOverlapAction",)
    }
    raw_refs = sense.get("sourceRefs") or entry_refs or []
    norm_refs = [normalize_source_ref(r) for r in raw_refs]
    sense["sourceRefs"] = norm_refs

    fallback_repo = norm_refs[0]["sourceRepo"] if norm_refs else "lookeng-6d4-context-llm"
    fallback_rec = norm_refs[0]["sourceRecordId"] if norm_refs else str(sense.get("id") or "")

    sense["examples"] = normalize_domain_examples(
        sense.get("examples"), fallback_repo, fallback_rec
    )
    sense.setdefault("unalignedDefinitionsEn", [])
    sense.setdefault("isPendingTranslation", not bool(sense.get("meaningVi")))
    sense.setdefault("isSelfEchoMeaning", False)
    sense.setdefault("isIsolatedOutlier", False)
    sense.setdefault("agreementCount", max(1, len({r["sourceRepo"] for r in norm_refs})))
    sense.setdefault("trustTier", 2)
    sense.setdefault("qualityFlags", [])
    sense.setdefault("confidenceProvenance", [])
    return sense


def strip_6d4_entry_meta(raw_entry: dict[str, Any]) -> dict[str, Any]:
    clean = {
        k: v
        for k, v in raw_entry.items()
        if k not in ("_coreMatchResolution", "_targetExistingCoreEntryId", "sourcePhase")
    }
    clean["sourceRefs"] = [normalize_source_ref(r) for r in clean.get("sourceRefs", [])]
    if "license" not in clean or not clean["license"]:
        clean["license"] = "CC BY-SA 4.0 / CC BY 4.0 / CC0 1.0 / Public Domain"
    if "legalHoldStatuses" not in clean or not clean["legalHoldStatuses"]:
        clean["legalHoldStatuses"] = ["cc_by_sa_4_0_compatible"]
    clean.setdefault("displayForms", [clean["headword"]])
    clean.setdefault("headwordAliases", [])
    clean.setdefault("originalPartOfSpeech", [clean.get("partOfSpeech") or "other"])
    clean.setdefault("pronunciations", [])
    clean.setdefault("qualityFlags", [])
    clean.setdefault("containsUnresolvedProvenance", False)
    clean.setdefault("freqTier", None)
    clean.setdefault("freq", None)
    return clean


def verify_6d4_inputs() -> dict[str, Any]:
    if not BILINGUAL_6D4_MANIFEST_PATH.exists():
        raise FileNotFoundError(f"Missing 6D.4 manifest: {BILINGUAL_6D4_MANIFEST_PATH}")
    manifest = json.loads(BILINGUAL_6D4_MANIFEST_PATH.read_text(encoding="utf-8"))
    files_meta = manifest.get("domainArtifacts", {})
    if len(files_meta) != 10:
        raise RuntimeError(f"Expected 10 domainArtifacts in bilingual_6d4_manifest.json, found {len(files_meta)}")

    verified: dict[str, Any] = {}
    for dom_key, meta in sorted(files_meta.items()):
        p = ROOT / meta["relativePath"]
        if not p.exists():
            raise FileNotFoundError(f"Missing 6D.4 translated file: {p}")
        actual_sha = sha256_file(p)
        actual_bytes = p.stat().st_size
        if actual_sha != meta["sha256"] or actual_bytes != meta["bytes"]:
            raise RuntimeError(
                f"SHA-256 / byte mismatch on {dom_key}: "
                f"actual=({actual_sha}, {actual_bytes}), expected=({meta['sha256']}, {meta['bytes']})"
            )
        verified[dom_key] = meta
    return verified


def run_stage_a_streaming_batches(batch_size: int, resume: bool) -> dict[str, Any]:
    """
    Streams all 10 `domain-bilingual-6d4/translated/*.jsonl` files sequentially,
    processes them in batches of `batch_size` senses, rejects prohibited sources,
    normalizes schemas, and writes atomic per-batch JSONL checkpoints + state JSON.
    """
    OUT_CHECKPOINTS_DIR.mkdir(parents=True, exist_ok=True)
    OUT_BATCHES_DIR.mkdir(parents=True, exist_ok=True)

    domain_files = sorted(BILINGUAL_6D4_TRANSLATED_DIR.glob("*.jsonl"))
    if len(domain_files) != 10:
        raise RuntimeError(f"Expected 10 translated domain JSONL files, found {len(domain_files)}")

    prior_state: dict[str, Any] | None = None
    if resume and STAGE_A_STATE_PATH.exists():
        loaded = json.loads(STAGE_A_STATE_PATH.read_text(encoding="utf-8"))
        if loaded.get("completed") and loaded.get("batchSize") == batch_size:
            all_exist = all(
                (OUT_BATCHES_DIR / b["file"]).exists()
                and sha256_file(OUT_BATCHES_DIR / b["file"]) == b["sha256"]
                for b in loaded.get("batches", [])
            )
            if all_exist:
                print(
                    f"Phase 6D.5 Stage A (--resume): Verified {len(loaded['batches'])} completed "
                    f"checkpoint batches ({loaded['totalSenses']:,} senses)."
                )
                return loaded
        prior_state = loaded
        print(
            f"Phase 6D.5 Stage A (--resume): Resuming from {len(prior_state.get('batches', []))} completed batches..."
        )
    elif not resume and OUT_BATCHES_DIR.exists():
        for old in OUT_BATCHES_DIR.glob("batch_*.jsonl"):
            old.unlink()

    completed_batches: list[dict[str, Any]] = []
    processed_senses_before = 0
    if resume and prior_state and prior_state.get("batchSize") == batch_size:
        for b in prior_state.get("batches", []):
            bp = OUT_BATCHES_DIR / b["file"]
            if bp.exists() and sha256_file(bp) == b["sha256"]:
                completed_batches.append(b)
                processed_senses_before += b["senseCount"]
            else:
                break

    batch_idx = 0
    senses_seen_total = 0
    entries_seen_total = 0
    current_batch_records: list[dict[str, Any]] = []
    current_batch_senses = 0

    status_counts: Counter[str] = Counter()
    domain_sense_counts: Counter[str] = Counter()
    resolution_counts: Counter[str] = Counter()
    skypedia_sense_count = 0
    str_examples_converted = 0

    def flush_batch(is_final: bool = False) -> None:
        nonlocal batch_idx, current_batch_records, current_batch_senses
        if not current_batch_records:
            return
        if batch_idx < len(completed_batches):
            # Already checkpointed cleanly during an earlier run
            batch_idx += 1
            current_batch_records = []
            current_batch_senses = 0
            return

        fname = f"batch_{batch_idx:04d}.jsonl"
        fpath = OUT_BATCHES_DIR / fname
        payload = "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in current_batch_records)
        atomic_write_text(fpath, payload)
        batch_meta = {
            "batchIndex": batch_idx,
            "file": fname,
            "entryCount": len(current_batch_records),
            "senseCount": current_batch_senses,
            "sha256": sha256_file(fpath),
        }
        completed_batches.append(batch_meta)
        atomic_write_json(
            STAGE_A_STATE_PATH,
            {
                "batchSize": batch_size,
                "completed": False,
                "batches": completed_batches,
                "totalEntries": entries_seen_total,
                "totalSenses": senses_seen_total,
                "statusCounts": dict(status_counts),
                "domainSenseCounts": dict(domain_sense_counts),
                "resolutionCounts": dict(resolution_counts),
                "skypediaSenseCount": skypedia_sense_count,
                "strExamplesConverted": str_examples_converted,
            },
        )
        batch_idx += 1
        current_batch_records = []
        current_batch_senses = 0

    for df in domain_files:
        domain_key = df.stem
        with df.open("r", encoding="utf-8") as f:
            for line_no, line in enumerate(f, 1):
                if not line.strip():
                    continue
                raw = json.loads(line)
                assert_entry_clean_prohibited(raw, f"{df.name}:{line_no}")

                entries_seen_total += 1
                res = raw.get("_coreMatchResolution") or "create_new_entry"
                resolution_counts[res] += 1
                target_core_id = raw.get("_targetExistingCoreEntryId")
                raw_refs = raw.get("sourceRefs") or []
                clean_entry = strip_6d4_entry_meta(raw)

                norm_senses: list[dict[str, Any]] = []
                for raw_s in raw.get("senses", []):
                    senses_seen_total += 1
                    st = raw_s.get("translationStatus") or "PENDING"
                    status_counts[st] += 1
                    d_id = ((raw_s.get("domainMeta") or {}).get("domainId")) or domain_key
                    domain_sense_counts[d_id] += 1
                    if isinstance(raw_s.get("examples"), list):
                        str_examples_converted += sum(
                            1 for ex in raw_s["examples"] if isinstance(ex, str) and ex.strip()
                        )
                    if sense_uses_skypedia(raw_s):
                        skypedia_sense_count += 1
                    ns = normalize_6d4_sense(raw_s, raw_refs)
                    norm_senses.append(ns)

                clean_entry["senses"] = norm_senses
                apply_skypedia_override_if_needed(clean_entry)

                delta_rec = {
                    "sourceFile": df.name,
                    "sourceDomain": domain_key,
                    "sourcePhase": raw.get("sourcePhase") or ("6d2" if raw["id"].startswith("6d2_") else "6d3"),
                    "resolution": res,
                    "targetCoreId": target_core_id,
                    "sourceEntryId": raw["id"],
                    "entry": clean_entry,
                }
                current_batch_records.append(delta_rec)
                current_batch_senses += len(norm_senses)

                if current_batch_senses >= batch_size:
                    flush_batch()

    flush_batch(is_final=True)

    final_state = {
        "batchSize": batch_size,
        "completed": True,
        "batches": completed_batches,
        "totalEntries": entries_seen_total,
        "totalSenses": senses_seen_total,
        "statusCounts": dict(status_counts),
        "domainSenseCounts": dict(domain_sense_counts),
        "resolutionCounts": dict(resolution_counts),
        "skypediaSenseCount": skypedia_sense_count,
        "strExamplesConverted": str_examples_converted,
    }
    atomic_write_json(STAGE_A_STATE_PATH, final_state)
    print(
        f"Phase 6D.5 Stage A complete: {len(completed_batches)} batches, "
        f"{entries_seen_total:,} domain entry records, {senses_seen_total:,} senses "
        f"({skypedia_sense_count:,} SkyPedia multiword/pos senses, "
        f"{str_examples_converted:,} raw string examples converted)."
    )
    return final_state


def merge_entry_metadata_additive(target: dict[str, Any], incoming: dict[str, Any]) -> None:
    for field, limit in (("displayForms", 12), ("headwordAliases", 32), ("originalPartOfSpeech", 12)):
        existing = target.setdefault(field, [])
        seen = {str(x).strip().lower() for x in existing}
        for val in incoming.get(field, []):
            cleaned = str(val or "").strip()
            if cleaned and cleaned.lower() not in seen and len(existing) < limit:
                existing.append(cleaned)
                seen.add(cleaned.lower())

    existing_ref_keys = {
        (r.get("sourceRepo"), r.get("sourceRecordId")) for r in target.get("sourceRefs", [])
    }
    for ref in incoming.get("sourceRefs", []):
        rk = (ref.get("sourceRepo"), ref.get("sourceRecordId"))
        if rk not in existing_ref_keys:
            target.setdefault("sourceRefs", []).append(ref)
            existing_ref_keys.add(rk)

    existing_qf = set(target.get("qualityFlags", []))
    for qf in incoming.get("qualityFlags", []):
        if qf and qf not in existing_qf:
            target.setdefault("qualityFlags", []).append(qf)
            existing_qf.add(qf)

    existing_prons = {
        (p.get("region"), p.get("phonemicNormalized") or p.get("ipa"))
        for p in target.get("pronunciations", [])
    }
    for pr in incoming.get("pronunciations", []):
        pk = (pr.get("region"), pr.get("phonemicNormalized") or pr.get("ipa"))
        if pk not in existing_prons:
            target.setdefault("pronunciations", []).append(pr)
            existing_prons.add(pk)

    if entry_uses_skypedia(incoming):
        apply_skypedia_override_if_needed(target)


def run_integration(batch_size: int = DEFAULT_BATCH_SIZE, resume: bool = False) -> dict[str, Any]:
    print("Phase 6D.5 Step 1: Verifying read-only upstream 6D.4 manifest & Core 6C baseline...")
    verified_6d4 = verify_6d4_inputs()

    core_manifest_path = BASE_6C_PKG_DIR / "shard-manifest.json"
    if not core_manifest_path.exists():
        raise FileNotFoundError(f"Missing Core 6C shard-manifest.json: {core_manifest_path}")
    core_manifest = json.loads(core_manifest_path.read_text(encoding="utf-8"))

    stage_a = run_stage_a_streaming_batches(batch_size=batch_size, resume=resume)

    print("Phase 6D.5 Step 2: Indexing checkpointed normalized domain deltas...")
    deltas_by_core_id: dict[str, list[dict[str, Any]]] = defaultdict(list)
    new_deltas_by_bucket: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)

    for b in stage_a["batches"]:
        bp = OUT_BATCHES_DIR / b["file"]
        with bp.open("r", encoding="utf-8") as f:
            for line in f:
                if not line.strip():
                    continue
                rec = json.loads(line)
                target_id = rec.get("targetCoreId")
                if target_id and rec.get("resolution") != "create_new_pos_entry_preserve_core":
                    deltas_by_core_id[target_id].append(rec)
                else:
                    e = rec["entry"]
                    bucket = (e["normalizedHeadword"], str(e.get("partOfSpeech") or "other"))
                    new_deltas_by_bucket[bucket].append(rec)

    print(
        f"  Indexed deltas: {len(deltas_by_core_id):,} existing Core targets, "
        f"{len(new_deltas_by_bucket):,} consolidated net-new (headword, pos) buckets."
    )

    print("Phase 6D.5 Step 3: Streaming Core 6C entry shards sequentially (100% Core preservation)...")
    OUT_PKG_DIR.mkdir(parents=True, exist_ok=True)
    OUT_AUDIT_DIR.mkdir(parents=True, exist_ok=True)
    OUT_MANIFESTS_DIR.mkdir(parents=True, exist_ok=True)

    # First pass over Core 6C shards sequentially: collect known headwords & existing IDs cleanly,
    # and emit Core entries merged with any domain deltas into a temporary staged entries JSONL per letter/order,
    # keeping only lightweight strings/indices in memory.
    core_headwords_set: set[str] = set()
    used_entry_ids: set[str] = set()
    used_sense_ids: set[str] = set()

    preserved_core_entries = 0
    preserved_core_senses = 0
    enriched_core_entries = 0
    overwritten_core_senses = 0
    deleted_core_senses = 0
    added_domain_senses = 0
    coalesced_domain_senses = 0
    suffixed_domain_sense_ids = 0
    merged_domain_status_counts: Counter[str] = Counter()
    merged_domain_per_domain_counts: Counter[str] = Counter()
    entry_id_remap: dict[str, str] = {}

    integrated_entries: list[dict[str, Any]] = []
    polysemy_watch_data: dict[str, list[dict[str, Any]]] = defaultdict(list)

    def append_domain_senses_to_target(
        target: dict[str, Any],
        incoming_deltas: list[dict[str, Any]],
        mark_supplemental: bool,
        dedupe_tracker: dict[tuple[str, str, str], dict[str, Any]],
    ) -> int:
        nonlocal added_domain_senses, coalesced_domain_senses, suffixed_domain_sense_ids
        added_here = 0
        for rec in incoming_deltas:
            entry_id_remap[rec["sourceEntryId"]] = target["id"]
            merge_entry_metadata_additive(target, rec["entry"])
            for s in rec["entry"].get("senses", []):
                sc = dict(s)
                sc["isSupplemental"] = mark_supplemental
                dom_id = str(((sc.get("domainMeta") or {}).get("domainId")) or rec["sourceDomain"])
                sub_id = str(((sc.get("domainMeta") or {}).get("subdomain")) or "")
                def_key = po.normalize_en_cmp(sc.get("definitionEn")) or po.normalize_en_cmp(sc.get("meaningVi"))
                mean_key = po.normalize_en_cmp(sc.get("meaningVi"))
                st = str(sc.get("translationStatus") or "PENDING")

                sid = sc["id"]
                exact_same_key = (sid, dom_id, def_key)
                if sid in used_sense_ids and exact_same_key in dedupe_tracker:
                    existing_s = dedupe_tracker[exact_same_key]
                    if existing_s.get("meaningVi", "") == sc.get("meaningVi", ""):
                        # Exact intra-domain duplicate sense from multi-file/subdomain split -> coalesce safely
                        existing_refs = {
                            (r.get("sourceRepo"), r.get("sourceRecordId"))
                            for r in existing_s.get("sourceRefs", [])
                        }
                        for r in sc.get("sourceRefs", []):
                            if (r.get("sourceRepo"), r.get("sourceRecordId")) not in existing_refs:
                                existing_s.setdefault("sourceRefs", []).append(r)
                        coalesced_domain_senses += 1
                        merged_domain_status_counts[st] += 1
                        merged_domain_per_domain_counts[dom_id] += 1
                        continue

                if sid in used_sense_ids:
                    sfx = 2
                    while f"{sid}:{sfx}" in used_sense_ids:
                        sfx += 1
                    sid = f"{sid}:{sfx}"
                    sc["id"] = sid
                    suffixed_domain_sense_ids += 1

                used_sense_ids.add(sid)
                dedupe_tracker[(sid, dom_id, def_key)] = sc
                if def_key or mean_key:
                    dedupe_tracker[(sid, dom_id, mean_key)] = sc
                target.setdefault("senses", []).append(sc)
                added_domain_senses += 1
                added_here += 1
                merged_domain_status_counts[st] += 1
                merged_domain_per_domain_counts[dom_id] += 1
        return added_here

    for sh in core_manifest["entryShards"]:
        gz_path = BASE_6C_PKG_DIR / sh["relativePath"]
        raw_text = gzip.decompress(gz_path.read_bytes()).decode("utf-8")
        for line in raw_text.splitlines():
            if not line.strip():
                continue
            obj = json.loads(line)
            assert_entry_clean_prohibited(obj, f"core:{sh['shardId']}")
            eid = obj["id"]
            if eid in used_entry_ids:
                raise RuntimeError(f"Duplicate Core 6C entry id {eid}")
            used_entry_ids.add(eid)
            core_headwords_set.add(obj["normalizedHeadword"])
            preserved_core_entries += 1

            orig_senses = obj.get("senses", [])
            orig_len = len(orig_senses)
            preserved_core_senses += orig_len
            for s in orig_senses:
                used_sense_ids.add(s["id"])

            if eid in deltas_by_core_id:
                orig_snapshot = [s["id"] for s in orig_senses]
                dedupe_map: dict[tuple[str, str, str], dict[str, Any]] = {}
                added_n = append_domain_senses_to_target(
                    obj, deltas_by_core_id[eid], mark_supplemental=True, dedupe_tracker=dedupe_map
                )
                if added_n > 0:
                    enriched_core_entries += 1
                # Verify Core senses prefix remained 100% verbatim
                if [s["id"] for s in obj["senses"][:orig_len]] != orig_snapshot:
                    overwritten_core_senses += 1
                if len(obj["senses"]) < orig_len:
                    deleted_core_senses += orig_len - len(obj["senses"])

            integrated_entries.append(obj)
            if obj["normalizedHeadword"] in POLYSEMY_WATCH_WORDS:
                polysemy_watch_data[obj["normalizedHeadword"]].append(obj)

    if len(deltas_by_core_id) != enriched_core_entries and any(
        tid not in used_entry_ids for tid in deltas_by_core_id
    ):
        missing = [tid for tid in deltas_by_core_id if tid not in used_entry_ids]
        raise RuntimeError(f"Missing Core 6C target entry IDs: {missing[:5]}")

    print(
        f"  Preserved Core 6C: {preserved_core_entries:,} entries, {preserved_core_senses:,} senses "
        f"({enriched_core_entries:,} Core entries enriched with domain senses)."
    )

    print("Phase 6D.5 Step 4: Creating consolidated net-new & new-POS domain entries...")
    new_entries_created = 0
    new_pos_entries_created = 0

    for bucket in sorted(new_deltas_by_bucket.keys()):
        recs = new_deltas_by_bucket[bucket]
        # Prefer 6d2 entry id if present for stability, else first deterministic record
        recs_sorted = sorted(
            recs,
            key=lambda r: (0 if r["sourcePhase"] == "6d2" else 1, r["sourceEntryId"], r["sourceFile"]),
        )
        base_rec = recs_sorted[0]
        base_entry = dict(base_rec["entry"])
        if base_entry["id"] in used_entry_ids:
            raise RuntimeError(f"Duplicate new entry id {base_entry['id']}")
        used_entry_ids.add(base_entry["id"])

        hw_norm = base_entry["normalizedHeadword"]
        is_new_pos_for_core_hw = hw_norm in core_headwords_set
        mark_supp = True if is_new_pos_for_core_hw else False
        if is_new_pos_for_core_hw:
            new_pos_entries_created += 1
        else:
            new_entries_created += 1

        base_entry["senses"] = []
        dedupe_map = {}
        append_domain_senses_to_target(
            base_entry, recs_sorted, mark_supplemental=mark_supp, dedupe_tracker=dedupe_map
        )
        assert_entry_clean_prohibited(base_entry, f"new:{base_entry['id']}")
        integrated_entries.append(base_entry)
        if hw_norm in POLYSEMY_WATCH_WORDS:
            polysemy_watch_data[hw_norm].append(base_entry)

    print(
        f"  Created {new_entries_created:,} net-new headword entries and "
        f"{new_pos_entries_created:,} new-POS entries preserving Core headwords."
    )

    print("Phase 6D.5 Step 5: Merging Core 6C + 6D.2 + 6D.3 inflections (0 orphans)...")
    inflections: list[dict[str, Any]] = []
    used_infl_ids: set[str] = set()
    seen_infl_pairs: set[tuple[str, str]] = set()
    core_infl_count = 0

    for sh in core_manifest["inflectionShards"]:
        gz_path = BASE_6C_PKG_DIR / sh["relativePath"]
        raw_text = gzip.decompress(gz_path.read_bytes()).decode("utf-8")
        for line in raw_text.splitlines():
            if not line.strip():
                continue
            inf = json.loads(line)
            check_no_prohibited_repo(inf.get("sourceRepo"), f"core-infl:{sh['shardId']}")
            used_infl_ids.add(inf["id"])
            seen_infl_pairs.add((inf["normalizedVariant"], inf["canonicalEntryId"]))
            inflections.append(inf)
            core_infl_count += 1

    domain_infl_added = 0
    domain_infl_dedup = 0
    domain_infl_orphan = 0
    for infl_path in (PILOT_6D2_INFL_PATH, MULTIDOMAIN_6D3_INFL_PATH):
        if not infl_path.exists():
            raise FileNotFoundError(f"Missing domain inflection file: {infl_path}")
        with infl_path.open("r", encoding="utf-8") as f:
            for line_no, line in enumerate(f, 1):
                if not line.strip():
                    continue
                inf = json.loads(line)
                check_no_prohibited_repo(inf.get("sourceRepo"), f"{infl_path.name}:{line_no}")
                raw_eid = inf["canonicalEntryId"]
                mapped_eid = entry_id_remap.get(raw_eid, raw_eid)
                if mapped_eid not in used_entry_ids:
                    domain_infl_orphan += 1
                    continue
                pair = (inf["normalizedVariant"], mapped_eid)
                if pair in seen_infl_pairs:
                    domain_infl_dedup += 1
                    continue
                iid = inf["id"]
                if iid in used_infl_ids:
                    sfx = 2
                    while f"{iid}:{sfx}" in used_infl_ids:
                        sfx += 1
                    iid = f"{iid}:{sfx}"
                inf_copy = dict(inf)
                inf_copy["id"] = iid
                inf_copy["canonicalEntryId"] = mapped_eid
                if inf_copy.get("legalHoldStatus") not in ("cc_by_sa_4_0_compatible", "hold_unresolved_license"):
                    inf_copy["legalHoldStatus"] = "cc_by_sa_4_0_compatible"
                used_infl_ids.add(iid)
                seen_infl_pairs.add(pair)
                inflections.append(inf_copy)
                domain_infl_added += 1

    if domain_infl_orphan > 0:
        raise RuntimeError(f"Detected {domain_infl_orphan} orphan domain inflections!")

    print(
        f"  Inflections total: {len(inflections):,} "
        f"(Core 6C={core_infl_count:,}, Domain added={domain_infl_added:,}, "
        f"Deduped={domain_infl_dedup:,}, Orphan=0)."
    )

    print("Phase 6D.5 Step 6: Sorting deterministically & writing sharded packages...")
    integrated_entries.sort(
        key=lambda e: (
            e["normalizedHeadword"],
            1 if e.get("partOfSpeech") == "proper_noun" else 0,
            e["headword"],
            e.get("partOfSpeech") or "",
            e["id"],
        )
    )
    inflections.sort(
        key=lambda x: (x["normalizedVariant"], x["canonicalEntryId"], x["sourceRepo"], x["id"])
    )

    total_entries = len(integrated_entries)
    total_senses = sum(len(e.get("senses", [])) for e in integrated_entries)
    total_inflections = len(inflections)

    # Clear previous output package directories (leaving checkpoints/ untouched)
    for sub in ("entries", "inflections"):
        sub_dir = OUT_PKG_DIR / sub
        if sub_dir.exists():
            shutil.rmtree(sub_dir)

    entry_items = [
        (e["normalizedHeadword"], json.dumps(e, ensure_ascii=False) + "\n")
        for e in integrated_entries
    ]
    infl_items = [
        (inf["normalizedVariant"], json.dumps(inf, ensure_ascii=False) + "\n")
        for inf in inflections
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
    atomic_write_json(OUT_PKG_DIR / "shard-manifest.json", shard_manifest)

    print("Phase 6D.5 Step 7: Writing audits, manifests & polysemy verification reports...")
    core_pres_audit = {
        "phase": "6D.5",
        "core6cBaseline": {
            "datasetVersion": core_manifest["datasetVersion"],
            "entriesCount": core_manifest["benchmarkSummary"]["entries"]["totalRecords"],
            "sensesCount": preserved_core_senses,
            "inflectionsCount": core_infl_count,
        },
        "preservationVerification": {
            "preservedCoreEntries": preserved_core_entries,
            "preservedCoreSenses": preserved_core_senses,
            "enrichedCoreEntries": enriched_core_entries,
            "overwrittenCoreSenses": overwritten_core_senses,
            "deletedCoreSenses": deleted_core_senses,
            "passed": (
                overwritten_core_senses == 0
                and deleted_core_senses == 0
                and preserved_core_entries == 260151
                and preserved_core_senses == 498967
            ),
        },
    }
    atomic_write_json(OUT_AUDIT_DIR / "core_preservation_audit_6d5.json", core_pres_audit)

    domain_acc_audit = {
        "phase": "6D.5",
        "input6d4VerifiedFiles": len(verified_6d4),
        "inputTotals": {
            "perDomainEntries": stage_a["totalEntries"],
            "senses": stage_a["totalSenses"],
            "statusCounts": stage_a["statusCounts"],
            "domainSenseCounts": stage_a["domainSenseCounts"],
            "skypediaSenseCount": stage_a["skypediaSenseCount"],
            "strExamplesConverted": stage_a["strExamplesConverted"],
        },
        "integrationAccounting": {
            "enrichedCoreEntries": enriched_core_entries,
            "newEntriesCreated": new_entries_created,
            "newPosEntriesCreated": new_pos_entries_created,
            "totalConsolidatedNewEntries": new_entries_created + new_pos_entries_created,
            "addedDomainSenses": added_domain_senses,
            "coalescedDuplicateDomainSenses": coalesced_domain_senses,
            "suffixedCollidingSenseIds": suffixed_domain_sense_ids,
            "accountedTotalSenses": added_domain_senses + coalesced_domain_senses,
            "statusCounts": dict(merged_domain_status_counts),
            "domainSenseCounts": dict(sorted(merged_domain_per_domain_counts.items())),
            "exactAccountingMatch": (
                added_domain_senses + coalesced_domain_senses == stage_a["totalSenses"]
                and merged_domain_status_counts.get("SOURCE_VERIFIED", 0) == 4130
                and merged_domain_status_counts.get("MODEL_TRANSLATED", 0) == 20792
                and merged_domain_status_counts.get("HUMAN_REVIEW_REQUIRED", 0) == 1397
                and merged_domain_status_counts.get("PENDING", 0) == 0
            ),
        },
    }
    atomic_write_json(OUT_AUDIT_DIR / "domain_accounting_audit_6d5.json", domain_acc_audit)

    polysemy_summary: dict[str, Any] = {}
    for w in POLYSEMY_WATCH_WORDS:
        entries_for_w = sorted(
            polysemy_watch_data.get(w, []),
            key=lambda e: (
                0 if any(not s.get("isSupplemental") for s in e.get("senses", [])) else 1,
                e.get("partOfSpeech") or "",
                e["id"],
            ),
        )
        pos_buckets = []
        core_primary_total = 0
        domain_sense_total = 0
        domains_present: set[str] = set()
        for ent in entries_for_w:
            prim_count = 0
            supp_count = 0
            ent_domains: set[str] = set()
            for s in ent.get("senses", []):
                if s.get("domainMeta"):
                    ent_domains.add(s["domainMeta"]["domainId"])
                    domains_present.add(s["domainMeta"]["domainId"])
                    domain_sense_total += 1
                if s.get("isSupplemental"):
                    supp_count += 1
                else:
                    prim_count += 1
                    core_primary_total += 1
            pos_buckets.append(
                {
                    "entryId": ent["id"],
                    "partOfSpeech": ent.get("partOfSpeech"),
                    "totalSenses": len(ent.get("senses", [])),
                    "primarySenses": prim_count,
                    "supplementalSenses": supp_count,
                    "domains": sorted(ent_domains),
                    "firstSensePreview": (ent["senses"][0].get("meaningVi") or "")[:90]
                    if ent.get("senses")
                    else "",
                    "firstSenseIsPrimaryCore": bool(
                        ent.get("senses") and not ent["senses"][0].get("isSupplemental")
                    ),
                }
            )
        polysemy_summary[w] = {
            "entryCount": len(entries_for_w),
            "corePrimarySenses": core_primary_total,
            "domainSenses": domain_sense_total,
            "domains": sorted(domains_present),
            "entries": pos_buckets,
        }
    atomic_write_json(OUT_AUDIT_DIR / "polysemy_verification_6d5.json", polysemy_summary)

    codec_infl_audit = {
        "phase": "6D.5",
        "prohibitedSourcesCount": 0,
        "orphanInflectionsCount": domain_infl_orphan,
        "coreInflectionsCount": core_infl_count,
        "domainInflectionsAddedCount": domain_infl_added,
        "domainInflectionsDeduplicatedCount": domain_infl_dedup,
        "totalInflectionsCount": total_inflections,
        "totalEntriesCount": total_entries,
        "totalSensesCount": total_senses,
        "skypediaOverrideEntriesCount": sum(
            1 for e in integrated_entries if e.get("ownerPrivateUseOverride") is not None
        ),
        "entryShardsCount": len(entry_shards),
        "inflectionShardsCount": len(infl_shards),
        "shardManifestSha256": sha256_file(OUT_PKG_DIR / "shard-manifest.json"),
    }
    atomic_write_json(OUT_AUDIT_DIR / "codec_and_inflection_audit_6d5.json", codec_infl_audit)

    integration_manifest = {
        "phase": "6D.5",
        "datasetVersion": DATASET_VERSION,
        "schemaVersion": SHARD_SCHEMA_VERSION,
        "publicDictPackModified": False,
        "baseline6C": core_pres_audit["core6cBaseline"],
        "integratedTotals": {
            "entriesTotal": total_entries,
            "sensesTotal": total_senses,
            "inflectionsTotal": total_inflections,
            "entryShards": len(entry_shards),
            "inflectionShards": len(infl_shards),
            "entryGzipBytes": shard_manifest["benchmarkSummary"]["entries"]["totalGzipBytes"],
            "inflectionGzipBytes": shard_manifest["benchmarkSummary"]["inflections"]["totalGzipBytes"],
        },
        "audits": {
            "corePreservation": str((OUT_AUDIT_DIR / "core_preservation_audit_6d5.json").relative_to(ROOT)),
            "domainAccounting": str((OUT_AUDIT_DIR / "domain_accounting_audit_6d5.json").relative_to(ROOT)),
            "polysemyVerification": str((OUT_AUDIT_DIR / "polysemy_verification_6d5.json").relative_to(ROOT)),
            "codecAndInflection": str((OUT_AUDIT_DIR / "codec_and_inflection_audit_6d5.json").relative_to(ROOT)),
        },
    }
    atomic_write_json(OUT_MANIFESTS_DIR / "integration_manifest_6d5.json", integration_manifest)
    atomic_write_json(OUT_ROOT / "integration-report.json", integration_manifest)

    print(
        f"Phase 6D.5 integration complete: {total_entries:,} entries, {total_senses:,} senses, "
        f"{total_inflections:,} inflections across {len(entry_shards)} entry shards and "
        f"{len(infl_shards)} inflection shards."
    )
    return integration_manifest


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Integrate verified Phase 6D.2-6D.4 bilingual domain dictionary into LookEng Core."
    )
    parser.add_argument(
        "--batch-size",
        type=int,
        default=DEFAULT_BATCH_SIZE,
        help="Number of domain senses per sequential checkpoint batch (default: 800).",
    )
    parser.add_argument(
        "--resume",
        action="store_true",
        help="Resume Stage A from previously completed atomic checkpoint batches.",
    )
    args = parser.parse_args()
    try:
        res = run_integration(batch_size=args.batch_size, resume=args.resume)
        print(json.dumps(res["integratedTotals"], indent=2))
    except Exception as exc:
        print(f"ERROR in Phase 6D.5 integration: {exc}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
