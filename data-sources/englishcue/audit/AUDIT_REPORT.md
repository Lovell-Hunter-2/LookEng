# EnglishCue Quality & Deduplication Audit Report (Phase 6A)

- **Source**: https://englishcue.app/datasets
- **License**: CC BY 4.0 (CC BY-SA 4.0 composite compatible with required attribution)
- **Total raw rows processed**: 4,656

## 1. Per-Dataset Audit Summary

| Dataset | Raw Rows | Normalized | Missing Meanings | Missing Examples | Invalid CEFR | Malformed | Recommendation |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| english-phrasal-verbs | 327 | 327 | 0 | 0 | 0 | 0 | APPROVE_PRODUCTION |
| english-idioms | 255 | 255 | 0 | 0 | 0 | 0 | APPROVE_PRODUCTION |
| english-collocations | 429 | 429 | 0 | 0 | 0 | 0 | APPROVE_PRODUCTION |
| commonly-confused-english-words | 120 | 120 | 0 | 0 | 0 | 0 | APPROVE_PRODUCTION |
| english-vocabulary-by-topic | 2525 | 2450 | 0 | 0 | 0 | 0 | APPROVE_PRODUCTION_WITH_MULTIWORD_ISOLATION |
| english-verb-forms | 1000 | 1000 | 0 | 0 | 0 | 0 | APPROVE_PRODUCTION |

## 2. Multi-Word Topic Vocabulary Isolation

- Single-word topic entries: 1815
- Multi-word / phrase-POS topic entries isolated from single-word pack: 635
- Explicit phrase-class POS (`phrasal verb`, `idiom`, `phrase`, `expression`): 392

## 3. Overlap Against Existing LookEng 4D2 & Curated Data

- **phrasalVerbsIn4d2**: 215
- **phrasalVerbsInCuratedPhrases300**: 79
- **phrasalVerbsInCuratedPhrasalJson**: 39
- **idiomsIn4d2**: 154
- **idiomsInCuratedEnIdioms50**: 29
- **idiomsInCuratedPhrases300**: 4
- **collocationsIn4d2**: 72
- **collocationsInCuratedPhrases300**: 34
- **confusedWordsIn4d2**: 117
- **topicVocabHeadwordsIn4d2**: 2130
- **verbFormsIn4d2**: 1000
- **verbFormsInCuratedIrregular360**: 158

## 4. Inflection Merge Safety

- Existing 4D2 inflections preserved untouched: 185,826
- Matching/already-present EnglishCue verb inflections skipped (never overwritten): 3,971
- New missing verb inflections safely staged: 0
- Overwrites of existing inflections: **0**

## 5. Canonical Staging Totals

- Staged entries adding new EnglishCue senses: 3,819
- Existing 4D2 entries enriched additively: 2,931
- New canonical entries created: 888
- New distinct senses staged: 4,503
