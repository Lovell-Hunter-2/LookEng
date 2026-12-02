# License & Provenance Compliance Matrix — LookEng Phase 3

> **Scope & Disclaimer:** This document is a **technical license and provenance assessment** derived strictly from inspecting each repository's `LICENSE`, `ATTRIBUTION.md`, `manifest.json`, and `AUDIT_REPORT.md` files. It is **not legal advice**. Any item marked **UNRESOLVED** requires explicit maintainer decision or qualified legal counsel review before bundling or redistributing LookEng with that source.

---

## 1. Source-by-Source License & Provenance Matrix

| Dimension | 1. `skypediacode-en-vi` | 2. `thichhoc-dict` | 3. `koreader-en-vi` |
|---|---|---|---|
| **Repository & Commit** | `skypediacode/english-vietnamese-dictionary` (`1b702312fa422f0bf85a805c0e0cbc7dc2122237`) | `thichhoc-org/thichhoc-dict` (`4d6e92e8bcf8e3e762410c2b0a9f98fea8e62e5b`, tag `v0.9.0`) | `DanielGregorini/koreader-dicts` (`9548d7e8e49414592e408b8575e3226f81d7cf77`, built locally; **not** an official release) |
| **Code / Script License** | Not separately stated (`LICENSE` covers database & repo under `CC BY-SA 4.0`) | **`MIT`** (applies only to repository pipeline/scripts; explicitly excludes data) | **`MIT`** (repository toolchain `kdicts`; data bundle is `CC BY-SA 4.0`) |
| **Declared Data License** | **`CC BY-SA 4.0`** (`Creative Commons Attribution-ShareAlike 4.0 International`) | **`CC BY-SA 4.0`** (`dict-en-vi/LICENSE-DATA`) | **`CC BY-SA 4.0`** (`en-vi/LICENSE` & `.ifo description`) |
| **Upstream Data Sources & Licenses** | - **MinhQND Dictionary** (`CC BY-SA 4.0`)<br>- **Wiktionary** (`CC BY-SA 3.0 / 4.0`)<br>- **vntk/dictionary** (`CC BY-SA`)<br>- **Hồ Ngọc Đức Vietnamese Dictionary Project** (open-source Vietnamese lexical data; exact license version not specified in `ATTRIBUTION.md`)<br>- **WikDict & `open-dict-data/ipa-dict`** (`CC BY-SA`)<br>- **QuickVocab Phase 5 Physics** (`data/physics`, Skypedia)<br>- **OVDP** (`GPLv2`, cited as reference for correcting 15,000+ headwords) | - **Princeton WordNet 3.1** (WordNet License — BSD-style attribution required)<br>- **CMUdict** (`BSD 2-Clause`, CMU attribution required)<br>- **Wiktionary EN via `kaikki.org`** (`CC BY-SA`)<br>- **`wordfreq`** (`MIT` code / open frequency tables)<br>- **`LemmInflect`** (`MIT`)<br>- **Hunspell `en_US`** (`LGPL/MPL/BSD` — validation only, **not** redistributed)<br>- **Automated LLM synthesis** (`145,137` entries, unreviewed beta) | - **Princeton WordNet 3.0** (`WordNet-3.0` license — `.exc` irregular inflection tables)<br>- **English Wiktionary via `kaikki.org` (`wiktextract`)** (`CC BY-SA 4.0`)<br>- **OpenSubtitles 2018 top-50k** (`freq-en` selection cutoff list, not redistributed inside `.dict.dz`) |
| **Mandatory Attribution Requirements** | 1. Credit Skypedia, MinhQND, Wiktionary, vntk/dictionary, Hồ Ngọc Đức, WikDict/open-dict-data, and OVDP.<br>2. Link to `CC BY-SA 4.0` and indicate changes.<br>3. Include `ATTRIBUTION.md` with redistributions. | 1. Display end-user visible notice (About/Credits screen) naming `thichhoc.com (thichhoc-dict)`, `CC BY-SA 4.0`, `WordNet 3.1 (Princeton)`, `CMUdict (CMU)`, `Wiktionary`, plus `[Modified.]` status.<br>2. **Preserve `en:thichhoc:meta` (`"thichhoc"`) credit entry inside the dictionary itself.**<br>3. Retain independent Princeton WordNet 3.1 (`Copyright 2011 The Trustees of Princeton University. All rights reserved.`) and CMUdict BSD 2-clause notices. | 1. Credit `DanielGregorini/koreader-dicts` (`CC BY-SA 4.0`), `pwn30` (Princeton University WordNet 3.0), and `wikt-en-vi` (English Wiktionary via `kaikki.org`).<br>2. Include `LICENSE` & `ATTRIBUTION` and indicate modifications. |
| **ShareAlike Obligations** | Derivative/adapted dictionary data **must** be licensed under `CC BY-SA 4.0` (or compatible). | Derivative/adapted dictionary data **must** be licensed under `CC BY-SA 4.0`. `LICENSE-DATA` explicitly notes ShareAlike applies to *data derivatives*, not to separate software code that merely reads/packages the data. | Derivative/adapted dictionary data **must** be licensed under `CC BY-SA 4.0`. |
| **Known Provenance / Legal Risks** | **HIGH (UNRESOLVED):**<br>1. `OVDP (GPLv2)` used to correct 15,000+ headwords and *"merged into the CC BY-SA 4.0 licensed MinhQND base"* (`ATTRIBUTION.md` L49).<br>2. Hồ Ngọc Đức upstream license is cited generically as *"Open-source Vietnamese lexical data"* without an explicit SPDX license identifier.<br>3. Synthetic `g2p_en` IPA and generated examples lack row-level provenance tags. | **LOW–MEDIUM:**<br>1. Removing `en:thichhoc:meta` or omitting UI About/Credits violates `CC BY-SA 4.0 §3.a`.<br>2. `93.6%` LLM-synthesized Vietnamese translations are explicitly flagged as unreviewed beta (`31,642` `low` confidence).<br>3. Upstream `LICENSE-DATA` explicitly prohibits commercial/MDX scraping and confirms clean-room open-source lineage. | **LOW (PROCESS NOTE):**<br>1. Official release asset (`releases/latest/download/en-vi.zip`) returned HTTP 404; bundle was built locally from commit `9548d7e8e49414592e408b8575e3226f81d7cf77` (not an official release).<br>2. Clean lineage (`WordNet 3.0` + `kaikki.org` Wiktionary EN). |
| **Eligibility to Combine in Phase 4** | **HOLD / CONDITIONAL (UNRESOLVED)** — Do not merge blindly until `OVDP (GPLv2)` & `Hồ Ngọc Đức` license compatibility with `CC BY-SA 4.0` is resolved. | **ELIGIBLE** — Compatible under `CC BY-SA 4.0` with `koreader-en-vi`, provided `en:thichhoc:meta` and About/Credits attributions are preserved. | **ELIGIBLE** — Compatible under `CC BY-SA 4.0` with `thichhoc-dict`, provided WordNet 3.0 & Wiktionary attributions are preserved. |

---

## 2. Detailed Assessment of Unresolved Legal & Provenance Items

### 2.1 `skypediacode-en-vi` — `OVDP (GPLv2)` vs. `CC BY-SA 4.0` Compatibility (**UNRESOLVED**)

- **Evidence in `data-sources/skypediacode-en-vi/ATTRIBUTION.md` (lines 45–50) and `LICENSE` (line 12):**
  > *"Used as reference to validate and correct 15,000+ corrupted English headwords in MinhQND Dictionary (plural-to-singular normalization, spelling corrections, etc.). The corrected vocabulary was merged into the CC BY-SA 4.0 licensed MinhQND base."*
- **Why this is unresolved:**
  - `GPLv2` and `CC BY-SA 4.0` are **copyleft-incompatible** for combined copyrightable works (`CC BY-SA 4.0` has a one-way compatibility list that includes `GPLv3` as an adaptable license target under specific conditions, **not** `GPLv2`; conversely `GPLv2` does not permit relicensing derived data under `CC BY-SA 4.0`).
  - Whether `skypediacode`'s use triggers `GPLv2` copyleft depends on facts not verifiable from the SQLite binary alone: if OVDP was used solely as a spelling oracle (factual orthography/lemmatization check with no copyrightable definitions or compilation expression copied), copyleft may not attach; if OVDP lexical entries/definitions/word-list compilation structure were copied into `dictionary_en_vi.db`, the resulting database carries an unresolved `GPLv2` vs. `CC BY-SA 4.0` conflict.
- **Additionally unresolved in `skypediacode-en-vi`:**
  - **Hồ Ngọc Đức Vietnamese Dictionary Project** (inherited via MinhQND) is credited without a specific SPDX license (`GPL`, `FDL`, or `CC BY-SA`) in `skypediacode-en-vi/ATTRIBUTION.md` or `LICENSE`. (Historically, Hồ Ngọc Đức's Vietnamese wordlists/Free Vietnamese Dictionary Project were published under GPL/FDL-era terms — upstream verification in `minhqnd/dictionary` is needed.)

### 2.2 Pairwise Compatibility Summary

| Combination | Status | Notes |
|---|---|---|
| **`thichhoc-dict` + `koreader-en-vi`** | **COMPATIBLE** (with attribution controls) | Both are `CC BY-SA 4.0` derived from Princeton WordNet (`3.1` + `3.0` permissive BSD-style licenses) and Wiktionary EN via `kaikki.org` (`CC BY-SA 4.0`). Merging requires distributing the merged dataset under `CC BY-SA 4.0`, marking it as modified, preserving `en:thichhoc:meta`, and displaying WordNet 3.1/3.0, CMUdict, Wiktionary, `thichhoc-dict`, and `koreader-dicts` notices in LookEng's About/Sources UI. |
| **Adding `skypediacode-en-vi`** | **UNRESOLVED / HOLD** | Blocked on legal/provenance review of `OVDP (GPLv2)` and `Hồ Ngọc Đức` upstream licensing inside `minhqnd/dictionary` / `skypediacode`. Furthermore, if any `GPLv2` copyleft obligation applied to the merged data pack, shipping a static `GPLv2`-tainted bundle inside a closed or non-GPL app store binary could introduce additional distribution constraints. |

### 2.3 Application Code vs. Dictionary Data Boundary

- Both `thichhoc-dict` (`LICENSE-DATA`) and Creative Commons guidance distinguish **software source code** from **compiled dictionary data assets**.
- Keeping the merged offline dictionary pack as **separately packaged, uncompiled data shards** (with accompanying `LICENSE` and `ATTRIBUTION.md` / `ATTRIBUTION.json` in the distribution and visible attribution in `src/pages/AboutPage.tsx` plus the `thichhoc` dictionary entry) cleanly isolates `CC BY-SA 4.0` ShareAlike obligations to the dictionary dataset rather than LookEng's TypeScript application source.

---

## 3. Mandatory Attribution Checklist Before Any Runtime Integration

1. **In-App UI (`src/pages/AboutPage.tsx` & Dictionary Info Drawer):** Display clickable/readable credits for every included source (`thichhoc-dict`, `DanielGregorini/koreader-dicts`, `Princeton WordNet 3.1 / 3.0`, `CMUdict`, `English Wiktionary via kaikki.org`, and if later cleared, `skypediacode` / `MinhQND` / upstream credits), explicitly stating `CC BY-SA 4.0` and `[Đã chỉnh sửa / Modified for LookEng]`.
2. **In-Dictionary Credit Entry (`en:thichhoc:meta`):** Retain the `"thichhoc"` record (and its variants `"thichhoc-dict"`, `"thichhoc.com"`) in the merged index whenever `thichhoc-dict` is included.
3. **Distribution Bundle Files:** Ship `LICENSE` (`CC BY-SA 4.0`) and consolidated `ATTRIBUTION.md` alongside any downloadable or bundled offline dictionary pack.
4. **Release Provenance Accuracy:** Document `koreader-en-vi` accurately as *"built from `DanielGregorini/koreader-dicts` commit `9548d7e8e49414592e408b8575e3226f81d7cf77`"* — **never** label it an official published GitHub Release asset unless upstream publishes an `en-vi.zip` release.
