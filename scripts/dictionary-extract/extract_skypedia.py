#!/usr/bin/env python3
"""
Audit, filter, normalize, and extract skypediacode/english-vietnamese-dictionary
into LookEng's isolated source dataset directory (data-sources/skypediacode-en-vi/).
"""

from __future__ import annotations

import collections
import hashlib
import json
import os
import re
import shutil
import sqlite3
import subprocess
import unicodedata
from pathlib import Path

SOURCE_REPO_DIR = Path('/tmp/skypediacode-dict')
OUT_DIR = Path(__file__).resolve().parents[2] / 'data-sources' / 'skypediacode-en-vi'

SOURCE_REPO_NAME = 'skypediacode/english-vietnamese-dictionary'
SOURCE_REPO_URL = 'https://github.com/skypediacode/english-vietnamese-dictionary'
SOURCE_LICENSE = 'CC-BY-SA-4.0'

EXCLUDED_PRON_REGIONS = {
    'Hà-Nội',
    'Huế',
    'Saigon',
    'Vinh',
    'Hà-Tĩnh',
    'obsolete',
    'nonstandard',
    'dialectal',
}

REGION_PRIORITY = {
    'BrE': 1,
    'UK': 2,
    'uk': 3,
    'Received-Pronunciation': 4,
    '': 5,
    'NAmE': 6,
    'US': 7,
    'General-American': 8,
}

POS_MAP = {
    'N': 'noun',
    'noun': 'noun',
    'n': 'noun',
    'V': 'verb',
    'verb': 'verb',
    'A': 'adjective',
    'adj': 'adjective',
    'D': 'adverb',
    'adv': 'adverb',
    'E': 'preposition',
    'C': 'conjunction',
    'P': 'pronoun',
    'pron': 'pronoun',
    'O': 'interjection',
    'M': 'numeral',
    'Z': 'affix',
    'prefix': 'prefix',
    'abbrev': 'abbreviation',
    'idiom': 'idiom',
    'phrase': 'phrase',
    'name': 'proper_noun',
    'X': 'other',
}

VI_DIACRITIC_RE = re.compile(
    r'[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ'
    r'ÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ]'
)
HTML_TAG_RE = re.compile(r'<[a-zA-Z/][^>]*>')
WIKI_ERROR_RE = re.compile(r'\{\{#switch:|\|lang=|Mục từ này cần một định nghĩa', re.I)
PUNCT_ONLY_RE = re.compile(r'^[.,;:!?…\-–—()\[\]"\'`~@#$%^&*+=/\\|<>\s]+$')
CROSS_REF_ONLY_RE = re.compile(
    r'^(?:\((?:như|xem)\)|xem(?:\s+thêm)?)\s+[a-z0-9À-ỹ\-\'.\s,()/]{1,60}\.?$',
    re.I,
)
EN_STOPWORD_RE = re.compile(
    r'\b(?:the|a|an|of|in|to|is|are|was|were|be|been|being|means|something|someone|someone\'s|'
    r'different|without|very|little|good|chance|much|his|her|their|on|at)\b',
    re.I,
)
VI_ASCII_HINT_RE = re.compile(
    r'\b(?:xem|con|chim|cay|hoa|qua|thu|nguoi|nha|nuoc|dat|troi|bien|song|nui|lam|an|uong|di|'
    r'dung|ngoi|nam|chay|noi|nghe|nhin|doc|viet|hoc|choi|yeu|ghet|vui|buon|tot|xau|sach|co|'
    r'khong|la|va|hay|hoac|nhung|thi|nen|phai|duoc|cho|cua|voi|theo|trong|ngoai|tren|duoi|su|'
    r'viec|cach|tinh|chat|mon|nganh|tu|chu|cau|sai|quang|rung|rinh|tham|lam|hoang|hocmon|vi|tuoc)\b',
    re.I,
)
SLUG_CLEAN_RE = re.compile(r'[^a-z0-9]+', re.I)


def normalize_headword(raw: str) -> str:
    w = unicodedata.normalize('NFC', raw)
    w = w.replace('’', "'").replace('‘', "'").strip()
    w = re.sub(r'\s+', ' ', w)
    return w.lower()


def normalize_pos(raw_pos: str | None, headword: str) -> str | None:
    key = (raw_pos or '').strip()
    if not key:
        return 'phrase' if ' ' in headword else None
    if key == 'S':
        return 'idiom' if ' ' in headword else 'phrase'
    return POS_MAP.get(key, 'other')


def select_english_ipa(prons: list[tuple[str, str | None]]) -> str | None:
    valid: list[tuple[int, str]] = []
    for raw_ipa, raw_region in prons:
        ipa = (raw_ipa or '').strip()
        region = (raw_region or '').strip()
        if not ipa or len(ipa) < 2 or region in EXCLUDED_PRON_REGIONS:
            continue
        is_wrapped = (ipa.startswith('/') and ipa.endswith('/')) or (
            ipa.startswith('[') and ipa.endswith(']')
        )
        if not is_wrapped:
            continue
        inner = ipa[1:-1].strip()
        if not inner:
            continue
        valid.append((REGION_PRIORITY.get(region, 99), ipa))
    if not valid:
        return None
    valid.sort(key=lambda x: x[0])
    return valid[0][1]


def sanitize_meaning_vi(raw_def: str | None, headword: str) -> tuple[bool, str]:
    if not raw_def or not headword or not headword.strip():
        return False, 'empty_headword_or_meaning'

    cleaned = unicodedata.normalize('NFC', raw_def)
    cleaned = re.sub(r'\r?\n+', ' ', cleaned)
    cleaned = re.sub(r'\s+', ' ', cleaned).strip()
    if not cleaned:
        return False, 'empty_headword_or_meaning'

    if WIKI_ERROR_RE.search(cleaned) or HTML_TAG_RE.search(cleaned) or '%%' in cleaned:
        return False, 'malformed_or_markup'

    cleaned = re.sub(r'^#\s*', '', cleaned)
    cleaned = re.sub(r'^,\s+', '', cleaned).strip()

    if not cleaned or len(cleaned) <= 1 or PUNCT_ONLY_RE.match(cleaned) or cleaned.startswith(')'):
        return False, 'malformed_or_markup'

    if CROSS_REF_ONLY_RE.match(cleaned):
        return False, 'cross_reference_only'

    norm_head = normalize_headword(headword)
    bare = re.sub(r'[.\s]+$', '', cleaned).lower()
    if bare == norm_head:
        return False, 'self_echo_no_translation'

    if (
        not VI_DIACRITIC_RE.search(cleaned)
        and EN_STOPWORD_RE.search(cleaned)
        and not VI_ASCII_HINT_RE.search(cleaned)
    ):
        return False, 'missing_vi_translation'

    return True, cleaned


def sanitize_example_en(raw_ex: str | None) -> str | None:
    if not raw_ex:
        return None
    cleaned = re.sub(r'\r?\n+', ' ', unicodedata.normalize('NFC', raw_ex))
    cleaned = re.sub(r'\s+', ' ', cleaned).strip()
    return cleaned if cleaned else None


def load_physics_en_defs(physics_path: Path) -> tuple[int, dict[tuple[str, str], str]]:
    """Load real English definitions from data/physics/physics_en_vi.jsonl in the same repo."""
    count = 0
    en_defs: dict[tuple[str, str], str] = {}
    if not physics_path.exists():
        return 0, en_defs
    with physics_path.open('r', encoding='utf-8') as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            count += 1
            obj = json.loads(line)
            w = normalize_headword(obj.get('word', ''))
            vi = re.sub(r'\s+', ' ', unicodedata.normalize('NFC', obj.get('vi', ''))).strip()
            en = re.sub(r'\s+', ' ', unicodedata.normalize('NFC', obj.get('en', ''))).strip()
            if w and vi and en:
                en_defs[(w, vi.lower())] = en
    return count, en_defs


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    db_path = SOURCE_REPO_DIR / 'dictionary_en_vi.db'
    physics_path = SOURCE_REPO_DIR / 'data' / 'physics' / 'physics_en_vi.jsonl'

    commit_sha = subprocess.check_output(
        ['git', '-C', str(SOURCE_REPO_DIR), 'rev-parse', 'HEAD'], text=True
    ).strip()

    physics_count, physics_en_defs = load_physics_en_defs(physics_path)

    conn = sqlite3.connect(f'file:{db_path}?mode=ro', uri=True)
    cur = conn.cursor()

    raw_words_count = cur.execute('SELECT COUNT(*) FROM words').fetchone()[0]
    raw_defs_count = cur.execute('SELECT COUNT(*) FROM definitions').fetchone()[0]
    raw_senses_count = cur.execute('SELECT COUNT(*) FROM word_definitions').fetchone()[0]
    raw_prons_count = cur.execute('SELECT COUNT(*) FROM pronunciations').fetchone()[0]

    # Load pronunciations per word_id
    prons_by_word_id: dict[int, list[tuple[str, str | None]]] = collections.defaultdict(list)
    for word_id, ipa, region in cur.execute(
        'SELECT word_id, ipa, region FROM pronunciations ORDER BY word_id, id'
    ):
        prons_by_word_id[word_id].append((ipa, region))

    # Group raw words by normalizedHeadword to detect case/whitespace duplicates
    raw_word_forms: dict[str, list[tuple[int, str]]] = collections.defaultdict(list)
    for word_id, word in cur.execute('SELECT id, word FROM words WHERE lang_code = "en"'):
        norm = normalize_headword(word)
        raw_word_forms[norm].append((word_id, word))

    case_dup_groups = sum(1 for forms in raw_word_forms.values() if len(forms) > 1)

    # Read all word_definitions joined with words and definitions
    rows = cur.execute(
        """
        SELECT wd.id, w.id, w.word, d.pos, d.definition, wd.example
        FROM word_definitions wd
        JOIN words w ON w.id = wd.word_id
        JOIN definitions d ON d.id = wd.definition_id
        ORDER BY w.id, wd.id
        """
    ).fetchall()

    rejection_counts: collections.Counter[str] = collections.Counter()
    senses_by_norm_word: dict[str, list[dict]] = collections.defaultdict(list)
    raw_pos_by_norm_word: dict[str, set[str]] = collections.defaultdict(set)

    for wd_id, word_id, raw_word, raw_pos, raw_def, raw_ex in rows:
        norm_word = normalize_headword(raw_word)
        if not norm_word:
            rejection_counts['empty_headword_or_meaning'] += 1
            continue

        ok, meaning_or_reason = sanitize_meaning_vi(raw_def, raw_word)
        if not ok:
            rejection_counts[meaning_or_reason] += 1
            continue

        meaning_vi = meaning_or_reason
        part_of_speech = normalize_pos(raw_pos, norm_word)
        if raw_pos:
            raw_pos_by_norm_word[norm_word].add(raw_pos)

        ipa = select_english_ipa(prons_by_word_id.get(word_id, []))
        example_en = sanitize_example_en(raw_ex)
        definition_en = physics_en_defs.get((norm_word, meaning_vi.lower()))

        senses_by_norm_word[norm_word].append(
            {
                'wdId': wd_id,
                'wordId': word_id,
                'rawWord': raw_word,
                'partOfSpeech': part_of_speech,
                'meaningVi': meaning_vi,
                'definitionEn': definition_en,
                'exampleEn': example_en,
                'ipa': ipa,
            }
        )

    duplicate_senses_removed = 0
    pos_counts: collections.Counter[str] = collections.Counter()
    with_ipa = 0
    with_example_en = 0
    with_definition_en = 0
    multiword_senses = 0
    final_entries: list[dict] = []

    used_slugs: dict[str, str] = {}
    used_ids: set[str] = set()

    for norm_word in sorted(senses_by_norm_word.keys()):
        raw_senses = senses_by_norm_word[norm_word]
        # Canonical headword selection across case variants
        distinct_raw_forms = []
        seen_raw = set()
        for _, raw_w in raw_word_forms[norm_word]:
            if raw_w not in seen_raw:
                seen_raw.add(raw_w)
                distinct_raw_forms.append(raw_w)

        raw_pos_set = raw_pos_by_norm_word[norm_word]
        is_all_proper = raw_pos_set == {'name'}
        if is_all_proper:
            canonical_head = next((f for f in distinct_raw_forms if f != f.lower()), distinct_raw_forms[0])
        else:
            canonical_head = next((f for f in distinct_raw_forms if f == f.lower()), distinct_raw_forms[0])
        variants = [f for f in distinct_raw_forms if f != canonical_head]

        # Best available English IPA across merged case-duplicate word_ids
        fallback_ipa = next((s['ipa'] for s in raw_senses if s['ipa']), None)

        # Deduplicate senses by (partOfSpeech, meaningVi.lower())
        deduped: dict[tuple[str, str], dict] = {}
        for s in raw_senses:
            dedup_key = (s['partOfSpeech'] or '', s['meaningVi'].lower())
            if dedup_key in deduped:
                duplicate_senses_removed += 1
                existing = deduped[dedup_key]
                # Upgrade existing if new sense has definitionEn or richer example/ipa
                if not existing['definitionEn'] and s['definitionEn']:
                    existing['definitionEn'] = s['definitionEn']
                if not existing['exampleEn'] and s['exampleEn']:
                    existing['exampleEn'] = s['exampleEn']
                if not existing['ipa'] and s['ipa']:
                    existing['ipa'] = s['ipa']
                continue
            deduped[dedup_key] = dict(s)

        # Deterministic ordering within headword: POS then wdId
        ordered_senses = sorted(
            deduped.values(),
            key=lambda x: ((x['partOfSpeech'] or 'zzz'), x['wdId']),
        )

        # Collision-safe slug per normalizedHeadword
        base_slug = SLUG_CLEAN_RE.sub('-', norm_word).strip('-') or 'entry'
        if base_slug in used_slugs and used_slugs[base_slug] != norm_word:
            short_hash = hashlib.sha1(norm_word.encode('utf-8')).hexdigest()[:6]
            slug = f'{base_slug}-{short_hash}'
        else:
            slug = base_slug
            used_slugs[base_slug] = norm_word

        pos_ordinals: collections.Counter[str] = collections.Counter()
        for s in ordered_senses:
            pos = s['partOfSpeech']
            pos_tag = pos or 'untagged'
            pos_ordinals[pos_tag] += 1
            entry_id = f'skypedia-en-vi:{slug}:{pos_tag}:{pos_ordinals[pos_tag]:02d}'
            while entry_id in used_ids:
                pos_ordinals[pos_tag] += 1
                entry_id = f'skypedia-en-vi:{slug}:{pos_tag}:{pos_ordinals[pos_tag]:02d}'
            used_ids.add(entry_id)

            ipa_val = s['ipa'] or fallback_ipa
            entry = {
                'id': entry_id,
                'headword': canonical_head,
                'normalizedHeadword': norm_word,
                'partOfSpeech': pos,
                'level': None,
                'meaningVi': s['meaningVi'],
                'definitionEn': s['definitionEn'],
                'exampleEn': s['exampleEn'],
                'exampleVi': None,
                'ipa': ipa_val,
                'variants': variants,
                'source': {
                    'repository': SOURCE_REPO_NAME,
                    'license': SOURCE_LICENSE,
                },
            }
            final_entries.append(entry)

            pos_counts[pos or 'null'] += 1
            if ipa_val:
                with_ipa += 1
            if entry['exampleEn']:
                with_example_en += 1
            if entry['definitionEn']:
                with_definition_en += 1
            if ' ' in norm_word:
                multiword_senses += 1

    entries_path = OUT_DIR / 'entries.jsonl'
    with entries_path.open('w', encoding='utf-8') as f:
        for entry in final_entries:
            f.write(json.dumps(entry, ensure_ascii=False, separators=(',', ':')) + '\n')

    entries_bytes = entries_path.stat().st_size
    entries_sha256 = hashlib.sha256(entries_path.read_bytes()).hexdigest()

    # Copy LICENSE and ATTRIBUTION.md verbatim
    shutil.copy2(SOURCE_REPO_DIR / 'LICENSE', OUT_DIR / 'LICENSE')
    shutil.copy2(SOURCE_REPO_DIR / 'ATTRIBUTION.md', OUT_DIR / 'ATTRIBUTION.md')

    # Build curated representative sample (sample-entries.json)
    sample_targets = [
        'hello',
        'example',
        'run',
        'make up',
        'kick the bucket',
        'quantum',
        'proton',
        'april',
        'Sunday',
        '64-bit',
    ]
    by_norm = collections.defaultdict(list)
    for e in final_entries:
        by_norm[e['normalizedHeadword']].append(e)

    sample_entries: list[dict] = []
    for t in sample_targets:
        matches = by_norm.get(normalize_headword(t), [])
        sample_entries.extend(matches[:3])

    sample_path = OUT_DIR / 'sample-entries.json'
    sample_path.write_text(json.dumps(sample_entries, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

    unique_headwords_extracted = len({e['normalizedHeadword'] for e in final_entries})
    total_rejected = sum(rejection_counts.values()) + duplicate_senses_removed

    manifest = {
        'datasetId': 'skypediacode-en-vi',
        'generatedAt': '2026-12-02T09:18:00Z',
        'source': {
            'repository': SOURCE_REPO_NAME,
            'url': SOURCE_REPO_URL,
            'commitSha': commit_sha,
            'license': SOURCE_LICENSE,
            'attributionRequired': True,
            'shareAlikeRequired': True,
            'attributionFiles': ['ATTRIBUTION.md', 'LICENSE'],
            'upstreamNotice': (
                'Derived from MinhQND Dictionary (CC BY-SA 4.0), Wiktionary (CC BY-SA 3.0/4.0), '
                'vntk/dictionary (CC BY-SA), Ho Ngoc Duc Vietnamese Dictionary Project, '
                'WikDict & open-dict-data/ipa-dict (CC BY-SA), and OVDP (GPLv2, cited as '
                'headword spell-check reference).'
            ),
        },
        'dataFilesInspected': [
            'dictionary_en_vi.db',
            'data/physics/physics_en_vi.jsonl',
            'schema.sql',
            'stats.md',
            'LICENSE',
            'ATTRIBUTION.md',
        ],
        'outputFiles': {
            'entries': 'entries.jsonl',
            'entriesFormat': 'UTF-8 JSONL (1 normalized sense object per line)',
            'entriesBytes': entries_bytes,
            'entriesSha256': entries_sha256,
            'sampleEntries': 'sample-entries.json',
            'manifest': 'manifest.json',
            'auditReport': 'AUDIT_REPORT.md',
            'license': 'LICENSE',
            'attribution': 'ATTRIBUTION.md',
        },
        'totals': {
            'rawWordsInDb': raw_words_count,
            'rawDefinitionsInDb': raw_defs_count,
            'rawSensesInspected': raw_senses_count,
            'rawPronunciationsInDb': raw_prons_count,
            'physicsJsonlRecordsInspected': physics_count,
            'validSensesExtracted': len(final_entries),
            'uniqueHeadwordsExtracted': unique_headwords_extracted,
            'totalSensesRejectedOrDeduplicated': total_rejected,
            'rejectedByQualityRules': sum(rejection_counts.values()),
            'duplicateSensesRemoved': duplicate_senses_removed,
            'caseDuplicateHeadwordGroupsMerged': case_dup_groups,
        },
        'rejectionReasons': dict(sorted(rejection_counts.items())),
        'coverage': {
            'sensesWithIpa': with_ipa,
            'sensesWithoutIpa': len(final_entries) - with_ipa,
            'sensesWithExampleEn': with_example_en,
            'sensesWithDefinitionEnFromPhysicsJsonl': with_definition_en,
            'multiwordExpressionSenses': multiword_senses,
        },
        'partOfSpeechDistribution': dict(pos_counts.most_common()),
    }

    (OUT_DIR / 'manifest.json').write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8'
    )
    print(json.dumps(manifest, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
