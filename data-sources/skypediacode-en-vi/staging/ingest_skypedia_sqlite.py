#!/usr/bin/env python3
"""
Phase 4D-1B: Streaming, batched SQLite ingestion for SkyPedia EN-VI dictionary
into staging (data-sources/skypediacode-en-vi/entries.jsonl).

- Opens dictionary_en_vi.db strictly in read-only mode (?mode=ro).
- Processes words, pronunciations, definitions, and word_definitions in batches
  without loading the full database or output list into memory.
- Preserves source IDs, raw & normalized POS, examples, pronunciation records,
  and full source provenance (with legalHoldStatus kept in staging HOLD).
"""

from __future__ import annotations

import collections
import hashlib
import json
import re
import sqlite3
import time
import unicodedata
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parents[1]
DB_PATH = BASE_DIR / "dictionary_en_vi.db"
STAGING_DIR = BASE_DIR / "staging"
OUT_JSONL = BASE_DIR / "entries.jsonl"
OUT_JSONL_TMP = BASE_DIR / "entries.jsonl.tmp"
REPORT_PATH = STAGING_DIR / "ingestion_report.json"

SOURCE_REPO_NAME = "skypediacode/english-vietnamese-dictionary"
SOURCE_COMMIT_SHA = "1b702312fa422f0bf85a805c0e0cbc7dc2122237"
SOURCE_LICENSE = "CC-BY-SA-4.0"
LEGAL_HOLD_STATUS = "hold_unresolved_license"

WORD_BATCH_SIZE = 500
CURSOR_FETCH_SIZE = 2000

EXCLUDED_PRON_REGIONS = {
    "Hà-Nội",
    "Huế",
    "Saigon",
    "Vinh",
    "Hà-Tĩnh",
    "obsolete",
    "nonstandard",
    "dialectal",
}

REGION_PRIORITY = {
    "BrE": 1,
    "UK": 2,
    "uk": 3,
    "Received-Pronunciation": 4,
    "": 5,
    "NAmE": 6,
    "US": 7,
    "General-American": 8,
}

POS_MAP = {
    "N": "noun",
    "noun": "noun",
    "n": "noun",
    "V": "verb",
    "verb": "verb",
    "A": "adjective",
    "adj": "adjective",
    "D": "adverb",
    "adv": "adverb",
    "E": "preposition",
    "C": "conjunction",
    "P": "pronoun",
    "pron": "pronoun",
    "O": "interjection",
    "M": "numeral",
    "Z": "affix",
    "prefix": "prefix",
    "abbrev": "abbreviation",
    "idiom": "idiom",
    "phrase": "phrase",
    "name": "proper_noun",
    "X": "other",
}

VI_DIACRITIC_RE = re.compile(
    r"[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ"
    r"ÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ]"
)
HTML_TAG_RE = re.compile(r"<[a-zA-Z/][^>]*>")
WIKI_ERROR_RE = re.compile(r"\{\{#switch:|\|lang=|Mục từ này cần một định nghĩa", re.I)
PUNCT_ONLY_RE = re.compile(r"^[.,;:!?…\-–—()\[\]\"'`~@#$%^&*+=/\\|<>\s]+$")
CROSS_REF_ONLY_RE = re.compile(
    r"^(?:\((?:như|xem)\)|xem(?:\s+thêm)?)\s+[a-z0-9À-ỹ\-'.\s,()/]{1,60}\.?$",
    re.I,
)
EN_STOPWORD_RE = re.compile(
    r"\b(?:the|a|an|of|in|to|is|are|was|were|be|been|being|means|something|someone|someone's|"
    r"different|without|very|little|good|chance|much|his|her|their|on|at)\b",
    re.I,
)
VI_ASCII_HINT_RE = re.compile(
    r"\b(?:xem|con|chim|cay|hoa|qua|thu|nguoi|nha|nuoc|dat|troi|bien|song|nui|lam|an|uong|di|"
    r"dung|ngoi|nam|chay|noi|nghe|nhin|doc|viet|hoc|choi|yeu|ghet|vui|buon|tot|xau|sach|co|"
    r"khong|la|va|hay|hoac|nhung|thi|nen|phai|duoc|cho|cua|voi|theo|trong|ngoai|tren|duoi|su|"
    r"viec|cach|tinh|chat|mon|nganh|tu|chu|cau|sai|quang|rung|rinh|tham|lam|hoang|hocmon|vi|tuoc)\b",
    re.I,
)
SLUG_CLEAN_RE = re.compile(r"[^a-z0-9]+", re.I)


def normalize_headword(raw: str) -> str:
    w = unicodedata.normalize("NFC", raw)
    w = w.replace("’", "'").replace("‘", "'").strip()
    w = re.sub(r"\s+", " ", w)
    return w.lower()


def normalize_pos(raw_pos: str | None, headword: str) -> str | None:
    key = (raw_pos or "").strip()
    if not key:
        return "phrase" if " " in headword else None
    if key == "S":
        return "idiom" if " " in headword else "phrase"
    return POS_MAP.get(key, "other")


def select_english_ipa(prons: list[tuple[int, str, str | None]]) -> tuple[str | None, list[dict]]:
    valid: list[tuple[int, str]] = []
    preserved: list[dict] = []
    for pron_id, raw_ipa, raw_region in prons:
        ipa = (raw_ipa or "").strip()
        region = (raw_region or "").strip()
        is_excluded_region = region in EXCLUDED_PRON_REGIONS
        is_wrapped = (ipa.startswith("/") and ipa.endswith("/")) or (
            ipa.startswith("[") and ipa.endswith("]")
        )
        inner_ok = len(ipa) >= 2 and is_wrapped and bool(ipa[1:-1].strip())
        usable = not is_excluded_region and inner_ok
        preserved.append(
            {
                "id": pron_id,
                "ipa": ipa,
                "region": raw_region,
                "usable": usable,
            }
        )
        if usable:
            valid.append((REGION_PRIORITY.get(region, 99), ipa))
    if not valid:
        return None, preserved
    valid.sort(key=lambda x: x[0])
    return valid[0][1], preserved


def sanitize_meaning_vi(raw_def: str | None, headword: str) -> tuple[bool, str]:
    if not raw_def or not headword or not headword.strip():
        return False, "empty_headword_or_meaning"

    cleaned = unicodedata.normalize("NFC", raw_def)
    cleaned = re.sub(r"\r?\n+", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if not cleaned:
        return False, "empty_headword_or_meaning"

    if WIKI_ERROR_RE.search(cleaned) or HTML_TAG_RE.search(cleaned) or "%%" in cleaned:
        return False, "malformed_or_markup"

    cleaned = re.sub(r"^#\s*", "", cleaned)
    cleaned = re.sub(r"^,\s+", "", cleaned).strip()

    if not cleaned or len(cleaned) <= 1 or PUNCT_ONLY_RE.match(cleaned) or cleaned.startswith(")"):
        return False, "malformed_or_markup"

    if CROSS_REF_ONLY_RE.match(cleaned):
        return False, "cross_reference_only"

    norm_head = normalize_headword(headword)
    bare = re.sub(r"[.\s]+$", "", cleaned).lower()
    if bare == norm_head:
        return False, "self_echo_no_translation"

    if (
        not VI_DIACRITIC_RE.search(cleaned)
        and EN_STOPWORD_RE.search(cleaned)
        and not VI_ASCII_HINT_RE.search(cleaned)
    ):
        return False, "missing_vi_translation"

    return True, cleaned


def sanitize_example_en(raw_ex: str | None) -> str | None:
    if not raw_ex:
        return None
    cleaned = re.sub(r"\r?\n+", " ", unicodedata.normalize("NFC", raw_ex))
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned if cleaned else None


def process_headword_batch(
    cur_aux: sqlite3.Cursor,
    batch_groups: list[tuple[str, list[tuple[int, str, str]]]],
    out_file,
    hasher,
    stats: dict,
    used_slugs: dict[str, str],
) -> None:
    if not batch_groups:
        return

    all_word_ids = [wid for _, forms in batch_groups for (wid, _, _) in forms]

    # Fetch pronunciations only for this batch of word_ids
    prons_by_word_id: dict[int, list[tuple[int, str, str | None]]] = collections.defaultdict(list)
    for start in range(0, len(all_word_ids), 500):
        chunk = all_word_ids[start : start + 500]
        placeholders = ",".join("?" for _ in chunk)
        for pid, wid, ipa, region in cur_aux.execute(
            f"SELECT id, word_id, ipa, region FROM pronunciations WHERE word_id IN ({placeholders}) ORDER BY word_id, id",
            chunk,
        ):
            prons_by_word_id[wid].append((pid, ipa, region))

    # Fetch word_definitions + definitions only for this batch of word_ids
    senses_by_word_id: dict[int, list[tuple]] = collections.defaultdict(list)
    for start in range(0, len(all_word_ids), 500):
        chunk = all_word_ids[start : start + 500]
        placeholders = ",".join("?" for _ in chunk)
        for row in cur_aux.execute(
            f"""
            SELECT wd.id, wd.word_id, d.id, d.pos, d.sub_pos, d.definition_lang, d.definition, wd.example
            FROM word_definitions wd
            JOIN definitions d ON d.id = wd.definition_id
            WHERE wd.word_id IN ({placeholders})
            ORDER BY wd.word_id, wd.id
            """,
            chunk,
        ):
            senses_by_word_id[row[1]].append(row)

    for norm_word, forms in batch_groups:
        if len(forms) > 1:
            stats["caseDuplicateHeadwordGroupsMerged"] += 1

        distinct_raw_forms: list[str] = []
        seen_raw: set[str] = set()
        word_ids: list[int] = []
        lang_codes: set[str] = set()
        for wid, raw_w, lang_code in forms:
            word_ids.append(wid)
            lang_codes.add(lang_code)
            if raw_w not in seen_raw:
                seen_raw.add(raw_w)
                distinct_raw_forms.append(raw_w)

        raw_senses: list[dict] = []
        raw_pos_set: set[str] = set()

        for wid, raw_w, _ in forms:
            ipa_val, pron_records = select_english_ipa(prons_by_word_id.get(wid, []))
            for wd_id, _, def_id, raw_pos, sub_pos, def_lang, raw_def, raw_ex in senses_by_word_id.get(wid, []):
                stats["rawSensesInspected"] += 1
                ok, meaning_or_reason = sanitize_meaning_vi(raw_def, raw_w)
                if not ok:
                    stats["rejectionReasons"][meaning_or_reason] += 1
                    continue

                part_of_speech = normalize_pos(raw_pos, norm_word)
                if raw_pos:
                    raw_pos_set.add(raw_pos)

                raw_senses.append(
                    {
                        "wdId": wd_id,
                        "wordId": wid,
                        "defId": def_id,
                        "rawWord": raw_w,
                        "rawPos": raw_pos,
                        "subPos": sub_pos,
                        "definitionLang": def_lang,
                        "partOfSpeech": part_of_speech,
                        "meaningVi": meaning_or_reason,
                        "exampleEn": sanitize_example_en(raw_ex),
                        "ipa": ipa_val,
                        "pronunciations": pron_records,
                    }
                )

        if not raw_senses:
            continue

        is_all_proper = raw_pos_set == {"name"}
        if is_all_proper:
            canonical_head = next((f for f in distinct_raw_forms if f != f.lower()), distinct_raw_forms[0])
        else:
            canonical_head = next((f for f in distinct_raw_forms if f == f.lower()), distinct_raw_forms[0])
        variants = [f for f in distinct_raw_forms if f != canonical_head]

        fallback_ipa = next((s["ipa"] for s in raw_senses if s["ipa"]), None)
        merged_pronunciations: list[dict] = []
        seen_pron_ids: set[int] = set()
        for wid in word_ids:
            _, p_recs = select_english_ipa(prons_by_word_id.get(wid, []))
            for p in p_recs:
                if p["id"] not in seen_pron_ids:
                    seen_pron_ids.add(p["id"])
                    merged_pronunciations.append(p)

        deduped: dict[tuple[str, str], dict] = {}
        for s in raw_senses:
            dedup_key = (s["partOfSpeech"] or "", s["meaningVi"].lower())
            if dedup_key in deduped:
                stats["duplicateSensesRemoved"] += 1
                existing = deduped[dedup_key]
                if not existing["exampleEn"] and s["exampleEn"]:
                    existing["exampleEn"] = s["exampleEn"]
                if not existing["ipa"] and s["ipa"]:
                    existing["ipa"] = s["ipa"]
                existing["mergedWdIds"].append(s["wdId"])
                continue
            item = dict(s)
            item["mergedWdIds"] = [s["wdId"]]
            deduped[dedup_key] = item

        ordered_senses = sorted(
            deduped.values(),
            key=lambda x: ((x["partOfSpeech"] or "zzz"), x["wdId"]),
        )

        base_slug = SLUG_CLEAN_RE.sub("-", norm_word).strip("-") or "entry"
        if base_slug in used_slugs and used_slugs[base_slug] != norm_word:
            short_hash = hashlib.sha1(norm_word.encode("utf-8")).hexdigest()[:6]
            slug = f"{base_slug}-{short_hash}"
        else:
            slug = base_slug
            used_slugs[base_slug] = norm_word

        stats["uniqueHeadwordsExtracted"] += 1
        pos_ordinals: collections.Counter[str] = collections.Counter()

        for s in ordered_senses:
            pos = s["partOfSpeech"]
            pos_tag = pos or "untagged"
            pos_ordinals[pos_tag] += 1
            entry_id = f"skypedia-en-vi:{slug}:{pos_tag}:{pos_ordinals[pos_tag]:02d}"
            ipa_val = s["ipa"] or fallback_ipa

            entry = {
                "id": entry_id,
                "headword": canonical_head,
                "normalizedHeadword": norm_word,
                "partOfSpeech": pos,
                "rawPartOfSpeech": s["rawPos"],
                "level": None,
                "meaningVi": s["meaningVi"],
                "definitionEn": None,
                "exampleEn": s["exampleEn"],
                "exampleVi": None,
                "ipa": ipa_val,
                "pronunciations": merged_pronunciations,
                "variants": variants,
                "sourceIds": {
                    "wordId": s["wordId"],
                    "wordIds": word_ids,
                    "definitionId": s["defId"],
                    "wordDefinitionId": s["wdId"],
                    "mergedWordDefinitionIds": s["mergedWdIds"],
                    "pronunciationIds": [p["id"] for p in merged_pronunciations],
                    "langCodes": sorted(lang_codes),
                    "definitionLang": s["definitionLang"],
                },
                "source": {
                    "repository": SOURCE_REPO_NAME,
                    "commitSha": SOURCE_COMMIT_SHA,
                    "databaseFile": "dictionary_en_vi.db",
                    "license": SOURCE_LICENSE,
                    "legalHoldStatus": LEGAL_HOLD_STATUS,
                    "stage": "staging_only",
                },
            }

            line_bytes = (json.dumps(entry, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
            out_file.write(line_bytes)
            hasher.update(line_bytes)

            stats["validSensesExtracted"] += 1
            stats["bytesWritten"] += len(line_bytes)
            stats["posCounts"][pos or "null"] += 1
            if ipa_val:
                stats["sensesWithIpa"] += 1
            if entry["exampleEn"]:
                stats["sensesWithExampleEn"] += 1
            if " " in norm_word:
                stats["multiwordExpressionSenses"] += 1


def main() -> None:
    t0 = time.monotonic()
    STAGING_DIR.mkdir(parents=True, exist_ok=True)
    if not DB_PATH.exists():
        raise FileNotFoundError(f"Missing SQLite database: {DB_PATH}")

    conn = sqlite3.connect(f"file:{DB_PATH.resolve()}?mode=ro", uri=True)
    cur_words = conn.cursor()
    cur_aux = conn.cursor()

    raw_words_count = cur_aux.execute("SELECT COUNT(*) FROM words").fetchone()[0]
    raw_defs_count = cur_aux.execute("SELECT COUNT(*) FROM definitions").fetchone()[0]
    raw_senses_total = cur_aux.execute("SELECT COUNT(*) FROM word_definitions").fetchone()[0]
    raw_prons_count = cur_aux.execute("SELECT COUNT(*) FROM pronunciations").fetchone()[0]

    # Stream words grouped contiguously by normalized form via SQLite B-tree ordering.
    # Normalize curly apostrophes and trim/lowercase inside ORDER BY so case/quote variants
    # arrive together in the cursor stream without buffering the whole database in memory.
    cur_words.execute(
        """
        SELECT id, word, lang_code
        FROM words
        ORDER BY LOWER(TRIM(REPLACE(REPLACE(word, '’', ''''), '‘', ''''))), id
        """
    )

    stats = {
        "rawWordsInDb": raw_words_count,
        "rawDefinitionsInDb": raw_defs_count,
        "rawWordDefinitionsInDb": raw_senses_total,
        "rawPronunciationsInDb": raw_prons_count,
        "rawSensesInspected": 0,
        "validSensesExtracted": 0,
        "uniqueHeadwordsExtracted": 0,
        "duplicateSensesRemoved": 0,
        "caseDuplicateHeadwordGroupsMerged": 0,
        "sensesWithIpa": 0,
        "sensesWithExampleEn": 0,
        "multiwordExpressionSenses": 0,
        "batchesProcessed": 0,
        "bytesWritten": 0,
        "rejectionReasons": collections.Counter(),
        "posCounts": collections.Counter(),
    }

    used_slugs: dict[str, str] = {}
    hasher = hashlib.sha256()
    pending_groups: list[tuple[str, list[tuple[int, str, str]]]] = []
    current_norm: str | None = None
    current_forms: list[tuple[int, str, str]] = []

    with OUT_JSONL_TMP.open("wb") as out_f:
        while True:
            rows = cur_words.fetchmany(CURSOR_FETCH_SIZE)
            if not rows:
                break
            for wid, raw_word, lang_code in rows:
                norm_word = normalize_headword(raw_word)
                if not norm_word:
                    continue
                if current_norm is None:
                    current_norm = norm_word
                    current_forms = [(wid, raw_word, lang_code)]
                elif norm_word == current_norm:
                    current_forms.append((wid, raw_word, lang_code))
                else:
                    pending_groups.append((current_norm, current_forms))
                    current_norm = norm_word
                    current_forms = [(wid, raw_word, lang_code)]
                    if len(pending_groups) >= WORD_BATCH_SIZE:
                        process_headword_batch(cur_aux, pending_groups, out_f, hasher, stats, used_slugs)
                        stats["batchesProcessed"] += 1
                        pending_groups.clear()

        if current_norm is not None and current_forms:
            pending_groups.append((current_norm, current_forms))
        if pending_groups:
            process_headword_batch(cur_aux, pending_groups, out_f, hasher, stats, used_slugs)
            stats["batchesProcessed"] += 1
            pending_groups.clear()

    OUT_JSONL_TMP.replace(OUT_JSONL)
    conn.close()

    elapsed_sec = round(time.monotonic() - t0, 3)
    report = {
        "phase": "4D-1B",
        "mode": "staging_only",
        "licenseGateStatus": LEGAL_HOLD_STATUS,
        "batchSizeHeadwords": WORD_BATCH_SIZE,
        "cursorFetchSize": CURSOR_FETCH_SIZE,
        "elapsedSeconds": elapsed_sec,
        "sourceDatabase": {
            "path": "data-sources/skypediacode-en-vi/dictionary_en_vi.db",
            "bytes": DB_PATH.stat().st_size,
        },
        "outputStagingFile": {
            "path": "data-sources/skypediacode-en-vi/entries.jsonl",
            "bytes": stats["bytesWritten"],
            "sha256": hasher.hexdigest(),
        },
        "totals": {
            "rawWordsInDb": stats["rawWordsInDb"],
            "rawDefinitionsInDb": stats["rawDefinitionsInDb"],
            "rawWordDefinitionsInDb": stats["rawWordDefinitionsInDb"],
            "rawPronunciationsInDb": stats["rawPronunciationsInDb"],
            "rawSensesInspected": stats["rawSensesInspected"],
            "validSensesExtracted": stats["validSensesExtracted"],
            "uniqueHeadwordsExtracted": stats["uniqueHeadwordsExtracted"],
            "rejectedByQualityRules": sum(stats["rejectionReasons"].values()),
            "duplicateSensesRemoved": stats["duplicateSensesRemoved"],
            "totalSensesRejectedOrDeduplicated": sum(stats["rejectionReasons"].values()) + stats["duplicateSensesRemoved"],
            "caseDuplicateHeadwordGroupsMerged": stats["caseDuplicateHeadwordGroupsMerged"],
            "batchesProcessed": stats["batchesProcessed"],
        },
        "coverage": {
            "sensesWithIpa": stats["sensesWithIpa"],
            "sensesWithoutIpa": stats["validSensesExtracted"] - stats["sensesWithIpa"],
            "sensesWithExampleEn": stats["sensesWithExampleEn"],
            "multiwordExpressionSenses": stats["multiwordExpressionSenses"],
        },
        "rejectionReasons": dict(sorted(stats["rejectionReasons"].items())),
        "partOfSpeechDistribution": dict(stats["posCounts"].most_common()),
    }
    REPORT_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
