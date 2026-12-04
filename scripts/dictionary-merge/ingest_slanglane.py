#!/usr/bin/env python3
"""
LookEng Phase 6C — SlangLane Dataset Audit, Normalization, Safety Classification & Staging
=========================================================================================
Reads ONLY the verified official SlangLane CC BY 4.0 summary dataset snapshot in:
  data-sources/slanglane/raw/dataset.jsonl
  (cross-checked against dataset.csv & search-index.json via manifest.json)

Performs:
  Stage A: Integrity & schema audit (hashes, sizes, release_id, checked_at, duplicates)
  Stage B: Cross-source comparison against LookEng 6B.1.0-personal-oewn & curated modules
  Stage C: Grounded normalization (summary cleaning, grounded POS, aliases, provenance)
  Stage D: Content safety classification (sfw, informal, vulgar, offensive, mature) &
           explicit documented rejections (no silent drops)

Outputs:
  data-sources/slanglane/normalized/slanglane_entries.jsonl
  data-sources/slanglane/normalized/slanglane_rejected.jsonl
  data-sources/slanglane/staging/canonical_entries.jsonl
  data-sources/slanglane/staging/canonical_inflections.jsonl
  data-sources/slanglane/audit/slanglane_quality_audit.json
  data-sources/slanglane/audit/AUDIT_REPORT.md
"""

from __future__ import annotations

import csv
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

SL_DIR = ROOT / "data-sources" / "slanglane"
RAW_DIR = SL_DIR / "raw"
NORM_DIR = SL_DIR / "normalized"
STAGING_DIR = SL_DIR / "staging"
AUDIT_DIR = SL_DIR / "audit"
MANIFEST_PATH = SL_DIR / "manifest.json"

PROD_6B_PKG_DIR = ROOT / "data-sources" / "offline-dictionary-personal-6b" / "packages"
CURATED_PHRASES_DIR = ROOT / "src" / "data" / "phrases"
CURATED_IDIOMS_PATH = ROOT / "src" / "data" / "idioms.json"
CURATED_PHRASAL_PATH = ROOT / "src" / "data" / "phrasalVerbs.json"
CURATED_IRREGULAR_PATH = ROOT / "src" / "data" / "irregularVerbs.json"
CURATED_PROVERBS_PATH = ROOT / "src" / "data" / "proverbs.json"

SLANGLANE_REPO = "slanglane"
SLANGLANE_LICENSE = "CC BY 4.0"

CATEGORY_VI_MAP = {
    "internet": "Internet",
    "gaming": "Gaming",
    "social": "Mạng xã hội",
    "texting": "Nhắn tin",
    "workplace": "Công sở",
    "regional": "Phương ngữ / Vùng miền",
    "digital": "Văn hóa số",
    "communication": "Giao tiếp",
    "fandom": "Cộng đồng fan",
    "pets": "Thú cưng",
    "aesthetics": "Phong cách",
    "mature": "Người lớn",
}

# Explicit Stage D exclusion rules (documented in rejected.jsonl + audit report)
NUMERIC_LEETSPEAK_SLUGS = {"437737", "80085"}
SELF_HARM_EXCLUSION_SLUGS = {
    "988twt",
    "shed",
    "shedtwt",
    "shtwt",
    "suibait",
    "cat-scratch",
    "fruit-ninja-champion",
}
EXTREMIST_OR_CSAM_EXCLUSION_SLUGS = {
    "pedobaiting",
    "pedojacket",
    "nazifur",
    "jq",
}

VULGAR_WORD_RE = re.compile(
    r"\b(fuck|fucking|motherfucking|shit|bullshit|asshole|bitch|cunt|dick|cock|pussy|goddamned)\b|\b(d\*\*\*|f\*\*\*|s\*\*\*)\b",
    re.I,
)
ADULT_CONTENT_RE = re.compile(
    r"\b(porn|pornography|pornographic|pornhub|onlyfans|masturbat|ejaculat|erotic|sexual intercourse|sexually|bdsm|paraphilia|boobs|breasts|penis|vagina|buttocks|herpes|joint|mdma|adderall|psychedelic|number 69|number 420|kill myself|commit suicide)\b",
    re.I,
)
OFFENSIVE_REGISTER_RE = re.compile(
    r"\b(pejorative|derogatory|offensive|insult|extremist|slur|mocking|dismissive)\b",
    re.I,
)
INFORMAL_REGISTER_RE = re.compile(
    r"\b(informal|slang|colloquial|conversational|casual|playful|internet|meme|teasing|absurd|context-dependent|social media|gaming|affectionate|cutesy|understated|emerging)\b",
    re.I,
)
ABBREV_SUMMARY_RE = re.compile(
    r"\b(abbreviates|abbreviation|acronym|initialism|short for|stands for)\b",
    re.I,
)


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
        .replace("‑", "-")
    )
    text = re.sub(r"[\x00-\x1f\x7f]", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def normalize_query(raw: str) -> str:
    return clean_text(raw).lower()


def normalize_cmp(raw: str | None) -> str:
    if not isinstance(raw, str):
        return ""
    t = normalize_query(raw)
    t = re.sub(r"[.;,!?]+$", "", t).strip()
    return t


def tokenize(text: str) -> set[str]:
    stopwords = {
        "a", "an", "the", "of", "to", "in", "on", "for", "and", "or", "by", "with",
        "is", "are", "be", "being", "that", "this", "who", "someone", "something",
        "person", "used", "when", "way", "as", "it", "one", "from", "at", "about",
    }
    return {w for w in re.findall(r"[a-z0-9]+", text.lower()) if w not in stopwords and len(w) > 1}


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def verify_raw_snapshot() -> dict[str, Any]:
    if not MANIFEST_PATH.exists():
        raise FileNotFoundError(f"Missing SlangLane manifest: {MANIFEST_PATH}")
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    verified_files: dict[str, Any] = {}
    for key, meta in manifest["rawFiles"].items():
        path = SL_DIR / meta["relativePath"]
        if not path.exists():
            raise FileNotFoundError(f"Missing raw file: {path}")
        actual_bytes = path.stat().st_size
        actual_sha = sha256_file(path)
        if actual_bytes != meta["bytes"] or actual_sha != meta["sha256"]:
            raise RuntimeError(
                f"Integrity mismatch for {key}: bytes={actual_bytes} vs {meta['bytes']}, "
                f"sha={actual_sha} vs {meta['sha256']}"
            )
        verified_files[key] = {
            "url": meta["url"],
            "relativePath": str(path.relative_to(ROOT)),
            "bytes": actual_bytes,
            "sha256": actual_sha,
        }
    return {
        "sourceId": manifest["sourceId"],
        "releaseId": manifest["releaseId"],
        "snapshotCheckedAt": manifest["snapshotCheckedAt"],
        "downloadedAt": manifest["downloadedAt"],
        "etag": manifest["etag"],
        "license": manifest["license"],
        "files": verified_files,
    }


def clean_slanglane_summary(term: str, aliases: list[str], raw_summary: str) -> str:
    s = clean_text(raw_summary)
    term_variants = {normalize_query(term)} | {normalize_query(a) for a in aliases if clean_text(a)}

    # Strip "In plain English, "<term>": <meaning>"
    m_plain = re.match(r'^In plain English,\s*"?([^":]+?)"?:\s*(.+)$', s, flags=re.I)
    if m_plain:
        prefix_norm = normalize_query(m_plain.group(1))
        if prefix_norm in term_variants or prefix_norm.rstrip(".") in term_variants:
            s = m_plain.group(2).strip()

    # Strip "<term>: <meaning>"
    if ":" in s:
        head_part, rest_part = s.split(":", 1)
        if normalize_query(head_part) in term_variants and rest_part.strip():
            s = rest_part.strip()

    # Fix awkward double punctuation like "?." or "!."
    s = re.sub(r"([?!])\.$", r"\1", s).strip()
    if s and s[0].islower() and len(s) > 1 and not s.startswith("i "):
        # Preserve acronyms/URLs, capitalize lowercase prose start cleanly
        if re.match(r"^[a-z][a-z\s,'\"-]", s):
            s = s[0].upper() + s[1:]
    return s


def infer_grounded_pos(term: str, raw_summary: str, cleaned_summary: str) -> str:
    clean_t = clean_text(term)
    # 1. Grounded abbreviations / acronyms
    if ABBREV_SUMMARY_RE.search(raw_summary):
        return "abbreviation"
    if re.fullmatch(r"[A-Z0-9][A-Z0-9;./&'-]{1,}", clean_t) and sum(1 for c in clean_t if c.isupper()) >= 2:
        return "abbreviation"
    # 2. Multi-word expressions
    if " " in clean_t:
        return "phrase"
    # 3. Otherwise do NOT guess/fabricate POS when SlangLane did not supply one
    return "other"


def classify_safety_and_register(rec: dict[str, Any], cleaned_summary: str) -> tuple[str, str, bool, str | None]:
    slug = clean_text(rec.get("slug")).lower()
    term = clean_text(rec.get("term"))
    raw_summary = clean_text(rec.get("summary"))
    cat = clean_text(rec.get("category")).lower()
    reg = clean_text(rec.get("register"))
    mat = clean_text(rec.get("maturity")).lower()

    if not term or not raw_summary:
        return ("rejected", "mature", False, "missing_term_or_summary")
    if clean_text(rec.get("license")).upper() not in ("CC-BY-4.0", "CC BY 4.0"):
        return ("rejected", "mature", False, "unexpected_license")
    if slug in NUMERIC_LEETSPEAK_SLUGS or re.fullmatch(r"[\d\W]+", term):
        return ("rejected", "mature", False, "numeric_leetspeak_low_learning_value")
    if slug in SELF_HARM_EXCLUSION_SLUGS:
        return ("rejected", "mature", False, "self_harm_or_suicide_exclusion")
    if slug in EXTREMIST_OR_CSAM_EXCLUSION_SLUGS:
        return ("rejected", "mature", False, "csam_or_extremist_hate_exclusion")

    combined_text = f"{term} || {raw_summary} || {cleaned_summary} || {reg}"

    # Strong profanity -> vulgar (excluded from default learning lists)
    if VULGAR_WORD_RE.search(combined_text):
        return ("vulgar", "mature", False, None)

    # Mature / adult / sexual / substance / suicide-slang -> mature
    if mat == "mature" or cat == "mature" or ADULT_CONTENT_RE.search(combined_text):
        return ("mature", "mature", False, None)

    # Offensive / derogatory / pejorative / extremist warning -> offensive
    if OFFENSIVE_REGISTER_RE.search(reg) or re.search(r"\bextremist\b", combined_text, re.I):
        return ("offensive", "general", False, None)

    # Informal / conversational / slang
    if INFORMAL_REGISTER_RE.search(reg) or cat in CATEGORY_VI_MAP:
        return ("informal", "general", True, None)

    return ("sfw", "general", True, None)


def build_sense_labels(
    category: str,
    register: str,
    safety_tier: str,
    regions: list[str],
) -> list[str]:
    labels: list[str] = []
    cat_vi = CATEGORY_VI_MAP.get(category.lower())
    if cat_vi and cat_vi != "Người lớn":
        labels.append(f"Tiếng lóng · {cat_vi}")
    else:
        labels.append("Tiếng lóng")

    specific_regions = [r for r in regions if r and r.lower() != "online"]
    if specific_regions:
        labels.append(f"Khu vực: {', '.join(specific_regions)}")

    if safety_tier == "mature":
        labels.append("18+ · Nội dung người lớn")
    elif safety_tier == "vulgar":
        labels.append("Ngôn ngữ thô tục")
    elif safety_tier == "offensive":
        labels.append("Nhạy cảm / Có thể gây xúc phạm")
    elif "workplace" in category.lower() or "conversational" in register.lower():
        labels.append("Khẩu ngữ đời thường")
    elif register and register.lower() not in ("informal", "context-dependent"):
        # Preserve rich SlangLane register hint succinctly when concise
        if len(register) <= 44:
            labels.append(register)

    return labels[:3]


def load_6b_and_curated_indexes() -> dict[str, Any]:
    sm_path = PROD_6B_PKG_DIR / "shard-manifest.json"
    if not sm_path.exists():
        raise FileNotFoundError(f"Missing 6B shard manifest: {sm_path}")
    sm = json.loads(sm_path.read_text(encoding="utf-8"))

    entries_by_exact_norm: dict[str, list[dict[str, Any]]] = defaultdict(list)
    existing_norm_headwords: set[str] = set()
    existing_inflections: dict[str, list[str]] = defaultdict(list)
    entries_total_6b = 0
    senses_total_6b = 0

    for sh in sm["entryShards"]:
        raw = gzip.decompress((PROD_6B_PKG_DIR / sh["relativePath"]).read_bytes()).decode("utf-8")
        for line in raw.splitlines():
            if not line.strip():
                continue
            e = json.loads(line)
            if e.get("recordType") == "attribution_meta":
                continue
            entries_total_6b += 1
            nh = e["normalizedHeadword"]
            hw = e["headword"]
            pos = e.get("partOfSpeech") or "other"
            existing_norm_headwords.add(nh)

            en_defs: set[str] = set()
            en_tokens: list[set[str]] = []
            for s in e.get("senses", []):
                senses_total_6b += 1
                for txt in [s.get("definitionEn"), *(ed.get("text") for ed in s.get("englishDefinitions", []))]:
                    dc = normalize_cmp(txt)
                    if dc:
                        en_defs.add(dc)
                        toks = tokenize(dc)
                        if toks:
                            en_tokens.append(toks)

            entries_by_exact_norm[nh].append(
                {
                    "id": e["id"],
                    "headword": hw,
                    "normalizedHeadword": nh,
                    "partOfSpeech": pos,
                    "isProper": pos == "proper_noun" or (hw[:1].isupper() and not hw.isupper()),
                    "enDefs": en_defs,
                    "enTokenSets": en_tokens,
                }
            )

    for sh in sm["inflectionShards"]:
        raw = gzip.decompress((PROD_6B_PKG_DIR / sh["relativePath"]).read_bytes()).decode("utf-8")
        for line in raw.splitlines():
            if not line.strip():
                continue
            inf = json.loads(line)
            existing_inflections[inf["normalizedVariant"]].append(inf["normalizedLemma"])

    curated_sets: dict[str, set[str]] = defaultdict(set)
    for fname in ("phrasalVerbs.json", "collocations.json", "expressions.json"):
        for item in json.loads((CURATED_PHRASES_DIR / fname).read_text(encoding="utf-8")):
            if item.get("phrase"):
                curated_sets["phrases"].add(normalize_query(item["phrase"]))
    for item in json.loads(CURATED_IDIOMS_PATH.read_text(encoding="utf-8")):
        if item.get("type") == "en" and item.get("text"):
            curated_sets["idioms"].add(normalize_query(item["text"]))
    for item in json.loads(CURATED_PHRASAL_PATH.read_text(encoding="utf-8")):
        if item.get("text"):
            curated_sets["phrasalVerbs"].add(normalize_query(item["text"]))
    for item in json.loads(CURATED_IRREGULAR_PATH.read_text(encoding="utf-8")):
        if item.get("v1"):
            curated_sets["irregularVerbs"].add(normalize_query(item["v1"]))
    for item in json.loads(CURATED_PROVERBS_PATH.read_text(encoding="utf-8")):
        if item.get("en"):
            curated_sets["proverbs"].add(normalize_query(item["en"]))

    return {
        "datasetVersion6B": sm["datasetVersion"],
        "entriesTotal6B": entries_total_6b,
        "sensesTotal6B": senses_total_6b,
        "entriesByNorm": entries_by_exact_norm,
        "existingNormHeadwords": existing_norm_headwords,
        "existingInflections": existing_inflections,
        "curatedSets": curated_sets,
    }


def choose_target_6b_entry(candidates: list[dict[str, Any]], inferred_pos: str) -> dict[str, Any]:
    # Prefer lowercase common entries over Proper Nouns, and matching POS if present
    def score(c: dict[str, Any]) -> tuple[int, int, str]:
        proper_pen = 1 if c["isProper"] else 0
        pos_match = 0 if c["partOfSpeech"] == inferred_pos else 1
        return (proper_pen, pos_match, c["id"])

    return min(candidates, key=score)


def ingest_slanglane() -> dict[str, Any]:
    print("Phase 6C Stage A: Verifying SlangLane raw snapshot integrity...")
    snapshot = verify_raw_snapshot()

    jsonl_path = RAW_DIR / "dataset.jsonl"
    csv_path = RAW_DIR / "dataset.csv"
    si_path = RAW_DIR / "search-index.json"

    raw_jsonl = [json.loads(l) for l in jsonl_path.read_text(encoding="utf-8").splitlines() if l.strip()]
    with csv_path.open("r", encoding="utf-8", newline="") as f:
        raw_csv = list(csv.DictReader(f))
    raw_si = json.loads(si_path.read_text(encoding="utf-8"))

    if len(raw_jsonl) != len(raw_csv) or len(raw_jsonl) != len(raw_si.get("terms", [])):
        raise RuntimeError(
            f"Raw format count mismatch: jsonl={len(raw_jsonl)}, csv={len(raw_csv)}, search-index={len(raw_si.get('terms', []))}"
        )

    print("Phase 6C Stage B: Loading LookEng 6B.1.0-personal-oewn & curated indexes...")
    idx = load_6b_and_curated_indexes()
    entries_by_norm = idx["entriesByNorm"]

    NORM_DIR.mkdir(parents=True, exist_ok=True)
    STAGING_DIR.mkdir(parents=True, exist_ok=True)
    AUDIT_DIR.mkdir(parents=True, exist_ok=True)

    seen_slugs: set[str] = set()
    seen_norm_terms: set[str] = set()

    normalized_records: list[dict[str, Any]] = []
    rejected_records: list[dict[str, Any]] = []
    staged_entries: list[dict[str, Any]] = []
    staged_inflections: list[dict[str, Any]] = []

    classification_counts = Counter()
    rejection_counts = Counter()
    safety_counts = Counter()
    category_counts = Counter()
    region_counts = Counter()
    maturity_counts = Counter()
    register_tier_counts = Counter()
    curated_overlaps = Counter()

    alias_total_raw = 0
    alias_same_as_headword = 0
    alias_match_existing_6b = 0
    alias_staged_inflections = 0
    similar_but_distinct_count = 0

    for row in raw_jsonl:
        slug = clean_text(row.get("slug")).lower()
        term = clean_text(row.get("term"))
        norm_term = normalize_query(term)
        raw_aliases = [clean_text(a) for a in (row.get("aliases") or []) if clean_text(a)]
        alias_total_raw += len(raw_aliases)
        raw_summary = clean_text(row.get("summary"))
        cleaned_summary = clean_slanglane_summary(term, raw_aliases, raw_summary)

        if slug in seen_slugs or norm_term in seen_norm_terms:
            rejection_counts["duplicate_in_raw"] += 1
            rejected_records.append(
                {
                    "slug": slug,
                    "term": term,
                    "rejectionReason": "duplicate_in_raw",
                    "raw": row,
                }
            )
            continue
        seen_slugs.add(slug)
        seen_norm_terms.add(norm_term)

        safety_tier, effective_maturity, suitable_default, reject_reason = classify_safety_and_register(
            row, cleaned_summary
        )
        if safety_tier == "rejected" or reject_reason:
            rejection_counts[reject_reason or "rejected"] += 1
            rejected_records.append(
                {
                    "slug": slug,
                    "term": term,
                    "category": row.get("category"),
                    "register": row.get("register"),
                    "maturity": row.get("maturity"),
                    "summary": raw_summary,
                    "rejectionReason": reject_reason,
                }
            )
            continue

        cat = clean_text(row.get("category")).lower() or "internet"
        reg_raw = clean_text(row.get("register")) or "informal"
        regions = [clean_text(r) for r in (row.get("regions") or []) if clean_text(r)]
        checked_at = clean_text(row.get("checked_at"))
        published_at = clean_text(row.get("published_at"))
        canonical_url = clean_text(row.get("canonical_url"))
        release_id = clean_text(row.get("release_id")) or snapshot["releaseId"]

        category_counts[cat] += 1
        safety_counts[safety_tier] += 1
        maturity_counts[effective_maturity] += 1
        register_tier_counts[reg_raw.lower() if reg_raw.lower() in ("informal", "context-dependent", "informal conversational") else "specialized_descriptive"] += 1
        for rg in regions:
            region_counts[rg] += 1

        for cname, cset in idx["curatedSets"].items():
            if norm_term in cset:
                curated_overlaps[cname] += 1

        # Deduplicate aliases (preserve case-distinct forms, skip identical normalized headword)
        distinct_aliases: list[str] = []
        seen_alias_norm: set[str] = set()
        for al in raw_aliases:
            al_norm = normalize_query(al)
            if not al_norm:
                continue
            if al_norm == norm_term:
                alias_same_as_headword += 1
                continue
            if al_norm not in seen_alias_norm:
                seen_alias_norm.add(al_norm)
                distinct_aliases.append(al)

        inferred_pos = infer_grounded_pos(term, raw_summary, cleaned_summary)
        candidates_6b = entries_by_norm.get(norm_term, [])
        def_cmp = normalize_cmp(cleaned_summary)
        def_toks = tokenize(cleaned_summary)

        # Stage B classification against LookEng 6B
        is_exact_dup = False
        is_similar_distinct = False
        target_entry_id: str | None = None

        if candidates_6b:
            all_defs_6b = set()
            all_toks_6b = []
            for c in candidates_6b:
                all_defs_6b.update(c["enDefs"])
                all_toks_6b.extend(c["enTokenSets"])

            if def_cmp in all_defs_6b:
                is_exact_dup = True
            elif def_toks:
                best_jacc = 0.0
                for bt in all_toks_6b:
                    union = def_toks | bt
                    if union:
                        jacc = len(def_toks & bt) / len(union)
                        if jacc > best_jacc:
                            best_jacc = jacc
                if best_jacc >= 0.75:
                    is_exact_dup = True
                elif best_jacc >= 0.45:
                    is_similar_distinct = True

            chosen = choose_target_6b_entry(candidates_6b, inferred_pos)
            target_entry_id = chosen["id"]
            if is_exact_dup:
                classification_counts["exact_duplicate"] += 1
            else:
                classification_counts["existing_headword_new_slang_sense"] += 1
                if is_similar_distinct:
                    similar_but_distinct_count += 1
        else:
            # Check whether any alias matches an existing 6B headword
            matched_alias_headword = any(normalize_query(al) in entries_by_norm for al in distinct_aliases)
            if matched_alias_headword:
                alias_match_existing_6b += 1
            classification_counts["new_headword"] += 1

        labels = build_sense_labels(cat, reg_raw, safety_tier, regions)
        entry_id = target_entry_id or f"sl:{slug}"
        sense_id = f"sl_sense:{slug}"

        slang_meta = {
            "category": cat,
            "register": reg_raw,
            "maturity": effective_maturity,
            "safetyTier": safety_tier,
            "regions": regions,
            "suitableForDefaultLearningList": suitable_default,
            "releaseId": release_id,
            "checkedAt": checked_at,
            "canonicalUrl": canonical_url,
        }

        source_ref = {
            "sourceRepo": SLANGLANE_REPO,
            "sourceRecordId": slug,
            "license": SLANGLANE_LICENSE,
            "originalPartOfSpeech": inferred_pos,
            "legalHoldStatus": "cc_by_sa_4_0_compatible",
            "sourceMethod": "other",
            "llmConfidence": None,
            "flags": [f"slanglane:{cat}", f"safety:{safety_tier}"],
            "sourceIds": {
                "slug": slug,
                "releaseId": release_id,
                "checkedAt": checked_at,
                "canonicalUrl": canonical_url,
            },
        }

        sense_obj = {
            "id": sense_id,
            "meaningVi": "",
            "vietnameseMeanings": [],
            "definitionEn": cleaned_summary,
            "englishDefinitions": [
                {
                    "text": cleaned_summary,
                    "sourceRepo": SLANGLANE_REPO,
                    "sourceRecordId": slug,
                    "alignmentStatus": "slanglane_summary_cc_by_4_0",
                }
            ],
            "unalignedDefinitionsEn": [cleaned_summary],
            "examples": [],
            "agreementCount": 1,
            "trustTier": 2,
            "confidenceProvenance": [
                {
                    "sourceRepo": SLANGLANE_REPO,
                    "sourceRecordId": slug,
                    "sourceMethod": "other",
                    "llmConfidence": None,
                }
            ],
            "sourceRefs": [source_ref],
            "qualityFlags": [f"slanglane_{safety_tier}"],
            "isSelfEchoMeaning": False,
            "isIsolatedOutlier": False,
            "isSupplemental": True,
            "labels": labels,
            "slangMeta": slang_meta,
        }

        norm_rec = {
            "slug": slug,
            "term": term,
            "normalizedHeadword": norm_term,
            "aliases": distinct_aliases,
            "rawAliasesCount": len(raw_aliases),
            "partOfSpeech": inferred_pos,
            "rawSummary": raw_summary,
            "cleanedSummary": cleaned_summary,
            "category": cat,
            "register": reg_raw,
            "maturityRaw": row.get("maturity"),
            "maturityEffective": effective_maturity,
            "safetyTier": safety_tier,
            "suitableForDefaultLearningList": suitable_default,
            "regions": regions,
            "publishedAt": published_at,
            "checkedAt": checked_at,
            "canonicalUrl": canonical_url,
            "releaseId": release_id,
            "license": SLANGLANE_LICENSE,
            "comparisonClass": (
                "exact_duplicate"
                if is_exact_dup
                else "existing_headword_new_slang_sense"
                if target_entry_id
                else "new_headword"
            ),
            "similarButDistinct": is_similar_distinct,
            "targetExisting6bId": target_entry_id,
        }
        normalized_records.append(norm_rec)

        staged_entry = {
            "id": entry_id,
            "recordType": "lexical",
            "headword": term,
            "normalizedHeadword": norm_term,
            "displayForms": [term],
            "headwordAliases": distinct_aliases,
            "partOfSpeech": inferred_pos,
            "originalPartOfSpeech": [cat],
            "senses": [] if is_exact_dup else [sense_obj],
            "pronunciations": [],
            "sourceRefs": [source_ref],
            "qualityFlags": [f"slanglane_{safety_tier}"],
            "legalHoldStatuses": ["cc_by_sa_4_0_compatible"],
            "containsUnresolvedProvenance": False,
            "freqTier": None,
            "freq": None,
            "license": SLANGLANE_LICENSE,
            "_targetExisting6b": target_entry_id,
            "_exactDuplicateSkipSense": is_exact_dup,
        }
        staged_entries.append(staged_entry)

        # Stage cross-form aliases as canonical inflection lookups
        for al in distinct_aliases:
            al_norm = normalize_query(al)
            alias_staged_inflections += 1
            staged_inflections.append(
                {
                    "id": f"sl_alias:{slug}:{hashlib.sha1(al_norm.encode('utf-8')).hexdigest()[:10]}",
                    "normalizedVariant": al_norm,
                    "displayVariant": al,
                    "normalizedLemma": norm_term,
                    "displayLemma": term,
                    "canonicalEntryId": entry_id,
                    "partOfSpeech": inferred_pos,
                    "sourceRepo": SLANGLANE_REPO,
                    "sourceRecordIds": [slug],
                    "qualityTier": "canonical",
                    "variantType": "multiword_alias",
                    "provenanceRule": "slanglane_official_alias",
                    "qualityFlags": ["slanglane_alias"],
                    "legalHoldStatus": "cc_by_sa_4_0_compatible",
                }
            )

    (NORM_DIR / "slanglane_entries.jsonl").write_text(
        "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in normalized_records),
        encoding="utf-8",
    )
    (NORM_DIR / "slanglane_rejected.jsonl").write_text(
        "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rejected_records),
        encoding="utf-8",
    )
    (STAGING_DIR / "canonical_entries.jsonl").write_text(
        "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in staged_entries),
        encoding="utf-8",
    )
    (STAGING_DIR / "canonical_inflections.jsonl").write_text(
        "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in staged_inflections),
        encoding="utf-8",
    )

    audit_report = {
        "phase": "6C",
        "source": "SlangLane Summary Dataset (CC BY 4.0)",
        "snapshot": snapshot,
        "baseline6B": {
            "datasetVersion": idx["datasetVersion6B"],
            "entriesTotal": idx["entriesTotal6B"],
            "sensesTotal": idx["sensesTotal6B"],
        },
        "counts": {
            "rawRecords": len(raw_jsonl),
            "validNormalizedRecords": len(normalized_records),
            "rejectedRecords": len(rejected_records),
            "rejectionReasons": dict(rejection_counts),
            "exactDuplicatesSkippedSense": classification_counts["exact_duplicate"],
            "existingHeadwordNewSlangSense": classification_counts["existing_headword_new_slang_sense"],
            "similarButDistinctRetained": similar_but_distinct_count,
            "newHeadwords": classification_counts["new_headword"],
            "rawAliasesTotal": alias_total_raw,
            "aliasesSameAsHeadwordCase": alias_same_as_headword,
            "distinctCrossFormAliases": alias_staged_inflections,
            "aliasesMatchingExisting6bHeadword": alias_match_existing_6b,
        },
        "distributions": {
            "category": dict(category_counts.most_common()),
            "safetyTier": dict(safety_counts.most_common()),
            "maturityEffective": dict(maturity_counts.most_common()),
            "registerBuckets": dict(register_tier_counts.most_common()),
            "regions": dict(region_counts.most_common()),
            "curatedOverlaps": dict(curated_overlaps),
        },
    }
    (AUDIT_DIR / "slanglane_quality_audit.json").write_text(
        json.dumps(audit_report, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    md_lines = [
        "# LookEng Phase 6C — SlangLane Dataset Audit Report",
        "",
        f"- **Release ID:** `{snapshot['releaseId']}` (`checked_at`: `{snapshot['snapshotCheckedAt']}`)",
        f"- **License:** `{snapshot['license']}` (`https://slanglane.com/data`)",
        f"- **Raw Records:** `{len(raw_jsonl):,}`",
        f"- **Valid Normalized Records:** `{len(normalized_records):,}`",
        f"- **Rejected Records:** `{len(rejected_records):,}` ({dict(rejection_counts)})",
        f"- **New Headwords:** `{classification_counts['new_headword']:,}`",
        f"- **Existing 6B Headwords Enriched w/ Slang Sense:** `{classification_counts['existing_headword_new_slang_sense']:,}` (including `{similar_but_distinct_count:,}` similar-but-distinct retained)",
        f"- **Exact Duplicates (sense skipped):** `{classification_counts['exact_duplicate']:,}`",
        f"- **Cross-form Aliases Staged:** `{alias_staged_inflections:,}` (raw aliases `{alias_total_raw:,}`, case-only aliases `{alias_same_as_headword:,}`)",
        "",
        "## Safety & Maturity Distribution",
        *(f"- `{k}`: `{v:,}`" for k, v in safety_counts.most_common()),
        "",
        "## Category Distribution",
        *(f"- `{k}`: `{v:,}`" for k, v in category_counts.most_common()),
        "",
        "## Region Distribution",
        *(f"- `{k}`: `{v:,}`" for k, v in region_counts.most_common()),
        "",
        "## Rejected Records (Stage D)",
    ]
    for rej in rejected_records:
        md_lines.append(f"- `{rej['term']}` (`{rej['slug']}`): `{rej['rejectionReason']}`")
    (AUDIT_DIR / "AUDIT_REPORT.md").write_text("\n".join(md_lines) + "\n", encoding="utf-8")

    print(json.dumps(audit_report["counts"], indent=2))
    print("Safety:", dict(safety_counts))
    print("Categories:", dict(category_counts))
    print("Regions:", dict(region_counts))
    return audit_report


if __name__ == "__main__":
    ingest_slanglane()
