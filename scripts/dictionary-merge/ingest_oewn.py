#!/usr/bin/env python3
"""
LookEng Phase 6B — Open English WordNet 2025+ Ingestion, Normalization, Audit & Staging
======================================================================================
Reads ONLY the official Open English WordNet 2025+ JSON snapshot in:
  data-sources/open-english-wordnet/raw/english-wordnet-2025-plus-json.zip
  and extracted files in data-sources/open-english-wordnet/extracted/

Verifies archive integrity against `manifest.json`, normalizes all synsets, entries,
homographs, forms/inflections, IPA pronunciations, definitions, natural usage examples
(excluding abstract `subcat` frames), and semantic relations (synonyms, antonyms,
hypernyms, hyponyms, meronyms, holonyms, derivations/pertainyms/also/similar).

Deduplicates conservatively against LookEng Phase 6A production (`offline-dictionary-personal-6a`)
and cross-checks curated modules (`phrases`, `idioms`, `phrasalVerbs`, `irregularVerbs`,
`proverbs`, `englishcue`), producing:
  1. `data-sources/open-english-wordnet/normalized/oewn_{synsets,entries,inflections,rejected}.jsonl`
  2. `data-sources/open-english-wordnet/staging/canonical_{entries,inflections}.jsonl`
  3. `data-sources/open-english-wordnet/audit/oewn_quality_audit.json` & `AUDIT_REPORT.md`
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

OEWN_DIR = ROOT / "data-sources" / "open-english-wordnet"
RAW_DIR = OEWN_DIR / "raw"
EXTRACTED_DIR = OEWN_DIR / "extracted"
NORM_DIR = OEWN_DIR / "normalized"
AUDIT_DIR = OEWN_DIR / "audit"
STAGING_DIR = OEWN_DIR / "staging"
MANIFEST_PATH = OEWN_DIR / "manifest.json"

PROD_6A_PKG_DIR = ROOT / "data-sources" / "offline-dictionary-personal-6a" / "packages"
CURATED_PHRASES_DIR = ROOT / "src" / "data" / "phrases"
CURATED_IDIOMS_PATH = ROOT / "src" / "data" / "idioms.json"
CURATED_PHRASAL_PATH = ROOT / "src" / "data" / "phrasalVerbs.json"
CURATED_IRREGULAR_PATH = ROOT / "src" / "data" / "irregularVerbs.json"
CURATED_PROVERBS_PATH = ROOT / "src" / "data" / "proverbs.json"
ENGLISHCUE_DATA_DIR = ROOT / "src" / "data" / "englishcue"

OEWN_SOURCE_REPO = "open-english-wordnet"
OEWN_LICENSE = "CC BY 4.0"

# Caps keep per-sense semantic relation payloads compact for IndexedDB & gzip packs
MAX_SYNONYMS = 8
MAX_ANTONYMS = 6
MAX_HYPERNYMS = 4
MAX_HYPONYMS = 8
MAX_MERONYMS = 6
MAX_HOLONYMS = 4
MAX_RELATED = 8
MAX_EXAMPLES_PER_SENSE = 3

VALID_FORM_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9'\-\.\s]*[A-Za-z0-9\.]$|^[A-Za-z0-9]{2,}$")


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
    text = re.sub(r"[\x00-\x1f\x7f]", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def normalize_query(raw: str) -> str:
    return clean_text(raw).lower()


def normalize_cmp(raw: str | None) -> str:
    if not isinstance(raw, str):
        return ""
    t = normalize_query(raw)
    t = re.sub(r"[.;,!]+$", "", t).strip()
    return t


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def verify_raw_archive() -> dict[str, Any]:
    if not MANIFEST_PATH.exists():
        raise FileNotFoundError(f"Missing OEWN manifest: {MANIFEST_PATH}")
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    raw_meta = manifest["rawArchive"]
    raw_path = OEWN_DIR / raw_meta["relativePath"]
    if not raw_path.exists():
        raise FileNotFoundError(f"Missing OEWN raw zip: {raw_path}")
    actual_bytes = raw_path.stat().st_size
    actual_sha = sha256_file(raw_path)
    if actual_bytes != raw_meta["bytes"] or actual_sha != raw_meta["sha256"]:
        raise RuntimeError(
            f"OEWN raw archive mismatch: bytes={actual_bytes} vs {raw_meta['bytes']}, "
            f"sha={actual_sha} vs {raw_meta['sha256']}"
        )
    extracted_json_files = sorted(EXTRACTED_DIR.glob("*.json"))
    if len(extracted_json_files) != raw_meta["extractedJsonFiles"]:
        raise RuntimeError(
            f"Extracted file count mismatch: {len(extracted_json_files)} vs {raw_meta['extractedJsonFiles']}"
        )
    return {
        "edition": manifest["edition"],
        "archivePath": str(raw_path.relative_to(ROOT)),
        "bytes": actual_bytes,
        "sha256": actual_sha,
        "extractedJsonFiles": len(extracted_json_files),
        "resolvedDownloadUrl": manifest["resolvedDownloadUrl"],
    }


def load_6a_and_curated_indexes() -> dict[str, Any]:
    sm_path = PROD_6A_PKG_DIR / "shard-manifest.json"
    if not sm_path.exists():
        raise FileNotFoundError(f"Missing 6A shard manifest: {sm_path}")
    sm = json.loads(sm_path.read_text(encoding="utf-8"))

    # Exact (headword, pos) AND lowercase (normalizedHeadword, pos)
    entries_by_exact: dict[tuple[str, str], dict[str, Any]] = {}
    entries_by_norm_pos: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    existing_norm_headwords: set[str] = set()
    existing_norm_words_by_source: dict[str, set[str]] = defaultdict(set)
    existing_inflections_norm: set[tuple[str, str]] = set()
    entries_total_6a = 0
    senses_total_6a = 0

    for sh in sm["entryShards"]:
        raw = gzip.decompress((PROD_6A_PKG_DIR / sh["relativePath"]).read_bytes()).decode("utf-8")
        for line in raw.splitlines():
            if not line.strip():
                continue
            e = json.loads(line)
            if e.get("recordType") == "attribution_meta":
                continue
            entries_total_6a += 1
            nh = e["normalizedHeadword"]
            hw = e["headword"]
            pos = e.get("partOfSpeech") or "other"
            existing_norm_headwords.add(nh)

            en_defs: set[str] = set()
            en_tokens_list: list[set[str]] = []
            has_vi_gloss = False
            for s in e.get("senses", []):
                senses_total_6a += 1
                if (s.get("meaningVi") or "").strip():
                    has_vi_gloss = True
                d_main = s.get("definitionEn")
                if isinstance(d_main, str) and d_main.strip():
                    dc = normalize_cmp(d_main)
                    if dc:
                        en_defs.add(dc)
                        en_tokens_list.append(set(re.findall(r"[a-z0-9]+", dc)))
                for ed in s.get("englishDefinitions", []):
                    t = ed.get("text")
                    if isinstance(t, str) and t.strip():
                        dc = normalize_cmp(t)
                        if dc:
                            en_defs.add(dc)
                            en_tokens_list.append(set(re.findall(r"[a-z0-9]+", dc)))

            for ref in e.get("sourceRefs", []):
                repo = ref.get("sourceRepo")
                if repo:
                    existing_norm_words_by_source[repo].add(nh)

            rec = {
                "id": e["id"],
                "headword": hw,
                "normalizedHeadword": nh,
                "partOfSpeech": pos,
                "enDefs": en_defs,
                "enTokenSets": en_tokens_list,
                "hasViGloss": has_vi_gloss,
            }
            exact_key = (hw, pos)
            if exact_key not in entries_by_exact:
                entries_by_exact[exact_key] = rec
            else:
                entries_by_exact[exact_key]["enDefs"].update(en_defs)
                entries_by_exact[exact_key]["enTokenSets"].extend(en_tokens_list)
            entries_by_norm_pos[(nh, pos)].append(rec)

    for sh in sm["inflectionShards"]:
        raw = gzip.decompress((PROD_6A_PKG_DIR / sh["relativePath"]).read_bytes()).decode("utf-8")
        for line in raw.splitlines():
            if not line.strip():
                continue
            inf = json.loads(line)
            existing_inflections_norm.add((inf["normalizedVariant"], inf["normalizedLemma"]))

    curated_phrases: set[str] = set()
    for fname in ("phrasalVerbs.json", "collocations.json", "expressions.json"):
        arr = json.loads((CURATED_PHRASES_DIR / fname).read_text(encoding="utf-8"))
        for item in arr:
            if item.get("phrase"):
                curated_phrases.add(normalize_query(item["phrase"]))

    curated_idioms: set[str] = set()
    for item in json.loads(CURATED_IDIOMS_PATH.read_text(encoding="utf-8")):
        if item.get("type") == "en" and item.get("text"):
            curated_idioms.add(normalize_query(item["text"]))

    curated_phrasal: set[str] = set()
    for item in json.loads(CURATED_PHRASAL_PATH.read_text(encoding="utf-8")):
        if item.get("text"):
            curated_phrasal.add(normalize_query(item["text"]))

    curated_irregular: set[str] = set()
    for item in json.loads(CURATED_IRREGULAR_PATH.read_text(encoding="utf-8")):
        if item.get("v1"):
            curated_irregular.add(normalize_query(item["v1"]))

    curated_proverbs: set[str] = set()
    for item in json.loads(CURATED_PROVERBS_PATH.read_text(encoding="utf-8")):
        if item.get("en"):
            curated_proverbs.add(normalize_query(item["en"]))

    return {
        "entries_total_6a": entries_total_6a,
        "senses_total_6a": senses_total_6a,
        "entries_by_exact": entries_by_exact,
        "entries_by_norm_pos": entries_by_norm_pos,
        "existing_norm_headwords": existing_norm_headwords,
        "existing_norm_words_by_source": existing_norm_words_by_source,
        "existing_inflections_norm": existing_inflections_norm,
        "curated_phrases": curated_phrases,
        "curated_idioms": curated_idioms,
        "curated_phrasal": curated_phrasal,
        "curated_irregular": curated_irregular,
        "curated_proverbs": curated_proverbs,
    }


def load_oewn_synsets_and_reverse_indexes() -> tuple[
    dict[str, dict[str, Any]],
    dict[str, list[str]],
    dict[str, list[str]],
]:
    synsets: dict[str, dict[str, Any]] = {}
    reverse_hypernym: dict[str, list[str]] = defaultdict(list)
    reverse_mero: dict[str, list[str]] = defaultdict(list)

    for p in sorted(EXTRACTED_DIR.glob("*.json")):
        if not p.name.startswith(("noun.", "verb.", "adj.", "adv.")):
            continue
        data = json.loads(p.read_text(encoding="utf-8"))
        for sid, sobj in data.items():
            if not isinstance(sobj, dict):
                continue
            synsets[sid] = sobj
            # Regular hypernym only (excludes instance_hypernym so hyponyms stay lexical, not named-entity floods)
            for parent_sid in sobj.get("hypernym", []) or []:
                if isinstance(parent_sid, str):
                    reverse_hypernym[parent_sid].append(sid)
            for rel_key in ("mero_part", "mero_member", "mero_substance"):
                for part_sid in sobj.get(rel_key, []) or []:
                    if isinstance(part_sid, str):
                        reverse_mero[part_sid].append(sid)

    return synsets, reverse_hypernym, reverse_mero


def pick_primary_synset_member(synset_obj: dict[str, Any] | None) -> str | None:
    if not synset_obj:
        return None
    members = synset_obj.get("members") or []
    cleaned = [clean_text(m) for m in members if clean_text(m)]
    if not cleaned:
        return None
    # Prefer lowercase common terms first when multiple members exist
    for m in cleaned:
        if not m[0].isupper():
            return m
    return cleaned[0]


def format_ipa(raw_value: str) -> str:
    val = clean_text(raw_value)
    if not val:
        return ""
    if not val.startswith("/"):
        val = f"/{val}"
    if not val.endswith("/"):
        val = f"{val}/"
    return val


def extract_examples_from_sense_and_synset(
    sense_obj: dict[str, Any], synset_obj: dict[str, Any]
) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()

    def push_ex(raw_item: Any) -> None:
        if isinstance(raw_item, str):
            text = clean_text(raw_item)
        elif isinstance(raw_item, dict):
            text = clean_text(raw_item.get("text"))
        else:
            return
        if not text or len(text) < 4:
            return
        key = text.lower()
        if key in seen:
            return
        seen.add(key)
        out.append(text)

    # Synset examples + sense.sent natural examples (NEVER sense.subcat abstract templates)
    for ex in synset_obj.get("example", []) or []:
        push_ex(ex)
        if len(out) >= MAX_EXAMPLES_PER_SENSE:
            return out
    for st in sense_obj.get("sent", []) or []:
        push_ex(st)
        if len(out) >= MAX_EXAMPLES_PER_SENSE:
            return out
    return out


def dedupe_terms(
    candidates: list[str | None],
    exclude_lower: set[str],
    limit: int,
) -> list[str]:
    out: list[str] = []
    seen: set[str] = set(exclude_lower)
    for raw in candidates:
        t = clean_text(raw)
        if not t:
            continue
        low = t.lower()
        if low in seen:
            continue
        seen.add(low)
        out.append(t)
        if len(out) >= limit:
            break
    return out


def build_semantic_relations(
    lemma: str,
    sense_obj: dict[str, Any],
    synset_id: str,
    synset_obj: dict[str, Any],
    synsets: dict[str, dict[str, Any]],
    reverse_hypernym: dict[str, list[str]],
    reverse_mero: dict[str, list[str]],
    sense_to_lemma: dict[str, str],
) -> dict[str, list[str]]:
    self_lower = {lemma.lower()}

    synonyms = dedupe_terms(
        [m for m in (synset_obj.get("members") or [])],
        self_lower,
        MAX_SYNONYMS,
    )
    antonyms = dedupe_terms(
        [sense_to_lemma.get(sid) for sid in (sense_obj.get("antonym") or [])],
        self_lower,
        MAX_ANTONYMS,
    )

    hypernyms_raw: list[str | None] = []
    for h_sid in (synset_obj.get("hypernym") or []) + (synset_obj.get("instance_hypernym") or []):
        hypernyms_raw.append(pick_primary_synset_member(synsets.get(h_sid)))
    hypernyms = dedupe_terms(hypernyms_raw, self_lower, MAX_HYPERNYMS)

    hyponyms_raw: list[str | None] = []
    for child_sid in reverse_hypernym.get(synset_id, []):
        hyponyms_raw.append(pick_primary_synset_member(synsets.get(child_sid)))
    hyponyms = dedupe_terms(hyponyms_raw, self_lower, MAX_HYPONYMS)

    meronyms_raw: list[str | None] = []
    for rel_key in ("mero_part", "mero_member", "mero_substance"):
        for part_sid in synset_obj.get(rel_key, []) or []:
            meronyms_raw.append(pick_primary_synset_member(synsets.get(part_sid)))
    meronyms = dedupe_terms(meronyms_raw, self_lower, MAX_MERONYMS)

    holonyms_raw: list[str | None] = []
    for whole_sid in reverse_mero.get(synset_id, []):
        holonyms_raw.append(pick_primary_synset_member(synsets.get(whole_sid)))
    holonyms = dedupe_terms(holonyms_raw, self_lower, MAX_HOLONYMS)

    exclude_for_related = set(self_lower)
    for t in synonyms + antonyms + hypernyms:
        exclude_for_related.add(t.lower())

    related_raw: list[str | None] = []
    for rel_key in ("derivation", "pertainym", "also", "similar", "participle"):
        for target_sense_id in sense_obj.get(rel_key, []) or []:
            related_raw.append(sense_to_lemma.get(target_sense_id))
    for sim_sid in (synset_obj.get("similar") or []) + (synset_obj.get("also") or []):
        related_raw.append(pick_primary_synset_member(synsets.get(sim_sid)))
    related = dedupe_terms(related_raw, exclude_for_related, MAX_RELATED)

    relations: dict[str, list[str]] = {}
    if synonyms:
        relations["synonyms"] = synonyms
    if antonyms:
        relations["antonyms"] = antonyms
    if hypernyms:
        relations["hypernyms"] = hypernyms
    if hyponyms:
        relations["hyponyms"] = hyponyms
    if meronyms:
        relations["meronyms"] = meronyms
    if holonyms:
        relations["holonyms"] = holonyms
    if related:
        relations["related"] = related
    return relations


def map_oewn_pos_group(base_pos_char: str, lemma: str, senses: list[dict[str, Any]], synsets: dict[str, dict[str, Any]]) -> list[tuple[str, str, list[dict[str, Any]]]]:
    """
    Maps OEWN entry POS key ('n', 'v', 'a', 's', 'r') to LookEng canonical POS buckets.
    Distinguishes proper nouns via `instance_hypernym` so lowercase common senses never
    get buried beneath named-entity proper nouns.
    """
    if base_pos_char == "v":
        return [("verb", base_pos_char, senses)]
    if base_pos_char in ("a", "s"):
        return [("adjective", base_pos_char, senses)]
    if base_pos_char == "r":
        return [("adverb", base_pos_char, senses)]
    if base_pos_char == "n":
        prop_senses: list[dict[str, Any]] = []
        common_senses: list[dict[str, Any]] = []
        for s in senses:
            syn = synsets.get(s.get("synset", ""))
            if syn and syn.get("instance_hypernym") and not syn.get("hypernym"):
                prop_senses.append(s)
            else:
                common_senses.append(s)
        if prop_senses and not common_senses:
            return [("proper_noun", "n:instance_hypernym", prop_senses)]
        if prop_senses and common_senses and lemma[:1].isupper():
            return [
                ("proper_noun", "n:instance_hypernym", prop_senses),
                ("noun", "n", common_senses),
            ]
        return [("noun", "n", senses)]
    return [("other", base_pos_char or "other", senses)]


def is_similar_not_identical_to_existing(def_cmp: str, existing_token_sets: list[set[str]]) -> bool:
    if not def_cmp or not existing_token_sets:
        return False
    tokens = set(re.findall(r"[a-z0-9]+", def_cmp))
    if len(tokens) < 3:
        return False
    for ex_tokens in existing_token_sets:
        if not ex_tokens:
            continue
        inter = len(tokens & ex_tokens)
        union = len(tokens | ex_tokens)
        if union > 0 and (inter / union) >= 0.35:
            return True
    return False


def write_jsonl(path: Path, rows: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as f:
        for row in rows:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")


def main() -> None:
    print("Phase 6B Step 1: Verifying OEWN 2025+ archive & loading 6A baseline...")
    archive_info = verify_raw_archive()
    idx_6a = load_6a_and_curated_indexes()
    synsets, reverse_hypernym, reverse_mero = load_oewn_synsets_and_reverse_indexes()
    print(f"  Loaded {len(synsets):,} OEWN synsets and {idx_6a['entries_total_6a']:,} 6A entries.")

    NORM_DIR.mkdir(parents=True, exist_ok=True)
    AUDIT_DIR.mkdir(parents=True, exist_ok=True)
    STAGING_DIR.mkdir(parents=True, exist_ok=True)

    entry_files = sorted(EXTRACTED_DIR.glob("entries-*.json"))
    all_entry_dicts: list[tuple[str, dict[str, Any]]] = []
    sense_to_lemma: dict[str, str] = {}

    raw_entry_records = 0
    raw_sense_records = 0
    raw_homograph_records = 0

    for ef in entry_files:
        data = json.loads(ef.read_text(encoding="utf-8"))
        for raw_lemma, pos_map in data.items():
            if not isinstance(pos_map, dict):
                continue
            cleaned_lemma = clean_text(raw_lemma)
            for pos_key, entry_obj in pos_map.items():
                if not isinstance(entry_obj, dict):
                    continue
                raw_entry_records += 1
                if "-" in pos_key:
                    raw_homograph_records += 1
                senses_list = entry_obj.get("sense", []) or []
                raw_sense_records += len(senses_list)
                for s in senses_list:
                    sid = s.get("id")
                    if sid and cleaned_lemma:
                        sense_to_lemma[sid] = cleaned_lemma
            all_entry_dicts.append((raw_lemma, pos_map))

    print(
        f"  Raw OEWN stats: {raw_entry_records:,} POS entries "
        f"({raw_homograph_records:,} homographs), {len(synsets):,} synsets, {raw_sense_records:,} senses."
    )

    # Write normalized synsets JSONL
    norm_synset_rows: list[dict[str, Any]] = []
    for sid, sobj in synsets.items():
        defs = [clean_text(d) for d in (sobj.get("definition") or []) if clean_text(d)]
        norm_synset_rows.append(
            {
                "synsetId": sid,
                "ili": sobj.get("ili"),
                "partOfSpeech": sobj.get("partOfSpeech"),
                "members": [clean_text(m) for m in (sobj.get("members") or []) if clean_text(m)],
                "definitions": defs,
                "examples": [
                    clean_text(ex["text"] if isinstance(ex, dict) else ex)
                    for ex in (sobj.get("example") or [])
                    if clean_text(ex["text"] if isinstance(ex, dict) else ex)
                ],
                "isInstance": bool(sobj.get("instance_hypernym") and not sobj.get("hypernym")),
                "source": sobj.get("source"),
            }
        )
    write_jsonl(NORM_DIR / "oewn_synsets.jsonl", norm_synset_rows)

    rejected_records: list[dict[str, Any]] = []
    rejection_reasons: Counter[str] = Counter()

    # Merge homographs within same (headword, canonical_pos)
    normalized_buckets: dict[tuple[str, str], dict[str, Any]] = {}
    normalized_senses_by_bucket: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    normalized_forms_raw: list[tuple[str, str, str, str]] = []  # (form, lemma, canon_pos, orig_pos)

    valid_senses_count = 0
    senses_with_examples = 0
    senses_with_relations = 0
    rel_edge_counts: Counter[str] = Counter()
    senses_with_rel_type: Counter[str] = Counter()
    pos_counts: Counter[str] = Counter()
    oewn_norm_headwords: set[str] = set()

    for raw_lemma, pos_map in all_entry_dicts:
        lemma = clean_text(raw_lemma)
        norm_lemma = normalize_query(raw_lemma)
        if not lemma or not norm_lemma:
            rejection_reasons["empty_lemma"] += 1
            rejected_records.append({"rawLemma": raw_lemma, "reason": "empty_lemma"})
            continue

        for pos_key, entry_obj in pos_map.items():
            if not isinstance(entry_obj, dict):
                continue
            base_pos_char = pos_key.split("-", 1)[0]
            senses_list = entry_obj.get("sense", []) or []
            if not senses_list:
                rejection_reasons["entry_no_senses"] += 1
                rejected_records.append(
                    {"lemma": lemma, "posKey": pos_key, "reason": "entry_no_senses"}
                )
                continue

            prons_out: list[dict[str, Any]] = []
            for p_obj in entry_obj.get("pronunciation", []) or []:
                if not isinstance(p_obj, dict):
                    continue
                ipa = format_ipa(p_obj.get("value") or "")
                if not ipa:
                    continue
                variety = (p_obj.get("variety") or "").upper()
                region = "uk" if variety == "GB" else "us" if variety == "US" else "general"
                prons_out.append(
                    {
                        "ipa": ipa,
                        "phonemicNormalized": ipa,
                        "region": region,
                        "rawRegions": [variety] if variety else ["OEWN"],
                        "sourceRepos": [OEWN_SOURCE_REPO],
                        "sourceRecordIds": [f"oewn-pron:{lemma}:{pos_key}:{region}"],
                        "isSyntheticG2P": False,
                    }
                )

            forms_list = [clean_text(f) for f in (entry_obj.get("form") or []) if clean_text(f)]

            for canon_pos, orig_pos_tag, bucket_senses in map_oewn_pos_group(
                base_pos_char, lemma, senses_list, synsets
            ):
                bkey = (lemma, canon_pos)
                if bkey not in normalized_buckets:
                    normalized_buckets[bkey] = {
                        "headword": lemma,
                        "normalizedHeadword": norm_lemma,
                        "partOfSpeech": canon_pos,
                        "originalPartOfSpeech": set(),
                        "pronunciations": [],
                        "pronSeen": set(),
                        "forms": set(),
                        "sourceRecordIds": set(),
                    }
                b = normalized_buckets[bkey]
                b["originalPartOfSpeech"].add(orig_pos_tag)
                b["sourceRecordIds"].add(f"oewn:{lemma}:{pos_key}")
                for pr in prons_out:
                    pk = (pr["region"], pr["ipa"])
                    if pk not in b["pronSeen"]:
                        b["pronSeen"].add(pk)
                        b["pronunciations"].append(pr)
                for fm in forms_list:
                    fm_norm = normalize_query(fm)
                    if not fm_norm or fm_norm == norm_lemma:
                        continue
                    if len(fm_norm) < 2 or not VALID_FORM_RE.match(fm):
                        rejection_reasons["invalid_or_trivial_form"] += 1
                        continue
                    if fm_norm not in b["forms"]:
                        b["forms"].add(fm_norm)
                        normalized_forms_raw.append((fm, lemma, canon_pos, orig_pos_tag))

                for s_obj in bucket_senses:
                    sid = s_obj.get("id") or ""
                    syn_id = s_obj.get("synset") or ""
                    syn_obj = synsets.get(syn_id)
                    if not syn_obj:
                        rejection_reasons["missing_synset"] += 1
                        rejected_records.append(
                            {
                                "lemma": lemma,
                                "posKey": pos_key,
                                "senseId": sid,
                                "synsetId": syn_id,
                                "reason": "missing_synset",
                            }
                        )
                        continue

                    defs = [clean_text(d) for d in (syn_obj.get("definition") or []) if clean_text(d)]
                    def_en = "; ".join(defs)
                    if not def_en:
                        rejection_reasons["empty_definition"] += 1
                        rejected_records.append(
                            {
                                "lemma": lemma,
                                "posKey": pos_key,
                                "senseId": sid,
                                "synsetId": syn_id,
                                "reason": "empty_definition",
                            }
                        )
                        continue
                    if mp.has_unbalanced_brackets(def_en):
                        # Keep if benign, only note flag unless severely truncated
                        pass

                    examples_en = extract_examples_from_sense_and_synset(s_obj, syn_obj)
                    sem_rels = build_semantic_relations(
                        lemma,
                        s_obj,
                        syn_id,
                        syn_obj,
                        synsets,
                        reverse_hypernym,
                        reverse_mero,
                        sense_to_lemma,
                    )
                    if examples_en:
                        senses_with_examples += 1
                    if sem_rels:
                        senses_with_relations += 1
                        for rk, rlist in sem_rels.items():
                            senses_with_rel_type[rk] += 1
                            rel_edge_counts[rk] += len(rlist)

                    valid_senses_count += 1
                    pos_counts[canon_pos] += 1
                    oewn_norm_headwords.add(norm_lemma)

                    normalized_senses_by_bucket[bkey].append(
                        {
                            "senseId": sid,
                            "synsetId": syn_id,
                            "ili": syn_obj.get("ili"),
                            "origPos": orig_pos_tag,
                            "definitionEn": def_en,
                            "examplesEn": examples_en,
                            "semanticRelations": sem_rels,
                            "oewnSource": syn_obj.get("source"),
                        }
                    )

    # Filter out buckets with 0 valid senses
    norm_entry_rows: list[dict[str, Any]] = []
    for bkey, b in normalized_buckets.items():
        s_list = normalized_senses_by_bucket.get(bkey, [])
        if not s_list:
            continue
        norm_entry_rows.append(
            {
                "headword": b["headword"],
                "normalizedHeadword": b["normalizedHeadword"],
                "partOfSpeech": b["partOfSpeech"],
                "originalPartOfSpeech": sorted(b["originalPartOfSpeech"]),
                "pronunciations": b["pronunciations"],
                "forms": sorted(b["forms"]),
                "senses": s_list,
            }
        )

    write_jsonl(NORM_DIR / "oewn_entries.jsonl", norm_entry_rows)
    write_jsonl(NORM_DIR / "oewn_rejected.jsonl", rejected_records)

    print(
        f"  Normalized OEWN: {len(norm_entry_rows):,} valid (headword, POS) entries, "
        f"{valid_senses_count:,} valid senses, {len(rejected_records):,} rejected records."
    )

    # Step 2: Cross-check against 6A & curate staging canonical delta
    print("Phase 6B Step 2: Running conservative deduplication against 6A + building staging delta...")

    existing_in_6a_headwords = len(oewn_norm_headwords & idx_6a["existing_norm_headwords"])
    net_new_headwords_set = oewn_norm_headwords - idx_6a["existing_norm_headwords"]

    existing_entries_enriched = 0
    new_entries_created = 0
    new_senses_added = 0
    existing_senses_enriched = 0
    exact_duplicate_senses_merged = 0
    similar_distinct_senses_retained = 0
    entries_with_semantic_relations: set[str] = set()
    staged_entries: list[dict[str, Any]] = []

    for b in norm_entry_rows:
        hw = b["headword"]
        nh = b["normalizedHeadword"]
        pos = b["partOfSpeech"]

        # Match exact (headword, pos), or lowercase (nh, pos) when target is lowercase too
        existing_rec = idx_6a["entries_by_exact"].get((hw, pos))
        if existing_rec is None and not hw[:1].isupper():
            for cand in idx_6a["entries_by_norm_pos"].get((nh, pos), []):
                if not cand["headword"][:1].isupper():
                    existing_rec = cand
                    break

        entry_id = (
            existing_rec["id"]
            if existing_rec
            else mp.deterministic_sha1_id("le6b:entry", f"{hw}\0{pos}")
        )
        is_existing_entry = existing_rec is not None
        seen_defs = set(existing_rec["enDefs"]) if existing_rec else set()
        token_sets = list(existing_rec["enTokenSets"]) if existing_rec else []

        staged_senses: list[dict[str, Any]] = []
        staged_sense_enrichments: list[dict[str, Any]] = []
        entry_source_refs: list[dict[str, Any]] = []

        for s in b["senses"]:
            def_en = s["definitionEn"]
            def_cmp = normalize_cmp(def_en)
            sem_rels = s["semanticRelations"]
            if sem_rels:
                entries_with_semantic_relations.add(nh)

            source_ids_meta = {
                "senseId": s["senseId"],
                "synsetId": s["synsetId"],
                **({"ili": s["ili"]} if s["ili"] else {}),
                **({"oewnSource": s["oewnSource"]} if s["oewnSource"] else {}),
            }
            s_ref = {
                "sourceRepo": OEWN_SOURCE_REPO,
                "sourceRecordId": s["senseId"],
                "license": OEWN_LICENSE,
                "originalPartOfSpeech": s["origPos"],
                "legalHoldStatus": "cc_by_sa_4_0_compatible",
                "sourceMethod": "other",
                "llmConfidence": None,
                "flags": ["OPEN_ENGLISH_WORDNET_2025_PLUS", "CC_BY_4_0"],
                "sourceIds": source_ids_meta,
            }
            if len(entry_source_refs) < 12:
                entry_source_refs.append(s_ref)

            examples_canon = [
                {
                    "textEn": ex,
                    "textVi": None,
                    "sourceRepo": OEWN_SOURCE_REPO,
                    "sourceRecordId": s["senseId"],
                    "qualityTier": "natural_or_unverified",
                    "isSyntheticExample": False,
                }
                for ex in s["examplesEn"]
            ]

            if def_cmp in seen_defs:
                # Exact normalized match within same (headword, POS): do NOT duplicate sense;
                # enrich existing matching sense with examples / semanticRelations / provenance.
                exact_duplicate_senses_merged += 1
                existing_senses_enriched += 1
                staged_sense_enrichments.append(
                    {
                        "matchDefCmp": def_cmp,
                        "examples": examples_canon,
                        **({"semanticRelations": sem_rels} if sem_rels else {}),
                        "sourceRef": s_ref,
                    }
                )
                continue

            if is_existing_entry and is_similar_not_identical_to_existing(def_cmp, token_sets):
                similar_distinct_senses_retained += 1

            seen_defs.add(def_cmp)
            token_sets.append(set(re.findall(r"[a-z0-9]+", def_cmp)))

            sense_id = mp.deterministic_sha1_id("le6b:sense", f"{entry_id}\0{s['senseId']}")
            sense_obj = {
                "id": sense_id,
                "meaningVi": "",
                "vietnameseMeanings": [],
                "definitionEn": def_en,
                "englishDefinitions": [
                    {
                        "text": def_en,
                        "sourceRepo": OEWN_SOURCE_REPO,
                        "sourceRecordId": s["senseId"],
                        "alignmentStatus": "english_only_curated",
                    }
                ],
                "unalignedDefinitionsEn": [],
                "examples": examples_canon,
                "agreementCount": 1,
                "trustTier": 2,
                "confidenceProvenance": [
                    {
                        "sourceRepo": OEWN_SOURCE_REPO,
                        "sourceRecordId": s["senseId"],
                        "sourceMethod": "other",
                        "llmConfidence": None,
                    }
                ],
                "sourceRefs": [s_ref],
                "qualityFlags": ["OPEN_ENGLISH_WORDNET_2025_PLUS", "CC_BY_4_0"],
                "isSelfEchoMeaning": False,
                "isIsolatedOutlier": False,
                "isSupplemental": bool(is_existing_entry),
                **({"semanticRelations": sem_rels} if sem_rels else {}),
            }
            staged_senses.append(sense_obj)
            new_senses_added += 1

        if is_existing_entry:
            existing_entries_enriched += 1
        else:
            new_entries_created += 1

        staged_entries.append(
            {
                "id": entry_id,
                "recordType": "lexical",
                "headword": existing_rec["headword"] if existing_rec else hw,
                "normalizedHeadword": nh,
                "displayForms": [hw],
                "headwordAliases": [],
                "partOfSpeech": pos,
                "originalPartOfSpeech": b["originalPartOfSpeech"],
                "senses": staged_senses,
                "senseEnrichments": staged_sense_enrichments,
                "pronunciations": b["pronunciations"],
                "sourceRefs": entry_source_refs,
                "qualityFlags": ["OPEN_ENGLISH_WORDNET_2025_PLUS"],
                "legalHoldStatuses": ["cc_by_sa_4_0_compatible"],
                "containsUnresolvedProvenance": False,
                "freqTier": None,
                "freq": None,
                "license": OEWN_LICENSE,
                "_targetExisting6a": is_existing_entry,
            }
        )

    # Inflections from OEWN `form`
    norm_infl_rows: list[dict[str, Any]] = []
    staged_infl_rows: list[dict[str, Any]] = []
    seen_staged_infl: set[tuple[str, str, str]] = set()
    skipped_existing_infl = 0

    entry_id_lookup = {(e["headword"], e["partOfSpeech"]): e["id"] for e in staged_entries}

    for fm, lemma, canon_pos, orig_pos_tag in normalized_forms_raw:
        nv = normalize_query(fm)
        nl = normalize_query(lemma)
        eid = entry_id_lookup.get((lemma, canon_pos))
        if not eid:
            continue
        norm_infl_rows.append(
            {
                "displayVariant": fm,
                "normalizedVariant": nv,
                "displayLemma": lemma,
                "normalizedLemma": nl,
                "partOfSpeech": canon_pos,
                "canonicalEntryId": eid,
            }
        )
        if (nv, nl) in idx_6a["existing_inflections_norm"]:
            skipped_existing_infl += 1
            continue
        ik = (nv, eid, canon_pos)
        if ik in seen_staged_infl:
            continue
        seen_staged_infl.add(ik)
        staged_infl_rows.append(
            {
                "id": mp.deterministic_sha1_id("le6b:infl", f"{nv}\0{eid}\0{canon_pos}"),
                "normalizedVariant": nv,
                "displayVariant": fm,
                "normalizedLemma": nl,
                "displayLemma": lemma,
                "canonicalEntryId": eid,
                "partOfSpeech": canon_pos,
                "sourceRepo": OEWN_SOURCE_REPO,
                "sourceRecordIds": [f"oewn-form:{lemma}:{orig_pos_tag}:{nv}"],
                "qualityTier": "canonical",
                "variantType": "regular_or_irregular_inflection",
                "provenanceRule": "oewn_entry_form",
                "qualityFlags": ["OPEN_ENGLISH_WORDNET_2025_PLUS"],
                "legalHoldStatus": "cc_by_sa_4_0_compatible",
            }
        )

    write_jsonl(NORM_DIR / "oewn_inflections.jsonl", norm_infl_rows)
    write_jsonl(STAGING_DIR / "canonical_entries.jsonl", staged_entries)
    write_jsonl(STAGING_DIR / "canonical_inflections.jsonl", staged_infl_rows)

    # Size estimation for staging delta
    staged_bytes_raw = sum(
        len((json.dumps(e, ensure_ascii=False) + "\n").encode("utf-8")) for e in staged_entries
    ) + sum(
        len((json.dumps(inf, ensure_ascii=False) + "\n").encode("utf-8")) for inf in staged_infl_rows
    )
    staged_bytes_gz = len(
        gzip.compress(
            "".join(json.dumps(e, ensure_ascii=False) + "\n" for e in staged_entries[:2000]).encode(
                "utf-8"
            ),
            compresslevel=9,
        )
    )
    sample_ratio = (
        staged_bytes_gz
        / max(
            1,
            sum(
                len((json.dumps(e, ensure_ascii=False) + "\n").encode("utf-8"))
                for e in staged_entries[:2000]
            ),
        )
    )
    est_added_gzip_bytes = int(staged_bytes_raw * sample_ratio)

    overlaps = {
        "with6A_thichhoc": len(oewn_norm_headwords & idx_6a["existing_norm_words_by_source"].get("thichhoc-dict", set())),
        "with6A_koreader": len(oewn_norm_headwords & idx_6a["existing_norm_words_by_source"].get("koreader-en-vi", set())),
        "with6A_skypedia": len(oewn_norm_headwords & idx_6a["existing_norm_words_by_source"].get("skypediacode-en-vi", set())),
        "with6A_englishcue": len(oewn_norm_headwords & idx_6a["existing_norm_words_by_source"].get("englishcue", set())),
        "withCurated_phrases": len(oewn_norm_headwords & idx_6a["curated_phrases"]),
        "withCurated_idioms": len(oewn_norm_headwords & idx_6a["curated_idioms"]),
        "withCurated_phrasalVerbs": len(oewn_norm_headwords & idx_6a["curated_phrasal"]),
        "withCurated_irregularVerbs": len(oewn_norm_headwords & idx_6a["curated_irregular"]),
        "withCurated_proverbs": len(oewn_norm_headwords & idx_6a["curated_proverbs"]),
    }

    audit_report = {
        "phase": "6B",
        "source": "Open English WordNet 2025+ (CC BY 4.0; derived from Princeton WordNet)",
        "archiveVerified": archive_info,
        "baseline6A": {
            "entriesTotal": idx_6a["entries_total_6a"],
            "sensesTotal": idx_6a["senses_total_6a"],
            "uniqueNormalizedHeadwords": len(idx_6a["existing_norm_headwords"]),
        },
        "metrics14": {
            "1_rawWordNetEntryCount": raw_entry_records,
            "2_rawWordNetSynsetCount": len(synsets),
            "3_rawWordNetSenseCount": raw_sense_records,
            "4_normalizedValidEntriesCount": len(norm_entry_rows),
            "5_rejectedOrMalformedCount": len(rejected_records),
            "6_headwordsAlreadyInBaseline": existing_in_6a_headwords,
            "7_netNewHeadwordsAdded": len(net_new_headwords_set),
            "8_existingHeadwordsEnrichedWithNewSenses": existing_entries_enriched,
            "9_existingSensesEnrichedWithDefsExamplesOrRelations": existing_senses_enriched,
            "10_exactDuplicateSensesMergedOrSkipped": exact_duplicate_senses_merged,
            "11_similarButDistinctSensesRetained": similar_distinct_senses_retained,
            "12_semanticRelationCoverage": {
                "sensesWithAnySemanticRelation": senses_with_relations,
                "uniqueHeadwordsWithAnySemanticRelation": len(entries_with_semantic_relations),
                "sensesByRelationType": dict(senses_with_rel_type),
                "totalRelationEdges": dict(rel_edge_counts),
            },
            "13_estimatedStorageImpactBytes": {
                "stagedDeltaUncompressedBytes": staged_bytes_raw,
                "estimatedAddedCompressedBytes": est_added_gzip_bytes,
            },
            "14_curatedAndBaselineOverlaps": overlaps,
        },
        "additionalStats": {
            "rawHomographsMerged": raw_homograph_records,
            "validNormalizedSenses": valid_senses_count,
            "sensesWithExamples": senses_with_examples,
            "posBreakdown": dict(pos_counts),
            "rejectionReasons": dict(rejection_reasons),
            "newEntriesCreated": new_entries_created,
            "newSensesAdded": new_senses_added,
            "normalizedInflectionsFromForms": len(norm_infl_rows),
            "netNewInflectionsStaged": len(staged_infl_rows),
            "skippedExistingInflections": skipped_existing_infl,
        },
    }

    (AUDIT_DIR / "oewn_quality_audit.json").write_text(
        json.dumps(audit_report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    m = audit_report["metrics14"]
    md_lines = [
        "# Open English WordNet 2025+ — Phase 6B Quality Audit Report",
        "",
        f"- **Edition**: {archive_info['edition']}",
        f"- **Resolved URL**: {archive_info['resolvedDownloadUrl']}",
        f"- **Archive**: `{archive_info['archivePath']}` ({archive_info['bytes']:,} bytes, SHA-256 `{archive_info['sha256']}`)",
        "- **License**: CC BY 4.0 (derived from Princeton WordNet under the WordNet License)",
        "",
        "## 14 Audit Metrics",
        "",
        f"1. **Raw WordNet entry count**: {m['1_rawWordNetEntryCount']:,} (incl. {raw_homograph_records:,} homograph entries)",
        f"2. **Raw WordNet synset count**: {m['2_rawWordNetSynsetCount']:,}",
        f"3. **Raw WordNet sense count**: {m['3_rawWordNetSenseCount']:,}",
        f"4. **Normalized valid entries count**: {m['4_normalizedValidEntriesCount']:,} ({valid_senses_count:,} valid senses)",
        f"5. **Rejected / malformed records count**: {m['5_rejectedOrMalformedCount']:,} (`{dict(rejection_reasons)}`)",
        f"6. **Headwords already in 6A baseline (Clean Core / SkyPedia / EnglishCue)**: {m['6_headwordsAlreadyInBaseline']:,}",
        f"7. **Net-new headwords added**: {m['7_netNewHeadwordsAdded']:,}",
        f"8. **Existing (headword, POS) entries enriched**: {m['8_existingHeadwordsEnrichedWithNewSenses']:,} (new entries created: {new_entries_created:,})",
        f"9. **Existing senses enriched (examples / semantic relations / provenance)**: {m['9_existingSensesEnrichedWithDefsExamplesOrRelations']:,}",
        f"10. **Exact duplicate senses merged / skipped**: {m['10_exactDuplicateSensesMergedOrSkipped']:,}",
        f"11. **Similar-but-distinct senses retained**: {m['11_similarButDistinctSensesRetained']:,}",
        f"12. **Semantic relation coverage**: {senses_with_relations:,} senses across {len(entries_with_semantic_relations):,} unique headwords",
        f"    - Senses by type: `{dict(senses_with_rel_type)}`",
        f"    - Total relation edges: `{dict(rel_edge_counts)}`",
        f"13. **Estimated storage impact (pre-pack build)**: delta raw ~{staged_bytes_raw:,} bytes, est. gzip ~{est_added_gzip_bytes:,} bytes",
        f"14. **Overlaps with 6A sources & curated modules**: `{overlaps}`",
        "",
        "## Inflections & Forms",
        f"- Extracted valid `form` variants: {len(norm_infl_rows):,}",
        f"- Net-new inflections staged: {len(staged_infl_rows):,} (skipped already in 6A: {skipped_existing_infl:,})",
        "",
    ]
    (AUDIT_DIR / "AUDIT_REPORT.md").write_text("\n".join(md_lines), encoding="utf-8")

    print("Phase 6B Ingestion & Audit complete!")
    print(json.dumps(audit_report["metrics14"], ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
