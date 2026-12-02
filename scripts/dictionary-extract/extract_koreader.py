#!/usr/bin/env python3
"""
Deterministic StarDict extractor, validator, and normalizer for
DanielGregorini/koreader-dicts (en-vi) -> data-sources/koreader-en-vi/.

Parses StarDict binary artifacts (.ifo, .idx, .dict.dz / .dict, .syn)
independently from the kdicts writer, validates offsets/sizes and .syn
indices, preserves LICENSE and ATTRIBUTION, and emits LookEng JSONL.
"""

from __future__ import annotations

import argparse
import collections
import hashlib
import html as html_lib
import io
import json
import re
import struct
import unicodedata
import urllib.error
import urllib.request
import zipfile
import zlib
from dataclasses import dataclass
from pathlib import Path

RELEASE_URL = 'https://github.com/DanielGregorini/koreader-dicts/releases/latest/download/en-vi.zip'
REPO_URL = 'https://github.com/DanielGregorini/koreader-dicts'
OUT_DIR = Path(__file__).resolve().parents[2] / 'data-sources' / 'koreader-en-vi'

CONTROL_CHAR_RE = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ufffd]')
HTML_TAG_RE = re.compile(r'<[^>]+>')
DIV_RE = re.compile(r'<div([^>]*)>(.*?)</div>', re.DOTALL)
POS_RE = re.compile(r'^<i>([^<]+)</i>\s*', re.DOTALL)
SENSE_SPLIT_RE = re.compile(r'<br\s*/?>(?=<span style="color:[^"]+">\d+\.</span>)')
SENSE_ORD_RE = re.compile(r'^<span style="color:[^"]+">\d+\.</span>\s*')
LABEL_RE = re.compile(r'^<i style="color:[^"]+">\(([^)]*)\)</i>\s*', re.DOTALL)
EXAMPLE_SPLIT_RE = re.compile(r'<br\s*/?><i style="color:[^"]+">&ldquo;')
BOLD_MAIN_RE = re.compile(r'^<b>(.*?)</b>(?:\s*(.*))?$', re.DOTALL)

POS_NORMALIZE = {
    'noun': 'noun',
    'n.': 'noun',
    'n': 'noun',
    'prop. n.': 'proper_noun',
    'verb': 'verb',
    'v.': 'verb',
    'v': 'verb',
    'adjective': 'adjective',
    'adj.': 'adjective',
    'adj': 'adjective',
    'adverb': 'adverb',
    'adv.': 'adverb',
    'adv': 'adverb',
    'pronoun': 'pronoun',
    'pron.': 'pronoun',
    'pron': 'pronoun',
    'preposition': 'preposition',
    'prep.': 'preposition',
    'prep': 'preposition',
    'conjunction': 'conjunction',
    'conj.': 'conjunction',
    'conj': 'conjunction',
    'interjection': 'interjection',
    'interj.': 'interjection',
    'intj': 'interjection',
    'determiner': 'determiner',
    'det.': 'determiner',
    'det': 'determiner',
    'article': 'article',
    'numeral': 'numeral',
    'num.': 'numeral',
    'particle': 'particle',
    'part.': 'particle',
    'affix': 'affix',
    'prefix': 'prefix',
    'pref.': 'prefix',
    'suffix': 'suffix',
    'suf.': 'suffix',
    'abbreviation': 'abbreviation',
    'phrase': 'phrase',
    'phr.': 'phrase',
}


@dataclass(frozen=True)
class IdxEntry:
    index: int
    word: str
    offset: int
    size: int


class DictzipReader:
    """Random-access reader for StarDict .dict.dz (RFC 1952 + FEXTRA RA)."""

    def __init__(self, blob: bytes) -> None:
        if len(blob) < 12 or blob[0] != 0x1F or blob[1] != 0x8B:
            raise ValueError('Not a valid gzip/dictzip blob')
        flags = blob[3]
        if not (flags & 0x04):
            raise ValueError('Missing FEXTRA flag in .dict.dz header')
        xlen = struct.unpack('<H', blob[10:12])[0]
        extra = blob[12 : 12 + xlen]
        cursor = 12 + xlen
        if flags & 0x08:
            cursor = blob.index(b'\x00', cursor) + 1
        if flags & 0x10:
            cursor = blob.index(b'\x00', cursor) + 1
        if flags & 0x02:
            cursor += 2

        ra_payload: bytes | None = None
        pos = 0
        while pos + 4 <= len(extra):
            si = extra[pos : pos + 2]
            length = struct.unpack('<H', extra[pos + 2 : pos + 4])[0]
            if si == b'RA':
                ra_payload = extra[pos + 4 : pos + 4 + length]
                break
            pos += 4 + length
        if ra_payload is None or len(ra_payload) < 6:
            raise ValueError('Missing RA subfield in .dict.dz header')

        version, self.chunk_length, chunk_count = struct.unpack('<HHH', ra_payload[:6])
        if version != 1:
            raise ValueError(f'Unsupported dictzip RA version: {version}')
        sizes = struct.unpack(f'<{chunk_count}H', ra_payload[6 : 6 + 2 * chunk_count])
        self._blob = blob
        self._chunk_starts: list[int] = []
        self._chunk_sizes = sizes
        offset = cursor
        for sz in sizes:
            self._chunk_starts.append(offset)
            offset += sz
        self._cache: dict[int, bytes] = {}

    def _chunk(self, idx: int) -> bytes:
        cached = self._cache.get(idx)
        if cached is None:
            start = self._chunk_starts[idx]
            raw = self._blob[start : start + self._chunk_sizes[idx]]
            cached = zlib.decompressobj(-zlib.MAX_WBITS).decompress(raw)
            self._cache[idx] = cached
        return cached

    def read(self, offset: int, size: int) -> bytes:
        out = bytearray()
        cur = offset
        rem = size
        while rem > 0:
            chunk_idx, within = divmod(cur, self.chunk_length)
            if chunk_idx >= len(self._chunk_starts):
                raise ValueError(f'Dictzip offset {cur} exceeds archive bounds')
            chunk = self._chunk(chunk_idx)
            take = chunk[within : within + rem]
            if not take:
                raise ValueError(f'Dictzip slice truncated at offset {cur}')
            out += take
            cur += len(take)
            rem -= len(take)
        return bytes(out)


def parse_ifo(text: str) -> dict[str, str]:
    lines = text.replace('\r\n', '\n').split('\n')
    if not lines or lines[0].strip() != "StarDict's dict ifo file":
        raise ValueError(f'Invalid .ifo magic line: {lines[0] if lines else ""!r}')
    meta: dict[str, str] = {}
    for line in lines[1:]:
        if not line.strip():
            continue
        if '=' not in line:
            raise ValueError(f'Malformed .ifo line: {line!r}')
        k, _, v = line.partition('=')
        meta[k.strip()] = v
    return meta


def parse_idx(blob: bytes) -> list[IdxEntry]:
    entries: list[IdxEntry] = []
    pos = 0
    idx = 0
    while pos < len(blob):
        nul = blob.index(b'\x00', pos)
        if nul + 9 > len(blob):
            raise ValueError(f'Truncated .idx entry at byte {pos}')
        word = blob[pos:nul].decode('utf-8')
        offset, size = struct.unpack('>II', blob[nul + 1 : nul + 9])
        entries.append(IdxEntry(idx, word, offset, size))
        idx += 1
        pos = nul + 9
    return entries


def parse_syn(blob: bytes, wordcount: int) -> tuple[list[tuple[str, int]], list[tuple[str, int]]]:
    valid: list[tuple[str, int]] = []
    dangling: list[tuple[str, int]] = []
    pos = 0
    while pos < len(blob):
        nul = blob.index(b'\x00', pos)
        if nul + 5 > len(blob):
            raise ValueError(f'Truncated .syn entry at byte {pos}')
        form = blob[pos:nul].decode('utf-8')
        (target_idx,) = struct.unpack('>I', blob[nul + 1 : nul + 5])
        if target_idx >= wordcount:
            dangling.append((form, target_idx))
        else:
            valid.append((form, target_idx))
        pos = nul + 5
    return valid, dangling


def strip_html(raw: str) -> str:
    text = html_lib.unescape(HTML_TAG_RE.sub('', raw))
    return re.sub(r'\s+', ' ', unicodedata.normalize('NFC', text)).strip()


def normalize_headword(raw: str) -> str:
    w = unicodedata.normalize('NFC', raw)
    w = w.replace('’', "'").replace('‘', "'").strip()
    return re.sub(r'\s+', ' ', w).lower()


def validate_ipa(raw: str | None) -> tuple[str | None, bool]:
    if not raw:
        return None, False
    trimmed = unicodedata.normalize('NFC', html_lib.unescape(raw)).strip()
    if not trimmed:
        return None, False
    slash_match = re.search(r'/[^/]+/', trimmed)
    if slash_match and slash_match.group(0)[1:-1].strip():
        return slash_match.group(0), False
    bracket_match = re.search(r'\[[^\]]+\]', trimmed)
    if bracket_match and bracket_match.group(0)[1:-1].strip():
        return bracket_match.group(0), False
    return None, True


def parse_html_body(html_text: str) -> tuple[str | None, list[dict], bool]:
    content = html_text.strip()
    if content.startswith('<div dir="rtl">') and content.endswith('</div>'):
        content = content[len('<div dir="rtl">') : -len('</div>')]

    ipa: str | None = None
    invalid_ipa_dropped = False
    senses: list[dict] = []

    for attrs, inner in DIV_RE.findall(content):
        if 'style="color:' in attrs and '<span' not in inner and '<b>' not in inner and '<i>' not in inner:
            candidate, was_invalid = validate_ipa(strip_html(inner))
            if candidate and not ipa:
                ipa = candidate
            elif was_invalid:
                invalid_ipa_dropped = True
            continue

        body = inner
        pos: str | None = None
        pos_match = POS_RE.match(body)
        if pos_match:
            raw_pos = strip_html(pos_match.group(1)).lower()
            pos = POS_NORMALIZE.get(raw_pos, raw_pos) if raw_pos else None
            body = body[pos_match.end() :]

        for chunk in SENSE_SPLIT_RE.split(body):
            rest = chunk.strip()
            if not rest:
                continue
            rest = SENSE_ORD_RE.sub('', rest)
            label_match = LABEL_RE.match(rest)
            labels: str | None = None
            if label_match:
                labels = strip_html(label_match.group(1)) or None
                rest = rest[label_match.end() :]

            ex_parts = EXAMPLE_SPLIT_RE.split(rest)
            main_part = ex_parts[0]
            examples = [
                strip_html(re.sub(r'&rdquo;</i>$', '', ex))
                for ex in ex_parts[1:]
                if strip_html(re.sub(r'&rdquo;</i>$', '', ex))
            ]

            meaning_vi: str | None = None
            definition_en: str | None = None
            bold_match = BOLD_MAIN_RE.match(main_part)
            if bold_match:
                meaning_vi = strip_html(bold_match.group(1)) or None
                tail = (bold_match.group(2) or '').strip()
                if tail:
                    tail_clean = re.sub(r'^[—–-]\s*', '', strip_html(tail)).strip()
                    definition_en = tail_clean or None
            else:
                gloss = strip_html(main_part)
                if gloss:
                    definition_en = gloss

            if meaning_vi or definition_en:
                senses.append(
                    {
                        'partOfSpeech': pos,
                        'labels': labels,
                        'meaningVi': meaning_vi,
                        'definitionEn': definition_en,
                        'exampleEn': examples[0] if examples else None,
                    }
                )

    return ipa, senses, invalid_ipa_dropped


def build_entry_id(norm_head: str, pos: str | None, ordinal: int) -> str:
    slug = re.sub(r'[^a-z0-9]+', '-', norm_head, flags=re.IGNORECASE).strip('-') or 'entry'
    pos_part = pos or 'untagged'
    return f'koreader-en-vi:{slug}:{pos_part}:{ordinal:02d}'


def load_archive_files(zip_path: Path | None, dir_path: Path | None) -> tuple[dict[str, bytes], dict]:
    files: dict[str, bytes] = {}
    meta: dict[str, object] = {}
    if zip_path is not None:
        raw_zip = zip_path.read_bytes()
        meta['archiveBytes'] = len(raw_zip)
        meta['archiveSha256'] = hashlib.sha256(raw_zip).hexdigest()
        meta['archiveFile'] = zip_path.name
        with zipfile.ZipFile(io.BytesIO(raw_zip), 'r') as zf:
            for info in zf.infolist():
                if info.is_dir():
                    continue
                files[Path(info.filename).name] = zf.read(info.filename)
    elif dir_path is not None:
        for p in sorted(dir_path.iterdir()):
            if p.is_file():
                files[p.name] = p.read_bytes()
    else:
        raise ValueError('Either zip_path or dir_path must be provided')
    return files, meta


def main() -> None:
    parser = argparse.ArgumentParser(description='Extract KOReader en-vi StarDict dataset')
    parser.add_argument('--zip', type=Path, help='Path to en-vi.zip StarDict archive')
    parser.add_argument('--dir', type=Path, help='Path to unpacked StarDict directory')
    parser.add_argument('--metrics', type=Path, help='Optional kdicts metrics.json path')
    parser.add_argument('--repo-commit', type=str, default='unknown')
    parser.add_argument(
        '--acquisition-note',
        type=str,
        default='Official release URL returned HTTP 404; built reproducibly via repository kdicts toolchain.',
    )
    args = parser.parse_args()

    zip_path = args.zip
    if zip_path is None and args.dir is None:
        # Attempt official download first
        tmp_zip = Path('/tmp/en-vi-official.zip')
        try:
            urllib.request.urlretrieve(RELEASE_URL, tmp_zip)
            zip_path = tmp_zip
            args.acquisition_note = f'Downloaded directly from {RELEASE_URL}'
        except urllib.error.URLError as err:
            raise SystemExit(
                f'Failed to download official release asset ({RELEASE_URL}): {err}. '
                'Provide --zip or --dir from a local/reproduced kdicts build.'
            ) from err

    archive_files, archive_meta = load_archive_files(zip_path, args.dir)

    ifo_name = next((k for k in archive_files if k.endswith('.ifo')), None)
    if not ifo_name:
        raise SystemExit('No .ifo file found in archive')
    basename = ifo_name[:-4]

    ifo = parse_ifo(archive_files[f'{basename}.ifo'].decode('utf-8'))
    idx_entries = parse_idx(archive_files[f'{basename}.idx'])
    wordcount = len(idx_entries)

    if int(ifo.get('wordcount', -1)) != wordcount:
        raise ValueError(f".ifo wordcount={ifo.get('wordcount')} != parsed .idx count={wordcount}")
    if int(ifo.get('idxfilesize', -1)) != len(archive_files[f'{basename}.idx']):
        raise ValueError('.ifo idxfilesize mismatch')

    syn_blob = archive_files.get(f'{basename}.syn', b'')
    valid_syns, dangling_syns = parse_syn(syn_blob, wordcount) if syn_blob else ([], [])
    if 'synwordcount' in ifo and int(ifo['synwordcount']) != len(valid_syns) + len(dangling_syns):
        raise ValueError('.ifo synwordcount mismatch')

    if f'{basename}.dict.dz' in archive_files:
        dict_reader = DictzipReader(archive_files[f'{basename}.dict.dz'])
        dict_mode = 'dictzip'
    elif f'{basename}.dict' in archive_files:
        plain_blob = archive_files[f'{basename}.dict']

        class _Plain:
            def read(self, offset: int, size: int) -> bytes:
                return plain_blob[offset : offset + size]

        dict_reader = _Plain()  # type: ignore[assignment]
        dict_mode = 'plain'
    else:
        raise SystemExit('Neither .dict.dz nor .dict found in archive')

    # Group .syn inflections by target .idx entry index
    syns_by_idx: dict[int, list[str]] = collections.defaultdict(list)
    for form, idx_target in valid_syns:
        syns_by_idx[idx_target].append(form)

    license_raw = archive_files.get('LICENSE', b'').decode('utf-8')
    attribution_raw = archive_files.get('ATTRIBUTION', b'').decode('utf-8')
    readme_raw = archive_files.get('README.txt', b'').decode('utf-8')

    # Determine bundle license string cleanly
    bundle_license = 'CC BY-SA 4.0' if 'CC-BY-SA-4.0' in attribution_raw or 'ShareAlike 4.0' in license_raw else 'unknown'

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    (OUT_DIR / 'LICENSE').write_text(license_raw, encoding='utf-8')
    attr_header = (
        f'<!-- LookEng Extraction Notice: Normalized from {REPO_URL} (commit {args.repo_commit}, pair en-vi). '
        f'{args.acquisition_note} -->\n\n'
    )
    (OUT_DIR / 'ATTRIBUTION.md').write_text(attr_header + attribution_raw, encoding='utf-8')

    records: list[dict] = []
    seen_ids: set[str] = set()
    rejection_counts: collections.Counter[str] = collections.Counter()
    pos_counts: collections.Counter[str] = collections.Counter()
    duplicates_removed = 0
    decode_errors = 0
    entries_with_senses = 0
    entries_with_ipa = 0
    senses_with_ipa = 0
    senses_with_def_en = 0
    senses_with_ex_en = 0
    entries_with_variants = 0
    total_variant_mappings = 0
    unique_variant_forms: set[str] = set()
    unique_headwords: set[str] = set()
    multiword_headwords: set[str] = set()
    syn_forms_to_rejected_entry = 0
    self_echo_senses = 0
    invalid_ipa_dropped = 0
    invalid_ipa_headwords: list[str] = []

    for entry in idx_entries:
        try:
            body_bytes = dict_reader.read(entry.offset, entry.size)
            html_body = body_bytes.decode('utf-8')
        except Exception:
            decode_errors += 1
            rejection_counts['dict_decode_error'] += 1
            continue

        raw_head = re.sub(r'\s+', ' ', unicodedata.normalize('NFC', entry.word)).strip()
        norm_head = normalize_headword(raw_head)
        if not raw_head or not norm_head or not html_body.strip():
            rejection_counts['empty_headword_or_body'] += 1
            syn_forms_to_rejected_entry += len(syns_by_idx.get(entry.index, []))
            continue
        if CONTROL_CHAR_RE.search(raw_head) or CONTROL_CHAR_RE.search(html_body):
            rejection_counts['malformed_html_or_control'] += 1
            syn_forms_to_rejected_entry += len(syns_by_idx.get(entry.index, []))
            continue

        ipa, parsed_senses, was_invalid_ipa = parse_html_body(html_body)
        if was_invalid_ipa:
            invalid_ipa_dropped += 1
            invalid_ipa_headwords.append(raw_head)

        # Normalize & deduplicate variants for this .idx entry
        raw_vars = syns_by_idx.get(entry.index, [])
        seen_var: set[str] = set()
        variants: list[str] = []
        for rv in raw_vars:
            cleaned_v = re.sub(r'\s+', ' ', unicodedata.normalize('NFC', rv)).strip()
            if not cleaned_v:
                continue
            low_v = cleaned_v.lower()
            if low_v == norm_head or low_v in seen_var:
                continue
            seen_var.add(low_v)
            variants.append(cleaned_v)

        seen_sense_keys: set[str] = set()
        valid_senses: list[dict] = []
        for s in parsed_senses:
            if not s['meaningVi']:
                rejection_counts['missing_vi_meaning'] += 1
                continue
            dedup_key = f"{s['partOfSpeech'] or ''}::{s['meaningVi'].lower()}::{(s['definitionEn'] or '').lower()}"
            if dedup_key in seen_sense_keys:
                duplicates_removed += 1
                continue
            seen_sense_keys.add(dedup_key)
            valid_senses.append(s)

        if not valid_senses:
            rejection_counts['no_valid_senses'] += 1
            syn_forms_to_rejected_entry += len(variants)
            continue

        entries_with_senses += 1
        unique_headwords.add(norm_head)
        if ' ' in norm_head:
            multiword_headwords.add(norm_head)
        if ipa:
            entries_with_ipa += 1
        if variants:
            entries_with_variants += 1
            total_variant_mappings += len(variants)
            for v in variants:
                unique_variant_forms.add(v.lower())

        pos_ord: collections.Counter[str] = collections.Counter()
        for s in valid_senses:
            pos = s['partOfSpeech']
            pos_key = pos or 'untagged'
            pos_ord[pos_key] += 1
            rec_id = build_entry_id(norm_head, pos, pos_ord[pos_key])
            while rec_id in seen_ids:
                rec_id = f'{rec_id}_dup'
            seen_ids.add(rec_id)

            if s['meaningVi'].rstrip('. ').lower() == norm_head:
                self_echo_senses += 1

            rec = {
                'id': rec_id,
                'headword': raw_head,
                'normalizedHeadword': norm_head,
                'partOfSpeech': pos,
                'meaningVi': s['meaningVi'],
                'definitionEn': s['definitionEn'],
                'exampleEn': s['exampleEn'],
                'exampleVi': None,
                'ipa': ipa,
                'variants': variants,
                'source': {
                    'repository': 'koreader-dicts',
                    'license': bundle_license,
                },
            }
            records.append(rec)
            pos_counts[pos or 'null'] += 1
            if ipa:
                senses_with_ipa += 1
            if s['definitionEn']:
                senses_with_def_en += 1
            if s['exampleEn']:
                senses_with_ex_en += 1

    records.sort(key=lambda r: (r['normalizedHeadword'], r['partOfSpeech'] or 'zzz', r['id']))

    entries_path = OUT_DIR / 'entries.jsonl'
    with entries_path.open('w', encoding='utf-8') as f:
        for rec in records:
            f.write(json.dumps(rec, ensure_ascii=False, separators=(',', ':')) + '\n')

    # Sample entries including inflection examples from prompt
    by_norm: dict[str, list[dict]] = collections.defaultdict(list)
    for rec in records:
        by_norm[rec['normalizedHeadword']].append(rec)

    sample_targets = ['dog', 'stop', 'run', 'goose', 'wield', 'example', 'book', 'go', 'water']
    sample_entries: list[dict] = []
    for t in sample_targets:
        sample_entries.extend(by_norm.get(t, [])[:4])
    (OUT_DIR / 'sample-entries.json').write_text(
        json.dumps(sample_entries, ensure_ascii=False, indent=2) + '\n', encoding='utf-8'
    )

    def file_meta(name: str) -> dict:
        p = OUT_DIR / name
        data = p.read_bytes()
        return {
            'file': name,
            'bytes': len(data),
            'sha256': hashlib.sha256(data).hexdigest(),
        }

    upstream_metrics = (
        json.loads(args.metrics.read_text(encoding='utf-8'))
        if args.metrics and args.metrics.exists()
        else None
    )

    manifest = {
        'datasetId': 'koreader-en-vi',
        'source': {
            'repository': 'DanielGregorini/koreader-dicts',
            'url': REPO_URL,
            'commitSha': args.repo_commit,
            'officialReleaseUrl': RELEASE_URL,
            'acquisitionNote': args.acquisition_note,
            'license': bundle_license,
            'archive': archive_meta,
            'dictFormat': dict_mode,
            'ifoMetadata': ifo,
            'readmeSummary': readme_raw.splitlines()[:8],
        },
        'validation': {
            'idxEntriesParsed': wordcount,
            'entriesYieldingValidSenses': entries_with_senses,
            'uniqueHeadwordsExtracted': len(unique_headwords),
            'multiwordHeadwordsCount': len(multiword_headwords),
            'totalSensesExtracted': len(records),
            'synRecordsRaw': len(valid_syns) + len(dangling_syns),
            'danglingSynRecords': len(dangling_syns),
            'synFormsPointingToRejectedEntries': syn_forms_to_rejected_entry,
            'entriesWithVariants': entries_with_variants,
            'totalVariantMappingsOnEntries': total_variant_mappings,
            'uniqueLowercaseVariantForms': len(unique_variant_forms),
            'decodeErrors': decode_errors,
            'duplicatesRemoved': duplicates_removed,
            'invalidIpaDropped': invalid_ipa_dropped,
            'invalidIpaHeadwords': invalid_ipa_headwords,
            'selfEchoSensesObserved': self_echo_senses,
            'rejectedCount': sum(rejection_counts.values()),
            'rejectionReasons': dict(sorted(rejection_counts.items())),
        },
        'coverage': {
            'entriesWithIpa': entries_with_ipa,
            'sensesWithIpa': senses_with_ipa,
            'sensesWithDefinitionEn': senses_with_def_en,
            'sensesWithExampleEn': senses_with_ex_en,
            'sensesWithExampleVi': 0,
        },
        'partOfSpeechDistribution': dict(pos_counts.most_common()),
        'upstreamBuildMetrics': upstream_metrics,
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
