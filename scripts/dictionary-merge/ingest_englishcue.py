#!/usr/bin/env python3
"""
LookEng Phase 6A — EnglishCue Multi-Dataset Ingestion, Normalization, Audit & Staging
=====================================================================================
Reads the 6 untouched EnglishCue raw JSON snapshots in `data-sources/englishcue/raw/`,
verifies integrity against `data-sources/englishcue/manifest.json`, normalizes every
record into `data-sources/englishcue/normalized/`, runs a comprehensive quality &
overlap audit against 4D2 + curated LookEng data, and outputs:
  1. `data-sources/englishcue/audit/englishcue_quality_audit.json` & `AUDIT_REPORT.md`
  2. `data-sources/englishcue/staging/canonical_entries.jsonl` & `canonical_inflections.jsonl`
  3. Compact runtime supplemental JSONs in `src/data/englishcue/`
"""

from __future__ import annotations

import gzip
import hashlib
import json
import re
import sys
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts" / "dictionary-merge"))
import merge_prototype as mp  # noqa: E402

ENGLISHCUE_DIR = ROOT / "data-sources" / "englishcue"
RAW_DIR = ENGLISHCUE_DIR / "raw"
NORM_DIR = ENGLISHCUE_DIR / "normalized"
AUDIT_DIR = ENGLISHCUE_DIR / "audit"
STAGING_DIR = ENGLISHCUE_DIR / "staging"
MANIFEST_PATH = ENGLISHCUE_DIR / "manifest.json"
RUNTIME_OUT_DIR = ROOT / "src" / "data" / "englishcue"

PROD_4D2_PKG_DIR = ROOT / "data-sources" / "offline-dictionary-personal-4d2" / "packages"
CURATED_PHRASES_DIR = ROOT / "src" / "data" / "phrases"
CURATED_IDIOMS_PATH = ROOT / "src" / "data" / "idioms.json"
CURATED_PHRASAL_PATH = ROOT / "src" / "data" / "phrasalVerbs.json"
CURATED_IRREGULAR_PATH = ROOT / "src" / "data" / "irregularVerbs.json"

VALID_CEFR_LEVELS = {"A1", "A2", "B1", "B2", "C1", "C2"}
ENGLISHCUE_SOURCE_URL = "https://englishcue.app/datasets"
ENGLISHCUE_LICENSE = "CC BY 4.0"

TOPIC_PHRASE_POS = {"phrasal verb", "idiom", "phrase", "expression"}


def nfc(s: str) -> str:
    return unicodedata.normalize("NFC", s)


def clean_text(raw: Any) -> str:
    if not isinstance(raw, str):
        return ""
    text = (
        nfc(raw)
        .replace("’", "'")
        .replace("‘", "'")
        .replace("“", '"')
        .replace("”", '"')
    )
    return re.sub(r"\s+", " ", text).strip()


def normalize_query(raw: str) -> str:
    return clean_text(raw).lower()


def normalize_cmp(raw: str) -> str:
    t = normalize_query(raw)
    t = re.sub(r"[.;,!]+$", "", t).strip()
    return t


def split_semi_list(raw: str) -> list[str]:
    if not raw:
        return []
    parts = [clean_text(p) for p in re.split(r"[;|]", raw)]
    seen: set[str] = set()
    out: list[str] = []
    for p in parts:
        k = p.lower()
        if p and k not in seen:
            seen.add(k)
            out.append(p)
    return out


def split_verb_variants(raw: str) -> list[str]:
    if not raw:
        return []
    parts = [clean_text(p) for p in re.split(r"[/,;]", raw)]
    seen: set[str] = set()
    out: list[str] = []
    for p in parts:
        k = p.lower()
        if p and p != "-" and k not in seen:
            seen.add(k)
            out.append(p)
    return out


def map_englishcue_pos_to_canonical(raw_pos: str) -> str:
    key = clean_text(raw_pos).lower()
    if not key:
        return "other"
    if "/" in key:
        first = key.split("/", 1)[0].strip()
        key = first
    mapping = {
        "noun": "noun",
        "verb": "verb",
        "phrasal verb": "verb",
        "adjective": "adjective",
        "adverb": "adverb",
        "pronoun": "pronoun",
        "preposition": "preposition",
        "conjunction": "conjunction",
        "interjection": "interjection",
        "determiner": "determiner",
        "number": "numeral",
        "numeral": "numeral",
        "idiom": "idiom",
        "phrase": "phrase",
        "expression": "phrase",
        "collocation": "phrase",
        "contraction": "other",
    }
    return mapping.get(key, "other")


def has_unbalanced_or_malformed(text: str) -> list[str]:
    issues: list[str] = []
    if not text:
        issues.append("empty_text")
        return issues
    if mp.has_unbalanced_brackets(text):
        issues.append("unbalanced_brackets")
    if text.count('"') % 2 != 0:
        issues.append("unbalanced_quotes")
    if re.search(r"^\s*[,;:\-\.]", text):
        issues.append("leading_punctuation")
    return issues


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def verify_raw_manifest() -> dict[str, list[dict[str, Any]]]:
    if not MANIFEST_PATH.exists():
        raise FileNotFoundError(f"Missing EnglishCue manifest: {MANIFEST_PATH}")
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    datasets: dict[str, list[dict[str, Any]]] = {}
    for spec in manifest["datasets"]:
        raw_path = ENGLISHCUE_DIR / spec["relativePath"]
        if not raw_path.exists():
            raise FileNotFoundError(f"Missing raw file: {raw_path}")
        actual_bytes = raw_path.stat().st_size
        actual_sha = sha256_file(raw_path)
        if actual_bytes != spec["bytes"] or actual_sha != spec["sha256"]:
            raise RuntimeError(
                f"Checksum/size mismatch on {spec['filename']}: "
                f"bytes={actual_bytes} vs {spec['bytes']}, sha={actual_sha} vs {spec['sha256']}"
            )
        payload = json.loads(raw_path.read_text(encoding="utf-8"))
        rows = payload.get("data", [])
        if len(rows) != spec["actualRows"]:
            raise RuntimeError(f"Row count mismatch on {spec['filename']}: {len(rows)} vs {spec['actualRows']}")
        datasets[spec["datasetKey"]] = rows
    return datasets


def load_existing_indexes() -> dict[str, Any]:
    sm_path = PROD_4D2_PKG_DIR / "shard-manifest.json"
    if not sm_path.exists():
        raise FileNotFoundError(f"Missing 4D2 shard manifest: {sm_path}")
    sm = json.loads(sm_path.read_text(encoding="utf-8"))

    # (norm_headword, pos) -> {entryId, headword, enDefsLower}
    entries_by_key: dict[tuple[str, str], dict[str, Any]] = {}
    headword_to_pos: dict[str, set[str]] = defaultdict(set)
    verb_entry_ids: dict[str, str] = {}

    for sh in sm["entryShards"]:
        raw = gzip.decompress((PROD_4D2_PKG_DIR / sh["relativePath"]).read_bytes()).decode("utf-8")
        for line in raw.splitlines():
            if not line.strip():
                continue
            e = json.loads(line)
            if e.get("recordType") == "attribution_meta":
                continue
            nh = e["normalizedHeadword"]
            pos = e.get("partOfSpeech") or "other"
            headword_to_pos[nh].add(pos)
            if pos == "verb" and nh not in verb_entry_ids:
                verb_entry_ids[nh] = e["id"]
            en_defs: set[str] = set()
            for s in e.get("senses", []):
                d = s.get("definitionEn")
                if isinstance(d, str) and d.strip():
                    en_defs.add(normalize_cmp(d))
                for ed in s.get("englishDefinitions", []):
                    t = ed.get("text")
                    if isinstance(t, str) and t.strip():
                        en_defs.add(normalize_cmp(t))
            key = (nh, pos)
            if key not in entries_by_key:
                entries_by_key[key] = {
                    "id": e["id"],
                    "headword": e["headword"],
                    "enDefs": en_defs,
                }
            else:
                entries_by_key[key]["enDefs"].update(en_defs)

    existing_inflections: set[tuple[str, str]] = set()
    existing_inflections_pos: set[tuple[str, str, str]] = set()
    for sh in sm["inflectionShards"]:
        raw = gzip.decompress((PROD_4D2_PKG_DIR / sh["relativePath"]).read_bytes()).decode("utf-8")
        for line in raw.splitlines():
            if not line.strip():
                continue
            inf = json.loads(line)
            nv = inf["normalizedVariant"]
            nl = inf["normalizedLemma"]
            pos = inf.get("partOfSpeech") or "other"
            existing_inflections.add((nv, nl))
            existing_inflections_pos.add((nv, nl, pos))

    curated_phrases: set[str] = set()
    for fname in ("phrasalVerbs.json", "collocations.json", "expressions.json"):
        arr = json.loads((CURATED_PHRASES_DIR / fname).read_text(encoding="utf-8"))
        for item in arr:
            curated_phrases.add(normalize_query(item["phrase"]))

    curated_idioms: set[str] = set()
    idioms_raw = json.loads(CURATED_IDIOMS_PATH.read_text(encoding="utf-8"))
    for item in idioms_raw:
        if item.get("type") == "en" and item.get("text"):
            curated_idioms.add(normalize_query(item["text"]))

    curated_pv_json: set[str] = set()
    pv_raw = json.loads(CURATED_PHRASAL_PATH.read_text(encoding="utf-8"))
    for item in pv_raw:
        if item.get("text"):
            curated_pv_json.add(normalize_query(item["text"]))

    curated_irregular_verbs: set[str] = set()
    irreg_raw = json.loads(CURATED_IRREGULAR_PATH.read_text(encoding="utf-8"))
    for item in irreg_raw:
        if item.get("v1"):
            curated_irregular_verbs.add(normalize_query(item["v1"]))

    return {
        "entries_by_key": entries_by_key,
        "headword_to_pos": headword_to_pos,
        "verb_entry_ids": verb_entry_ids,
        "existing_inflections": existing_inflections,
        "existing_inflections_pos": existing_inflections_pos,
        "curated_phrases": curated_phrases,
        "curated_idioms": curated_idioms,
        "curated_pv_json": curated_pv_json,
        "curated_irregular_verbs": curated_irregular_verbs,
    }


def make_englishcue_source_ref(record_id: str, orig_pos: str, extra_flags: list[str] | None = None) -> dict[str, Any]:
    return {
        "sourceRepo": "englishcue",
        "sourceRecordId": record_id,
        "license": ENGLISHCUE_LICENSE,
        "originalPartOfSpeech": orig_pos,
        "legalHoldStatus": "cc_by_sa_4_0_compatible",
        "sourceMethod": "other",
        "llmConfidence": None,
        "flags": extra_flags or ["ENGLISHCUE_CC_BY_4_0"],
    }


def make_englishcue_sense(
    sense_id: str,
    record_id: str,
    orig_pos: str,
    definition_en: str,
    example_en: str,
    extra_flags: list[str] | None = None,
) -> dict[str, Any]:
    examples = (
        [
            {
                "textEn": example_en,
                "textVi": None,
                "sourceRepo": "englishcue",
                "sourceRecordId": record_id,
                "qualityTier": "natural_or_unverified",
                "isSyntheticExample": False,
            }
        ]
        if example_en
        else []
    )
    flags = extra_flags or ["ENGLISHCUE_CC_BY_4_0"]
    return {
        "id": sense_id,
        "meaningVi": "",
        "vietnameseMeanings": [],
        "definitionEn": definition_en,
        "englishDefinitions": [
            {
                "text": definition_en,
                "sourceRepo": "englishcue",
                "sourceRecordId": record_id,
                "alignmentStatus": "english_only_curated",
            }
        ],
        "unalignedDefinitionsEn": [],
        "examples": examples,
        "agreementCount": 1,
        "trustTier": 2,
        "confidenceProvenance": [
            {
                "sourceRepo": "englishcue",
                "sourceRecordId": record_id,
                "sourceMethod": "other",
                "llmConfidence": None,
            }
        ],
        "sourceRefs": [make_englishcue_source_ref(record_id, orig_pos, flags)],
        "qualityFlags": list(flags),
        "isSelfEchoMeaning": False,
        "isIsolatedOutlier": False,
        "isSupplemental": True,
    }


def write_jsonl(path: Path, rows: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as f:
        for row in rows:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")


def main() -> None:
    raw_datasets = verify_raw_manifest()
    idx = load_existing_indexes()

    NORM_DIR.mkdir(parents=True, exist_ok=True)
    AUDIT_DIR.mkdir(parents=True, exist_ok=True)
    STAGING_DIR.mkdir(parents=True, exist_ok=True)
    RUNTIME_OUT_DIR.mkdir(parents=True, exist_ok=True)

    audit: dict[str, Any] = {
        "source": "EnglishCue Datasets (CC BY 4.0)",
        "homepage": ENGLISHCUE_SOURCE_URL,
        "datasets": {},
        "overlaps": {},
        "inflectionSafety": {},
        "recommendations": {},
    }

    canonical_entry_buckets: dict[tuple[str, str], dict[str, Any]] = {}
    canonical_sense_seen: dict[tuple[str, str], set[str]] = defaultdict(set)

    def add_canonical_sense(
        headword: str,
        norm_head: str,
        canon_pos: str,
        orig_pos: str,
        record_id: str,
        definition_en: str,
        example_en: str,
        flags: list[str] | None = None,
    ) -> str:
        key = (norm_head, canon_pos)
        existing_4d2 = idx["entries_by_key"].get(key)
        def_cmp = normalize_cmp(definition_en)

        if key not in canonical_entry_buckets:
            entry_id = (
                existing_4d2["id"]
                if existing_4d2
                else mp.deterministic_sha1_id("le6a:entry", f"{norm_head}\0{canon_pos}")
            )
            canonical_entry_buckets[key] = {
                "id": entry_id,
                "recordType": "lexical",
                "headword": existing_4d2["headword"] if existing_4d2 else headword,
                "normalizedHeadword": norm_head,
                "displayForms": [headword],
                "headwordAliases": [],
                "partOfSpeech": canon_pos,
                "originalPartOfSpeech": [orig_pos] if orig_pos else [],
                "senses": [],
                "pronunciations": [],
                "sourceRefs": [],
                "qualityFlags": [],
                "legalHoldStatuses": ["cc_by_sa_4_0_compatible"],
                "containsUnresolvedProvenance": False,
                "freqTier": None,
                "freq": None,
                "license": ENGLISHCUE_LICENSE,
                "_targetExisting4d2": bool(existing_4d2),
            }
            if existing_4d2:
                canonical_sense_seen[key].update(existing_4d2["enDefs"])

        bucket = canonical_entry_buckets[key]
        if headword not in bucket["displayForms"]:
            bucket["displayForms"].append(headword)
        if orig_pos and orig_pos not in bucket["originalPartOfSpeech"]:
            bucket["originalPartOfSpeech"].append(orig_pos)
        bucket["sourceRefs"].append(make_englishcue_source_ref(record_id, orig_pos, flags))

        if def_cmp and def_cmp not in canonical_sense_seen[key]:
            canonical_sense_seen[key].add(def_cmp)
            sense_id = mp.deterministic_sha1_id("le6a:sense", f"{bucket['id']}\0{record_id}\0{def_cmp}")
            bucket["senses"].append(
                make_englishcue_sense(sense_id, record_id, orig_pos, definition_en, example_en, flags)
            )
        return bucket["id"]

    # ------------------------------------------------------------------
    # 1. Phrasal Verbs (327 rows)
    # ------------------------------------------------------------------
    pv_rows = raw_datasets["english-phrasal-verbs"]
    pv_norm: list[dict[str, Any]] = []
    pv_missing_meaning = 0
    pv_missing_example = 0
    pv_invalid_cefr = 0
    pv_malformed = 0
    pv_dup_meanings = 0
    pv_seen_pair: set[tuple[str, str]] = set()
    pv_grouped: dict[str, dict[str, Any]] = {}
    pv_overlap_4d2 = 0
    pv_overlap_curated_phrases = 0
    pv_overlap_curated_pv = 0

    for i, r in enumerate(pv_rows, 1):
        pv = clean_text(r.get("phrasal_verb"))
        norm_pv = normalize_query(pv)
        level = clean_text(r.get("level")).upper()
        pv_type = clean_text(r.get("type")).lower()
        meaning = clean_text(r.get("meaning"))
        synonyms = split_semi_list(clean_text(r.get("synonyms")))
        example = clean_text(r.get("example"))
        url = clean_text(r.get("url"))

        if not meaning:
            pv_missing_meaning += 1
        if not example:
            pv_missing_example += 1
        if level not in VALID_CEFR_LEVELS:
            pv_invalid_cefr += 1
        if has_unbalanced_or_malformed(pv):
            pv_malformed += 1

        dup_key = (norm_pv, normalize_cmp(meaning))
        if dup_key in pv_seen_pair:
            pv_dup_meanings += 1
            continue
        pv_seen_pair.add(dup_key)

        base_verb = norm_pv.split()[0] if norm_pv else ""
        rec_id = f"ec-pv:{i:04d}"
        norm_rec = {
            "id": rec_id,
            "phrasalVerb": pv,
            "normalizedPhrasalVerb": norm_pv,
            "baseVerb": base_verb,
            "level": level,
            "type": pv_type,
            "meaning": meaning,
            "synonyms": synonyms,
            "example": example,
            "url": url,
            "source": "englishcue",
            "license": ENGLISHCUE_LICENSE,
        }
        pv_norm.append(norm_rec)

        if norm_pv not in pv_grouped:
            pv_grouped[norm_pv] = {
                "phrasalVerb": pv,
                "normalizedPhrasalVerb": norm_pv,
                "baseVerb": base_verb,
                "url": url,
                "senses": [],
            }
            if (norm_pv, "verb") in idx["entries_by_key"] or norm_pv in idx["headword_to_pos"]:
                pv_overlap_4d2 += 1
            if norm_pv in idx["curated_phrases"]:
                pv_overlap_curated_phrases += 1
            if norm_pv in idx["curated_pv_json"]:
                pv_overlap_curated_pv += 1

        pv_grouped[norm_pv]["senses"].append(
            {
                "id": rec_id,
                "level": level,
                "type": pv_type,
                "meaning": meaning,
                "synonyms": synonyms,
                "example": example,
            }
        )

        # Canonical staging entry (POS 'verb' so it merges cleanly into phrasal-verbs-open)
        add_canonical_sense(
            pv,
            norm_pv,
            "verb",
            "phrasal verb",
            rec_id,
            meaning,
            example,
            ["ENGLISHCUE_CC_BY_4_0", f"CEFR_{level}", f"PV_{pv_type.upper()}"],
        )

    write_jsonl(NORM_DIR / "phrasal_verbs.jsonl", pv_norm)
    audit["datasets"]["english-phrasal-verbs"] = {
        "rawRows": len(pv_rows),
        "normalizedRows": len(pv_norm),
        "uniqueHeadwords": len(pv_grouped),
        "polysemousHeadwords": sum(1 for v in pv_grouped.values() if len(v["senses"]) > 1),
        "missingMeanings": pv_missing_meaning,
        "missingExamples": pv_missing_example,
        "invalidCefrLevels": pv_invalid_cefr,
        "malformedExpressions": pv_malformed,
        "duplicatePhrasalMeaningsDropped": pv_dup_meanings,
        "recommendation": "APPROVE_PRODUCTION",
    }

    # ------------------------------------------------------------------
    # 2. Idioms (255 rows)
    # ------------------------------------------------------------------
    idiom_rows = raw_datasets["english-idioms"]
    idiom_norm: list[dict[str, Any]] = []
    id_missing_m = id_missing_ex = id_invalid_cefr = id_malformed = id_dups = 0
    id_seen: set[tuple[str, str]] = set()
    id_grouped: dict[str, dict[str, Any]] = {}
    id_overlap_4d2 = id_overlap_curated = id_overlap_phrases = 0

    for i, r in enumerate(idiom_rows, 1):
        idiom = clean_text(r.get("idiom"))
        norm_id = normalize_query(idiom)
        meaning = clean_text(r.get("meaning"))
        level = clean_text(r.get("level")).upper()
        reg = clean_text(r.get("register")).lower() or "neutral"
        topic = clean_text(r.get("topic"))
        example = clean_text(r.get("example"))
        similar = split_semi_list(clean_text(r.get("similar")))
        url = clean_text(r.get("url"))

        if not meaning:
            id_missing_m += 1
        if not example:
            id_missing_ex += 1
        if level not in VALID_CEFR_LEVELS:
            id_invalid_cefr += 1
        if has_unbalanced_or_malformed(idiom):
            id_malformed += 1

        dk = (norm_id, normalize_cmp(meaning))
        if dk in id_seen:
            id_dups += 1
            continue
        id_seen.add(dk)

        rec_id = f"ec-id:{i:04d}"
        idiom_norm.append(
            {
                "id": rec_id,
                "idiom": idiom,
                "normalizedIdiom": norm_id,
                "meaning": meaning,
                "level": level,
                "register": reg,
                "topic": topic,
                "example": example,
                "similar": similar,
                "url": url,
                "source": "englishcue",
                "license": ENGLISHCUE_LICENSE,
            }
        )
        if norm_id not in id_grouped:
            id_grouped[norm_id] = {
                "idiom": idiom,
                "normalizedIdiom": norm_id,
                "url": url,
                "senses": [],
            }
            if norm_id in idx["headword_to_pos"]:
                id_overlap_4d2 += 1
            if norm_id in idx["curated_idioms"]:
                id_overlap_curated += 1
            if norm_id in idx["curated_phrases"]:
                id_overlap_phrases += 1

        id_grouped[norm_id]["senses"].append(
            {
                "id": rec_id,
                "level": level,
                "register": reg,
                "topic": topic,
                "meaning": meaning,
                "example": example,
                "similar": similar,
            }
        )

        add_canonical_sense(
            idiom,
            norm_id,
            "idiom",
            "idiom",
            rec_id,
            meaning,
            example,
            ["ENGLISHCUE_CC_BY_4_0", f"CEFR_{level}", f"REG_{reg.upper().replace(' ', '_')}"],
        )

    write_jsonl(NORM_DIR / "idioms.jsonl", idiom_norm)
    audit["datasets"]["english-idioms"] = {
        "rawRows": len(idiom_rows),
        "normalizedRows": len(idiom_norm),
        "uniqueIdioms": len(id_grouped),
        "missingMeanings": id_missing_m,
        "missingExamples": id_missing_ex,
        "invalidCefrLevels": id_invalid_cefr,
        "malformedExpressions": id_malformed,
        "duplicateMeaningsDropped": id_dups,
        "registers": dict(Counter(r["register"] for r in idiom_norm)),
        "recommendation": "APPROVE_PRODUCTION",
    }

    # ------------------------------------------------------------------
    # 3. Collocations (429 rows)
    # ------------------------------------------------------------------
    col_rows = raw_datasets["english-collocations"]
    col_norm: list[dict[str, Any]] = []
    col_missing_m = col_missing_ex = col_invalid_cefr = col_malformed = col_dups = 0
    col_seen: set[tuple[str, str, str]] = set()
    col_by_headword: dict[str, dict[str, Any]] = {}
    col_phrases_grouped: dict[str, dict[str, Any]] = {}
    col_overlap_4d2 = col_overlap_curated = 0

    for i, r in enumerate(col_rows, 1):
        headword = clean_text(r.get("headword"))
        norm_hw = normalize_query(headword)
        kind = clean_text(r.get("kind")).lower()
        level = clean_text(r.get("level")).upper()
        group = clean_text(r.get("group"))
        collocation = clean_text(r.get("collocation"))
        norm_col = normalize_query(collocation)
        meaning = clean_text(r.get("meaning"))
        example = clean_text(r.get("example"))
        url = clean_text(r.get("url"))

        if not meaning:
            col_missing_m += 1
        if not example:
            col_missing_ex += 1
        if level not in VALID_CEFR_LEVELS:
            col_invalid_cefr += 1
        if has_unbalanced_or_malformed(collocation):
            col_malformed += 1

        dk = (norm_hw, norm_col, normalize_cmp(meaning))
        if dk in col_seen:
            col_dups += 1
            continue
        col_seen.add(dk)

        rec_id = f"ec-col:{i:04d}"
        col_norm.append(
            {
                "id": rec_id,
                "headword": headword,
                "normalizedHeadword": norm_hw,
                "kind": kind,
                "level": level,
                "group": group,
                "collocation": collocation,
                "normalizedCollocation": norm_col,
                "meaning": meaning,
                "example": example,
                "url": url,
                "source": "englishcue",
                "license": ENGLISHCUE_LICENSE,
            }
        )

        if norm_hw not in col_by_headword:
            col_by_headword[norm_hw] = {
                "headword": headword,
                "normalizedHeadword": norm_hw,
                "kind": kind,
                "url": url,
                "groups": {},
            }
        grp_name = group or "Common collocations"
        col_by_headword[norm_hw]["groups"].setdefault(grp_name, []).append(
            {
                "id": rec_id,
                "collocation": collocation,
                "level": level,
                "meaning": meaning,
                "example": example,
            }
        )

        if norm_col not in col_phrases_grouped:
            col_phrases_grouped[norm_col] = {
                "collocation": collocation,
                "normalizedCollocation": norm_col,
                "headword": headword,
                "kind": kind,
                "url": url,
                "senses": [],
            }
            if norm_col in idx["headword_to_pos"]:
                col_overlap_4d2 += 1
            if norm_col in idx["curated_phrases"]:
                col_overlap_curated += 1

        col_phrases_grouped[norm_col]["senses"].append(
            {
                "id": rec_id,
                "level": level,
                "group": grp_name,
                "meaning": meaning,
                "example": example,
            }
        )

        # Add collocation phrase as canonical 'phrase' entry so exact lookup finds it offline too
        add_canonical_sense(
            collocation,
            norm_col,
            "phrase",
            "collocation",
            rec_id,
            meaning,
            example,
            ["ENGLISHCUE_CC_BY_4_0", f"CEFR_{level}", "COLLOCATION"],
        )

    write_jsonl(NORM_DIR / "collocations.jsonl", col_norm)
    audit["datasets"]["english-collocations"] = {
        "rawRows": len(col_rows),
        "normalizedRows": len(col_norm),
        "uniqueHeadwords": len(col_by_headword),
        "uniqueCollocations": len(col_phrases_grouped),
        "missingMeanings": col_missing_m,
        "missingExamples": col_missing_ex,
        "invalidCefrLevels": col_invalid_cefr,
        "malformedExpressions": col_malformed,
        "duplicateRowsDropped": col_dups,
        "recommendation": "APPROVE_PRODUCTION",
    }

    # ------------------------------------------------------------------
    # 4. Commonly Confused Words (120 rows)
    # ------------------------------------------------------------------
    ccw_rows = raw_datasets["commonly-confused-english-words"]
    ccw_norm: list[dict[str, Any]] = []
    ccw_missing_m = ccw_missing_ex = ccw_invalid_cefr = ccw_compound_pos = 0
    ccw_groups: dict[str, dict[str, Any]] = {}
    ccw_word_to_groups: dict[str, list[str]] = defaultdict(list)
    ccw_overlap_4d2 = 0

    for i, r in enumerate(ccw_rows, 1):
        pair = clean_text(r.get("pair"))
        level = clean_text(r.get("level")).upper()
        word = clean_text(r.get("word"))
        norm_w = normalize_query(word)
        raw_pos = clean_text(r.get("part_of_speech")).lower()
        meaning = clean_text(r.get("meaning"))
        example = clean_text(r.get("example"))
        tip = clean_text(r.get("tip"))
        url = clean_text(r.get("url"))

        if not meaning:
            ccw_missing_m += 1
        if not example:
            ccw_missing_ex += 1
        if level not in VALID_CEFR_LEVELS:
            ccw_invalid_cefr += 1
        if "/" in raw_pos:
            ccw_compound_pos += 1

        rec_id = f"ec-ccw:{i:04d}"
        ccw_norm.append(
            {
                "id": rec_id,
                "pair": pair,
                "level": level,
                "word": word,
                "normalizedWord": norm_w,
                "partOfSpeech": raw_pos,
                "canonicalPartOfSpeech": map_englishcue_pos_to_canonical(raw_pos),
                "meaning": meaning,
                "example": example,
                "tip": tip,
                "url": url,
                "source": "englishcue",
                "license": ENGLISHCUE_LICENSE,
            }
        )

        if pair not in ccw_groups:
            ccw_groups[pair] = {
                "pair": pair,
                "level": level,
                "tip": tip,
                "url": url,
                "words": [],
            }
        ccw_groups[pair]["words"].append(
            {
                "id": rec_id,
                "word": word,
                "normalizedWord": norm_w,
                "partOfSpeech": raw_pos,
                "meaning": meaning,
                "example": example,
            }
        )
        if pair not in ccw_word_to_groups[norm_w]:
            ccw_word_to_groups[norm_w].append(pair)
        if norm_w in idx["headword_to_pos"]:
            ccw_overlap_4d2 += 1

        canon_pos = map_englishcue_pos_to_canonical(raw_pos)
        add_canonical_sense(
            word,
            norm_w,
            canon_pos,
            raw_pos,
            rec_id,
            meaning,
            example,
            ["ENGLISHCUE_CC_BY_4_0", f"CEFR_{level}", "CONFUSED_WORD"],
        )

    write_jsonl(NORM_DIR / "confused_words.jsonl", ccw_norm)
    audit["datasets"]["commonly-confused-english-words"] = {
        "rawRows": len(ccw_rows),
        "normalizedRows": len(ccw_norm),
        "uniqueGroups": len(ccw_groups),
        "uniqueWords": len(ccw_word_to_groups),
        "compoundPosTags": ccw_compound_pos,
        "missingMeanings": ccw_missing_m,
        "missingExamples": ccw_missing_ex,
        "invalidCefrLevels": ccw_invalid_cefr,
        "recommendation": "APPROVE_PRODUCTION",
    }

    # ------------------------------------------------------------------
    # 5. Vocabulary by Topic (2,525 rows)
    # ------------------------------------------------------------------
    topic_rows = raw_datasets["english-vocabulary-by-topic"]
    topic_norm: list[dict[str, Any]] = []
    top_missing_m = top_missing_ex = top_invalid_cefr = top_malformed = top_dups = 0
    top_multiword_isolated = 0
    top_phrase_pos_count = 0
    top_seen: set[tuple[str, str, str]] = set()
    top_phrases_grouped: dict[str, dict[str, Any]] = {}
    top_overlap_4d2 = 0

    for i, r in enumerate(topic_rows, 1):
        topic = clean_text(r.get("topic"))
        level = clean_text(r.get("level")).upper()
        word = clean_text(r.get("word"))
        norm_w = normalize_query(word)
        raw_pos = clean_text(r.get("part_of_speech")).lower()
        meaning = clean_text(r.get("meaning"))
        example = clean_text(r.get("example"))
        url = clean_text(r.get("url"))

        if not meaning:
            top_missing_m += 1
        if not example:
            top_missing_ex += 1
        if level not in VALID_CEFR_LEVELS:
            top_invalid_cefr += 1
        if has_unbalanced_or_malformed(word):
            top_malformed += 1

        is_multiword = " " in norm_w
        is_phrase_pos = raw_pos in TOPIC_PHRASE_POS
        if is_multiword or is_phrase_pos:
            top_multiword_isolated += 1
        if is_phrase_pos:
            top_phrase_pos_count += 1

        dk = (norm_w, raw_pos, normalize_cmp(meaning))
        if dk in top_seen:
            top_dups += 1
            continue
        top_seen.add(dk)

        bucket_kind = (
            "topic_expression_or_idiom"
            if is_phrase_pos
            else ("topic_multiword_lexical" if is_multiword else "topic_single_word")
        )
        canon_pos = map_englishcue_pos_to_canonical(raw_pos)
        rec_id = f"ec-top:{i:04d}"

        topic_norm.append(
            {
                "id": rec_id,
                "topic": topic,
                "level": level,
                "word": word,
                "normalizedWord": norm_w,
                "partOfSpeech": raw_pos,
                "canonicalPartOfSpeech": canon_pos,
                "bucketKind": bucket_kind,
                "isMultiwordOrPhrase": bool(is_multiword or is_phrase_pos),
                "meaning": meaning,
                "example": example,
                "url": url,
                "source": "englishcue",
                "license": ENGLISHCUE_LICENSE,
            }
        )

        if norm_w in idx["headword_to_pos"]:
            top_overlap_4d2 += 1

        # Save multi-word / phrase-level items cleanly in runtime topicPhrases index
        if is_multiword or is_phrase_pos:
            if norm_w not in top_phrases_grouped:
                top_phrases_grouped[norm_w] = {
                    "phrase": word,
                    "normalizedPhrase": norm_w,
                    "partOfSpeech": raw_pos,
                    "url": url,
                    "senses": [],
                }
            top_phrases_grouped[norm_w]["senses"].append(
                {
                    "id": rec_id,
                    "topic": topic,
                    "level": level,
                    "partOfSpeech": raw_pos,
                    "meaning": meaning,
                    "example": example,
                }
            )

        # Canonical staging entry:
        # Note: if raw_pos is phrase/expression -> 'phrase'; if 'idiom' -> 'idiom'; if 'phrasal verb' -> 'verb';
        # if single word -> 'noun'/'verb'/'adjective'/etc. so core-single-word receives single words ONLY!
        add_canonical_sense(
            word,
            norm_w,
            canon_pos,
            raw_pos,
            rec_id,
            meaning,
            example,
            ["ENGLISHCUE_CC_BY_4_0", f"CEFR_{level}", f"TOPIC_{topic.upper().replace(' ', '_')}"],
        )

    write_jsonl(NORM_DIR / "topic_vocabulary.jsonl", topic_norm)
    audit["datasets"]["english-vocabulary-by-topic"] = {
        "rawRows": len(topic_rows),
        "normalizedRows": len(topic_norm),
        "singleWordRows": len(topic_norm) - top_multiword_isolated,
        "multiwordOrPhraseRowsIsolated": top_multiword_isolated,
        "phraseTypePosRows": top_phrase_pos_count,
        "missingMeanings": top_missing_m,
        "missingExamples": top_missing_ex,
        "invalidCefrLevels": top_invalid_cefr,
        "malformedExpressions": top_malformed,
        "duplicateRowsDropped": top_dups,
        "posDistribution": dict(Counter(r["partOfSpeech"] for r in topic_norm)),
        "recommendation": "APPROVE_PRODUCTION_WITH_MULTIWORD_ISOLATION",
    }

    # ------------------------------------------------------------------
    # 6. Verb Forms (1,000 rows)
    # ------------------------------------------------------------------
    vf_rows = raw_datasets["english-verb-forms"]
    vf_norm: list[dict[str, Any]] = []
    vf_missing_m = vf_invalid_cefr = vf_dups = 0
    vf_seen_verbs: set[str] = set()
    vf_runtime: dict[str, dict[str, Any]] = {}
    vf_overlap_4d2 = vf_overlap_irregular = 0

    canonical_inflections_out: list[dict[str, Any]] = []
    infl_seen_tuples: set[tuple[str, str]] = set()
    infl_skipped_existing_4d2 = 0
    infl_skipped_self = 0
    infl_skipped_no_entry = 0
    infl_added_new = 0

    for i, r in enumerate(vf_rows, 1):
        verb = clean_text(r.get("verb"))
        norm_v = normalize_query(verb)
        third = clean_text(r.get("third_person"))
        past = clean_text(r.get("past_simple"))
        pp = clean_text(r.get("past_participle"))
        ing = clean_text(r.get("ing_form"))
        irregular = clean_text(r.get("irregular")).lower() == "yes"
        level = clean_text(r.get("level")).upper()
        meaning = clean_text(r.get("meaning"))
        url = clean_text(r.get("url"))

        if not meaning:
            vf_missing_m += 1
        if level not in VALID_CEFR_LEVELS:
            vf_invalid_cefr += 1
        if norm_v in vf_seen_verbs:
            vf_dups += 1
            continue
        vf_seen_verbs.add(norm_v)

        rec_id = f"ec-vf:{i:04d}"
        vf_norm.append(
            {
                "id": rec_id,
                "verb": verb,
                "normalizedVerb": norm_v,
                "thirdPerson": third,
                "pastSimple": past,
                "pastParticiple": pp,
                "ingForm": ing,
                "irregular": irregular,
                "level": level,
                "meaning": meaning,
                "url": url,
                "source": "englishcue",
                "license": ENGLISHCUE_LICENSE,
            }
        )
        vf_runtime[norm_v] = {
            "verb": verb,
            "thirdPerson": third,
            "pastSimple": past,
            "pastParticiple": pp,
            "ingForm": ing,
            "irregular": irregular,
            "level": level,
            "meaning": meaning,
            "url": url,
        }

        if norm_v in idx["headword_to_pos"]:
            vf_overlap_4d2 += 1
        if norm_v in idx["curated_irregular_verbs"]:
            vf_overlap_irregular += 1

        # Add verb meaning to canonical verb entry (deduped)
        verb_entry_id = add_canonical_sense(
            verb,
            norm_v,
            "verb",
            "verb",
            rec_id,
            meaning,
            "",
            ["ENGLISHCUE_CC_BY_4_0", f"CEFR_{level}", "VERB_FORMS"],
        )

        # Conservative safe inflection extraction (never overwrite 4D2 inflections)
        candidate_forms = [
            ("third_person_s", third),
            ("past_simple", past),
            ("past_participle", pp),
            ("present_participle_ing", ing),
        ]
        target_entry_id = idx["verb_entry_ids"].get(norm_v) or verb_entry_id
        for rule_name, raw_forms in candidate_forms:
            for variant in split_verb_variants(raw_forms):
                norm_var = normalize_query(variant)
                if not norm_var or norm_var == norm_v:
                    infl_skipped_self += 1
                    continue
                pair_key = (norm_var, norm_v)
                if pair_key in idx["existing_inflections"] or pair_key in infl_seen_tuples:
                    infl_skipped_existing_4d2 += 1
                    continue
                if not target_entry_id:
                    infl_skipped_no_entry += 1
                    continue
                infl_seen_tuples.add(pair_key)
                infl_added_new += 1
                infl_id = mp.deterministic_sha1_id("le6a:infl", f"{norm_var}\0{norm_v}\0verb")
                canonical_inflections_out.append(
                    {
                        "id": infl_id,
                        "normalizedVariant": norm_var,
                        "displayVariant": variant,
                        "normalizedLemma": norm_v,
                        "displayLemma": verb,
                        "canonicalEntryId": target_entry_id,
                        "partOfSpeech": "verb",
                        "sourceRepo": "englishcue",
                        "sourceRecordIds": [rec_id],
                        "qualityTier": "canonical",
                        "variantType": "regular_or_irregular_inflection",
                        "provenanceRule": f"englishcue_{rule_name}",
                        "qualityFlags": ["ENGLISHCUE_CC_BY_4_0"],
                        "legalHoldStatus": "cc_by_sa_4_0_compatible",
                    }
                )

    write_jsonl(NORM_DIR / "verb_forms.jsonl", vf_norm)
    audit["datasets"]["english-verb-forms"] = {
        "rawRows": len(vf_rows),
        "normalizedRows": len(vf_norm),
        "irregularCount": sum(1 for r in vf_norm if r["irregular"]),
        "regularCount": sum(1 for r in vf_norm if not r["irregular"]),
        "missingMeanings": vf_missing_m,
        "invalidCefrLevels": vf_invalid_cefr,
        "duplicateVerbsDropped": vf_dups,
        "recommendation": "APPROVE_PRODUCTION",
    }

    # ------------------------------------------------------------------
    # Write Canonical Staging + Compact Runtime Supplemental Files
    # ------------------------------------------------------------------
    staged_entries: list[dict[str, Any]] = []
    entries_enriching_4d2 = 0
    new_entries_staged = 0
    total_staged_senses = 0
    for key in sorted(canonical_entry_buckets.keys()):
        b = canonical_entry_buckets[key]
        is_4d2 = b.pop("_targetExisting4d2")
        if not b["senses"]:
            continue
        staged_entries.append(b)
        total_staged_senses += len(b["senses"])
        if is_4d2:
            entries_enriching_4d2 += 1
        else:
            new_entries_staged += 1

    write_jsonl(STAGING_DIR / "canonical_entries.jsonl", staged_entries)
    write_jsonl(STAGING_DIR / "canonical_inflections.jsonl", canonical_inflections_out)

    # Runtime compact JSONs in src/data/englishcue/
    runtime_pv = sorted(pv_grouped.values(), key=lambda x: x["normalizedPhrasalVerb"])
    runtime_idioms = sorted(id_grouped.values(), key=lambda x: x["normalizedIdiom"])
    runtime_cols_by_hw = {}
    for hw_k in sorted(col_by_headword.keys()):
        item = col_by_headword[hw_k]
        groups_list = [
            {"group": gname, "items": gitems}
            for gname, gitems in item["groups"].items()
        ]
        runtime_cols_by_hw[hw_k] = {
            "headword": item["headword"],
            "normalizedHeadword": item["normalizedHeadword"],
            "kind": item["kind"],
            "url": item["url"],
            "groups": groups_list,
        }
    runtime_col_phrases = sorted(col_phrases_grouped.values(), key=lambda x: x["normalizedCollocation"])
    runtime_ccw = {
        "groups": list(ccw_groups.values()),
        "wordToGroups": dict(sorted(ccw_word_to_groups.items())),
    }
    runtime_topic_phrases = sorted(top_phrases_grouped.values(), key=lambda x: x["normalizedPhrase"])

    (RUNTIME_OUT_DIR / "phrasalVerbs.json").write_text(
        json.dumps(runtime_pv, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
    (RUNTIME_OUT_DIR / "idioms.json").write_text(
        json.dumps(runtime_idioms, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
    (RUNTIME_OUT_DIR / "collocationsByHeadword.json").write_text(
        json.dumps(
            {"byHeadword": runtime_cols_by_hw, "phrases": runtime_col_phrases},
            ensure_ascii=False,
            separators=(",", ":"),
        ),
        encoding="utf-8",
    )
    (RUNTIME_OUT_DIR / "confusedWords.json").write_text(
        json.dumps(runtime_ccw, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
    (RUNTIME_OUT_DIR / "verbForms.json").write_text(
        json.dumps(vf_runtime, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
    (RUNTIME_OUT_DIR / "topicPhrases.json").write_text(
        json.dumps(runtime_topic_phrases, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )

    audit["overlaps"] = {
        "phrasalVerbsIn4d2": pv_overlap_4d2,
        "phrasalVerbsInCuratedPhrases300": pv_overlap_curated_phrases,
        "phrasalVerbsInCuratedPhrasalJson": pv_overlap_curated_pv,
        "idiomsIn4d2": id_overlap_4d2,
        "idiomsInCuratedEnIdioms50": id_overlap_curated,
        "idiomsInCuratedPhrases300": id_overlap_phrases,
        "collocationsIn4d2": col_overlap_4d2,
        "collocationsInCuratedPhrases300": col_overlap_curated,
        "confusedWordsIn4d2": ccw_overlap_4d2,
        "topicVocabHeadwordsIn4d2": top_overlap_4d2,
        "verbFormsIn4d2": vf_overlap_4d2,
        "verbFormsInCuratedIrregular360": vf_overlap_irregular,
    }
    audit["inflectionSafety"] = {
        "existing4d2InflectionsCount": len(idx["existing_inflections"]),
        "candidateFormSlotsEvaluated": (
            infl_skipped_self + infl_skipped_existing_4d2 + infl_skipped_no_entry + infl_added_new
        ),
        "skippedSelfIdentity": infl_skipped_self,
        "skippedExisting4d2Preserved": infl_skipped_existing_4d2,
        "skippedMissingEntry": infl_skipped_no_entry,
        "newInflectionsStaged": infl_added_new,
        "overwritesOfExistingInflections": 0,
    }
    audit["stagingSummary"] = {
        "stagedCanonicalEntriesWithNewSenses": len(staged_entries),
        "existing4d2EntriesEnriched": entries_enriching_4d2,
        "newCanonicalEntriesCreated": new_entries_staged,
        "newSensesStaged": total_staged_senses,
        "newInflectionsStaged": infl_added_new,
    }
    audit["recommendations"] = {
        "promoteOfflinePack": True,
        "attributionRequired": True,
        "attributionUrl": ENGLISHCUE_SOURCE_URL,
        "license": ENGLISHCUE_LICENSE,
        "multiWordIsolationRule": "Topic entries with whitespace or POS in {phrasal verb, idiom, phrase, expression} are excluded from core-single-word.",
        "inflectionSafetyRule": "Never overwrite existing 4D2 inflections; add only verified missing regular/irregular verb forms pointing to existing or newly staged canonical verb entries.",
    }

    (AUDIT_DIR / "englishcue_quality_audit.json").write_text(
        json.dumps(audit, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    md_lines = [
        "# EnglishCue Quality & Deduplication Audit Report (Phase 6A)",
        "",
        f"- **Source**: {ENGLISHCUE_SOURCE_URL}",
        f"- **License**: {ENGLISHCUE_LICENSE} (CC BY-SA 4.0 composite compatible with required attribution)",
        f"- **Total raw rows processed**: {sum(d['rawRows'] for d in audit['datasets'].values()):,}",
        "",
        "## 1. Per-Dataset Audit Summary",
        "",
        "| Dataset | Raw Rows | Normalized | Missing Meanings | Missing Examples | Invalid CEFR | Malformed | Recommendation |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
    ]
    for name, d in audit["datasets"].items():
        md_lines.append(
            f"| {name} | {d['rawRows']} | {d['normalizedRows']} | {d['missingMeanings']} | "
            f"{d.get('missingExamples', 0)} | {d['invalidCefrLevels']} | {d.get('malformedExpressions', 0)} | {d['recommendation']} |"
        )
    md_lines += [
        "",
        "## 2. Multi-Word Topic Vocabulary Isolation",
        "",
        f"- Single-word topic entries: {audit['datasets']['english-vocabulary-by-topic']['singleWordRows']}",
        f"- Multi-word / phrase-POS topic entries isolated from single-word pack: {audit['datasets']['english-vocabulary-by-topic']['multiwordOrPhraseRowsIsolated']}",
        f"- Explicit phrase-class POS (`phrasal verb`, `idiom`, `phrase`, `expression`): {audit['datasets']['english-vocabulary-by-topic']['phraseTypePosRows']}",
        "",
        "## 3. Overlap Against Existing LookEng 4D2 & Curated Data",
        "",
    ]
    for k, v in audit["overlaps"].items():
        md_lines.append(f"- **{k}**: {v}")
    md_lines += [
        "",
        "## 4. Inflection Merge Safety",
        "",
        f"- Existing 4D2 inflections preserved untouched: {audit['inflectionSafety']['existing4d2InflectionsCount']:,}",
        f"- Matching/already-present EnglishCue verb inflections skipped (never overwritten): {audit['inflectionSafety']['skippedExisting4d2Preserved']:,}",
        f"- New missing verb inflections safely staged: {audit['inflectionSafety']['newInflectionsStaged']:,}",
        f"- Overwrites of existing inflections: **{audit['inflectionSafety']['overwritesOfExistingInflections']}**",
        "",
        "## 5. Canonical Staging Totals",
        "",
        f"- Staged entries adding new EnglishCue senses: {audit['stagingSummary']['stagedCanonicalEntriesWithNewSenses']:,}",
        f"- Existing 4D2 entries enriched additively: {audit['stagingSummary']['existing4d2EntriesEnriched']:,}",
        f"- New canonical entries created: {audit['stagingSummary']['newCanonicalEntriesCreated']:,}",
        f"- New distinct senses staged: {audit['stagingSummary']['newSensesStaged']:,}",
        "",
    ]
    (AUDIT_DIR / "AUDIT_REPORT.md").write_text("\n".join(md_lines), encoding="utf-8")

    print(json.dumps(audit["stagingSummary"], ensure_ascii=False, indent=2))
    print("Inflection safety:", json.dumps(audit["inflectionSafety"], ensure_ascii=False))


if __name__ == "__main__":
    main()
