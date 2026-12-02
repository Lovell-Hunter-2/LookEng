#!/usr/bin/env python3
"""
Cross-source audit & overlap statistics generator for LookEng Phase 3.
Strictly read-only on data-sources/{skypediacode-en-vi,thichhoc-dict,koreader-en-vi}/.
Writes reproducible JSON artifacts into data-sources/cross-source-audit/.
"""

from __future__ import annotations

import collections
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA_SOURCES = ROOT / 'data-sources'
OUT_DIR = DATA_SOURCES / 'cross-source-audit'

SOURCES = {
    'skypediacode': DATA_SOURCES / 'skypediacode-en-vi',
    'thichhoc': DATA_SOURCES / 'thichhoc-dict',
    'koreader': DATA_SOURCES / 'koreader-en-vi',
}

TEMPLATED_EX_RE = re.compile(
    r'^(?:People say .+ in old texts\.|They .+ (?:the data|it) carefully\.|He learned to .+ the tool\.|The word .+ is another spelling of .+\.)$',
    re.IGNORECASE,
)


def tokenize_vi(text: str) -> set[str]:
    cleaned = re.sub(r'[.,;:!?()\[\]"\'/—–-]+', ' ', text.lower())
    return {tok for tok in cleaned.split() if len(tok) >= 2}


def analyze_source(name: str, directory: Path) -> dict:
    entries_path = directory / 'entries.jsonl'
    manifest = json.loads((directory / 'manifest.json').read_text(encoding='utf-8'))

    field_presence: collections.Counter[str] = collections.Counter()
    field_non_null: collections.Counter[str] = collections.Counter()
    field_types: dict[str, set[str]] = collections.defaultdict(set)
    pos_counts: collections.Counter[str] = collections.Counter()

    by_norm: dict[str, list[dict]] = collections.defaultdict(list)
    raw_heads_by_norm: dict[str, set[str]] = collections.defaultdict(set)
    variants_set: set[str] = set()
    entries_with_variants = 0
    total_variant_refs = 0
    credit_records = 0
    total_records = 0

    templated_examples = 0
    self_echoes = 0
    non_ascii_variants = 0
    braille_variants = 0

    with entries_path.open('r', encoding='utf-8') as f:
        for line in f:
            rec = json.loads(line)
            total_records += 1
            for k, v in rec.items():
                field_presence[k] += 1
                if v is not None:
                    field_non_null[k] += 1
                field_types[k].add(type(v).__name__)

            if rec.get('id') == 'en:thichhoc:meta':
                credit_records += 1
                continue

            nh = rec['normalizedHeadword']
            rh = rec['headword']
            by_norm[nh].append(rec)
            raw_heads_by_norm[nh].add(rh)
            pos_counts[rec.get('partOfSpeech') or 'null'] += 1

            vars_list = rec.get('variants') or []
            if vars_list:
                entries_with_variants += 1
                total_variant_refs += len(vars_list)
                for v in vars_list:
                    variants_set.add(v.lower())
                    if any(ord(ch) > 127 for ch in v):
                        non_ascii_variants += 1
                    if any(0x2800 <= ord(ch) <= 0x28FF for ch in v):
                        braille_variants += 1

            ex_en = rec.get('exampleEn')
            if ex_en and TEMPLATED_EX_RE.match(ex_en.strip()):
                templated_examples += 1
            mv = (rec.get('meaningVi') or '').strip()
            if mv.rstrip('. ').lower() == nh:
                self_echoes += 1

    case_collisions = {
        nh: sorted(raws) for nh, raws in raw_heads_by_norm.items() if len(raws) > 1
    }
    multiword_norms = {nh for nh in by_norm if ' ' in nh}

    return {
        'name': name,
        'manifest': manifest,
        'totalRecords': total_records,
        'lexicalRecords': total_records - credit_records,
        'creditRecords': credit_records,
        'uniqueNormalizedHeadwords': len(by_norm),
        'uniqueRawHeadwords': sum(len(v) for v in raw_heads_by_norm.values()),
        'multiwordHeadwords': len(multiword_norms),
        'caseCollisionsCount': len(case_collisions),
        'caseCollisionSamples': dict(list(sorted(case_collisions.items()))[:15]),
        'fieldPresence': dict(field_presence),
        'fieldNonNull': dict(field_non_null),
        'fieldTypes': {k: sorted(v) for k, v in sorted(field_types.items())},
        'posCounts': dict(pos_counts.most_common()),
        'recordsWithVariants': entries_with_variants,
        'totalVariantRefs': total_variant_refs,
        'uniqueLowercaseVariants': len(variants_set),
        'nonAsciiVariantRefs': non_ascii_variants,
        'brailleVariantRefs': braille_variants,
        'templatedExampleRecords': templated_examples,
        'selfEchoRecords': self_echoes,
        'byNorm': by_norm,
        'rawHeadsByNorm': raw_heads_by_norm,
        'multiwordNorms': multiword_norms,
        'variantsSet': variants_set,
    }


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    data = {k: analyze_source(k, p) for k, p in SOURCES.items()}

    # 1. Schema comparison JSON
    schema_comparison = {
        'auditTimestamp': '2026-12-02T09:50:00Z',
        'sources': {
            name: {
                'totalRecords': d['totalRecords'],
                'lexicalRecords': d['lexicalRecords'],
                'creditRecords': d['creditRecords'],
                'fields': {
                    field: {
                        'presentInRecords': d['fieldPresence'].get(field, 0),
                        'nonNullRecords': d['fieldNonNull'].get(field, 0),
                        'coveragePct': round(
                            100.0 * d['fieldNonNull'].get(field, 0) / max(1, d['totalRecords']), 2
                        ),
                        'observedTypes': d['fieldTypes'].get(field, []),
                    }
                    for field in sorted(
                        set().union(*(src['fieldPresence'].keys() for src in data.values()))
                    )
                },
                'idPattern': (
                    'skypedia-en-vi:<slug>:<pos>:<ordinal>'
                    if name == 'skypediacode'
                    else (
                        'en:<headword>:<pos>[:<ordinal>] (+ en:thichhoc:meta)'
                        if name == 'thichhoc'
                        else 'koreader-en-vi:<slug>:<pos>:<ordinal>'
                    )
                ),
                'posValueCount': len(d['posCounts']),
                'posDistribution': d['posCounts'],
            }
            for name, d in data.items()
        },
        'canonicalSchemaProposal': {
            'lexicalEntryFile': 'canonical-entries.jsonl',
            'inflectionIndexFile': 'canonical-inflections.jsonl',
            'attributionFile': 'ATTRIBUTION.json / ATTRIBUTION.md',
            'lexicalEntryFields': {
                'id': 'string (deterministic LookEng sense ID)',
                'headword': 'string (display headword, NFC)',
                'normalizedHeadword': 'string (lowercase ASCII-apostrophe whitespace-collapsed key)',
                'partOfSpeech': 'string | null (normalized canonical POS)',
                'originalPartOfSpeech': 'string[] (source POS labels preserved)',
                'senses': 'CanonicalSense[] (meaningVi, definitionEn, examples[], sourceProvenance[], confidence?)',
                'pronunciations': 'CanonicalPronunciation[] (ipa, region?, sourceRepo, isSyntheticG2P?)',
                'sourceRefs': 'Array<{ repository, sourceId, license, confidence? }>',
                'license': 'CC BY-SA 4.0',
            },
            'inflectionEntryFields': {
                'form': 'string',
                'normalizedForm': 'string (lowercase lookup key)',
                'targetHeadwords': 'Array<{ normalizedHeadword, partOfSpeech?, sourceRepo, qualityTier }>',
            },
        },
    }
    (OUT_DIR / 'schema-comparison.json').write_text(
        json.dumps(schema_comparison, ensure_ascii=False, indent=2) + '\n', encoding='utf-8'
    )

    # 2. Cross-source overlap statistics
    h_sky = set(data['skypediacode']['byNorm'].keys())
    h_thi = set(data['thichhoc']['byNorm'].keys())
    h_kor = set(data['koreader']['byNorm'].keys())

    union_all = h_sky | h_thi | h_kor
    inter_all = h_sky & h_thi & h_kor
    inter_sky_thi = h_sky & h_thi
    inter_sky_kor = h_sky & h_kor
    inter_thi_kor = h_thi & h_kor

    mw_sky = data['skypediacode']['multiwordNorms']
    mw_thi = data['thichhoc']['multiwordNorms']
    mw_kor = data['koreader']['multiwordNorms']

    # Field-level conflicts on the 3-way overlap (inter_all)
    ipa_exact_agree_3way = 0
    ipa_conflict_3way = 0
    ipa_partial_3way = 0
    ipa_conflict_samples: list[dict] = []

    pos_exact_agree_3way = 0
    pos_overlap_only_3way = 0
    pos_disjoint_3way = 0
    pos_conflict_samples: list[dict] = []

    vi_zero_token_overlap_3way = 0
    vi_partial_overlap_3way = 0
    vi_conflict_samples: list[dict] = []

    def_en_both_thi_kor = 0
    def_en_exact_match_thi_kor = 0

    for nh in sorted(inter_all):
        recs_s = data['skypediacode']['byNorm'][nh]
        recs_t = data['thichhoc']['byNorm'][nh]
        recs_k = data['koreader']['byNorm'][nh]

        # IPA comparison (first non-null per source)
        ipas = {
            'skypediacode': next((r['ipa'] for r in recs_s if r.get('ipa')), None),
            'thichhoc': next((r['ipa'] for r in recs_t if r.get('ipa')), None),
            'koreader': next((r['ipa'] for r in recs_k if r.get('ipa')), None),
        }
        present_ipas = {k: v for k, v in ipas.items() if v}
        if len(present_ipas) == 3:
            if len(set(present_ipas.values())) == 1:
                ipa_exact_agree_3way += 1
            else:
                ipa_conflict_3way += 1
                if len(ipa_conflict_samples) < 12:
                    ipa_conflict_samples.append({'headword': nh, **ipas})
        else:
            ipa_partial_3way += 1

        # POS comparison
        pos_s = {r['partOfSpeech'] for r in recs_s if r.get('partOfSpeech')}
        pos_t = {r['partOfSpeech'] for r in recs_t if r.get('partOfSpeech')}
        pos_k = {r['partOfSpeech'] for r in recs_k if r.get('partOfSpeech')}
        if pos_s == pos_t == pos_k:
            pos_exact_agree_3way += 1
        elif pos_s & pos_t & pos_k:
            pos_overlap_only_3way += 1
            if len(pos_conflict_samples) < 10 and pos_s != pos_k:
                pos_conflict_samples.append({
                    'headword': nh,
                    'skypediacode': sorted(pos_s),
                    'thichhoc': sorted(pos_t),
                    'koreader': sorted(pos_k),
                })
        else:
            pos_disjoint_3way += 1
            if len(pos_conflict_samples) < 15:
                pos_conflict_samples.append({
                    'headword': nh,
                    'skypediacode': sorted(pos_s),
                    'thichhoc': sorted(pos_t),
                    'koreader': sorted(pos_k),
                    'disjoint': True,
                })

        # Vietnamese meaning token overlap across all 3
        tok_s = set().union(*(tokenize_vi(r['meaningVi']) for r in recs_s))
        tok_t = set().union(*(tokenize_vi(r['meaningVi']) for r in recs_t))
        tok_k = set().union(*(tokenize_vi(r['meaningVi']) for r in recs_k))
        if not (tok_s & tok_t) or not (tok_s & tok_k) or not (tok_t & tok_k):
            vi_zero_token_overlap_3way += 1
            if len(vi_conflict_samples) < 15:
                vi_conflict_samples.append({
                    'headword': nh,
                    'skypediacode': [r['meaningVi'] for r in recs_s[:2]],
                    'thichhoc': [r['meaningVi'] for r in recs_t[:2]],
                    'koreader': [r['meaningVi'] for r in recs_k[:2]],
                })
        else:
            vi_partial_overlap_3way += 1

        # English definition comparison between thichhoc and koreader
        defs_t = {r['definitionEn'].strip().lower() for r in recs_t if r.get('definitionEn')}
        defs_k = {r['definitionEn'].strip().lower() for r in recs_k if r.get('definitionEn')}
        if defs_t and defs_k:
            def_en_both_thi_kor += 1
            if defs_t & defs_k:
                def_en_exact_match_thi_kor += 1

    # Cross-source case collisions (same normalizedHeadword, differing raw headword capitalization across sources)
    cross_source_case_diffs: list[dict] = []
    for nh in sorted(union_all):
        raws_by_src = {}
        all_raws = set()
        for sname in ('skypediacode', 'thichhoc', 'koreader'):
            if nh in data[sname]['rawHeadsByNorm']:
                rs = sorted(data[sname]['rawHeadsByNorm'][nh])
                raws_by_src[sname] = rs
                all_raws.update(rs)
        if len(all_raws) > 1:
            cross_source_case_diffs.append({'normalizedHeadword': nh, **raws_by_src})

    overlap_stats = {
        'auditTimestamp': '2026-12-02T09:50:00Z',
        'perSourceSummary': {
            name: {
                'totalRecords': d['totalRecords'],
                'lexicalRecords': d['lexicalRecords'],
                'creditRecords': d['creditRecords'],
                'uniqueNormalizedHeadwords': d['uniqueNormalizedHeadwords'],
                'uniqueRawHeadwords': d['uniqueRawHeadwords'],
                'multiwordHeadwords': d['multiwordHeadwords'],
                'withinSourceCaseCollisions': d['caseCollisionsCount'],
                'withinSourceCaseCollisionSamples': d['caseCollisionSamples'],
                'recordsWithVariants': d['recordsWithVariants'],
                'totalVariantRefs': d['totalVariantRefs'],
                'uniqueLowercaseVariants': d['uniqueLowercaseVariants'],
                'nonAsciiVariantRefs': d['nonAsciiVariantRefs'],
                'brailleVariantRefs': d['brailleVariantRefs'],
                'templatedExampleRecords': d['templatedExampleRecords'],
                'selfEchoRecords': d['selfEchoRecords'],
            }
            for name, d in data.items()
        },
        'headwordOverlap': {
            'unionAllThree': len(union_all),
            'intersectionAllThree': len(inter_all),
            'skypediacodeAndThichhoc': len(inter_sky_thi),
            'skypediacodeAndKoreader': len(inter_sky_kor),
            'thichhocAndKoreader': len(inter_thi_kor),
            'skypediacodeOnly': len(h_sky - h_thi - h_kor),
            'thichhocOnly': len(h_thi - h_sky - h_kor),
            'koreaderOnly': len(h_kor - h_sky - h_thi),
            'skypediacodeAndThichhocOnly': len((h_sky & h_thi) - h_kor),
            'skypediacodeAndKoreaderOnly': len((h_sky & h_kor) - h_thi),
            'thichhocAndKoreaderOnly': len((h_thi & h_kor) - h_sky),
        },
        'multiwordOverlap': {
            'unionMultiword': len(mw_sky | mw_thi | mw_kor),
            'intersectionAllThreeMultiword': len(mw_sky & mw_thi & mw_kor),
            'skypediacodeAndThichhocMultiword': len(mw_sky & mw_thi),
            'skypediacodeAndKoreaderMultiword': len(mw_sky & mw_kor),
            'thichhocAndKoreaderMultiword': len(mw_thi & mw_kor),
            'skypediacodeOnlyMultiword': len(mw_sky - mw_thi - mw_kor),
            'thichhocOnlyMultiword': len(mw_thi - mw_sky - mw_kor),
            'koreaderOnlyMultiword': len(mw_kor - mw_sky - mw_thi),
        },
        'crossSourceCaseVariants': {
            'totalHeadwordsWithDifferingRawCaseAcrossOrWithinSources': len(cross_source_case_diffs),
            'samples': cross_source_case_diffs[:20],
        },
        'threeWayQualityAndConflictAnalysis': {
            'sharedHeadwordsAnalyzed': len(inter_all),
            'ipaComparison': {
                'allThreeHaveIpaExactMatch': ipa_exact_agree_3way,
                'allThreeHaveIpaConflict': ipa_conflict_3way,
                'partialIpaCoverageAcrossThree': ipa_partial_3way,
                'conflictSamples': ipa_conflict_samples,
            },
            'posComparison': {
                'exactPosSetMatch': pos_exact_agree_3way,
                'partialPosIntersection': pos_overlap_only_3way,
                'disjointPosSets': pos_disjoint_3way,
                'conflictSamples': pos_conflict_samples,
            },
            'vietnameseMeaningComparison': {
                'sharedHeadwordsWithTokenOverlap': vi_partial_overlap_3way,
                'sharedHeadwordsWithZeroPairwiseTokenOverlap': vi_zero_token_overlap_3way,
                'divergenceSamples': vi_conflict_samples,
            },
            'definitionEnComparisonThichhocVsKoreaderOnThreeWay': {
                'bothHaveDefinitionEn': def_en_both_thi_kor,
                'exactLowercaseDefinitionMatch': def_en_exact_match_thi_kor,
            },
        },
        'variantOverlap': {
            'thichhocUniqueVariants': len(data['thichhoc']['variantsSet']),
            'koreaderUniqueVariants': len(data['koreader']['variantsSet']),
            'sharedLowercaseVariants': len(
                data['thichhoc']['variantsSet'] & data['koreader']['variantsSet']
            ),
        },
    }

    (OUT_DIR / 'overlap-statistics.json').write_text(
        json.dumps(overlap_stats, ensure_ascii=False, indent=2) + '\n', encoding='utf-8'
    )
    print(json.dumps(overlap_stats, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
