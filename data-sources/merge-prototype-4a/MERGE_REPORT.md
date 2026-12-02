# Phase 4A Canonical Merge Report — LookEng Staging Prototype

**Status:** Staging prototype only (`data-sources/merge-prototype-4a/`). Source datasets were **not** modified and LookEng runtime (`src/`, IndexedDB, Workbox) was **not** touched.

## 1. Metric Definitions & Exact Counts

| Metric | Exact Count | Notes |
|---|---:|---|
| **Input source records (total)** | **373,034** | `skypediacode: 171,357` + `thichhoc: 182,139` + `koreader: 19,538` |
| **Retained source records** | **373,031** | Lexical retained + `1` `en:thichhoc:meta` |
| **Quarantined source records** | **3** | Corrupted OCR/markup (`SKY-03`) or empty self-echoes |
| **Canonical entries (total)** | **218,733** | `218,732` lexical entries + `1` `attribution_meta` (`le4a:meta:thichhoc`) |
| **Clean CC BY-SA 4.0 core entries (no hold)** | **107,431** | Entries backed strictly by `thichhoc-dict` and/or `koreader-en-vi` |
| **Entries containing `skypediacode` (`SKY-08` hold)** | **111,301** | `58,499` `skypediacode`-only + `52,802` multi-source mixed |
| **Canonical senses (total)** | **352,954** | Distinct non-equivalent meanings preserved within `(normalizedHeadword, caseBucket, pos)` |
| **Merged multi-record senses** | **17,145** | Senses combining multiple equivalent source records |
| **Cross-source agreed senses (`>=2` repos)** | **16,389** | `3`-way agreed senses: `2,475` |
| **Unique `normalizedHeadword` (lexical)** | **201,516** | Preserving `1,865` case-collision entries |
| **Inflection mappings (total)** | **212,543** | `183,173` unique `normalizedVariant` forms; **0 orphaned** |
| — `qualityTier: "canonical"` | **166,032** | `143,654` unique variants (`thichhoc` clean + `koreader` corroborated) |
| — `qualityTier: "broad_lookup"` | **46,511** | `39,779` unique variants (`koreader` `.syn` archaic/over-generated/non-ASCII/multiword) |
| **Quarantined inflection forms** | **607** | Braille (`KOR-03`) + adverb `-er/-est` POS leaks (`THI-03`) |

## 2. Stage B Upstream Metadata Rejoin & Sense-Alignment Verification

- **`thichhoc-dict` raw shards loaded:** `155,139` entries across `93` JSONL files (`0` duplicate raw IDs).
- **Exact rejoin rate:** **`182,138` / `182,138`** lexical records matched (`0` unmatched) + `en:thichhoc:meta` matched verbatim.
- **`definitionEn` alignment outcome (fixing prior `gloss_en` before `senses_en` bug):**
  - `exact_senses_en`: `67,222`
  - `single_vi_single_gloss`: `93,544`
  - `unaligned_multi_gloss_or_multi_vi` (`THI-01_UNALIGNED_GLOSS_EN` -> `definitionEn: null`, preserved in `unalignedDefinitionsEn`): `21,372`
  - `no_english_def`: `0`
- **`skypediacode-en-vi` SQLite pronunciation region enrichment:** `108,858` `(headword, ipa) -> region` mappings loaded.

## 3. Quality Flag Distribution Summary

### Source Record Flags
- `KOR-02_SELF_ECHO_WITH_DEF`: `438`
- `KOR-05_UNTAGGED_POS`: `1`
- `KOR-06_LOCAL_COMMIT_NOT_OFFICIAL_RELEASE`: `19,538`
- `SKY-01_SYNTHETIC_TEMPLATE_EXAMPLE`: `15,394`
- `SKY-02_IPA_SYNTHETIC_G2P_UNKNOWN`: `171,353`
- `SKY-04_COARSE_OR_ANOMALOUS_POS`: `539`
- `SKY-05_WIKI_DOMAIN_MARKUP_CLEANED`: `285`
- `SKY-06_UNBALANCED_BRACKETS`: `300`
- `SKY-07_NON_VIETNAMESE_OR_UNACCENTED`: `8`
- `SKY-08_UNRESOLVED_PROVENANCE_HOLD`: `171,354`
- `THI-01_UNALIGNED_GLOSS_EN`: `21,372`
- `THI-02_LLM_HIGH_CONFIDENCE`: `97,370`
- `THI-02_LLM_LOW_CONFIDENCE`: `32,473`
- `THI-02_LLM_MEDIUM_CONFIDENCE`: `41,049`
- `THI-04_SELF_ECHO_WITH_DEF`: `406`
- `THI-05_UNACCENTED_VIETNAMESE`: `653`
- `THI-06_ATTRIBUTION_META_RECORD`: `1`

### Canonical Entry Merge Flags
- `KOR-01_CASE_COLLISION_PRESERVED`: `1,865`
- `KOR-02_SELF_ECHO_WITH_DEF`: `427`
- `KOR-05_UNTAGGED_POS`: `1`
- `KOR-06_LOCAL_COMMIT_NOT_OFFICIAL_RELEASE`: `17,659`
- `MRG-01_IPA_DIALECT_OR_VARIANT_CONFLICT`: `32,201`
- `MRG-02_POS_PROMOTED_PROPER_NOUN`: `910`
- `MRG-03_ISOLATED_OUTLIER_MEANING`: `8,899`
- `MRG-04_CROSS_SOURCE_POS_DISAGREEMENT`: `910`
- `SKY-01_SYNTHETIC_TEMPLATE_EXAMPLE`: `12,565`
- `SKY-02_IPA_SYNTHETIC_G2P_UNKNOWN`: `111,300`
- `SKY-04_COARSE_OR_ANOMALOUS_POS`: `397`
- `SKY-05_WIKI_DOMAIN_MARKUP_CLEANED`: `274`
- `SKY-06_UNBALANCED_BRACKETS`: `295`
- `SKY-07_NON_VIETNAMESE_OR_UNACCENTED`: `8`
- `SKY-08_UNRESOLVED_PROVENANCE_HOLD`: `111,301`
- `THI-01_UNALIGNED_GLOSS_EN`: `13,037`
- `THI-02_LLM_HIGH_CONFIDENCE`: `78,769`
- `THI-02_LLM_LOW_CONFIDENCE`: `31,645`
- `THI-02_LLM_MEDIUM_CONFIDENCE`: `34,804`
- `THI-04_SELF_ECHO_WITH_DEF`: `406`
- `THI-05_UNACCENTED_VIETNAMESE`: `639`

## 4. Artifact Integrity (SHA-256)

- `canonical-entries.jsonl`: `c054ca19645b239ea262a2515d99b99afea58fdb6df3830dfbb3696107e617a1` (`218,733` lines)
- `canonical-inflections.jsonl`: `ef14358dd9c9b85f280fc2290bc67c01ecc0e60fc5b2c38267ea91a3340d8d7b` (`212,543` lines)
- `quarantined-records.jsonl`: `b6d2965e57ffb827c14c382d81e9acb920dadc464c3ccaee267c165941e074f3` (`610` lines)
