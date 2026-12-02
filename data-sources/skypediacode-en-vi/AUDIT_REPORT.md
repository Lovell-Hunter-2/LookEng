# Audit & Extraction Report — `skypediacode/english-vietnamese-dictionary`

## 1. Repository Inspected
- **Repository:** `https://github.com/skypediacode/english-vietnamese-dictionary`
- **Commit Inspected:** `1b702312fa422f0bf85a805c0e0cbc7dc2122237`
- **Repository Structure:**
  - `dictionary_en_vi.db` (~42.9 MiB SQLite 3 database; primary dictionary dataset)
  - `schema.sql` & `stats.md` (table definitions and published dataset statistics)
  - `data/physics/physics_en_vi.jsonl` (2,950 physics sense records, with English definitions `en`, already integrated upstream into `dictionary_en_vi.db`) & `data/physics/integration_report.md`
  - `scripts/database/` (`optimize_dictionaries.py`, `integrate_physics.py`)
  - `web/` (static/PWA frontend & `build_web_db.py` HTTP Range chunker)
  - `LICENSE`, `ATTRIBUTION.md`, `CONTRIBUTING.md`, `README.md`, `README.en.md`

## 2. License & Redistribution Status
- **Declared License:** **Creative Commons Attribution-ShareAlike 4.0 International (`CC BY-SA 4.0`)**
- **Upstream Attributions Recorded (`ATTRIBUTION.md` & `LICENSE`):**
  - **Skypedia** (`github.com/skypediacode`, 2026) — database processing, example generation, spell-check/IPA backfill (`CC BY-SA 4.0`)
  - **MinhQND Dictionary** (`github.com/minhqnd/dictionary`) — base English–Vietnamese compilation (`CC BY-SA 4.0`)
  - **Wiktionary**, **vntk/dictionary**, **WikDict**, **open-dict-data/ipa-dict** (`CC BY-SA 3.0 / 4.0`)
  - **Hồ Ngọc Đức's Vietnamese Dictionary Project** (upstream Vietnamese lexical data)
  - **OVDP (Open Vietnamese Dictionary Project)** (`GPLv2`) — cited in `ATTRIBUTION.md` as a validation/spell-check reference used to fix 15,000+ English headwords before merging into the `CC BY-SA 4.0` MinhQND base.
- **Redistribution Assessment for LookEng Offline PWA:**
  - **Permitted with conditions:** Redistribution inside an offline educational PWA is allowed under `CC BY-SA 4.0` **provided LookEng**:
    1. Includes `LICENSE` and `ATTRIBUTION.md` (crediting Skypedia, MinhQND, Wiktionary, vntk/dictionary, Hồ Ngọc Đức, WikDict/open-dict-data, and OVDP) and links to `CC BY-SA 4.0`;
    2. Distributes the extracted/derived dictionary dataset under **`CC BY-SA 4.0`** (ShareAlike);
    3. Keeps this dataset isolated from non-ShareAlike or proprietary sources until license compatibility is resolved;
    4. Notes the upstream **OVDP (`GPLv2`)** reference mention in `ATTRIBUTION.md` for final legal review if LookEng ever distributes non-copyleft closed binaries.

## 3. Empirical Data Quality Findings (Full Dataset Audit)
All **106,555** `words`, **160,139** `definitions`, **177,683** `word_definitions` links, **110,506** `pronunciations`, and **2,950** `physics_en_vi.jsonl` records were inspected directly:

1. **Headwords (`words`):**
   - `lang_code` is uniformly `'en'` (`106,555` rows). `0` empty headwords.
   - **91 case-duplicate headword groups** exist (`april` / `April`, `bring up` / `bring Up` / `Bring up`, `brainstorm` / `Brainstorm`, etc.).
   - Includes **10,295+ multiword expressions** (phrasal verbs, idioms, collocations) and valid hyphenated/alphanumeric terms (`64-bit`, `9-to-5`, `1st`).
2. **Parts of Speech (`definitions.pos` & `sub_pos`):**
   - `sub_pos` is `NULL` across all `160,139` definitions.
   - `pos` mixes legacy OVDP/MinhQND codes (`N`, `V`, `A`, `D`, `E`, `O`, `C`, `P`, `M`, `S`, `X`, `Z`) with modern English labels (`noun`, `verb`, `adjective`/`adj`, `adverb`/`adv`, `idiom`, `phrase`, `abbrev`, `prefix`, `pron`, `name`, `n`, `NULL`).
   - Minor upstream POS misclassifications remain in source data (e.g., `am` = `"buổi sáng; trước buổi trưa"` tagged `verb`; `carefully` tagged `adj`; single-word `pos='S'` entries like `bat` = `"Không chợp mắt được lúc nào"` missing the parent idiom `"not bat an eye"`).
3. **Vietnamese Meanings (`definitions.definition`):**
   - **Cross-reference-only entries (`6,033` senses):** e.g. `"Xem baste"`, `"(như) abyss."` without direct Vietnamese translation.
   - **Self-echo entries (`141` senses):** English headword echoed as its own meaning (e.g., `wiktionary -> Wiktionary.`, `curium -> Curium.`).
   - **Malformed / markup / template leaks (`97` senses):**
     - Wiktionary template/Lua error strings (`10` senses: `{{#switch:|vi|mul=Mục từ này cần một định nghĩa...`, `|lang=`).
     - Raw `%%` markup tokens (`4` senses: `%%ergotize%%ergotize.`, `%%glom%%glom.`, `%%karyfolysis%%karyfolysis.`).
     - HTML tags (`1` sense: `<thẻ thuộctính="Giá trị">`).
     - Punctuation-only / broken fragments (`42`+ senses: `"."`, `") on the jar"`, `"In."`, `"on a jar"`).
     - Stray leading `, ` (`1,145` senses) and `# ` (`2` senses) artifacts — mechanically stripped during normalization where the underlying Vietnamese meaning was intact.
   - **English-only untranslated leaks (`18` senses):** e.g. `differently -> "In a different way."`, `happily -> "By a good chance."`, `hardly -> "Not much, very little."`, `primarily -> "Primarily means mostly."`.
4. **Pronunciations (`pronunciations`):**
   - **10 anomalous Vietnamese dialect IPA rows** tagged `'Hà-Nội'`, `'Huế'`, `'Saigon'`, `'Vinh'`, `'Hà-Tĩnh'` on English words (`proton`, `hen`), plus `'obsolete'`/`'nonstandard'`/`'dialectal'` tags.
   - **1 invalid IPA string:** `shilly-shallyer` has `"/"` (sanitized to `ipa: null`).
   - Note per `ATTRIBUTION.md`: missing English IPAs upstream were backfilled via a G2P neural-fallback pipeline.
5. **Example Sentences (`word_definitions.example`) & Missing Fields:**
   - **100% of `word_definitions` rows have `example`** (`0` missing), **but upstream examples include automated/template-generated sentences** (`ATTRIBUTION.md` notes `18,636` upgraded fragments; direct pattern scan shows `1,299+` templated frames like `"They kick the bucket the data carefully."`, `"He learned to kick the bucket the tool."`, `"People say tbt in old texts."`).
   - `dictionary_en_vi.db` contains **no CEFR `level`**, **no `exampleVi`**, and **no `definitionEn`** (except **2,927 matched senses** enriched from `data/physics/physics_en_vi.jsonl` in the same repository). All unavailable fields remain strictly `null`.
6. **Duplicates:**
   - `37` duplicate senses were removed after merging case-duplicate headwords and normalizing `(normalizedHeadword, partOfSpeech, meaningVi.toLowerCase())`.

## 4. Extraction & Normalization Summary
- **Raw senses inspected:** `177,683` (`106,555` raw words, `160,139` raw definitions)
- **Valid normalized senses extracted:** **`171,357`** across **`100,704`** unique normalized headwords
- **Rejected or deduplicated senses:** **`6,326`**
  - `cross_reference_only`: `6,033`
  - `self_echo_no_translation`: `141`
  - `malformed_or_markup`: `97`
  - `missing_vi_translation`: `18`
  - `duplicate_senses_removed`: `37`
- **Field Coverage in Extracted Output (`entries.jsonl`):**
  - With valid English IPA: `171,356` (`99.9994%`; `1` entry `shilly-shallyer` set to `null`)
  - With `exampleEn`: `171,357` (`100%`)
  - With `definitionEn` (from `physics_en_vi.jsonl` only): `2,927` (`1.71%`)
  - Multiword phrases & idioms: `11,412` senses
  - `level` & `exampleVi`: `null` (not present in source; never fabricated)

## 5. Output Files Created (`data-sources/skypediacode-en-vi/`)
- `entries.jsonl` (`70,935,007` bytes, SHA-256 `2e55e57c8879465b2d0fa367e451a618a4be10a8aad91c354a5b215e2914852e`) — normalized UTF-8 JSONL dataset (one sense per line)
- `manifest.json` — machine-readable extraction manifest, counts, coverage, and checksum
- `sample-entries.json` — 26 representative normalized entries across POS, idioms, physics, variants, and numerals
- `LICENSE` — verbatim `CC BY-SA 4.0` license file
- `ATTRIBUTION.md` — verbatim upstream attribution file
- `AUDIT_REPORT.md` — this audit & known-limitations report
- Supporting extraction & verification scripts (kept out of app runtime):
  - `scripts/dictionary-extract/normalizeSkypedia.ts` & `normalizeSkypedia.test.ts`
  - `scripts/dictionary-extract/extract_skypedia.py`

## 6. Integration Readiness & Known Limitations
- **Is the dataset ready for later integration into LookEng?**
  **Yes — as a dedicated offline English–Vietnamese source dataset**, with two architectural considerations before runtime integration:
  1. **Delivery Size:** At ~70.9 MB uncompressed JSONL (~100.7k headwords), it must **not** be placed directly into Vite's Workbox precache (which currently caps files at 8 MiB). For offline PWA runtime lookup, shard `entries.jsonl` by 2-letter prefix (`a..z` JSON/gzip chunks) or lazy-load into IndexedDB (`TraTuDB`) on user opt-in, or serve via indexed SQLite/range lookup.
  2. **Known Quality Limitations to Surface/Handle Later:**
     - Some upstream `exampleEn` strings are synthetic/templated (e.g., idioms like `kick the bucket`). Consider prioritizing `exampleEn` from LookEng's curated/online sources when available or marking generated examples during UI integration.
     - Upstream G2P-generated IPAs and minor legacy POS misclassifications (`am`, `carefully`, single-word `S` fragments) reflect the upstream MinhQND/Skypedia dump and were preserved faithfully rather than rewritten.
     - `CC BY-SA 4.0` attribution and ShareAlike notice must be shown in LookEng's About/Sources screen if bundled into the PWA.
