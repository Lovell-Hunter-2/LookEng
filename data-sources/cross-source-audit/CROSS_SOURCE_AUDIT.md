# Cross-Source Dictionary Audit — LookEng Phase 3

**Audit scope:** Read-only empirical comparison of the three extracted English–Vietnamese source datasets under `data-sources/`:
1. `data-sources/skypediacode-en-vi/` (commit `1b702312fa422f0bf85a805c0e0cbc7dc2122237`)
2. `data-sources/thichhoc-dict/` (commit `4d6e92e8bcf8e3e762410c2b0a9f98fea8e62e5b`, release tag `v0.9.0`)
3. `data-sources/koreader-en-vi/` (built from `DanielGregorini/koreader-dicts` commit `9548d7e8e49414592e408b8575e3226f81d7cf77` — **not** an official published GitHub Release asset)

**Reproducibility:** All quantitative measurements in this report and in `schema-comparison.json` / `overlap-statistics.json` were computed directly across all `373,034` lines (`171,357 + 182,139 + 19,538`) of the three `entries.jsonl` files using:

```bash
python3 scripts/dictionary-extract/audit_cross_source.py
```

No source dataset files, LookEng UI components, runtime lookup services, service workers, or IndexedDB schemas were modified in this phase.

---

## 1. Executive Summary

- **Combined headword footprint (`normalizedHeadword`):** **`201,517`** unique normalized headwords across all three sources (`74,233` multiword expressions), with only **`9,453`** (`4.69%` of union) present in all three datasets simultaneously.
- **No single dataset dominates every quality dimension:**
  - **`skypediacode-en-vi`** (`171,357` senses / `100,704` headwords) is the only source providing **`exampleEn`** (`100.0%` coverage) and broad phrasal/idiom Vietnamese glosses (`1,515` `idiom`, `11,412` multiword senses), **but** has only `1.71%` `definitionEn` (physics subset), mixes human IPA with synthetic `g2p_en` neural backfills without per-row provenance tags, contains `541+` strict template-generated examples (and `1,299+` broader synthetic frames upstream), retains legacy typo/sense errors (`acorn` -> `"Quả đầu."`), and carries an **UNRESOLVED** upstream `OVDP (GPLv2)` headword-correction provenance question.
  - **`thichhoc-dict`** (`182,138` lexical senses + `1` mandatory credit record `en:thichhoc:meta` / `147,192` headwords) contributes the largest unique headword count (**`94,101` exclusive headwords**, `64,177` multiword headwords), `95.81%` WordNet 3.1 `definitionEn` glosses (`174,499`), and the cleanest inflection table (`143,686` unique lowercase `LemmInflect` forms), **but** lacks `exampleEn`/`exampleVi` (`0%`), lacks IPA on `38.13%` of senses (`41.5%` of raw entries), is `93.6%` unreviewed LLM-synthesized Vietnamese translations (`31,642` marked `low` confidence upstream — and `llm_confidence` + per-entry `source` tags are currently omitted from `entries.jsonl`), restricts `partOfSpeech` to only 4 values (`noun`, `adjective`, `verb`, `adverb`), and exhibits occasional sense-index misalignment (e.g. `en:abacus:n:01` vs `:02`).
  - **`koreader-en-vi`** (`19,538` senses / `16,725` unique normalized headwords / `16,800` raw headwords) has the highest structural precision (`99.76%` Wiktionary `definitionEn`, `72.90%` Wiktionary IPA, `16` POS tags including `2,382` `proper_noun`, zero LLM-synthesized glosses), **but** has a smaller headword scope (`3,510` exclusive headwords), `0%` examples, `75` within-source case collisions (`Analects`/`analects`, `Cold War`/`cold war`), `438` self-echo proper-noun/symbol meanings, and noisy `.syn` variant over-generation (`stoped`, `stoping`, `dawg`, plus `2` Braille entries `⠠⠝` / `⠰⠎`).
- **Recommendation:** Proceed to a **Phase 4 controlled merge prototype** built first around a **clean `CC BY-SA 4.0` core (`thichhoc-dict` + `koreader-en-vi`, re-extracting `thichhoc` `llm_confidence` and `source` provenance)**, while keeping **`skypediacode-en-vi`** either gated behind legal/provenance clearance of its `OVDP (GPLv2)` headword-correction step or selectively audited for compatible enrichment.

---

## 2. Schema Comparison Summary

Full machine-readable field statistics are recorded in `data-sources/cross-source-audit/schema-comparison.json`.

### 2.1 Common & Divergent Fields

All three `entries.jsonl` files share 11 core keys: `id`, `headword`, `normalizedHeadword`, `partOfSpeech`, `meaningVi`, `definitionEn`, `exampleEn`, `exampleVi`, `ipa`, `variants`, and `source` (`{ repository, license }`). Structural differences observed:

| Field / Attribute | `skypediacode-en-vi` | `thichhoc-dict` | `koreader-en-vi` |
|---|---|---|---|
| Total records in `entries.jsonl` | `171,357` | `182,139` (`182,138` lexical + `1` credit) | `19,538` |
| Non-lexical credit records | `0` | `1` (`id: "en:thichhoc:meta"`, `partOfSpeech: null`) | `0` |
| `level` field | Present (`null` on `100%`) | Omitted | Omitted |
| `definitionEn` non-null coverage | `2,927` (**`1.71%`** — physics only) | `174,499` (**`95.81%`**) | `19,492` (**`99.76%`**) |
| `exampleEn` non-null coverage | `171,357` (**`100.0%`**) | `0` (`0.0%`) | `0` (`0.0%`) |
| `exampleVi` non-null coverage | `0` (`0.0%`) | `0` (`0.0%`) | `0` (`0.0%`) |
| `ipa` non-null coverage | `171,356` (**`100.0%`**; 1 `null`) | `112,697` (**`61.87%`**) | `14,243` (**`72.90%`**) |
| Distinct `partOfSpeech` values | `16` (includes `idiom: 1,515`, `other: 538`) | `4` (`noun`, `adjective`, `verb`, `adverb` only) | `16` (includes `proper_noun: 2,382`, `null: 1`) |
| `variants` semantics | Original-case aliases only (`265` rows / `91` unique) | `LemmInflect` + WordNet `.exc` (`143,686` unique) | WordNet `.exc` + Wiktionary `forms` + rule noise (`55,652` unique) |
| `source.license` string | `"CC-BY-SA-4.0"` | `"CC BY-SA 4.0"` | `"CC BY-SA 4.0"` |
| ID format | `skypedia-en-vi:<slug>:<pos>:<ordinal>` | `en:<headword>:<pos>[:<ordinal>]` + `en:thichhoc:meta` | `koreader-en-vi:<slug>:<pos>:<ordinal>` |

### 2.2 Proposed Canonical Split Schema

A flat single-sense JSONL schema duplicates `variants` across every sense of a word (e.g., `181,176` total variant strings in `thichhoc` across `143,686` unique forms, and `76,405` in `koreader` across `55,652` unique forms) and cannot track per-field provenance or dialect-qualified pronunciations. As detailed in `schema-comparison.json`, Phase 4 should split canonical output into three artifacts:

1. **`canonical-entries.jsonl`** — Grouped by `(normalizedHeadword, partOfSpeech)` (preserving casing variants in `displayForms` when capitalized proper nouns coexist with lowercase words), containing `senses[]` (each with `meaningVi`, `definitionEn[]`, `examples[]`, `sourceRefs[]`, `confidence?`), `pronunciations[]` (`ipa`, `region?`, `sourceRepo`, `isSyntheticG2P?`), `originalPartOfSpeech[]`, `sourceRefs[]`, and `license: "CC BY-SA 4.0"`.
2. **`canonical-inflections.jsonl`** — Inverted form-to-lemma lookup table (`normalizedForm` -> `targetHeadwords[]` with `partOfSpeech?`, `sourceRepo`, and `qualityTier: "canonical" | "broad_lookup"`).
3. **`ATTRIBUTION.json` / `ATTRIBUTION.md`** — Mandatory machine- and UI-readable attribution bundle plus preservation of `en:thichhoc:meta`.

---

## 3. Cross-Source Headword & Variant Overlap

All counts below are from `data-sources/cross-source-audit/overlap-statistics.json` (excluding `en:thichhoc:meta` from lexical headword counts).

### 3.1 Headword Set Intersections (`normalizedHeadword`)

| Set / Region | Total Unique Headwords | Share of Union (`201,517`) | Multiword Headwords |
|---|---:|---:|---:|
| **Total Union (`sky ∪ thi ∪ kor`)** | **201,517** | **100.00%** | **74,233** |
| **All Three (`sky ∩ thi ∩ kor`)** | **9,453** | **4.69%** | **356** |
| `skypediacode` total | 100,704 | 49.97% | 10,241 |
| `thichhoc` total | 147,192 | 73.04% | 64,177 |
| `koreader` total | 16,725 | 8.30% | 4,773 |
| Pairwise: `sky ∩ thi` | 49,889 | 24.76% | 2,395 |
| Pairwise: `sky ∩ kor` | 10,013 | 4.97% | 492 |
| Pairwise: `thi ∩ kor` | 12,655 | 6.28% | 2,427 |
| **Exclusive: `skypediacode` only** | **50,255** | **24.94%** | **7,710** |
| **Exclusive: `thichhoc` only** | **94,101** | **46.70%** | **59,711** |
| **Exclusive: `koreader` only** | **3,510** | **1.74%** | **2,210** |
| Two-only: `(sky ∩ thi) \ kor` | 40,436 | 20.07% | — |
| Two-only: `(sky ∩ kor) \ thi` | 560 | 0.28% | — |
| Two-only: `(thi ∩ kor) \ sky` | 3,202 | 1.59% | — |

### 3.2 Headword Overlap vs. Sense-Level Equivalence

**Headword overlap does not equal sense equivalence.** Even on the `9,453` headwords shared by all three sources:
- **`1,070` shared headwords (`11.32%`) have zero pairwise Vietnamese token overlap** between at least one pair of sources (`sharedHeadwordsWithZeroPairwiseTokenOverlap: 1070`).
- Causes observed directly in the data:
  1. **Homographs & capitalization splits:** `ad` (`skypediacode` `noun` `"(viết tắt của advertisement)."` vs `koreader` `AD` `adverb` `"CN, SCN"` vs `thichhoc` both senses); `a` (`skypediacode` `"Thuộc nguyên tử."` / `"Át."` vs `thichhoc` `"ăng-strôm"` / `"vitamin A"` vs `koreader` `"ờ"` / `"a"`).
  2. **Selected sense coverage differences:** `accumulator` (`skypediacode` `"Người tích luỹ."` vs `thichhoc`/`koreader` `"bình điện"`).
  3. **Corrupted/archaic vs. modern glosses:** `acorn` (`skypediacode` `"Quả đầu."` [legacy typo for sồi/đậu] vs `thichhoc`/`koreader` `"hạt sồi"`).
  4. **Transliteration vs. loan-spelling:** `achilles` (`koreader` `"A-sin"` vs `thichhoc` `"Achilles (anh hùng Hy Lạp trong Iliad)"` vs `skypediacode` prose biography).

### 3.3 Case Collisions & Variant Overlap

- **Case collisions (`2,008` headwords):** `2,008` `normalizedHeadword` keys exhibit differing raw casing across or within sources (e.g., `AD`/`ad`, `Abel`/`abel`, `Achilles`/`achilles`, `A-bomb`/`a-bomb`, `Actions Speak Louder Than Words`/`actions speak louder than words`).
- **Within-source case collisions:** `skypediacode` = `0` (already merged during extraction), `thichhoc` = `0` (all headwords lowercased in WordNet pipeline), `koreader` = **`75`** pairs (`Analects`/`analects`, `Android`/`android`, `Bush`/`bush`, `Cancer`/`cancer`, `Cold War`/`cold war`, `Curaçao`/`curaçao`, `Death`/`death`, `Delete`/`delete`, `Doctor`/`doctor`). Naive case-insensitive merging without capitalization awareness would collapse distinct proper nouns (`Bush` vs `bush`, `Cancer` vs `cancer`, `Cold War` vs `cold war`).
- **Variants / Inflections overlap (`thichhoc` vs `koreader`):**
  - `thichhoc`: `143,686` unique lowercase variants (`181,176` sense-level refs; `148,240` entry-level mappings).
  - `koreader`: `55,652` unique lowercase variants (`76,405` sense-level refs; `57,902` entry-level mappings).
  - Shared lowercase variants (`thichhoc ∩ koreader`): **`15,834`**.
  - `skypediacode`: `91` unique lowercase variants (`269` refs on `265` rows — strictly preserved original-case headwords like `April`, `August` from merging the `91` case-duplicate groups, not morphological inflections).

---

## 4. Field-Level Quality & Conflict Analysis (`9,453` 3-Way Shared Headwords)

### 4.1 IPA Pronunciations

| Comparison Outcome (`9,453` shared headwords) | Count | Share |
|---|---:|---:|
| Exact IPA string match across all 3 sources | **818** | **8.65%** |
| All 3 have IPA, but strings differ | **7,935** | **83.94%** |
| At least one source lacks IPA (`thichhoc` or `koreader`) | **700** | **7.41%** |

**Why `83.94%` conflict:**
- **UK vs. US dialect divergence:** `aardvark` (`sky` `/ˈɑːdvɑːk/` UK, `thi` `/ˈɑɹdˌvɑɹk/` CMUdict US, `kor` `/ˈɑːd.vɑːk/` UK); `abalone` (`sky` `/ˌæbəˈləʊni/`, `thi` `/ˌæbəˈloʊni/`, `kor` `/æb.əˈləʊ.ni/`).
- **Notation & syllabification differences:** `abacus` (`sky` `/ˈæbəkəs/` vs `thi` `/ˈæbəkəs/` vs `kor` `/ˈæb.ə.kəs/`); `abbatial` (`sky` `/əˈbeɪʃəl/` vs `thi` `/əˈbeɪ.ʃəl/` vs `kor` `/əˈbeɪ.ʃəl/`).
- **Strong vs. weak / unstressed forms:** `a` (`sky`/`kor` `/eɪ/` vs `thi` `/ə/`).
- **Allomorph / foreign pronunciation divergence:** `a priori` (`sky` `/ˌeɪ praɪˈɔːraɪ/` vs `thi` `/ə pɹˈaɪɔˌɹaɪ/` vs `kor` `/ˌɑː pɹiˈɔːɹi/`).
- **Synthetic G2P gap (`skypediacode`):** `skypediacode` backfilled missing IPAs with `g2p_en` + ARPAbet-to-IPA mapping, and no row-level flag separates human Wiktionary IPA from synthetic neural G2P output inside `dictionary_en_vi.db`.

### 4.2 Part of Speech (`partOfSpeech`)

| Comparison Outcome (`9,453` shared headwords) | Count | Share |
|---|---:|---:|
| Exact POS set equality (`pos_sky == pos_thi == pos_kor`) | **6,019** | **63.67%** |
| Partial POS set intersection | **2,799** | **29.61%** |
| Completely disjoint POS sets | **635** | **6.72%** |

**Primary conflict drivers:**
- `thichhoc` only emits 4 WordNet POS categories (`noun`, `adjective`, `verb`, `adverb`), forcing prepositions, interjections, proper nouns, and phrases into `noun`/`adverb` or excluding them (e.g., `above` is `adj/adv/noun` in `thi` vs `preposition` in `kor`; `abracadabra` is `noun` in `sky`/`thi` vs `interjection` in `kor`).
- `koreader` splits out `proper_noun` (`2,382` senses), causing `635` disjoint sets on names like `Abel`, `Achilles`, `Adam`, `Advent` (`noun` in `sky`/`thi` vs `proper_noun` in `kor`).
- `skypediacode` retains `538` `other` tags and occasional upstream misclassifications (`am` = `"buổi sáng"` tagged `verb`; `carefully` tagged `adjective`; single-word `S` fragments).

### 4.3 English Definitions (`definitionEn`)

- `skypediacode` covers `definitionEn` only for `2,927` physics entries (`1.71%`).
- Across the `9,453` 3-way shared headwords, **`6,756`** have non-null `definitionEn` in both `thichhoc` and `koreader`, with **`0` exact lowercase string matches** (`exactLowercaseDefinitionMatch: 0`).
- **Interpretation:** `thichhoc` (`WordNet 3.1` synset glosses) and `koreader` (`English Wiktionary` prose definitions) are structurally **complementary**, not redundant. However, `thichhoc`'s index-based alignment between `gloss_en` and `senses_vi` produces occasional intra-entry swaps (verified on `en:abacus:n:01` `"bàn tính"` paired with `"a tablet placed horizontally on top of the capital..."` and `:02` `"đầu cột; đỉnh cột"` paired with `"a calculator that performs arithmetic functions..."`), whereas `koreader` pairs Wiktionary English sense definitions directly with their Vietnamese translation table rows.

### 4.4 Example Sentences (`exampleEn`, `exampleVi`)

- `thichhoc` and `koreader` both have **`0%`** `exampleEn` and **`0%`** `exampleVi`.
- `skypediacode` has **`100.0%`** `exampleEn` (`171,357` rows), **but** includes automated synthetic/template sentences (`541` strict pattern hits detected by `TEMPLATED_EX_RE` in `audit_cross_source.py`, and `1,299+` broader frames documented in `skypediacode-en-vi/AUDIT_REPORT.md` such as `"They kick the bucket the data carefully."`, `"He learned to kick the bucket the tool."`, `"People say tbt in old texts."`, and uncapitalized proper nouns like `"The astronomer tracked achilles across the sky."`).

### 4.5 Suspicious, Self-Echo & Low-Confidence Patterns

| Quality Anomaly | `skypediacode-en-vi` | `thichhoc-dict` | `koreader-en-vi` |
|---|---|---|---|
| Self-echo `meaningVi == headword` | `0` (141 rejected during extraction) | **`406`** (mostly WordNet proper nouns/chemicals, have `definitionEn`) | **`438`** (proper nouns/symbols, have `definitionEn`) |
| Strict template-generated `exampleEn` | **`541`** (1,299+ upstream) | `0` (`exampleEn` absent) | `0` (`exampleEn` absent) |
| Non-ASCII `variants` refs | `2` (Unicode case folding) | `6` (`æ` chemical plurals) | **`889`** (`aërial`, `ærial`, `abscissæ`, `Abū Ẓaby`) |
| Braille Unicode `variants` (`U+2800–U+28FF`) | `0` | `0` | **`2`** (`⠠⠝` on `-ation`, `⠰⠎` on `-ness`) |
| Unreviewed LLM `low` confidence entries | N/A | **`31,642`** entries (of `145,137` LLM entries; field omitted in JSONL) | `0` (`0%` LLM) |

---

## 5. Source-Specific Audit Findings

1. **`skypediacode-en-vi`:**
   - **Count reconciliation:** Upstream `ATTRIBUTION.md` cites MinhQND's `"357,729+ vocabulary entries"` and QuickVocab's `"2,858"` physics records, whereas actual `dictionary_en_vi.db` holds `106,555` `words`, `160,139` `definitions`, `177,683` `word_definitions` links, and `110,506` `pronunciations`, plus `2,950` rows in `data/physics/physics_en_vi.jsonl` (`2,927` matched). Quality filtering removed `6,033` cross-refs, `141` self-echoes, `97` malformed/markup rows, `18` untranslated English rows, and `37` case-folded duplicates across `91` case-duplicate groups -> **`171,357` extracted senses / `100,704` unique headwords**.
   - **UNRESOLVED Legal/Provenance Flag:** Upstream `ATTRIBUTION.md` and `LICENSE` report using **OVDP (`GPLv2`)** *"as reference to validate and correct 15,000+ corrupted English headwords... The corrected vocabulary was merged into the CC BY-SA 4.0 licensed MinhQND base."* See `license-provenance-matrix.md`.

2. **`thichhoc-dict`:**
   - **Confidence metadata gap in extracted JSONL:** Upstream `dict-en-vi/data/entries/*.jsonl` (`155,139` entries) carries `extra.llm_confidence` (`78,709` `high` / `54.2%`, `34,786` `medium` / `24.0%`, `31,642` `low` / `21.8%` across `145,137` LLM-assisted entries, alongside `10,002` Wiktionary-only entries). That `llm_confidence` and per-entry `source` tag (`wordnet+cmudict+wiktionary`, `wordnet+llm`, etc.) were **not** preserved in `data-sources/thichhoc-dict/entries.jsonl`. Phase 4 must re-join those two metadata fields from `thichhoc-dict` before ranking/filtering `thichhoc` senses.
   - **Mandatory credit entry:** `en:thichhoc:meta` (`headword: "thichhoc"`, `variants: ["thichhoc-dict", "thichhoc.com"]`) must remain queryable in any downstream bundle.

3. **`koreader-en-vi`:**
   - **Provenance & release status:** `https://github.com/DanielGregorini/koreader-dicts/releases/latest/download/en-vi.zip` returned **HTTP 404** (`v1.3.0` on `2026-11-04` predates commit `ca4749e906` on `2026-11-30`). The StarDict archive (`1,676,977` bytes, SHA-256 `d0556abb3e9b8f90acb948f7c5e57bafeb76ede09d4dc110124d301e5e08ea73`) was built directly from commit `9548d7e8e49414592e408b8575e3226f81d7cf77` against `WordNet-3.0.tar.gz` and `kaikki.org-dictionary-English.jsonl.gz` (`2026-10-30`). It must **never** be described as an official published release asset.
   - **StarDict `.syn` caveats:** `.syn` (`59,210` raw -> `57,902` extracted mappings / `55,652` unique forms) includes archaic spellings, dialectal forms, `889` non-ASCII refs, `2` Braille entries, and `kdicts/merge/inflect.py` rule over-generations (`stoped`, `stoping`, `runed`, `ader`).
