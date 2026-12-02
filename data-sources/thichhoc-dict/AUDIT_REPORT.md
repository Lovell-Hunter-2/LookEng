# Audit & Extraction Report — `thichhoc-org/thichhoc-dict`

## 1. Repository Inspected
- **Repository:** `https://github.com/thichhoc-org/thichhoc-dict`
- **Exact Commit Inspected:** `4d6e92e8bcf8e3e762410c2b0a9f98fea8e62e5b`
- **Latest GitHub Release Tag:** `v0.9.0` (prerelease)
- **Repository Structure:**
  - `dict-en-vi/data/entries/*.jsonl` — **93** JSONL source shard files (`freq-tier1-01..04.jsonl` + `general-*.jsonl`), committed directly in the repository (complete source data is present without needing release binary extraction)
  - `dict-en-vi/data/overrides/corrections.jsonl` — manual override file (`0` active override rows; 11 comment lines only)
  - `dict-en-vi/LICENSE-DATA` — authoritative data license & upstream attribution requirements
  - `dict-en-vi/pipeline/` & `dict-en-vi/tests/` — build pipeline and verification suite
  - `core/attribution.py` — programmatic generator for `ATTRIBUTION.txt` and the mandatory in-dictionary credit entry (`en:thichhoc:meta`)
  - `LICENSE`, `README.md`, `CONTRIBUTING.md`, `docs/`, `qa/`, `content/`

## 2. License & Attribution Requirements
- **Code License:** `MIT` (applies only to repository scripts/build tooling)
- **Dictionary Data License:** **Creative Commons Attribution-ShareAlike 4.0 International (`CC BY-SA 4.0`)** (inherited from Wiktionary EN via `kaikki.org`)
- **Independent Upstream Attribution Requirements Recorded in `ATTRIBUTION.md` & `LICENSE`:**
  - **Princeton WordNet 3.1** (WordNet License — independent attribution required)
  - **CMUdict** (BSD 2-Clause — independent copyright/attribution notice required)
  - **Wiktionary EN via `kaikki.org`** (`CC BY-SA`)
  - **`wordfreq`** (MIT / compiled open frequency data)
  - **`LemmInflect`** (MIT)
  - **Hunspell `en_US`** (used only for validation, not redistributed)
  - **Automated LLM Vietnamese synthesis** (unreviewed beta translations)
- **Mandatory Redistribution & PWA Integration Conditions:**
  1. **End-User Attribution:** Display the required `CC BY-SA 4.0` + upstream (`WordNet 3.1`, `CMUdict`, `Wiktionary`) attribution block in a user-visible screen (e.g., LookEng's *"Giới thiệu / Nguồn"* or dictionary info page) when eventually integrated.
  2. **Mandatory Credit Entry (`en:thichhoc:meta`):** Preserve the `"thichhoc"` credit entry inside the dictionary dataset (`id: "en:thichhoc:meta"`, variants `["thichhoc-dict", "thichhoc.com"]`). Removing it strips license-required attribution.
  3. **Indicate Modifications & ShareAlike:** Indicate that the dataset was modified/normalized from `dict-en-vi/data/entries/*.jsonl` into LookEng's JSONL schema, and distribute any adapted/merged dictionary data under **`CC BY-SA 4.0`** (compatible with `skypediacode/english-vietnamese-dictionary`, which is also `CC BY-SA 4.0`). Application code that merely bundles/reads the data keeps its own license.

## 3. Empirical Dataset Totals & Coverage
All **93** JSONL entry files in `dict-en-vi/data/entries/*.jsonl` were parsed and processed end-to-end:

- **Raw entry records inspected:** **`155,139`** (`0` JSON parse errors, `0` active override rows)
- **Raw Vietnamese sense items (`senses_vi`) inspected:** **`182,138`**
- **Total normalized records in `entries.jsonl`:** **`182,139`** (`182,138` entry senses + `1` mandatory CC BY-SA 4.0 credit entry `en:thichhoc:meta`)
- **Unique normalized headwords (excluding credit entry):** **`147,192`**
  - **Multiword headwords:** **`64,177`**
- **Part-of-speech distribution (182,138 entry senses; credit entry has `partOfSpeech: null`):**
  - `noun`: `133,265`
  - `adjective`: `26,327`
  - `verb`: `17,330`
  - `adverb`: `5,216`
- **Inflection forms preserved (`variants`):**
  - **Entries with inflections:** **`121,217`**
  - **Total inflection mappings preserved across senses:** **`148,240`**
  - **Unique lowercase inflection strings:** **`143,686`**
  - Examples verified: `run` → `["ran", "running", "runs"]`, `goose` → `["geese"]`, `criterion` → `["criteria"]`
- **Field coverage:**
  - **Valid IPA (`ipa`):** **`90,717`** raw entries (`112,697` extracted senses; **41.5%** of raw entries lack `pron` and remain `ipa: null`)
  - **English definition (`definitionEn`):** **`174,499`** senses (`170,301` aligned 1:1 with `gloss_en`; `3,021` aligned 1:1 with `senses_en`; `1,177` shared a single `gloss_en`; `7,639` senses left `definitionEn: null` where multi-gloss counts mismatched)
  - **Example sentences (`exampleEn`, `exampleVi`):** **`0`** (`null` on all records; never fabricated)
  - **CEFR `level`:** omitted / not present in source (`0` records; never fabricated)

## 4. Rejections, Deduplication & Sanitization
- **Rejected senses:** **`0`** (`0` HTML tags, `0` control characters, `0` `%%` markup leaks, `0` missing `senses_vi` or empty headwords)
- **Duplicate senses removed:** **`0`**
  - Note: Inside `en:kb:n`, `"kilobyte (KB)"` (1024 bytes) and `"kilobyte (kB)"` (1000 bytes) differ only by case; because they denote distinct technical units, case-sensitive `meaningVi` deduplication was used and both senses were preserved.
- **Invalid IPA sanitized:** **`1`**
  - `en:kleptomania:n` contained an unclosed IPA string `"/ˌklɛp.təˈmeɪ.ni.ə"` (missing trailing `/`) and was normalized to `ipa: null`.

## 5. Data Quality Concerns Identified (Preserved Faithfully)
1. **Unreviewed LLM-synthesized Vietnamese translations (93.6% of entries):**
   - Source provenance breakdown across `155,139` entries:
     - `wordnet+cmudict+llm`: `79,685`
     - `wordnet+llm`: `64,154`
     - `wordnet+cmudict+wiktionary`: `8,967`
     - `wordnet+cmudict+wiktionary+llm`: `1,298`
     - `wordnet+wiktionary`: `1,035`
   - `extra.llm_confidence` marks **`78,709`** `high`, **`34,786`** `medium`, and **`31,642`** `low` confidence entries. Low-confidence LLM entries may contain awkward or overly literal translations and should be down-ranked behind curated/Wiktionary/Skypedia senses during later merge.
2. **Missing IPA on 41.5% of raw entries (`64,421` entries missing `pron`, plus `1` dropped on `en:kleptomania:n`).**
3. **Zero example sentences:** Neither `exampleEn` nor `exampleVi` exists anywhere in `thichhoc-dict`.
4. **`gloss_en` / `senses_en` vs `senses_vi` count mismatches (`7,639` senses):** Multi-sense entries where English gloss list length did not match `senses_vi` length were kept as `definitionEn: null` rather than risking false alignment.
5. **Minor upstream lexical artifacts preserved:**
   - `en:bendable:adj` contains unaccented Vietnamese (`"co the uon cong"`).
   - `406` entries (primarily WordNet proper nouns, places, people, and chemical terms such as `Iran`, `Scotland`, `Adolf Hitler`, `adrenalin`) echo the headword in `meaningVi` alongside valid English WordNet definitions in `definitionEn`.
   - `6` chemical formula plurals in `variants` contain the `æ` ligature (e.g., `benzene formulæ`).

## 6. Output Files (`data-sources/thichhoc-dict/`)
- `entries.jsonl` — Normalized UTF-8 JSONL dataset (`182,139` lines: `182,138` senses + `en:thichhoc:meta`)
- `manifest.json` — Machine-readable extraction manifest, coverage stats, provenance counts, and file checksums
- `sample-entries.json` — Representative sample entries (`example`, `run`, `stop`, `goose`, `criterion`, `kb`, `kleptomania`, `a battery`, `thichhoc`)
- `LICENSE` — Verbatim `dict-en-vi/LICENSE-DATA` (`CC BY-SA 4.0`) + root `LICENSE` (`MIT` for code)
- `ATTRIBUTION.md` — Generated full upstream & CC BY-SA 4.0 attribution notice plus LookEng modification notice
- `AUDIT_REPORT.md` — This audit and extraction report
- Supporting script & unit tests (isolated from app runtime):
  - `scripts/dictionary-extract/extract_thichhoc.py`
  - `scripts/dictionary-extract/normalizeThichHoc.ts` & `normalizeThichHoc.test.ts`

## 7. Comparison & Merge Readiness
**Ready — yes.** `thichhoc-dict` is clean, license-compatible (`CC BY-SA 4.0`), and strongly complementary to `skypediacode-en-vi`:
- **Strengths vs `skypediacode-en-vi`:** `148,240` clean inflection/lemma mappings (`variants`), `174,499` English WordNet `definitionEn` glosses (`95.8%` vs `1.7%` in `skypediacode`), `64,177` multiword headwords, and zero markup/cross-reference noise.
- **Gaps vs `skypediacode-en-vi`:** Zero example sentences (`exampleEn`/`exampleVi`), `41.5%` missing IPA, and `31,642` `low`-confidence unreviewed LLM translations.
- **Recommended later merge strategy:** Prefer `skypediacode-en-vi` (or Wiktionary-sourced entries) for primary Vietnamese glosses/examples when `thichhoc-dict` only has `low`-confidence LLM output, while merging `thichhoc-dict` `variants` (inflections), `definitionEn` glosses, and unique multiword/technical headwords under a unified `CC BY-SA 4.0` attribution screen that preserves `en:thichhoc:meta`.
