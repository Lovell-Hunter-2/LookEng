# Merge Policy Proposal — LookEng Phase 3 (Planning Only)

> **Status:** Planning specification for Phase 4. **No records have been merged or modified.**  
> **Gate Condition:** Do **not** merge `skypediacode-en-vi` into a distributable `CC BY-SA 4.0` LookEng bundle until the **UNRESOLVED** `OVDP (GPLv2)` and `Hồ Ngọc Đức` provenance questions in `license-provenance-matrix.md` are cleared. LookEng can prototype Phase 4 immediately with the clean **`thichhoc-dict` + `koreader-en-vi`** core (**`151,262`** unique normalized headwords combined: `147,192 + 16,725 - 12,655` overlap), and apply the exact same rules below if/when `skypediacode-en-vi` is cleared.

---

## 1. Core Merge Principle: Field-Level Precedence, Never Single-Source Replacement

Because each dataset excels in different fields (`koreader` in Wiktionary human translations, definitions, and UK/Wiktionary IPA; `thichhoc` in WordNet 3.1 coverage, multiword headwords, CMUdict US IPA, and `LemmInflect` inflections; `skypediacode` in learner Vietnamese phrasing, idioms, physics definitions, and English examples), **blindly choosing one "winning" dataset per headword destroys verified data**.

Instead, Phase 4 should aggregate records by **`(normalizedHeadword, canonicalPartOfSpeech)`** (preserving case-distinct raw headwords like `Bush`/`bush` and `AD`/`ad`) and apply **field-level merge and ranking policies**.

---

## 2. Pre-Merge Prerequisite Fix

1. **Re-join `thichhoc-dict` `llm_confidence` and `source` provenance before merging:**
   - Currently `data-sources/thichhoc-dict/entries.jsonl` omits `extra.llm_confidence` (`high: 78,709`, `medium: 34,786`, `low: 31,642`) and `source` (`wordnet+cmudict+wiktionary` vs `wordnet+llm`) from `dict-en-vi/data/entries/*.jsonl`.
   - Phase 4's merge input builder must read those fields from `thichhoc-dict` raw shards (or re-run an updated extractor into a staging directory) so `thichhoc` senses carry `sourceMethod` (`"wiktionary" | "llm"`) and `llmConfidence` (`"high" | "medium" | "low" | null`).
2. **Preserve `en:thichhoc:meta`:** Route `id === "en:thichhoc:meta"` directly into the merged output verbatim as a non-lexical attribution record.

---

## 3. Field-by-Field Merge Rules

### 3.1 Headword & Case-Collision Handling (`normalizedHeadword` vs `headword`)
- **Primary lookup key:** `normalizedHeadword` (`NFKC/NFC`, ASCII apostrophe `'`, collapsed spaces, lowercased).
- **Case-distinct sub-entries (`2,008` cross/within-source cases; `75` within `koreader`):**
  - If a `normalizedHeadword` has both `proper_noun`/capitalized senses (e.g., `AD`, `Bush`, `Cancer`, `Cold War`, `Achilles`) and common lowercase senses (`ad`, `bush`, `cancer`, `cold war`), **do not overwrite capitalization**.
  - Store `displayForms[]` ordered by sense relevance (`["ad", "AD"]` or `["Achilles", "achilles"]`) and keep `proper_noun` senses tagged with their capitalized `headword` (`"AD"`, `"Achilles"`, `"Cold War"`).

### 3.2 Part of Speech (`partOfSpeech`)
- **Normalize to LookEng canonical POS enum:**
  `noun | proper_noun | verb | phrasal_verb | adjective | adverb | pronoun | preposition | conjunction | interjection | determiner | numeral | idiom | phrase | abbreviation | prefix | suffix | affix | particle | other | null`
- **Preserve provenance:** Always retain `originalPartOfSpeech: string[]` so source tags are auditable.
- **Conflict resolution:**
  - When `koreader` tags a term `proper_noun` (`2,382` senses) while `thichhoc`/`skypediacode` tag the same capitalized entity `noun` (e.g., `Abel`, `Achilles`, `Adam`), **retain `proper_noun` as canonical POS** for that entity sense rather than merging it under common `noun`.
  - When `thichhoc` only provides coarse 4-POS tags (`above` -> `adjective`/`adverb`/`noun`) and `koreader`/`skypediacode` provide closed-class POS (`preposition`, `interjection`, `conjunction`, `determiner`), **trust closed-class POS from `koreader`/Wiktionary** over `thichhoc` WordNet approximations.
  - Down-rank `skypediacode` `other` (`538` rows) and known legacy POS anomalies (`am` = `"buổi sáng"` tagged `verb`, `carefully` tagged `adjective`) behind Wiktionary/`thichhoc` POS tags.

### 3.3 Vietnamese Meanings (`senses[].meaningVi`)
- **Never collapse distinct senses solely because `normalizedHeadword` matches.** Keep distinct senses and deduplicate *near-identical* Vietnamese glosses within the same `(headword, POS)` bucket using LookEng's existing `areVietnameseMeaningsEquivalent()` normalization (currently in `src/services/smartDictionary.ts`), upgraded to strip trailing punctuation and parenthetical domain markers.
- **Source ranking for Vietnamese sense ordering & conflict tie-breaking:**
  1. **Tier 1 (Highest trust):** LookEng curated local expressions (`PHRASES_LIBRARY`, `EN_IDIOMS`) & `koreader-en-vi` (`wikt-en-vi`, 100% human Wiktionary, zero LLM) + `thichhoc-dict` entries whose upstream `source` contains `wiktionary` (`10,002` entries).
  2. **Tier 2:** `thichhoc-dict` LLM entries with `llm_confidence === "high"` (`78,709` entries) and (if legally cleared) `skypediacode-en-vi` vetted/physics senses.
  3. **Tier 3:** `thichhoc-dict` LLM entries with `llm_confidence === "medium"` (`34,786` entries) and legacy `skypediacode-en-vi` general senses.
  4. **Tier 4 (Fallback only — hide/collapse unless no higher tier exists):** `thichhoc-dict` `llm_confidence === "low"` (`31,642` entries) and **self-echo records** (`438` in `koreader`, `406` in `thichhoc`, where `meaningVi` equals `headword` — e.g. `Abdullah`, `Abkhazia`). Note: self-echo records with valid `definitionEn` (`A republic in the Caucasus...`) remain valuable as proper-noun/encyclopedic entries if flagged `isSelfEchoMeaning: true` so the UI highlights `definitionEn` instead of showing a tautological Vietnamese gloss.
- **Safety filter for unreviewed/corrupted strings:** Strip trailing `.` inconsistency gently on display normalization, flag unaccented Vietnamese (`en:bendable:adj` `"co the uon cong"` in `thichhoc`), and prefer `thichhoc`/`koreader` over `skypediacode` when `skypediacode` is an isolated outlier (e.g., `acorn`).

### 3.4 English Definitions (`definitionEn`)
- Because `thichhoc` (WordNet 3.1 concise synset glosses) and `koreader` (Wiktionary prose definitions) had **`0` exact matches across `6,756` shared headwords**, **keep both as complementary `definitionEn` candidates**, ranked as:
  1. **`koreader-en-vi`** (`99.76%` coverage) — **Primary `definitionEn`** when present, because Wiktionary definitions are 1:1 aligned with their Vietnamese translation rows and never suffer from index-shift bugs.
  2. **`thichhoc-dict`** (`95.81%` coverage) — **Primary `definitionEn`** when `koreader` lacks the headword (`94,101` exclusive + `40,436` `sky∩thi` headwords), or **Secondary/Alternate `definitionEn`** when `koreader` is present.
     - **Important guard:** Because `thichhoc` `definitionEn` was aligned positionally with `senses_vi` (`en:abacus:n:01` vs `:02` swap observed), do **not** attach a `thichhoc` `definitionEn` blindly onto a `koreader` sense unless lexical similarity or POS/gloss alignment confirms a match; otherwise display `koreader`'s aligned `(meaningVi, definitionEn)` pair cleanly and keep `thichhoc`'s `definitionEn` tagged with its `thichhoc` sense.
  3. **`skypediacode-en-vi` physics subset** (`2,927` senses) — Retain for technical physics entries if `skypediacode` is cleared.

### 3.5 Pronunciations (`pronunciations[]` / IPA)
- **Never overwrite conflicting UK vs. US IPA (`7,935` / `9,453` 3-way headwords differ).**
- Store an ordered array of typed pronunciation records (`{ ipa, region: 'uk' | 'us' | 'general', sourceRepo, isSyntheticG2P }`) matching LookEng's `uk` / `us` dual pronunciation UI (`EnEntry.pronunciations`):
  - **US slot preference:**
    1. `thichhoc-dict` CMUdict-derived IPA (`source` includes `cmudict` — reliable deterministic US ARPAbet-to-IPA mapping).
    2. `koreader-en-vi` US-tagged or fallback Wiktionary IPA.
  - **UK / General slot preference:**
    1. `koreader-en-vi` Wiktionary IPA (`72.90%` coverage, human-curated Wiktionary with syllable dots e.g. `/ˈæb.ə.kəs/`, `/stɒp/`).
    2. `skypediacode-en-vi` IPA (if cleared) **only marked `isSyntheticG2P: "unknown"`** (because `g2p_en` backfills cannot be separated from Wiktionary IPAs in `dictionary_en_vi.db`), used as fallback when neither `koreader` nor `thichhoc` provides IPA.
- **Formatting rule:** Preserve syllable dots or optionally provide a normalized comparison view without `.` during deduplication (`replace(/\./g, '')`), so `/ˈæbəkəs/` and `/ˈæb.ə.kəs/` are recognized as phonemically equivalent rather than false conflicts.

### 3.6 Example Sentences (`examples[]`)
- Neither `thichhoc` nor `koreader` ships examples (`0%`).
- If `skypediacode-en-vi` is legally cleared later, **do not treat all `171,357` `exampleEn` strings as equal quality**:
  - Quarantine strict template/synthetic frames (`541+` exact regex hits + `1,299+` broader frames like `"They kick the bucket the data carefully."`, `"He learned to kick the bucket the tool."`, `"People say tbt in old texts."`) with `isSyntheticExample: true` and suppress them from learner flashcards/UI by default.
  - Keep natural/physics examples (`skypediacode` physics `integration_report.md` reviewed sentences, LookEng's curated `PHRASES_LIBRARY` / `EN_IDIOMS` / `SHADOWING_SCRIPTS` / `STATIC_STORIES`, and cached online Tra Câu / Free Dictionary API examples) as `qualityTier: "curated"`.

### 3.7 Inflections & Variants (`canonical-inflections.jsonl`)
- **Decouple inflections from lexical senses** into a dedicated lookup index (`canonical-inflections.jsonl`) with two explicit tiers:
  1. **`qualityTier: "canonical"`** (safe to show in UI as grammar/inflection badges):
     - `thichhoc-dict` (`LemmInflect` + WordNet 3.1 `.exc`, `143,686` unique lowercase forms), **minus** known POS-leak anomalies such as comparative `-er` emitted on adverbs (`en:ad:adv -> ["adder"]` — filter out `adverb` inflections ending in `-er/-est` unless validated against WordNet `adv.exc` or `wordfreq`).
     - `koreader-en-vi` forms that **also** appear in `thichhoc` (`15,834` shared forms) or WordNet 3.0 `.exc` irregular lists.
  2. **`qualityTier: "broad_lookup"`** (search-redirect only; **never** displayed as canonical inflections):
     - Remaining `koreader-en-vi` `.syn` forms (`stoped`, `stoping`, `stahp`, `stawp`, `runed`, `ader`, `adest`, historical/dialectal Wiktionary `alt_of`/`form_of` forms).
- **Mandatory exclusion filters on `variants`:**
  - Drop Braille Unicode strings (`[\u2800-\u28FF]`, removes `2` `koreader` variants `⠠⠝`, `⠰⠎`).
  - Keep `skypediacode`'s `91` case-aliases in `headwordAliases` / `displayForms` rather than `inflections`.

### 3.8 Confidence & Provenance Metadata
- **Never invent synthetic confidence floats** (`0.87`) without empirical calibration.
- Store explicit categorical provenance on every merged sense:
  - `sourceOrigin`: `'curated_lookeng' | 'wiktionary' | 'wordnet_wiktionary' | 'wordnet_llm_high' | 'wordnet_llm_medium' | 'wordnet_llm_low' | 'minhqnd_skypedia'`
  - `agreementCount`: integer (`1..3`) counting how many independent sources support `(normalizedHeadword, pos)` with overlapping Vietnamese tokens or aligned glosses.

---

## 4. Worked Examples (Observed Source Records)

### Example 1: `acorn` — Typo/Corruption Rescue
- **Raw records observed:**
  - `skypediacode` (`skypedia-en-vi:acorn:noun:01`): `meaningVi: "Quả đầu."` [corrupted OCR/typo], `ipa: "/ˈeɪkɔːn/"`, `exampleEn: "A small acorn fell near my shoe."`, `definitionEn: null`.
  - `thichhoc` (`en:acorn:n`): `meaningVi: "hạt sồi"`, `definitionEn: "fruit of the oak tree: a smooth thin-walled nut in a woody cup-shaped base"`, `ipa: "/ˈeɪkɔɹn/"`, `variants: ["acorns"]`.
  - `koreader` (`koreader-en-vi:acorn:noun:01`): `meaningVi: "hạt sồi"`, `definitionEn: "The fruit of the oak, being an oval nut growing in a woody cup or cupule."`, `ipa: "/ˈeɪ.kɔɹn/"`, `variants: ["achorn", "acorns"]`.
- **Merged result:**
  - Canonical `meaningVi`: **`"hạt sồi"`** (`koreader` + `thichhoc` consensus; `skypediacode`'s `"Quả đầu."` down-ranked/quarantined because it has zero overlap with both Wiktionary and WordNet+LLM).
  - Primary `definitionEn`: `koreader` Wiktionary prose (secondary: `thichhoc` WordNet gloss).
  - Pronunciations: UK `/ˈeɪkɔːn/` (if `skypediacode` cleared), US `/ˈeɪ.kɔɹn/` (`koreader` / `thichhoc`).
  - Inflections: `canonical: ["acorns"]` (`thichhoc` ∩ `koreader`), `broad_lookup: ["achorn"]` (`koreader` only).

### Example 2: `abacus` — Sense-Index Misalignment Guard
- **Raw records observed:**
  - `thichhoc`: `en:abacus:n:01` pairs `meaningVi: "bàn tính"` with `definitionEn: "a tablet placed horizontally on top of the capital..."` (architectural sense!), while `en:abacus:n:02` pairs `meaningVi: "đầu cột; đỉnh cột"` with `definitionEn: "a calculator that performs arithmetic functions..."` (swapped indices!).
  - `koreader`: `koreader-en-vi:abacus:noun:01` pairs `"bàn tính"` with `"A device used for performing arithmetical calculations..."`, and `:noun:02` pairs `"đầu cột, đỉnh cột"` with `"The uppermost portion of the capital..."`.
  - `skypediacode`: `:noun:01` `"Bàn tính."`, `:noun:02` `"Đầu cột, đỉnh cột."` + examples.
- **Merged result:**
  - `koreader` anchors both senses with accurate `(meaningVi, definitionEn)` pairing; `thichhoc`'s swapped `definitionEn` strings are **not** grafted onto `koreader`'s senses blindly.
  - IPA `/ˈæbəkəs/` (`sky`/`thi`) and `/ˈæb.ə.kəs/` (`kor`) are deduplicated phonemically (`replace(/\./g, '')`), preserving syllabified `/ˈæb.ə.kəs/` for display.

### Example 3: `stop` — Inflection Tiering & Multi-Sense Aggregation
- **Raw records observed:**
  - `koreader`: `noun:01` `"bến xe, trạm"`, `verb:01` `"dừng lại, dừng, ngừng, ngưng"`, `ipa: "/stɒp/"`, `variants: ["stahp", "stap", "stawp", "stoped", "stoping", "stopp'd", "stopped", "stoppedst"]`.
  - `thichhoc`: `n:01..03` (`"chặng dừng; điểm dừng chân"`, `"sự kết thúc..."`, `"sự ngăn chặn..."`), `v:01..03`, `ipa: "/stɑp/"`, `variants: { n: ["stops"], v: ["stopped", "stopping", "stops"] }`.
  - `skypediacode`: `11` noun senses + `9` verb senses (including `"Dấu chấm câu"`, `"Bấm (dây đàn)"`) + examples (`"You must stop smoking if you want to stay healthy."`).
- **Merged result:**
  - Both UK `/stɒp/` (`koreader`/`skypediacode`) and US `/stɑp/` (`thichhoc`) preserved in `pronunciations`.
  - Distinct senses across `koreader` (`"bến xe, trạm"`), `thichhoc`, and `skypediacode` (`"dấu chấm câu"`) are aggregated and deduplicated cleanly.
  - Inflections split cleanly: `canonical: ["stops", "stopped", "stopping"]` (`thichhoc`); `broad_lookup: ["stahp", "stap", "stawp", "stoped", "stoping", "stopp'd", "stoppedst"]` (`koreader` lookup redirect only).

### Example 4: `achilles` — Capitalization & `proper_noun` Preservation
- **Raw records observed:**
  - `koreader`: `headword: "Achilles"`, `partOfSpeech: "proper_noun"`, `meaningVi: "A-sin"`, `definitionEn: "A male given name from Ancient Greek."`, `ipa: "/əˈkɪliːz/"`, `variants: ["Achilleus", "Akhilles", "Akhilleus"]`.
  - `thichhoc`: `headword: "achilles"`, `partOfSpeech: "noun"`, `meaningVi: "Achilles (anh hùng Hy Lạp trong Iliad)"`, `ipa: "/əˈkɪliz/"`, `variants: ["achilleses"]`.
  - `skypediacode`: `headword: "achilles"`, `partOfSpeech: "noun"`, `exampleEn: "The astronomer tracked achilles across the sky."`.
- **Merged result:**
  - Display headword promoted to **`"Achilles"`** (`koreader` proper capitalization), canonical POS **`proper_noun`**, combining `"A-sin"` (`koreader`) + `"Achilles (anh hùng Hy Lạp trong Iliad)"` (`thichhoc`).
  - Dual IPA preserved: UK `/əˈkɪliːz/` (`koreader`) + US `/əˈkɪliz/` (`thichhoc`).

### Example 5: `ad` / `AD` — Case-Distinct Homographs & Adverb Inflection Leak Filter
- **Raw records observed:**
  - `koreader`: `headword: "AD"`, `partOfSpeech: "adverb"`, `meaningVi: "CN, SCN"`, `variants: ["A. D.", "A.D.", "ader", "adest", "ADs"]`.
  - `thichhoc`: `en:ad:adv` `"sau Công nguyên"` (`variants: ["adder"]` — erroneous `LemmInflect` comparative!), plus `en:ad:n` `"quảng cáo"` (`variants: ["ads"]`).
  - `skypediacode`: `headword: "ad"`, `partOfSpeech: "noun"`, `meaningVi: "(viết tắt của advertisement)."`.
- **Merged result:**
  - Split into two clear sub-buckets under normalized key `"ad"`:
    1. **`"ad"` (`noun`)**: `"quảng cáo"` / `"(viết tắt của advertisement)."` (`thichhoc` + `skypediacode`), `canonical` inflection `["ads"]`.
    2. **`"AD"` (`adverb`)**: `"CN, SCN"` / `"sau Công nguyên"` (`koreader` + `thichhoc`), `canonical` aliases `["A.D.", "A. D."]`, **filtering out** `"adder"`, `"ader"`, and `"adest"` via the POS adverb inflection guard.
