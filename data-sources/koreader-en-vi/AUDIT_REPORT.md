# Audit & Extraction Report — `DanielGregorini/koreader-dicts` (`en-vi`)

## 1. Repository & Official Release Status
- **Repository:** `https://github.com/DanielGregorini/koreader-dicts`
- **Commit Inspected:** `9548d7e8e49414592e408b8575e3226f81d7cf77` (`main`)
- **Reference Website:** `https://danielgregorini.github.io/koreader-dicts/en/en-vi/`
- **Official Release Asset Verification:**
  - The repository README and website link to `https://github.com/DanielGregorini/koreader-dicts/releases/latest/download/en-vi.zip`.
  - Direct verification showed the latest published GitHub Release (`v1.3.0`, published `2026-11-04`, 74 assets) predates commit `ca4749e906` (`2026-11-30`: *"add: Swedish, Galician and English-Vietnamese dictionaries"*), so `https://github.com/DanielGregorini/koreader-dicts/releases/latest/download/en-vi.zip` currently returns **HTTP 404** and `en-vi` is absent from GitHub Actions artifacts (`.github/workflows/build-dictionaries.yml` skips pairs reading `kaikki/enwiktionary-english.jsonl.gz`).
  - Therefore, `en-vi.zip` (`1,676,977` bytes, SHA-256 `d0556abb3e9b8f90acb948f7c5e57bafeb76ede09d4dc110124d301e5e08ea73`) was reproducibly built directly using the repository's own `kdicts` toolchain (`kdicts fetch --pair en-vi && kdicts build en-vi --verify-sample 5000`) at commit `9548d7e8e49414592e408b8575e3226f81d7cf77` against:
    - `pwn30`: `WordNet-3.0.tar.gz` (SHA-256 `640db279c949a88f61f851dd54ebbb22d003f8b90b85267042ef85a3781d3a52`)
    - `wikt-en-vi`: `kaikki.org-dictionary-English.jsonl.gz` (`Last-Modified: Fri, 30 Oct 2026 23:09:26 GMT`, `534,186,395` bytes)
    - `freq-en`: OpenSubtitles 2018 English top 50k (`en_50k.txt`)

## 2. StarDict Archive Inspected (`en-vi.zip`)
- `en-vi/en-vi.ifo` (`497` bytes) — StarDict v2.4.2 metadata (`wordcount=16800`, `synwordcount=59210`, `idxfilesize=307502`, `sametypesequence=h`)
- `en-vi/en-vi.idx` (`307,502` bytes) — binary index (`word\0` + `uint32be offset` + `uint32be size`)
- `en-vi/en-vi.dict.dz` (`1.2 MiB`) — RFC 1952 dictzip random-access compressed HTML definitions (`FEXTRA RA` chunks)
- `en-vi/en-vi.syn` (`803 KiB`) — binary inflection/synonym index (`form\0` + `uint32be idxIndex`)
- `en-vi/LICENSE` (`406` bytes)
- `en-vi/ATTRIBUTION` (`309` bytes)
- `en-vi/README.txt` (`600` bytes)

## 3. License & Attribution Requirements
- **Toolchain Code License:** `MIT` (repository root `LICENSE`)
- **Dictionary Data Bundle License:** **Creative Commons Attribution-ShareAlike 4.0 International (`CC BY-SA 4.0`)** (`en-vi/LICENSE`, `en-vi/ATTRIBUTION`, `en-vi.ifo` `description`)
- **Upstream Source Credits Preserved in `ATTRIBUTION.md`:**
  - `pwn30`: **Princeton University WordNet 3.0** (`WordNet-3.0` license — used for English inflection exception tables `noun.exc`, `verb.exc`, `adj.exc`, `adv.exc`)
  - `wikt-en-vi`: **English Wiktionary via `kaikki.org` (`wiktextract`)** (`CC BY-SA 4.0`)
- **PWA Integration Obligations:**
  - Retain `LICENSE` and `ATTRIBUTION.md` and credit Princeton WordNet 3.0 and English Wiktionary (`kaikki.org`) under `CC BY-SA 4.0` in LookEng's About/Sources screen if integrated later.
  - Distribute any adapted/merged dictionary dataset under `CC BY-SA 4.0` (compatible with both `skypediacode-en-vi` and `thichhoc-dict`).

## 4. Extraction, Binary Parsing & Validation Results
All binary StarDict files inside `en-vi.zip` were parsed independently in `scripts/dictionary-extract/extract_koreader.py`:

- **`.idx` entries parsed & verified against `.ifo wordcount` and `idxfilesize`:** **`16,800`** (`0` decode errors, `0` truncated records)
- **`.idx` entries yielding valid Vietnamese senses:** **`16,800`** (**100%**)
- **Unique normalized headwords extracted:** **`16,725`** (`4,773` multiword headwords; `75` case-distinct headword pairs like `polish` / `Polish` share a lowercase `normalizedHeadword`)
- **Total normalized senses extracted (`entries.jsonl`):** **`19,538`** (matches 100% of rendered HTML senses in `.dict.dz`; `kdicts`'s `metrics.json` reports `19,550` pre-render senses because `render.py` deduplicates/caps >6 senses per POS during StarDict HTML rendering)
- **`.syn` inflection parsing & validation:**
  - **Raw `.syn` records parsed (`synwordcount`):** **`59,210`**
  - **Dangling `.syn` indices (`>= wordcount`):** **`0`**
  - **`.syn` forms pointing to rejected entries:** **`0`**
  - **Variant mappings preserved on normalized entries:** **`57,902`** across **`15,787`** entries (**`55,652`** unique lowercase inflected forms)
  - Reconciliation of the `1,308` filtered `.syn` records: `569` are case-only duplicates of the headword itself (e.g., `a` ← `A`), and `739` are intra-entry case duplicates (e.g., `A-bomb` ← `a-bombs` + `A-Bombs`).
- **Rejected records:** **`0`** (`0` empty headwords/bodies, `0` malformed HTML/control chars, `0` missing Vietnamese meanings)
- **Duplicates removed:** **`0`**
- **Invalid IPA sanitized to `null`:** **`8`** headwords (`Barack`, `bromine`, `fluorine`, `iodine`, `kleptomania`, `right now`, `tricolour`, `Ufa`) carried unclosed `/...` Wiktionary IPA strings and were set to `ipa: null`.

## 5. Field Coverage & Part-of-Speech Breakdown
- **Entries with valid IPA:** **`11,627`** (`11,627 + 8 dropped = 11,635`, matching `metrics.json` `entries_with_pronunciation = 11,635`)
- **Senses with valid IPA:** **`14,243`** (`72.9%`)
- **Senses with English definition (`definitionEn`):** **`19,492`** (`99.76%`)
- **Senses with `exampleEn` / `exampleVi`:** **`0`** (`null` on all records; not present in `en-vi`)
- **Normalized `partOfSpeech` distribution (`19,538` senses):**
  - `noun`: `12,267` · `proper_noun`: `2,382` · `verb`: `2,189` · `adjective`: `1,605` · `phrase`: `324` · `adverb`: `291` · `interjection`: `143` · `preposition`: `92` · `numeral`: `60` · `prefix`: `44` · `conjunction`: `40` · `pronoun`: `40` · `determiner`: `31` · `suffix`: `24` · `particle`: `5` · `null`: `1` (`gold` alchemy sense without POS header)

## 6. Data Quality Findings & Known Limitations
1. **Smaller headword scope (16,725 unique headwords):** Built solely from English Wiktionary's Vietnamese translation tables (`wikt-en-vi`), so words lacking a Vietnamese translation row in English Wiktionary (e.g., `wield`) are absent.
2. **Over-generated / archaic `.syn` inflections:** `KaikkiSource.inflections()` pulls `alt_of`/`form_of` historical/dialectal spellings (e.g., `dog` includes `'dog`, `dawg`, `doge`, `doggest`) and `kdicts/merge/inflect.py` emits unattested regular-rule candidates alongside real inflections (e.g., `stop` includes `stoped` and `stoping` beside `stopped` and `stopping`; `run` includes `runed` and `runned` beside `ran`). Ideal as a tolerant e-reader lookup index, but should not be displayed verbatim as canonical grammar forms.
3. **Self-echo proper nouns / symbols (`438` senses):** Terms like `Abdullah`, `Abkhazia`, `Alberta`, `al-Qaeda`, `&`, `a` echo the headword as `meaningVi` alongside rich English definitions in `definitionEn` (`"A province in western Canada..."`) and were preserved faithfully.
4. **Unclosed Wiktionary IPA (`8` entries):** Dropped to `ipa: null` rather than shipping malformed `/...` strings.
5. **Zero example sentences:** Neither `exampleEn` nor `exampleVi` is included in `koreader-dicts` `en-vi`.

## 7. Output Files (`data-sources/koreader-en-vi/`)
- `entries.jsonl` — Normalized UTF-8 JSONL (`19,538` sense records)
- `manifest.json` — Extraction manifest, StarDict `.ifo` metadata, reconciliation counts, coverage, and checksums
- `sample-entries.json` — Representative sample entries (`dog`, `stop`, `run`, `goose`, `example`, `book`, `go`, `water`)
- `LICENSE` — Verbatim `CC BY-SA 4.0` license file from the StarDict bundle
- `ATTRIBUTION.md` — Verbatim upstream attribution (`pwn30` + `wikt-en-vi`) with LookEng extraction notice
- `AUDIT_REPORT.md` — This report
- Supporting script & unit tests (`scripts/dictionary-extract/`):
  - `extract_koreader.py`
  - `normalizeKoreader.ts` & `normalizeKoreader.test.ts`

## 8. Comparison & Merge Readiness
**Ready — yes.** `koreader-en-vi` is license-compatible (`CC BY-SA 4.0`), cleanly structured, and high-precision for core vocabulary (`93.0%` top-1k and `71.46%` top-10k English coverage via inflections, `99.76%` `definitionEn`, `72.9%` IPA, and zero unreviewed LLM translations). During later comparison/merging with `skypediacode-en-vi` and `thichhoc-dict`, treat `koreader-en-vi` as a high-trust human Wiktionary signal for Vietnamese meanings and IPA, while preferring `thichhoc-dict`'s `LemmInflect` forms for clean UI inflection display.
