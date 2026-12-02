#!/usr/bin/env python3
"""
Audit, validate, normalize, and extract thichhoc-org/thichhoc-dict (dict-en-vi)
into LookEng's isolated source dataset directory (data-sources/thichhoc-dict/).
"""

from __future__ import annotations

import collections
import glob
import hashlib
import json
import re
import subprocess
import sys
import unicodedata
from pathlib import Path

SOURCE_REPO_DIR = Path('/tmp/thichhoc-dict')
OUT_DIR = Path(__file__).resolve().parents[2] / 'data-sources' / 'thichhoc-dict'

SOURCE_REPO_NAME = 'thichhoc-dict'
SOURCE_REPO_FULL = 'thichhoc-org/thichhoc-dict'
SOURCE_REPO_URL = 'https://github.com/thichhoc-org/thichhoc-dict'
SOURCE_LICENSE = 'CC BY-SA 4.0'

POS_MAP = {
    'n': 'noun',
    'v': 'verb',
    'adj': 'adjective',
    'adv': 'adverb',
    'prep': 'preposition',
    'conj': 'conjunction',
    'pron': 'pronoun',
    'det': 'determiner',
    'intj': 'interjection',
    'abbr': 'abbreviation',
    'phr': 'phrase',
}

HTML_TAG_RE = re.compile(r'<[a-zA-Z/][^>]*>')
CONTROL_CHAR_RE = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ufffd]')


def normalize_headword(raw: str) -> str:
    w = unicodedata.normalize('NFC', raw)
    w = w.replace('’', "'").replace('‘', "'").strip()
    return re.sub(r'\s+', ' ', w).lower()


def normalize_pos(raw_pos: str | None) -> str | None:
    key = (raw_pos or '').strip().lower()
    if not key:
        return None
    return POS_MAP.get(key, key)


def validate_ipa(raw_pron: str | None) -> tuple[str | None, bool]:
    if not raw_pron or not raw_pron.strip():
        return None, False
    trimmed = unicodedata.normalize('NFC', raw_pron).strip()
    is_wrapped = (trimmed.startswith('/') and trimmed.endswith('/')) or (
        trimmed.startswith('[') and trimmed.endswith(']')
    )
    if not is_wrapped or not trimmed[1:-1].strip():
        return None, True
    return trimmed, False


def normalize_variants(inflections: list[str] | None, headword: str) -> list[str]:
    if not inflections:
        return []
    norm_head = normalize_headword(headword)
    seen: set[str] = set()
    out: list[str] = []
    for raw in inflections:
        if not isinstance(raw, str):
            continue
        cleaned = re.sub(r'\s+', ' ', unicodedata.normalize('NFC', raw)).strip()
        if not cleaned:
            continue
        norm = cleaned.lower()
        if norm == norm_head or norm in seen:
            continue
        seen.add(norm)
        out.append(cleaned)
    return out


def resolve_definition_en(
    senses_vi_count: int,
    sense_idx: int,
    gloss_en: list[str] | None,
    senses_en: list[str] | None,
) -> tuple[str | None, str]:
    gloss_list = [g.strip() for g in (gloss_en or []) if isinstance(g, str) and g.strip()]
    senses_en_list = [s.strip() for s in (senses_en or []) if isinstance(s, str) and s.strip()]

    if len(gloss_list) == senses_vi_count and sense_idx < len(gloss_list):
        return gloss_list[sense_idx], 'gloss_en_aligned'
    if len(senses_en_list) == senses_vi_count and sense_idx < len(senses_en_list):
        return senses_en_list[sense_idx], 'senses_en_aligned'
    if len(gloss_list) == 1:
        return gloss_list[0], 'single_gloss_en_shared'
    return None, 'unaligned_or_missing'


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    entries_dir = SOURCE_REPO_DIR / 'dict-en-vi' / 'data' / 'entries'
    entry_files = sorted(entries_dir.glob('*.jsonl'))

    commit_sha = subprocess.check_output(
        ['git', '-C', str(SOURCE_REPO_DIR), 'rev-parse', 'HEAD'], text=True
    ).strip()

    # Read license files and generate full attribution text using core.attribution if available
    license_code_text = (SOURCE_REPO_DIR / 'LICENSE').read_text(encoding='utf-8')
    license_data_path = SOURCE_REPO_DIR / 'dict-en-vi' / 'LICENSE-DATA'
    license_data_text = license_data_path.read_text(encoding='utf-8')

    sys.path.insert(0, str(SOURCE_REPO_DIR))
    from core.attribution import attribution_entry, attribution_text  # type: ignore

    credit_raw = attribution_entry(
        'Từ điển Anh–Việt thichhoc.com',
        'en-vi',
        version=f'commit-{commit_sha[:7]}',
        date='2026-12-02',
    )
    attr_full_text = attribution_text(
        'Từ điển Anh–Việt thichhoc.com',
        'en-vi',
        version=f'commit-{commit_sha[:7]}',
        date='2026-12-02',
        license_data=license_data_path,
    )
    attr_header_note = (
        '<!-- LookEng Extraction Notice: Modified (normalized from dict-en-vi/data/entries/*.jsonl '
        'into LookEng JSONL schema). Required CC BY-SA 4.0 attribution & upstream notices preserved below. -->\n\n'
    )
    (OUT_DIR / 'ATTRIBUTION.md').write_text(attr_header_note + attr_full_text, encoding='utf-8')
    (OUT_DIR / 'LICENSE').write_text(
        license_data_text
        + '\n\n================================================================\n'
        + 'CODE LICENSE (for pipeline/scripts in thichhoc-dict only — NOT data)\n'
        + '================================================================\n\n'
        + license_code_text,
        encoding='utf-8',
    )

    # Check overrides file
    overrides_path = SOURCE_REPO_DIR / 'dict-en-vi' / 'data' / 'overrides' / 'corrections.jsonl'
    active_overrides = 0
    if overrides_path.exists():
        for line in overrides_path.read_text(encoding='utf-8').splitlines():
            s = line.strip()
            if s and not s.startswith('//'):
                active_overrides += 1

    # Inspect all JSONL files
    raw_entries_inspected = 0
    raw_senses_inspected = 0
    parse_errors = 0
    rejection_counts: collections.Counter[str] = collections.Counter()
    duplicate_senses_removed = 0
    invalid_ipa_dropped = 0
    invalid_ipa_ids: list[str] = []

    source_counts: collections.Counter[str] = collections.Counter()
    llm_conf_counts: collections.Counter[str] = collections.Counter()
    pos_counts: collections.Counter[str] = collections.Counter()
    def_en_alignment_counts: collections.Counter[str] = collections.Counter()

    entries_with_inflections = 0
    total_inflection_forms = 0
    unique_inflection_forms: set[str] = set()
    entries_with_ipa = 0
    senses_with_ipa = 0
    senses_with_definition_en = 0
    multiword_headwords: set[str] = set()

    normalized_senses: list[dict] = []
    seen_ids: set[str] = set()

    for fp in entry_files:
        with fp.open('r', encoding='utf-8') as f:
            for line in f:
                s = line.strip()
                if not s or s.startswith('//'):
                    continue
                raw_entries_inspected += 1
                try:
                    obj = json.loads(s)
                except Exception:
                    parse_errors += 1
                    rejection_counts['invalid_json_row'] += 1
                    continue

                source_counts[obj.get('source') or 'unknown'] += 1
                extra = obj.get('extra') or {}
                if isinstance(extra, dict) and 'llm_confidence' in extra:
                    llm_conf_counts[str(extra['llm_confidence'])] += 1

                raw_head = re.sub(r'\s+', ' ', unicodedata.normalize('NFC', obj.get('headword') or '')).strip()
                norm_head = normalize_headword(raw_head)
                senses_vi = obj.get('senses_vi') or []
                if not raw_head or not norm_head or not isinstance(senses_vi, list) or len(senses_vi) == 0:
                    rejection_counts['empty_headword_or_meaning'] += 1
                    continue

                raw_senses_inspected += len(senses_vi)
                base_id = (obj.get('id') or '').strip() or f"en:{norm_head.replace(' ', '_')}:{obj.get('pos') or 'meta'}"
                part_of_speech = normalize_pos(obj.get('pos'))
                ipa, was_invalid_ipa = validate_ipa(obj.get('pron'))
                if was_invalid_ipa:
                    invalid_ipa_dropped += 1
                    invalid_ipa_ids.append(base_id)
                if ipa:
                    entries_with_ipa += 1

                variants = normalize_variants(obj.get('inflections'), raw_head)
                if variants:
                    entries_with_inflections += 1
                    total_inflection_forms += len(variants)
                    for v in variants:
                        unique_inflection_forms.add(v.lower())

                gloss_en = obj.get('gloss_en')
                senses_en = obj.get('senses_en')

                valid_items: list[tuple[str, str | None, str]] = []
                seen_exact: set[str] = set()
                for idx, raw_meaning in enumerate(senses_vi):
                    if not isinstance(raw_meaning, str):
                        rejection_counts['empty_headword_or_meaning'] += 1
                        continue
                    cleaned = re.sub(r'\s+', ' ', re.sub(r'\r?\n+', ' ', unicodedata.normalize('NFC', raw_meaning))).strip()
                    if not cleaned:
                        rejection_counts['empty_headword_or_meaning'] += 1
                        continue
                    if HTML_TAG_RE.search(cleaned) or CONTROL_CHAR_RE.search(cleaned) or '%%' in cleaned:
                        rejection_counts['malformed_or_markup'] += 1
                        continue

                    def_en, align_mode = resolve_definition_en(len(senses_vi), idx, gloss_en, senses_en)
                    dedup_key = f"{cleaned}::{(def_en or '').lower()}"
                    if dedup_key in seen_exact:
                        duplicate_senses_removed += 1
                        continue
                    seen_exact.add(dedup_key)
                    valid_items.append((cleaned, def_en, align_mode))

                for idx, (meaning_vi, def_en, align_mode) in enumerate(valid_items):
                    entry_id = base_id if len(valid_items) == 1 else f'{base_id}:{idx + 1:02d}'
                    while entry_id in seen_ids:
                        entry_id = f'{entry_id}_dup'
                    seen_ids.add(entry_id)

                    rec = {
                        'id': entry_id,
                        'headword': raw_head,
                        'normalizedHeadword': norm_head,
                        'partOfSpeech': part_of_speech,
                        'meaningVi': meaning_vi,
                        'definitionEn': def_en,
                        'exampleEn': None,
                        'exampleVi': None,
                        'ipa': ipa,
                        'variants': variants,
                        'source': {
                            'repository': SOURCE_REPO_NAME,
                            'license': SOURCE_LICENSE,
                        },
                    }
                    normalized_senses.append(rec)
                    pos_counts[part_of_speech or 'null'] += 1
                    def_en_alignment_counts[align_mode] += 1
                    if ipa:
                        senses_with_ipa += 1
                    if def_en:
                        senses_with_definition_en += 1
                    if ' ' in norm_head:
                        multiword_headwords.add(norm_head)

    # Preserve mandatory CC BY-SA 4.0 credit entry ("thichhoc") from core/attribution.py
    credit_record = {
        'id': credit_raw.id,
        'headword': credit_raw.headword,
        'normalizedHeadword': normalize_headword(credit_raw.headword),
        'partOfSpeech': normalize_pos(credit_raw.pos),
        'meaningVi': credit_raw.senses_vi[0],
        'definitionEn': None,
        'exampleEn': None,
        'exampleVi': None,
        'ipa': None,
        'variants': list(credit_raw.variants),
        'source': {
            'repository': SOURCE_REPO_NAME,
            'license': SOURCE_LICENSE,
        },
    }
    normalized_senses.append(credit_record)
    seen_ids.add(credit_record['id'])

    # Sort deterministically for bit-for-bit reproducible output
    normalized_senses.sort(
        key=lambda x: (x['normalizedHeadword'], x['partOfSpeech'] or 'zzz', x['id'])
    )

    entries_path = OUT_DIR / 'entries.jsonl'
    with entries_path.open('w', encoding='utf-8') as f:
        for rec in normalized_senses:
            f.write(json.dumps(rec, ensure_ascii=False, separators=(',', ':')) + '\n')

    # Build representative sample-entries.json
    by_norm: dict[str, list[dict]] = collections.defaultdict(list)
    for rec in normalized_senses:
        by_norm[rec['normalizedHeadword']].append(rec)

    sample_targets = [
        'example',
        'run',
        'stop',
        'goose',
        'criterion',
        'kb',
        'kleptomania',
        'a battery',
        'thichhoc',
    ]
    sample_entries: list[dict] = []
    for t in sample_targets:
        sample_entries.extend(by_norm.get(normalize_headword(t), [])[:4])
    (OUT_DIR / 'sample-entries.json').write_text(
        json.dumps(sample_entries, ensure_ascii=False, indent=2) + '\n', encoding='utf-8'
    )

    # Compute exact file hashes and sizes
    def file_meta(name: str) -> dict:
        p = OUT_DIR / name
        data = p.read_bytes()
        return {
            'file': name,
            'bytes': len(data),
            'sha256': hashlib.sha256(data).hexdigest(),
        }

    unique_headwords = len({r['normalizedHeadword'] for r in normalized_senses if r['id'] != credit_record['id']})
    manifest = {
        'datasetId': 'thichhoc-dict',
        'generatedAt': '2026-12-02T09:28:00Z',
        'source': {
            'repository': SOURCE_REPO_FULL,
            'url': SOURCE_REPO_URL,
            'commitSha': commit_sha,
            'latestReleaseTag': 'v0.9.0',
            'codeLicense': 'MIT',
            'dataLicense': SOURCE_LICENSE,
            'attributionRequired': True,
            'shareAlikeRequired': True,
            'creditEntryPreservedId': credit_record['id'],
            'attributionFiles': ['ATTRIBUTION.md', 'LICENSE'],
            'upstreamSources': [
                'Princeton WordNet 3.1 (WordNet License)',
                'CMUdict (BSD 2-clause)',
                'wordfreq (MIT / compiled open frequency data)',
                'LemmInflect (MIT)',
                'Hunspell en_US (validation only, not redistributed)',
                'Wiktionary EN via kaikki.org (CC BY-SA)',
                'Automated LLM Vietnamese translation/synthesis (unreviewed beta)',
            ],
        },
        'dataFilesInspected': {
            'entriesDir': 'dict-en-vi/data/entries/*.jsonl',
            'entryFilesCount': len(entry_files),
            'overridesFile': 'dict-en-vi/data/overrides/corrections.jsonl',
            'activeOverrideRows': active_overrides,
            'licenseDataFile': 'dict-en-vi/LICENSE-DATA',
        },
        'totals': {
            'rawEntryRecordsInspected': raw_entries_inspected,
            'rawSenseItemsInspected': raw_senses_inspected,
            'parseErrors': parse_errors,
            'validSensesExtractedFromEntries': len(normalized_senses) - 1,
            'creditEntriesAdded': 1,
            'totalRecordsInEntriesJsonl': len(normalized_senses),
            'uniqueHeadwordsExtracted': unique_headwords,
            'multiwordHeadwordsCount': len(multiword_headwords),
            'rejectedSenses': sum(rejection_counts.values()),
            'duplicateSensesRemoved': duplicate_senses_removed,
            'invalidIpaDropped': invalid_ipa_dropped,
            'invalidIpaEntryIds': invalid_ipa_ids,
        },
        'rejectionReasons': dict(sorted(rejection_counts.items())),
        'inflections': {
            'entriesWithInflections': entries_with_inflections,
            'totalInflectionMappingsPreserved': total_inflection_forms,
            'uniqueLowercaseInflectionForms': len(unique_inflection_forms),
        },
        'coverage': {
            'entriesWithValidIpa': entries_with_ipa,
            'sensesWithValidIpa': senses_with_ipa,
            'sensesWithDefinitionEn': senses_with_definition_en,
            'sensesWithExampleEn': 0,
            'sensesWithExampleVi': 0,
            'definitionEnAlignmentModes': dict(def_en_alignment_counts),
        },
        'partOfSpeechDistribution': dict(pos_counts.most_common()),
        'sourceProvenanceCounts': dict(source_counts.most_common()),
        'llmConfidenceCounts': dict(llm_conf_counts.most_common()),
        'outputFiles': {
            'entries': file_meta('entries.jsonl'),
            'sampleEntries': file_meta('sample-entries.json'),
            'license': file_meta('LICENSE'),
            'attribution': file_meta('ATTRIBUTION.md'),
        },
    }

    (OUT_DIR / 'manifest.json').write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8'
    )
    print(json.dumps(manifest, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
