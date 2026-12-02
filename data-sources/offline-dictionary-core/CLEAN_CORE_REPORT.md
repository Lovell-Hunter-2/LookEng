# LookEng Clean Core Dataset Report (Phase 4B-0)

**Scope:** Clean, distributable `CC BY-SA 4.0` core dataset built directly from **`thichhoc-dict`** and **`koreader-en-vi`** only, strictly excluding **`skypediacode-en-vi`**.

## 1. Clean Core Counts vs. Phase 4A Prototype

| Metric | Phase 4A (3-Source) | Clean Core (`thichhoc` + `koreader`) | Notes |
|---|---:|---:|---|
| **Input source records** | `373,034` | **`201,677`** | `thichhoc: 182,139` + `koreader: 19,538` |
| **Retained source records** | `373,031` | **`201,677`** | `0` lexical records quarantined; `1` `en:thichhoc:meta` retained |
| **Canonical entries (total)** | `218,733` | **`160,234`** | `160,233` lexical + `1` `attribution_meta` (`le4a:meta:thichhoc`) |
| **Canonical senses (total)** | `352,954` | **`189,091`** | `12,241` multi-record merged (`11,580` cross-source) |
| **Unique `normalizedHeadword`** | `201,516` | **`151,262`** | Exact clean union: `147,192 + 16,725 - 12,655 = 151,262` |
| **Inflection mappings (total)** | `212,543` | **`212,543`** | `183,173` unique variants (`canonical: 166,032`, `broad_lookup: 46,511`) |

## 2. Exact Reconciliation of Phase 4A Mixed Entries (`52,802`) & Skypediacode Exclusions

To avoid any approximation or Skypediacode contamination of `displayForms`, IPA `region` promotions, or merge flags, the clean core was **rebuilt directly** from the original `thichhoc-dict` and `koreader-en-vi` datasets rather than post-filtering Phase 4A JSONL records. Cross-checking against Phase 4A confirms exact separation:

- **Phase 4A entries with no Skypediacode:** `107,431` -> preserved cleanly.
- **Phase 4A Skypediacode-only entries excluded:** `58,499` -> `0` retained.
- **Phase 4A multi-source mixed entries separated:** `52,802` -> `100%` of their `thichhoc-dict` and `koreader-en-vi` records rebuilt independently into the clean core (`160,233` lexical entries total).
- **Exact Skypediacode field contributions excluded from Phase 4A:**
  - `skypediacode` `sourceRefs`: `171,354`
  - `skypediacode` `vietnameseMeanings`: `171,354`
  - `skypediacode` `englishDefinitions` (physics): `2,927`
  - `skypediacode` `examples`: `171,350`
  - `skypediacode`-only `pronunciations`: `104,936` (`6,365` shared IPA links detached)
  - `skypediacode` `headwordAliases`: `196`

## 3. Clean-Core Quality Flags Summary

### Source Record Flags
- `KOR-02_SELF_ECHO_WITH_DEF`: `438`
- `KOR-05_UNTAGGED_POS`: `1`
- `KOR-06_LOCAL_COMMIT_NOT_OFFICIAL_RELEASE`: `19,538`
- `THI-01_UNALIGNED_GLOSS_EN`: `21,372`
- `THI-02_LLM_HIGH_CONFIDENCE`: `97,370`
- `THI-02_LLM_LOW_CONFIDENCE`: `32,473`
- `THI-02_LLM_MEDIUM_CONFIDENCE`: `41,049`
- `THI-04_SELF_ECHO_WITH_DEF`: `406`
- `THI-05_UNACCENTED_VIETNAMESE`: `653`
- `THI-06_ATTRIBUTION_META_RECORD`: `1`

### Canonical Entry Flags
- `KOR-01_CASE_COLLISION_PRESERVED`: `1,480`
- `KOR-02_SELF_ECHO_WITH_DEF`: `427`
- `KOR-05_UNTAGGED_POS`: `1`
- `KOR-06_LOCAL_COMMIT_NOT_OFFICIAL_RELEASE`: `17,659`
- `MRG-01_IPA_DIALECT_OR_VARIANT_CONFLICT`: `7,458`
- `MRG-02_POS_PROMOTED_PROPER_NOUN`: `883`
- `MRG-04_CROSS_SOURCE_POS_DISAGREEMENT`: `883`
- `THI-01_UNALIGNED_GLOSS_EN`: `13,037`
- `THI-02_LLM_HIGH_CONFIDENCE`: `78,769`
- `THI-02_LLM_LOW_CONFIDENCE`: `31,645`
- `THI-02_LLM_MEDIUM_CONFIDENCE`: `34,804`
- `THI-04_SELF_ECHO_WITH_DEF`: `406`
- `THI-05_UNACCENTED_VIETNAMESE`: `639`

## 4. Artifact Checksums (SHA-256)

- `canonical-entries.jsonl`: `8327b97d9b2198d7b2e3654520cd8dcabfb8343ac4d7791be4d5a3340a544c30`
- `canonical-inflections.jsonl`: `ef14358dd9c9b85f280fc2290bc67c01ecc0e60fc5b2c38267ea91a3340d8d7b`
- `quarantined-records.jsonl`: `31028eef3bb952f617bbf2ac5fb7cba7147f45fa4e9c5310795b1eff5ffe44ff`
