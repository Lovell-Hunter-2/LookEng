#!/usr/bin/env python3
"""
LookEng Phase 4A — Three-Source Dictionary Canonical Merge Prototype
====================================================================
Deterministic 6-stage staging pipeline combining:
  1. data-sources/koreader-en-vi/entries.jsonl
  2. data-sources/thichhoc-dict/entries.jsonl (+ raw /tmp/thichhoc-dict metadata rejoin)
  3. data-sources/skypediacode-en-vi/entries.jsonl (+ raw /tmp/skypediacode-dict pron regions)

Produces staging artifacts ONLY under data-sources/merge-prototype-4a/.
Does NOT modify source directories, LookEng UI, src/, service workers, or IndexedDB.
"""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3
import sys
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
DATA_SOURCES = ROOT / "data-sources"
OUT_DIR = DATA_SOURCES / "merge-prototype-4a"

THICHHOC_RAW_DIR = Path("/tmp/thichhoc-dict/dict-en-vi/data/entries")
SKYPEDIA_DB_PATH = Path("/tmp/skypediacode-dict/dictionary_en_vi.db")

SOURCE_FILES = {
    "skypediacode-en-vi": {
        "entries": DATA_SOURCES / "skypediacode-en-vi" / "entries.jsonl",
        "manifest": DATA_SOURCES / "skypediacode-en-vi" / "manifest.json",
        "expected_sha256": "2e55e57c8879465b2d0fa367e451a618a4be10a8aad91c354a5b215e2914852e",
        "expected_records": 171357,
        "commit": "1b702312fa422f0bf85a805c0e0cbc7dc2122237",
    },
    "thichhoc-dict": {
        "entries": DATA_SOURCES / "thichhoc-dict" / "entries.jsonl",
        "manifest": DATA_SOURCES / "thichhoc-dict" / "manifest.json",
        "expected_sha256": "3868b9521a5d76a13b557400bcbb88957868db0ae7ac5be286c95ae1e15ee1c0",
        "expected_records": 182139,
        "commit": "4d6e92e8bcf8e3e762410c2b0a9f98fea8e62e5b",
    },
    "koreader-en-vi": {
        "entries": DATA_SOURCES / "koreader-en-vi" / "entries.jsonl",
        "manifest": DATA_SOURCES / "koreader-en-vi" / "manifest.json",
        "expected_sha256": "d61e366793518e917e0b4e99f4fbc98dda8a2c9eba0ec39cd482141c80a76c2f",
        "expected_records": 19538,
        "commit": "9548d7e8e49414592e408b8575e3226f81d7cf77",
    },
}

VALID_CANONICAL_POS = {
    "noun",
    "proper_noun",
    "verb",
    "phrasal_verb",
    "adjective",
    "adverb",
    "pronoun",
    "preposition",
    "conjunction",
    "interjection",
    "determiner",
    "numeral",
    "idiom",
    "phrase",
    "abbreviation",
    "prefix",
    "suffix",
    "affix",
    "particle",
    "article",
    "other",
}

THICHHOC_POS_MAP = {
    "n": "noun",
    "noun": "noun",
    "v": "verb",
    "verb": "verb",
    "adj": "adjective",
    "adjective": "adjective",
    "adv": "adverb",
    "adverb": "adverb",
}

VI_DIACRITIC_RE = re.compile(
    r"[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ"
    r"ÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ]"
)
BRAILLE_RE = re.compile(r"[\u2800-\u28FF]")
HTML_TAG_CHECK_RE = re.compile(r"<[a-zA-Z/][^>]*>")

SYNTHETIC_EXAMPLE_TEMPLATES = [
    re.compile(p, re.I)
    for p in [
        r"^(?:She|He) saw the .+ yesterday\.$",
        r"^The .+ played a key role\.$",
        r"^They discussed the .+ today\.$",
        r"^The .+ was useful in class\.$",
        r"^The .+ was important at work\.$",
        r"^He kept the .+ on the desk\.$",
        r"^An? .+ helped the team\.$",
        r"^The .+ appeared in the report\.$",
        r"^They worked .+ all day\.$",
        r"^She spoke .+ during the meeting\.$",
        r"^I read the note .+\.$",
        r"^She answered .+ and smiled\.$",
        r"^Her answer seemed .+ to me\.$",
        r"^The team finished .+ and left\.$",
        r"^The .+ result helped everyone\.$",
        r"^He moved .+ through the crowd\.$",
        r"^His voice stayed .+ all night\.$",
        r"^The room felt .+ after cleaning\.$",
        r"^The plan looked .+ in practice\.$",
        r"^He learned to .+ the tool\.$",
        r"^The team had to .+ the system\.$",
        r"^They .+ the data carefully\.$",
        r"^The .+ option was chosen\.$",
        r"^Please .+ the note for me\.$",
        r"^He will .+ the files later\.$",
        r"^She tried to .+ the issue(?:\s+quickly)?\.$",
        r"^We can .+ the result quickly\.$",
        r"^He kept the .+ in a drawer\.$",
        r"^She saw the .+ near the door\.$",
        r"^He left .+ after lunch\.$",
        r"^The .+ was mentioned in the report\.$",
        r"^People say .+ in old texts\.$",
        r"^He used .+ in the letter\.$",
        r"^The old form .+ appears in texts\.$",
        r"^The word .+ was common long ago\.$",
        r"^The phrase .+ still sounds natural\.$",
        r"^He can .+ the file later\.$",
        r"^They will .+ the report tomorrow\.$",
        r"^The .+ sounded clear\.$",
        r"^The word .+ is used in English\.$",
        r"^The prefix .+ appears in many words\.$",
        r"^The suffix .+ appears in many words\.$",
        r"^The astronomer tracked .+ across the sky\.$",
        r"^This .+ example shows how it works\.$",
    ]
]

VALID_GRADABLE_ADVERB_LEMMAS = {
    "badly", "bright", "clean", "clear", "close", "dear", "deep", "direct",
    "early", "easy", "fain", "fair", "far", "fast", "fine", "firm", "flat",
    "fresh", "full", "hard", "heavy", "high", "jolly", "just", "late", "lief",
    "light", "little", "long", "loose", "loud", "low", "mellow", "mighty",
    "much", "near", "new", "nigh", "often", "plain", "quick", "quiet", "real",
    "right", "rough", "round", "scarce", "sharp", "sheer", "short", "slow",
    "small", "smart", "smooth", "soft", "soon", "sound", "square", "stark",
    "steady", "steep", "stiff", "still", "straight", "strong", "sure", "sweet",
    "thick", "thin", "tight", "warm", "well", "wide", "wild", "wrong",
}

CORRUPTED_SKYPEDIA_MARKUP_RE = re.compile(r"\[\[(?:oành|thộng)\[[^\]]+\]\]\]", re.I)
SKYPEDIA_MARKUP_RE = re.compile(r"<[^>]+>|\[\[|\]\]|<=>|-->")
SKYPEDIA_LEADING_PUNCT_RE = re.compile(r"^[;,:\]]+")
SKYPEDIA_EMPTY_CROSSREF_RE = re.compile(r"^(?:xem|như)\s*$", re.I)
EN_PROSE_MEANING_RE = re.compile(
    r"^(?:by\s+public|we'd:|condominium|rent\s+tribunal|scratch\s+race|talky\s+play|"
    r"bag\s+stacker|sand\s+stemming|hand\s+stowing)",
    re.I,
)
VI_PAREN_RE = re.compile(r"\([^)]*\)")
VI_PUNCT_RE = re.compile(r"""[“”"'`.,;!?:/\\()\[\]{}–—-]""")
VI_CLASSIFIER_RE = re.compile(
    r"^(?:(?:một|những|các|cái|con|chiếc|quả|trái|việc|sự|để|là)\s+)+", re.I
)
NON_ASCII_RE = re.compile(r"[^\x00-\x7F]")
ARCHAIC_SYN_RE = re.compile(r"(?:st|eth|d'ye|'d)$", re.I)
ORDINAL_ID_RE = re.compile(r"^(.*):(\d{2})$")


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def nfc(s: str) -> str:
    return unicodedata.normalize("NFC", s)


def normalize_headword_key(raw: str) -> str:
    s = nfc(raw).replace("’", "'").replace("‘", "'").strip()
    return re.sub(r"\s+", " ", s).lower()


def normalize_canonical_pos(raw_pos: str | None) -> str | None:
    key = (raw_pos or "").strip().lower()
    if not key:
        return None
    if key in THICHHOC_POS_MAP:
        return THICHHOC_POS_MAP[key]
    if key in VALID_CANONICAL_POS:
        return key
    return "other"


def normalize_phonemic_ipa(ipa: str) -> str:
    return re.sub(r"\s+", "", nfc(ipa).replace(".", "")).strip()


def map_skypedia_region(raw_region: str | None) -> str:
    key = (raw_region or "").strip().lower()
    if key in {"bre", "uk", "received-pronunciation"}:
        return "uk"
    if key in {"name", "us", "general-american"}:
        return "us"
    return "general"


def is_synthetic_skypedia_example(example_en: str | None) -> bool:
    if not example_en:
        return False
    trimmed = nfc(example_en).strip()
    if not trimmed:
        return False
    return any(p.match(trimmed) for p in SYNTHETIC_EXAMPLE_TEMPLATES)


def has_unbalanced_brackets(text: str) -> bool:
    parens = 0
    square = 0
    for ch in text:
        if ch == "(":
            parens += 1
        elif ch == ")":
            parens -= 1
        elif ch == "[":
            square += 1
        elif ch == "]":
            square -= 1
        if parens < 0 or square < 0:
            return True
    return parens != 0 or square != 0


def is_self_echo_meaning(meaning_vi: str, headword: str) -> bool:
    norm_m = (
        nfc(meaning_vi)
        .replace("’", "'")
        .replace("‘", "'")
        .rstrip(".!?;: \t\r\n")
        .strip()
        .lower()
    )
    norm_h = normalize_headword_key(headword)
    return bool(norm_m) and norm_m == norm_h


def is_valid_adverb_comparative_variant(lemma: str, variant: str) -> bool:
    low_var = normalize_headword_key(variant)
    if not (low_var.endswith("er") or low_var.endswith("est")):
        return True
    return normalize_headword_key(lemma) in VALID_GRADABLE_ADVERB_LEMMAS


def clean_skypedia_domain_markup(raw_meaning: str) -> tuple[str, bool, bool]:
    had_markup = bool(
        SKYPEDIA_MARKUP_RE.search(raw_meaning)
        or SKYPEDIA_LEADING_PUNCT_RE.match(raw_meaning.strip())
    )
    if CORRUPTED_SKYPEDIA_MARKUP_RE.search(raw_meaning):
        return raw_meaning.strip(), True, True

    s = nfc(raw_meaning).strip()
    s = re.sub(r"\[\[\s*\|?\s*\]\]", "", s)

    def _wiki_repl(m: re.Match[str]) -> str:
        left = m.group(1)
        clean_left = re.sub(r"<([^>]+)>", r"\1", left)
        clean_left = re.sub(r"><+", ", ", clean_left).strip()
        return f"({clean_left})" if clean_left else ""

    s = re.sub(r"\[\[\s*([^|\]]*?)\s*(?:\|\s*[^\]]*)?\]\]", _wiki_repl, s)
    s = re.sub(r"<([a-zA-ZÀ-ỹ\s]+)>", r"(\1)", s)
    s = re.sub(r"^[;,:\]]+\s*", "", s)
    s = re.sub(r"\s+", " ", s).strip()

    stripped_bare = re.sub(r"[()\[\].\s]+", "", s).strip()
    if not stripped_bare or (had_markup and SKYPEDIA_EMPTY_CROSSREF_RE.match(stripped_bare)):
        return s, had_markup, True

    return s, had_markup, False


def normalize_vi_for_cmp(raw: str) -> str:
    s = nfc(raw).lower()
    s = VI_PAREN_RE.sub(" ", s)
    s = VI_PUNCT_RE.sub(" ", s)
    return re.sub(r"\s+", " ", s).strip()


def are_vi_meanings_equivalent(vi_a: str, vi_b: str) -> bool:
    norm_a = normalize_vi_for_cmp(vi_a)
    norm_b = normalize_vi_for_cmp(vi_b)
    if not norm_a or not norm_b:
        return False
    if norm_a == norm_b:
        return True

    core_a = VI_CLASSIFIER_RE.sub("", norm_a).strip()
    core_b = VI_CLASSIFIER_RE.sub("", norm_b).strip()
    if core_a and core_a == core_b:
        return True

    words_a = [w for w in core_a.split(" ") if w]
    words_b = [w for w in core_b.split(" ") if w]
    min_len = min(len(words_a), len(words_b))
    max_len = max(len(words_a), len(words_b))
    if max_len <= 6 and min_len >= 2 and (min_len / max_len) >= 0.75:
        set_a = set(words_a)
        set_b = set(words_b)
        overlap = len(set_a & set_b)
        if overlap / max(len(set_a), len(set_b)) >= 0.85:
            return True
    return False


def deterministic_sha1_id(prefix: str, anchor: str) -> str:
    hx = hashlib.sha1(anchor.encode("utf-8")).hexdigest()[:16]
    return f"{prefix}:{hx}"


def compute_trust_tier(rec: dict[str, Any]) -> int:
    if rec["isSelfEchoMeaning"]:
        return 6
    if "SKY-07_NON_VIETNAMESE_OR_UNACCENTED" in rec["flags"]:
        return 6
    repo = rec["sourceRepo"]
    if repo == "koreader-en-vi":
        return 1
    if repo == "thichhoc-dict":
        if rec["sourceMethod"] == "wiktionary":
            return 1
        conf = rec["llmConfidence"]
        if conf == "high":
            return 2
        if conf == "medium":
            return 4
        if conf == "low":
            return 5
        return 3
    if rec["sourceMethod"] == "physics_curated":
        return 2
    return 3


def verify_source_integrity() -> dict[str, Any]:
    results = {}
    for key, cfg in SOURCE_FILES.items():
        actual_sha = sha256_file(cfg["entries"])
        line_count = sum(1 for _ in cfg["entries"].open("rb"))
        manifest_data = json.loads(cfg["manifest"].read_text(encoding="utf-8"))
        matched_sha = actual_sha == cfg["expected_sha256"]
        matched_cnt = line_count == cfg["expected_records"]
        if not matched_sha or not matched_cnt:
            raise RuntimeError(
                f"Source integrity failure on {key}: sha={actual_sha} count={line_count}"
            )
        results[key] = {
            "entriesPath": str(cfg["entries"].relative_to(ROOT)),
            "manifestPath": str(cfg["manifest"].relative_to(ROOT)),
            "sha256": actual_sha,
            "sha256Verified": True,
            "recordCount": line_count,
            "recordCountVerified": True,
            "upstreamCommit": cfg["commit"],
            "manifestLicense": (
                manifest_data.get("license")
                or (manifest_data.get("source") or {}).get("dataLicense")
                or (manifest_data.get("source") or {}).get("license")
            ),
        }
    return results


def load_thichhoc_raw_index() -> tuple[dict[str, dict[str, Any]], dict[str, int]]:
    if not THICHHOC_RAW_DIR.exists():
        raise FileNotFoundError(f"Missing raw thichhoc shards directory: {THICHHOC_RAW_DIR}")
    raw_by_id: dict[str, dict[str, Any]] = {}
    dup_ids = 0
    files_read = 0
    for p in sorted(THICHHOC_RAW_DIR.glob("*.jsonl")):
        files_read += 1
        with p.open("r", encoding="utf-8") as f:
            for line in f:
                if not line.strip():
                    continue
                obj = json.loads(line)
                eid = obj["id"]
                if eid in raw_by_id:
                    dup_ids += 1
                raw_by_id[eid] = obj
    return raw_by_id, {
        "shardFilesRead": files_read,
        "rawEntriesLoaded": len(raw_by_id),
        "duplicateRawIds": dup_ids,
    }


def load_skypedia_pron_regions() -> dict[tuple[str, str], str]:
    if not SKYPEDIA_DB_PATH.exists():
        return {}
    conn = sqlite3.connect(str(SKYPEDIA_DB_PATH))
    cur = conn.cursor()
    region_rank = {
        "BrE": 1,
        "UK": 2,
        "uk": 3,
        "Received-Pronunciation": 4,
        "": 5,
        "NAmE": 6,
        "US": 7,
        "General-American": 8,
    }
    lookup: dict[tuple[str, str], str] = {}
    for word, ipa, region in cur.execute(
        "SELECT w.word, p.ipa, p.region FROM pronunciations p JOIN words w ON w.id = p.word_id"
    ):
        key = (normalize_headword_key(word), nfc(ipa).strip())
        reg = (region or "").strip()
        if key not in lookup or region_rank.get(reg, 99) < region_rank.get(lookup[key], 99):
            lookup[key] = reg
    conn.close()
    return lookup


def rejoin_thichhoc(
    ext: dict[str, Any], raw_by_id: dict[str, dict[str, Any]]
) -> dict[str, Any]:
    eid = ext["id"]
    if eid == "en:thichhoc:meta":
        raw_meta = raw_by_id.get("en:thichhoc:meta")
        return {
            "matched": raw_meta is not None,
            "ambiguous": False,
            "rawEntryId": raw_meta["id"] if raw_meta else eid,
            "senseIndex": 0,
            "sourceTag": (raw_meta or {}).get("source", "thichhoc"),
            "sourceMethod": "other",
            "llmConfidence": None,
            "freqTier": (raw_meta or {}).get("freq_tier"),
            "freq": (raw_meta or {}).get("freq"),
            "alignedDefinitionEn": None,
            "unalignedDefinitionsEn": [],
            "alignmentStatus": "meta_record",
        }

    candidate = raw_by_id.get(eid)
    sense_index = 0
    if candidate is not None:
        if (
            normalize_headword_key(candidate.get("headword", "")) != ext["normalizedHeadword"]
            or normalize_canonical_pos(candidate.get("pos")) != normalize_canonical_pos(ext.get("partOfSpeech"))
        ):
            candidate = None
    else:
        m = ORDINAL_ID_RE.match(eid)
        if m:
            base_id, ord_str = m.group(1), m.group(2)
            found = raw_by_id.get(base_id)
            if (
                found is not None
                and normalize_headword_key(found.get("headword", "")) == ext["normalizedHeadword"]
                and normalize_canonical_pos(found.get("pos")) == normalize_canonical_pos(ext.get("partOfSpeech"))
            ):
                candidate = found
                sense_index = max(0, int(ord_str) - 1)

    if candidate is None:
        return {
            "matched": False,
            "ambiguous": False,
            "rawEntryId": None,
            "senseIndex": 0,
            "sourceTag": None,
            "sourceMethod": "other",
            "llmConfidence": None,
            "freqTier": None,
            "freq": None,
            "alignedDefinitionEn": ext.get("definitionEn"),
            "unalignedDefinitionsEn": [],
            "alignmentStatus": "unmatched",
        }

    src_tag = candidate.get("source") or ""
    if "wiktionary" in src_tag:
        src_method = "wiktionary"
    elif "llm" in src_tag:
        src_method = "llm"
    else:
        src_method = "other"

    raw_conf = (candidate.get("extra") or {}).get("llm_confidence")
    llm_conf = raw_conf if raw_conf in {"high", "medium", "low"} else None

    senses_vi = [s.strip() for s in (candidate.get("senses_vi") or []) if isinstance(s, str) and s.strip()]
    senses_en = [s.strip() for s in (candidate.get("senses_en") or []) if isinstance(s, str) and s.strip()]
    gloss_en = [s.strip() for s in (candidate.get("gloss_en") or []) if isinstance(s, str) and s.strip()]

    resolved_idx = sense_index
    if resolved_idx >= len(senses_vi) or senses_vi[resolved_idx] != ext["meaningVi"]:
        try:
            resolved_idx = senses_vi.index(ext["meaningVi"])
        except ValueError:
            pass

    aligned_def = None
    unaligned_defs: list[str] = []
    if senses_en and len(senses_en) == len(senses_vi) and resolved_idx < len(senses_en):
        aligned_def = nfc(senses_en[resolved_idx])
        status = "exact_senses_en"
    elif len(senses_vi) == 1 and len(gloss_en) == 1:
        aligned_def = nfc(gloss_en[0])
        status = "single_vi_single_gloss"
    elif gloss_en:
        aligned_def = None
        unaligned_defs = [nfc(g) for g in gloss_en]
        status = "unaligned_multi_gloss_or_multi_vi"
    else:
        status = "no_english_def"

    return {
        "matched": True,
        "ambiguous": False,
        "rawEntryId": candidate["id"],
        "senseIndex": resolved_idx,
        "sourceTag": src_tag or None,
        "sourceMethod": src_method,
        "llmConfidence": llm_conf,
        "freqTier": candidate.get("freq_tier"),
        "freq": candidate.get("freq"),
        "alignedDefinitionEn": aligned_def,
        "unalignedDefinitionsEn": unaligned_defs,
        "alignmentStatus": status,
    }


def classify_koreader_variant(
    variant: str, lemma: str, thichhoc_vars: set[str]
) -> tuple[str, str, str, list[str]]:
    norm_var = normalize_headword_key(variant)
    norm_lemma = normalize_headword_key(lemma)
    if norm_var in thichhoc_vars:
        return "canonical", "shared_inflection", "koreader_shared_with_thichhoc", []
    if NON_ASCII_RE.search(variant):
        return (
            "broad_lookup",
            "non_ascii_variant",
            "koreader_non_ascii_syn",
            ["KOR-04_ARCHAIC_OR_OVERGENERATED_VARIANT"],
        )
    if " " not in norm_lemma and " " in norm_var:
        return (
            "broad_lookup",
            "multiword_alias",
            "koreader_multiword_syn_for_single_headword",
            ["KOR-04_ARCHAIC_OR_OVERGENERATED_VARIANT"],
        )
    if "'" in variant or ARCHAIC_SYN_RE.search(norm_var):
        return (
            "broad_lookup",
            "archaic_or_dialectal",
            "koreader_archaic_or_apostrophe_syn",
            ["KOR-04_ARCHAIC_OR_OVERGENERATED_VARIANT"],
        )
    return (
        "broad_lookup",
        "rule_overgenerated",
        "koreader_uncorroborated_syn_broad_lookup",
        ["KOR-04_ARCHAIC_OR_OVERGENERATED_VARIANT"],
    )


def run_pipeline() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    print("Stage A: Verifying source SHA-256 integrity...")
    integrity_pre = verify_source_integrity()

    print("Stage B: Loading raw thichhoc metadata shards & skypediacode pronunciation regions...")
    thichhoc_raw_by_id, thichhoc_raw_stats = load_thichhoc_raw_index()
    skypedia_pron_regions = load_skypedia_pron_regions()

    rejoin_stats = Counter()
    flag_counts = Counter()
    quarantined_records: list[dict[str, Any]] = []
    quarantine_counts = Counter()
    cleaned_by_norm_head: dict[str, list[dict[str, Any]]] = defaultdict(list)
    meta_records: list[dict[str, Any]] = []
    thichhoc_var_index: dict[str, set[str]] = defaultdict(set)

    source_record_counts = Counter()
    source_retained_counts = Counter()

    print("Stage C: Cleaning & auditing all 373,034 source records...")
    for source_repo, cfg in SOURCE_FILES.items():
        with cfg["entries"].open("r", encoding="utf-8") as f:
            for line in f:
                rec = json.loads(line)
                source_record_counts[source_repo] += 1

                norm_head = normalize_headword_key(rec.get("normalizedHeadword") or rec["headword"])
                headword = nfc(rec["headword"]).strip()
                flags: list[str] = []

                if source_repo == "thichhoc-dict" and rec["id"] == "en:thichhoc:meta":
                    rejoin = rejoin_thichhoc(rec, thichhoc_raw_by_id)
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
                            "meaningVi": nfc(rec["meaningVi"]).strip(),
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

                canonical_pos = normalize_canonical_pos(rec.get("partOfSpeech"))
                meaning_vi = nfc(rec.get("meaningVi") or "").strip()
                raw_meaning_vi = rec.get("meaningVi") or ""
                definition_en = nfc(rec["definitionEn"]).strip() if rec.get("definitionEn") else None
                unaligned_defs: list[str] = []
                source_method = "other"
                llm_confidence = None
                freq_tier = None
                freq = None
                legal_hold = "cc_by_sa_4_0_compatible"
                example_en = nfc(rec["exampleEn"]).strip() if rec.get("exampleEn") else None
                example_tier = None
                is_synth_ex = False
                ipa = nfc(rec["ipa"]).strip() if rec.get("ipa") else None
                ipa_region = "general" if ipa else None
                raw_ipa_region = None
                is_synth_g2p: bool | str = False

                if source_repo == "koreader-en-vi":
                    source_method = "wiktionary"
                    flags.append("KOR-06_LOCAL_COMMIT_NOT_OFFICIAL_RELEASE")
                    if canonical_pos is None:
                        flags.append("KOR-05_UNTAGGED_POS")
                    if ipa:
                        ipa_region = "general"

                elif source_repo == "thichhoc-dict":
                    rejoin = rejoin_thichhoc(rec, thichhoc_raw_by_id)
                    if rejoin["matched"]:
                        rejoin_stats["matched"] += 1
                    else:
                        rejoin_stats["unmatched"] += 1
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
                    if not VI_DIACRITIC_RE.search(meaning_vi) and len(meaning_vi.split()) >= 3:
                        flags.append("THI-05_UNACCENTED_VIETNAMESE")

                elif source_repo == "skypediacode-en-vi":
                    legal_hold = "unresolved_ovdp_gplv2_and_hnd_hold"
                    flags.append("SKY-08_UNRESOLVED_PROVENANCE_HOLD")
                    source_method = "physics_curated" if definition_en else "legacy_db"

                    cleaned_m, had_markup, is_corrupted = clean_skypedia_domain_markup(meaning_vi)
                    if is_corrupted:
                        q = {
                            "sourceRepo": source_repo,
                            "sourceRecordId": rec["id"],
                            "headword": headword,
                            "normalizedHeadword": norm_head,
                            "partOfSpeech": rec.get("partOfSpeech"),
                            "quarantineScope": "record",
                            "reasonCode": "SKY-03_EMPTY_OR_CORRUPTED_MEANING",
                            "detail": "Corrupted wiki/OCR markup or empty cross-reference after markup stripping",
                            "rawValue": raw_meaning_vi,
                        }
                        quarantined_records.append(q)
                        quarantine_counts["SKY-03_EMPTY_OR_CORRUPTED_MEANING"] += 1
                        continue
                    if had_markup:
                        meaning_vi = cleaned_m
                        flags.append("SKY-05_WIKI_DOMAIN_MARKUP_CLEANED")

                    if has_unbalanced_brackets(meaning_vi):
                        flags.append("SKY-06_UNBALANCED_BRACKETS")

                    if canonical_pos == "other" or (
                        norm_head == "am"
                        and rec.get("partOfSpeech") == "verb"
                        and "buổi sáng" in meaning_vi.lower()
                    ):
                        flags.append("SKY-04_COARSE_OR_ANOMALOUS_POS")

                    if not VI_DIACRITIC_RE.search(meaning_vi) and EN_PROSE_MEANING_RE.search(meaning_vi):
                        flags.append("SKY-07_NON_VIETNAMESE_OR_UNACCENTED")

                    if example_en:
                        if is_synthetic_skypedia_example(example_en):
                            is_synth_ex = True
                            example_tier = "synthetic_template"
                            flags.append("SKY-01_SYNTHETIC_TEMPLATE_EXAMPLE")
                        elif definition_en:
                            example_tier = "curated_physics"
                        else:
                            example_tier = "natural_or_unverified"

                    if ipa:
                        is_synth_g2p = "unknown"
                        flags.append("SKY-02_IPA_SYNTHETIC_G2P_UNKNOWN")
                        raw_reg = skypedia_pron_regions.get((norm_head, ipa))
                        if raw_reg is not None:
                            raw_ipa_region = raw_reg or None
                            ipa_region = map_skypedia_region(raw_reg)
                        else:
                            ipa_region = "general"

                self_echo = is_self_echo_meaning(meaning_vi, headword)
                if self_echo:
                    if not definition_en and not unaligned_defs:
                        code = (
                            "KOR-02_SELF_ECHO_WITH_DEF"
                            if source_repo == "koreader-en-vi"
                            else "THI-04_SELF_ECHO_WITH_DEF"
                            if source_repo == "thichhoc-dict"
                            else "SKY-03_EMPTY_OR_CORRUPTED_MEANING"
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
                    if source_repo == "koreader-en-vi":
                        flags.append("KOR-02_SELF_ECHO_WITH_DEF")
                    elif source_repo == "thichhoc-dict":
                        flags.append("THI-04_SELF_ECHO_WITH_DEF")

                clean_variants: list[str] = []
                for v in rec.get("variants") or []:
                    v_trim = re.sub(r"\s+", " ", nfc(v)).strip()
                    if not v_trim:
                        continue
                    if BRAILLE_RE.search(v_trim):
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
                        source_repo in {"thichhoc-dict", "koreader-en-vi"}
                        and canonical_pos == "adverb"
                        and not is_valid_adverb_comparative_variant(norm_head, v_trim)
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
                        thichhoc_var_index[norm_head].add(normalize_headword_key(v))

                for fl in flags:
                    flag_counts[fl] += 1

                cleaned_obj = {
                    "sourceRepo": source_repo,
                    "sourceRecordId": rec["id"],
                    "license": rec["source"]["license"],
                    "legalHoldStatus": legal_hold,
                    "recordType": "lexical",
                    "headword": headword,
                    "normalizedHeadword": norm_head,
                    "partOfSpeech": canonical_pos,
                    "originalPartOfSpeech": rec.get("partOfSpeech"),
                    "meaningVi": meaning_vi,
                    "rawMeaningVi": raw_meaning_vi,
                    "definitionEn": definition_en,
                    "unalignedDefinitionsEn": unaligned_defs,
                    "exampleEn": example_en,
                    "exampleQualityTier": example_tier,
                    "isSyntheticExample": is_synth_ex,
                    "ipa": ipa,
                    "ipaRegion": ipa_region,
                    "rawIpaRegion": raw_ipa_region,
                    "isSyntheticG2P": is_synth_g2p,
                    "variants": clean_variants,
                    "sourceMethod": source_method,
                    "llmConfidence": llm_confidence,
                    "freqTier": freq_tier,
                    "freq": freq,
                    "isSelfEchoMeaning": self_echo,
                    "flags": flags,
                }
                cleaned_by_norm_head[norm_head].append(cleaned_obj)
                source_retained_counts[source_repo] += 1

    print("Stage D & F: Merging canonical entries, senses, pronunciations & deterministic IDs...")
    entries: list[dict[str, Any]] = []
    record_id_to_entry_id: dict[tuple[str, str], str] = {}
    used_entry_ids: set[str] = set()
    used_sense_ids: set[str] = set()
    entry_flag_counts = Counter()
    sense_flag_counts = Counter()
    total_senses = 0
    senses_with_agreement_2plus = 0
    senses_with_agreement_3 = 0
    senses_merged_multi_record = 0

    for norm_head in sorted(cleaned_by_norm_head.keys()):
        group_recs = cleaned_by_norm_head[norm_head]

        # Display headword case-collision resolution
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
                    are_vi_meanings_equivalent(p["meaningVi"], r["meaningVi"]) for p in proper_refs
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
            entry_id = deterministic_sha1_id("le4a:entry", base_anchor)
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
                key=lambda x: (compute_trust_tier(x), x["sourceRepo"], x["sourceRecordId"]),
            )
            clusters: list[list[dict[str, Any]]] = []
            for rec in sorted_recs:
                placed = False
                for cl in clusters:
                    if any(
                        ex["isSelfEchoMeaning"] == rec["isSelfEchoMeaning"]
                        and are_vi_meanings_equivalent(ex["meaningVi"], rec["meaningVi"])
                        for ex in cl
                    ):
                        cl.append(rec)
                        placed = True
                        break
                if not placed:
                    clusters.append([rec])

            max_agreement = max(
                1, max(len({r["sourceRepo"] for r in cl}) for cl in clusters)
            )

            senses: list[dict[str, Any]] = []
            for cl in clusters:
                ordered = sorted(
                    cl, key=lambda x: (compute_trust_tier(x), x["sourceRecordId"])
                )
                primary = ordered[0]
                agreement_count = len({r["sourceRepo"] for r in ordered})
                trust_tier = min(compute_trust_tier(r) for r in ordered)

                if len(ordered) > 1:
                    senses_merged_multi_record += 1
                if agreement_count >= 2:
                    senses_with_agreement_2plus += 1
                if agreement_count == 3:
                    senses_with_agreement_3 += 1

                is_isolated_outlier = (
                    agreement_count == 1
                    and max_agreement >= 2
                    and primary["sourceRepo"] == "skypediacode-en-vi"
                    and trust_tier >= 3
                )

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
                            "trustTier": compute_trust_tier(r),
                            "isPrimary": r is primary,
                            "isSelfEchoMeaning": r["isSelfEchoMeaning"],
                        }
                    )

                en_defs = []
                seen_def = set()
                def_rank = {"koreader-en-vi": 1, "thichhoc-dict": 2, "skypediacode-en-vi": 3}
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
                                if r["sourceRepo"] == "thichhoc-dict"
                                else "skypedia_physics"
                            ),
                        }
                    )

                unaligned_defs = sorted(
                    {d for r in ordered for d in r["unalignedDefinitionsEn"]}
                )

                examples = []
                seen_ex = set()
                ex_rank = {"curated_physics": 1, "natural_or_unverified": 2, "synthetic_template": 3}
                for r in sorted(
                    ordered,
                    key=lambda x: ex_rank.get(x["exampleQualityTier"] or "", 99),
                ):
                    if not r["exampleEn"] or not r["exampleQualityTier"]:
                        continue
                    low_ex = r["exampleEn"].lower()
                    if low_ex in seen_ex:
                        continue
                    seen_ex.add(low_ex)
                    examples.append(
                        {
                            "textEn": r["exampleEn"],
                            "textVi": None,
                            "sourceRepo": r["sourceRepo"],
                            "sourceRecordId": r["sourceRecordId"],
                            "qualityTier": r["exampleQualityTier"],
                            "isSyntheticExample": r["isSyntheticExample"],
                        }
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
                if is_isolated_outlier:
                    s_flags.add("MRG-03_ISOLATED_OUTLIER_MEANING")
                if g["promotedProper"]:
                    s_flags.add("MRG-02_POS_PROMOTED_PROPER_NOUN")
                s_flags_sorted = sorted(s_flags)
                for fl in s_flags_sorted:
                    sense_flag_counts[fl] += 1

                sense_anchor = (
                    f"{entry_id}\0"
                    f"{normalize_vi_for_cmp(primary['meaningVi']) or primary['meaningVi'].lower()}"
                )
                sense_id = deterministic_sha1_id("le4a:sense", sense_anchor)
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
                        "examples": examples,
                        "agreementCount": agreement_count,
                        "trustTier": trust_tier,
                        "confidenceProvenance": conf_prov,
                        "sourceRefs": [
                            {
                                "sourceRepo": r["sourceRepo"],
                                "sourceRecordId": r["sourceRecordId"],
                                "license": r["license"],
                                "originalPartOfSpeech": r["originalPartOfSpeech"],
                                "legalHoldStatus": r["legalHoldStatus"],
                                "sourceMethod": r["sourceMethod"],
                                "llmConfidence": r["llmConfidence"],
                                "flags": list(r["flags"]),
                            }
                            for r in ordered
                        ],
                        "qualityFlags": s_flags_sorted,
                        "isSelfEchoMeaning": all(r["isSelfEchoMeaning"] for r in ordered),
                        "isIsolatedOutlier": is_isolated_outlier,
                    }
                )

            senses.sort(
                key=lambda s: (s["trustTier"], -s["agreementCount"], s["meaningVi"], s["id"])
            )
            total_senses += len(senses)

            # Pronunciations
            pron_map: dict[str, dict[str, Any]] = {}
            pron_score = {"koreader-en-vi": 1, "thichhoc-dict": 2, "skypediacode-en-vi": 3}
            for r in sorted(
                g_recs, key=lambda x: (pron_score[x["sourceRepo"]], x["sourceRecordId"])
            ):
                if not r["ipa"]:
                    continue
                phonemic = normalize_phonemic_ipa(r["ipa"])
                reg = r["ipaRegion"] or "general"
                if phonemic in pron_map:
                    ex_p = pron_map[phonemic]
                    if r["sourceRepo"] not in ex_p["sourceRepos"]:
                        ex_p["sourceRepos"].append(r["sourceRepo"])
                    if r["sourceRecordId"] not in ex_p["sourceRecordIds"]:
                        ex_p["sourceRecordIds"].append(r["sourceRecordId"])
                    if r["rawIpaRegion"] and r["rawIpaRegion"] not in ex_p["rawRegions"]:
                        ex_p["rawRegions"].append(r["rawIpaRegion"])
                    if ex_p["region"] == "general" and reg != "general":
                        ex_p["region"] = reg
                    if "." not in ex_p["ipa"] and "." in r["ipa"]:
                        ex_p["ipa"] = r["ipa"]
                    if ex_p["isSyntheticG2P"] == "unknown" and r["isSyntheticG2P"] is False:
                        ex_p["isSyntheticG2P"] = False
                else:
                    pron_map[phonemic] = {
                        "ipa": r["ipa"],
                        "phonemicNormalized": phonemic,
                        "region": reg,
                        "rawRegions": [r["rawIpaRegion"]] if r["rawIpaRegion"] else [],
                        "sourceRepos": [r["sourceRepo"]],
                        "sourceRecordIds": [r["sourceRecordId"]],
                        "isSyntheticG2P": r["isSyntheticG2P"],
                    }

            pronunciations = sorted(
                (
                    {
                        **p,
                        "rawRegions": sorted(p["rawRegions"]),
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

            legal_holds = sorted({r["legalHoldStatus"] for r in g_recs})
            headword_aliases = sorted(
                {
                    v
                    for r in g_recs
                    if r["sourceRepo"] == "skypediacode-en-vi"
                    for v in r["variants"]
                }
            )
            freq_tiers = [r["freqTier"] for r in g_recs if r["freqTier"] is not None]
            freqs = [r["freq"] for r in g_recs if r["freq"] is not None]

            entries.append(
                {
                    "id": entry_id,
                    "recordType": "lexical",
                    "headword": g["caseBucket"],
                    "normalizedHeadword": norm_head,
                    "displayForms": display_forms,
                    "headwordAliases": headword_aliases,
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
                            "legalHoldStatus": r["legalHoldStatus"],
                            "sourceMethod": r["sourceMethod"],
                            "llmConfidence": r["llmConfidence"],
                            "flags": list(r["flags"]),
                        }
                        for r in sorted(
                            g_recs, key=lambda x: (x["sourceRepo"], x["sourceRecordId"])
                        )
                    ],
                    "qualityFlags": e_flags_sorted,
                    "legalHoldStatuses": legal_holds,
                    "containsUnresolvedProvenance": (
                        "unresolved_ovdp_gplv2_and_hnd_hold" in legal_holds
                    ),
                    "freqTier": min(freq_tiers) if freq_tiers else None,
                    "freq": max(freqs) if freqs else None,
                    "license": "CC BY-SA 4.0",
                }
            )

    # Append attribution_meta records
    for meta in meta_records:
        meta_id = "le4a:meta:thichhoc"
        record_id_to_entry_id[(meta["sourceRepo"], meta["sourceRecordId"])] = meta_id
        sense_id = deterministic_sha1_id("le4a:sense", f"{meta_id}\0meta")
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

    print("Stage E: Building canonical-inflections.jsonl...")
    infl_grouped: dict[tuple[str, str, str], dict[str, Any]] = {}
    for norm_head, g_recs in cleaned_by_norm_head.items():
        thi_vars = thichhoc_var_index.get(norm_head, set())
        for r in g_recs:
            if r["sourceRepo"] == "skypediacode-en-vi":
                continue
            entry_id = record_id_to_entry_id.get((r["sourceRepo"], r["sourceRecordId"]))
            if not entry_id:
                continue
            for v in r["variants"]:
                norm_var = normalize_headword_key(v)
                if not norm_var or norm_var == norm_head:
                    continue
                if r["sourceRepo"] == "koreader-en-vi":
                    q_tier, v_type, prov_rule, q_flags = classify_koreader_variant(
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
                        "id": deterministic_sha1_id("le4a:infl", "\0".join(key)),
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
                        "legalHoldStatus": r["legalHoldStatus"],
                    }

    inflections = sorted(
        infl_grouped.values(),
        key=lambda x: (x["normalizedVariant"], x["canonicalEntryId"], x["sourceRepo"]),
    )

    # Write canonical-entries.jsonl & canonical-inflections.jsonl & quarantined-records.jsonl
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

    # Compute exact validation & output stats
    lexical_entries = [e for e in entries if e["recordType"] == "lexical"]
    unique_norm_heads = {e["normalizedHeadword"] for e in lexical_entries}
    clean_core_entries = sum(1 for e in lexical_entries if not e["containsUnresolvedProvenance"])
    skypedia_only_entries = sum(
        1
        for e in lexical_entries
        if {sr["sourceRepo"] for sr in e["sourceRefs"]} == {"skypediacode-en-vi"}
    )
    mixed_with_skypedia = sum(
        1
        for e in lexical_entries
        if e["containsUnresolvedProvenance"]
        and {sr["sourceRepo"] for sr in e["sourceRefs"]} != {"skypediacode-en-vi"}
    )

    infl_tier_counts = Counter(i["qualityTier"] for i in inflections)
    infl_type_counts = Counter(i["variantType"] for i in inflections)
    infl_unique_variants = len({i["normalizedVariant"] for i in inflections})
    infl_unique_canonical_variants = len(
        {i["normalizedVariant"] for i in inflections if i["qualityTier"] == "canonical"}
    )
    infl_unique_broad_variants = len(
        {i["normalizedVariant"] for i in inflections if i["qualityTier"] == "broad_lookup"}
    )

    entries_sha = sha256_file(entries_path)
    infl_sha = sha256_file(infl_path)
    quar_sha = sha256_file(quar_path)

    # Verify source directories remain completely unmodified post-run
    integrity_post = verify_source_integrity()

    merge_config = {
        "schemaVersion": "lookeng-merge-prototype-4a.v1",
        "phase": "4A-staging-only",
        "deterministicHashAlgorithm": "sha1-16hex",
        "entryGroupingKey": "(normalizedHeadword, displayHeadwordCaseBucket, canonicalPartOfSpeech)",
        "senseEquivalenceRule": "normalizedVietnameseExact OR LookEng areVietnameseMeaningsEquivalent()",
        "vietnameseTrustTierPrecedence": [
            "1: koreader-en-vi (human Wiktionary) & thichhoc-dict (wiktionary)",
            "2: thichhoc-dict (llm_confidence=high) & skypediacode-en-vi (physics_curated)",
            "3: skypediacode-en-vi (legacy_db) & thichhoc-dict (other)",
            "4: thichhoc-dict (llm_confidence=medium)",
            "5: thichhoc-dict (llm_confidence=low)",
            "6: self-echo with definitionEn / unaccented outlier fallback",
        ],
        "englishDefinitionPrecedence": [
            "1: koreader-en-vi (Wiktionary 1:1 aligned)",
            "2: thichhoc-dict (strictly senses_en[idx] OR 1:1 single_vi+single_gloss)",
            "3: skypediacode-en-vi (physics_curated)",
        ],
        "thichhocUnalignedGlossRule": "null definitionEn + preserve gloss_en in unalignedDefinitionsEn + flag THI-01_UNALIGNED_GLOSS_EN",
        "ipaDeduplicationKey": "phonemicNormalized (strip syllable dots '.') with region preservation (uk/us/general)",
        "inflectionExclusionRules": [
            "KOR-03_BRAILLE_VARIANT_EXCLUDED (Unicode U+2800-U+28FF)",
            "THI-03_ADV_INFLECTION_LEAK (adverb -er/-est forms outside VALID_GRADABLE_ADVERB_LEMMAS)",
        ],
        "validGradableAdverbAllowlistCount": len(VALID_GRADABLE_ADVERB_LEMMAS),
        "syntheticExampleTemplateRegexCount": len(SYNTHETIC_EXAMPLE_TEMPLATES),
    }
    (OUT_DIR / "merge_config.json").write_text(
        json.dumps(merge_config, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    source_integrity_doc = {
        "verifiedPreMerge": True,
        "verifiedPostMerge": True,
        "sources": integrity_post,
        "upstreamRejoinMetadata": {
            "thichhocRawDir": str(THICHHOC_RAW_DIR),
            "thichhocRawStats": thichhoc_raw_stats,
            "thichhocRejoinStats": dict(sorted(rejoin_stats.items())),
            "skypediaDbPath": str(SKYPEDIA_DB_PATH),
            "skypediaPronunciationKeysLoaded": len(skypedia_pron_regions),
        },
    }
    (OUT_DIR / "source-integrity.json").write_text(
        json.dumps(source_integrity_doc, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    quality_flags_doc = {
        "schemaVersion": "lookeng-merge-prototype-4a.v1",
        "sourceRecordFlags": dict(sorted(flag_counts.items())),
        "canonicalSenseFlags": dict(sorted(sense_flag_counts.items())),
        "canonicalEntryFlags": dict(sorted(entry_flag_counts.items())),
        "quarantineCounts": dict(sorted(quarantine_counts.items())),
    }
    (OUT_DIR / "quality-flags.json").write_text(
        json.dumps(quality_flags_doc, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    manifest_doc = {
        "name": "lookeng-dictionary-merge-prototype-4a",
        "version": "4A.1.0-staging",
        "status": "staging_prototype_not_for_runtime_integration",
        "license": "CC BY-SA 4.0 (conditional: contains skypediacode-en-vi entries flagged unresolved_ovdp_gplv2_and_hnd_hold)",
        "sources": {
            k: {
                "commit": cfg["commit"],
                "sha256": integrity_post[k]["sha256"],
                "inputRecords": source_record_counts[k],
                "retainedRecords": source_retained_counts[k],
            }
            for k, cfg in SOURCE_FILES.items()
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
            "canonicalCleanCoreEntries": clean_core_entries,
            "canonicalEntriesWithSkypediaHold": skypedia_only_entries + mixed_with_skypedia,
            "canonicalEntriesSkypediaOnly": skypedia_only_entries,
            "canonicalEntriesMixedWithSkypedia": mixed_with_skypedia,
            "canonicalSensesTotal": total_senses,
            "canonicalSensesMergedMultiRecord": senses_merged_multi_record,
            "canonicalSensesCrossSource2Plus": senses_with_agreement_2plus,
            "canonicalSensesCrossSource3": senses_with_agreement_3,
            "uniqueNormalizedHeadwords": len(unique_norm_heads),
            "canonicalInflectionsTotal": len(inflections),
            "canonicalInflectionsUniqueVariants": infl_unique_variants,
            "canonicalInflectionsTierCanonical": infl_tier_counts["canonical"],
            "canonicalInflectionsTierBroadLookup": infl_tier_counts["broad_lookup"],
            "canonicalInflectionsUniqueCanonicalVariants": infl_unique_canonical_variants,
            "canonicalInflectionsUniqueBroadLookupVariants": infl_unique_broad_variants,
            "inflectionVariantTypes": dict(sorted(infl_type_counts.items())),
        },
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

    attribution_md = f"""# Attribution & Provenance Notice — LookEng Phase 4A Merge Prototype

> **Staging Notice:** This directory (`data-sources/merge-prototype-4a/`) is a **staging canonical merge prototype only**. It has **not** been integrated into LookEng's runtime or packaged for end-user distribution.
>
> **Unresolved Legal/Provenance Gate:** Entries referencing `skypediacode-en-vi` carry `legalHoldStatus: "unresolved_ovdp_gplv2_and_hnd_hold"` and `SKY-08_UNRESOLVED_PROVENANCE_HOLD`. Do **not** distribute `skypediacode-en-vi` records inside a `CC BY-SA 4.0` bundle unless the unresolved `OVDP (GPLv2)` and `Hồ Ngọc Đức` license questions are cleared by maintainer/legal review.

---

## 1. Combined Source Repositories & Required Attributions

### 1.1 `koreader-en-vi` (`DanielGregorini/koreader-dicts`)
- **Commit:** `9548d7e8e49414592e408b8575e3226f81d7cf77` (**built locally from source; NOT an official published GitHub Release asset** — upstream `en-vi.zip` release asset returned HTTP 404).
- **License:** `CC BY-SA 4.0` (dictionary data; `MIT` for `kdicts` toolchain).
- **Upstream Sources Credited:**
  - **English Wiktionary via `kaikki.org` (`wiktextract`)** (`CC BY-SA 4.0`)
  - **Princeton WordNet 3.0** (`WordNet-3.0` License — `.exc` irregular inflection tables)
  - **OpenSubtitles 2018 top-50k** (selection cutoff list only; not redistributed)

### 1.2 `thichhoc-dict` (`thichhoc-org/thichhoc-dict`)
- **Commit / Tag:** `4d6e92e8bcf8e3e762410c2b0a9f98fea8e62e5b` (`v0.9.0`).
- **License:** `CC BY-SA 4.0` (`dict-en-vi/LICENSE-DATA` for data derivatives; `MIT` for pipeline scripts).
- **Upstream Sources Credited:**
  - **thichhoc.com (`thichhoc-dict`)** — mandatory in-dictionary credit record `en:thichhoc:meta` preserved verbatim at `id: "le4a:meta:thichhoc"` (`originalId: "en:thichhoc:meta"`).
  - **Princeton WordNet 3.1:** *Copyright 2011 The Trustees of Princeton University. All rights reserved.*
  - **CMUdict (Carnegie Mellon Pronouncing Dictionary):** `BSD 2-Clause` License.
  - **English Wiktionary via `kaikki.org`** (`CC BY-SA 4.0`).
  - **`LemmInflect`** (`MIT`), **`wordfreq`** (`MIT` / open frequency tables).
- **Modifications Made in LookEng Phase 4A:** Rejoined raw `source` and `extra.llm_confidence` metadata; corrected `senses_en` vs `gloss_en` positional alignment (`THI-01`); filtered adverb `-er/-est` POS leaks (`THI-03`). **[Modified.]**

### 1.3 `skypediacode-en-vi` (`skypediacode/english-vietnamese-dictionary`) — **UNRESOLVED HOLD**
- **Commit:** `1b702312fa422f0bf85a805c0e0cbc7dc2122237`.
- **Declared License:** `CC BY-SA 4.0` (subject to unresolved upstream provenance questions below).
- **Upstream Sources Credited:**
  - **MinhQND Dictionary** (`CC BY-SA 4.0`)
  - **Wiktionary** (`CC BY-SA 3.0 / 4.0`)
  - **vntk/dictionary** (`CC BY-SA`)
  - **Hồ Ngọc Đức Vietnamese Dictionary Project** *(open-source Vietnamese lexical data; exact SPDX license version not specified in upstream `ATTRIBUTION.md` — **UNRESOLVED**)*
  - **WikDict & `open-dict-data/ipa-dict`** (`CC BY-SA`)
  - **QuickVocab Phase 5 Physics (`data/physics`, Skypedia)**
  - **OVDP (`GPLv2`)** *(cited in upstream `ATTRIBUTION.md` as used to validate and correct 15,000+ headwords and merged into the MinhQND base — compatibility with `CC BY-SA 4.0` is **UNRESOLVED**)*
- **Modifications Made in LookEng Phase 4A:** Annotated DB pronunciation regions (`BrE`/`NAmE`), flagged synthetic template examples (`SKY-01`), cleaned/flagged wiki-domain markup (`SKY-05`), quarantined corrupted OCR/markup fragments (`SKY-03`), tagged every record with `SKY-08_UNRESOLVED_PROVENANCE_HOLD`. **[Modified.]**
"""
    (OUT_DIR / "ATTRIBUTION.md").write_text(attribution_md, encoding="utf-8")

    merge_report_md = f"""# Phase 4A Canonical Merge Report — LookEng Staging Prototype

**Status:** Staging prototype only (`data-sources/merge-prototype-4a/`). Source datasets were **not** modified and LookEng runtime (`src/`, IndexedDB, Workbox) was **not** touched.

## 1. Metric Definitions & Exact Counts

| Metric | Exact Count | Notes |
|---|---:|---|
| **Input source records (total)** | **{sum(source_record_counts.values()):,}** | `skypediacode: {source_record_counts['skypediacode-en-vi']:,}` + `thichhoc: {source_record_counts['thichhoc-dict']:,}` + `koreader: {source_record_counts['koreader-en-vi']:,}` |
| **Retained source records** | **{sum(source_retained_counts.values()):,}** | Lexical retained + `1` `en:thichhoc:meta` |
| **Quarantined source records** | **{manifest_doc['counts']['quarantinedSourceRecords']:,}** | Corrupted OCR/markup (`SKY-03`) or empty self-echoes |
| **Canonical entries (total)** | **{len(entries):,}** | `{len(lexical_entries):,}` lexical entries + `{len(meta_records)}` `attribution_meta` (`le4a:meta:thichhoc`) |
| **Clean CC BY-SA 4.0 core entries (no hold)** | **{clean_core_entries:,}** | Entries backed strictly by `thichhoc-dict` and/or `koreader-en-vi` |
| **Entries containing `skypediacode` (`SKY-08` hold)** | **{skypedia_only_entries + mixed_with_skypedia:,}** | `{skypedia_only_entries:,}` `skypediacode`-only + `{mixed_with_skypedia:,}` multi-source mixed |
| **Canonical senses (total)** | **{total_senses:,}** | Distinct non-equivalent meanings preserved within `(normalizedHeadword, caseBucket, pos)` |
| **Merged multi-record senses** | **{senses_merged_multi_record:,}** | Senses combining multiple equivalent source records |
| **Cross-source agreed senses (`>=2` repos)** | **{senses_with_agreement_2plus:,}** | `3`-way agreed senses: `{senses_with_agreement_3:,}` |
| **Unique `normalizedHeadword` (lexical)** | **{len(unique_norm_heads):,}** | Preserving `{entry_flag_counts.get('KOR-01_CASE_COLLISION_PRESERVED', 0):,}` case-collision entries |
| **Inflection mappings (total)** | **{len(inflections):,}** | `{infl_unique_variants:,}` unique `normalizedVariant` forms; **0 orphaned** |
| — `qualityTier: "canonical"` | **{infl_tier_counts['canonical']:,}** | `{infl_unique_canonical_variants:,}` unique variants (`thichhoc` clean + `koreader` corroborated) |
| — `qualityTier: "broad_lookup"` | **{infl_tier_counts['broad_lookup']:,}** | `{infl_unique_broad_variants:,}` unique variants (`koreader` `.syn` archaic/over-generated/non-ASCII/multiword) |
| **Quarantined inflection forms** | **{manifest_doc['counts']['quarantinedInflectionForms']:,}** | Braille (`KOR-03`) + adverb `-er/-est` POS leaks (`THI-03`) |

## 2. Stage B Upstream Metadata Rejoin & Sense-Alignment Verification

- **`thichhoc-dict` raw shards loaded:** `{thichhoc_raw_stats['rawEntriesLoaded']:,}` entries across `{thichhoc_raw_stats['shardFilesRead']}` JSONL files (`{thichhoc_raw_stats['duplicateRawIds']}` duplicate raw IDs).
- **Exact rejoin rate:** **`{rejoin_stats.get('matched', 0):,}` / `182,138`** lexical records matched (`{rejoin_stats.get('unmatched', 0)}` unmatched) + `en:thichhoc:meta` matched verbatim.
- **`definitionEn` alignment outcome (fixing prior `gloss_en` before `senses_en` bug):**
  - `exact_senses_en`: `{rejoin_stats.get('align:exact_senses_en', 0):,}`
  - `single_vi_single_gloss`: `{rejoin_stats.get('align:single_vi_single_gloss', 0):,}`
  - `unaligned_multi_gloss_or_multi_vi` (`THI-01_UNALIGNED_GLOSS_EN` -> `definitionEn: null`, preserved in `unalignedDefinitionsEn`): `{rejoin_stats.get('align:unaligned_multi_gloss_or_multi_vi', 0):,}`
  - `no_english_def`: `{rejoin_stats.get('align:no_english_def', 0):,}`
- **`skypediacode-en-vi` SQLite pronunciation region enrichment:** `{len(skypedia_pron_regions):,}` `(headword, ipa) -> region` mappings loaded.

## 3. Quality Flag Distribution Summary

### Source Record Flags
{chr(10).join(f"- `{k}`: `{v:,}`" for k, v in sorted(flag_counts.items()))}

### Canonical Entry Merge Flags
{chr(10).join(f"- `{k}`: `{v:,}`" for k, v in sorted(entry_flag_counts.items()))}

## 4. Artifact Integrity (SHA-256)

- `canonical-entries.jsonl`: `{entries_sha}` (`{len(entries):,}` lines)
- `canonical-inflections.jsonl`: `{infl_sha}` (`{len(inflections):,}` lines)
- `quarantined-records.jsonl`: `{quar_sha}` (`{len(quarantined_records):,}` lines)
"""
    (OUT_DIR / "MERGE_REPORT.md").write_text(merge_report_md, encoding="utf-8")

    quar_samples_by_code: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for q in quarantined_records:
        if len(quar_samples_by_code[q["reasonCode"]]) < 10:
            quar_samples_by_code[q["reasonCode"]].append(q)

    sample_sections = []
    for code, samples in sorted(quar_samples_by_code.items()):
        rows = "\n".join(
            f"  - `{s['sourceRepo']}` `{s['sourceRecordId']}` (`{s['headword']}`, `{s['partOfSpeech']}`): `{s['rawValue']}` — {s['detail']}"
            for s in samples
        )
        sample_sections.append(f"### `{code}` (`{quarantine_counts[code]:,}` total)\n{rows}")

    quar_descriptions = {
        "SKY-03_EMPTY_OR_CORRUPTED_MEANING": (
            "record",
            "Corrupted OCR/wiki markup (`[[oành[stu:p]]]`, `[[thộng[...]]]`) or empty cross-ref after stripping markup (`Xem [[|]]`)",
        ),
        "THI-03_ADV_INFLECTION_LEAK": (
            "inflection",
            "`LemmInflect` / `.syn` comparative `-er`/`-est` emitted on non-gradable adverbs (`ad->adder`, `aft->after`, `by->bier`, `fore->forest`, `ad->ader/adest`)",
        ),
        "KOR-03_BRAILLE_VARIANT_EXCLUDED": (
            "inflection",
            "Braille Unicode characters (`U+2800–U+28FF`, e.g. `⠠⠝`, `⠰⠎`) excluded from lexical inflections",
        ),
        "THI-04_SELF_ECHO_WITH_DEF": (
            "record",
            "Self-echo `meaningVi == headword` with zero English definitions",
        ),
        "KOR-02_SELF_ECHO_WITH_DEF": (
            "record",
            "Self-echo `meaningVi == headword` with zero English definitions",
        ),
    }
    quar_rows = "\n".join(
        f"| `{code}` | `{quar_descriptions.get(code, ('record', 'Quarantined record'))[0]}` | `{cnt:,}` | {quar_descriptions.get(code, ('record', 'Quarantined record'))[1]} |"
        for code, cnt in sorted(quarantine_counts.items())
    )

    quarantine_md = f"""# Phase 4A Quarantine Report — LookEng Merge Prototype

Every quarantined record or inflection form is preserved verbatim in `quarantined-records.jsonl` (never silently dropped).

## 1. Quarantine Totals by Rule Code

| Rule Code | Scope | Count | Description |
|---|---|---:|---|
{quar_rows}

## 2. Representative Quarantined Samples

{chr(10).join(sample_sections)}
"""
    (OUT_DIR / "QUARANTINE_REPORT.md").write_text(quarantine_md, encoding="utf-8")

    print("Done! Phase 4A staging artifacts written to:", OUT_DIR)
    print("  canonical-entries.jsonl:", len(entries), "sha256:", entries_sha)
    print("  canonical-inflections.jsonl:", len(inflections), "sha256:", infl_sha)
    print("  quarantined-records.jsonl:", len(quarantined_records), "sha256:", quar_sha)


if __name__ == "__main__":
    try:
        run_pipeline()
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        sys.exit(1)
