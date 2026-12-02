# Attribution & Provenance Notice — LookEng Phase 4A Merge Prototype

> **Staging Notice:** This directory (`data-sources/merge-prototype-4a/`) is a **staging canonical merge prototype only**. It has **not** been integrated into LookEng's runtime or packaged for end-user distribution.
>
> **Unresolved Legal/Provenance Gate:** Entries referencing `skypediacode-en-vi` carry `legalHoldStatus: "unresolved_ovdp_gplv2_and_hnd_hold"` and `SKY-08_UNRESOLVED_PROVENANCE_HOLD`. Do **not** distribute `skypediacode-en-vi` records inside a `CC BY-SA 4.0` bundle unless the unresolved `OVDP (GPLv2)` and `Hồ Ngọc Đức` license questions are cleared by maintainer/legal review.

---

## 1. Combined Source Repositories & Required Attributions

### 1.1 `koreader-en-vi` (`DanielGregorini/koreader-dicts`)
- **Commit:** `9548d7e8e49414592e408b8575e3226f81d7cf77` (**built locally from source; NOT an official published GitHub Release asset** — upstream `en-vi.zip` release asset returned HTTP 404).
- **License:** `CC BY-SA 4.0` (dictionary data; `MIT` for `kdicts` toolchain).
- **Upstream Sources Credited:**
  - **English Wiktionary via `kaikki.org` (`wiktextract`)** (`CC BY-SA 4.0`)
  - **Princeton WordNet 3.0** (`WordNet-3.0` License — `.exc` irregular inflection tables)
  - **OpenSubtitles 2018 top-50k** (selection cutoff list only; not redistributed)

### 1.2 `thichhoc-dict` (`thichhoc-org/thichhoc-dict`)
- **Commit / Tag:** `4d6e92e8bcf8e3e762410c2b0a9f98fea8e62e5b` (`v0.9.0`).
- **License:** `CC BY-SA 4.0` (`dict-en-vi/LICENSE-DATA` for data derivatives; `MIT` for pipeline scripts).
- **Upstream Sources Credited:**
  - **thichhoc.com (`thichhoc-dict`)** — mandatory in-dictionary credit record `en:thichhoc:meta` preserved verbatim at `id: "le4a:meta:thichhoc"` (`originalId: "en:thichhoc:meta"`).
  - **Princeton WordNet 3.1:** *Copyright 2011 The Trustees of Princeton University. All rights reserved.*
  - **CMUdict (Carnegie Mellon Pronouncing Dictionary):** `BSD 2-Clause` License.
  - **English Wiktionary via `kaikki.org`** (`CC BY-SA 4.0`).
  - **`LemmInflect`** (`MIT`), **`wordfreq`** (`MIT` / open frequency tables).
- **Modifications Made in LookEng Phase 4A:** Rejoined raw `source` and `extra.llm_confidence` metadata; corrected `senses_en` vs `gloss_en` positional alignment (`THI-01`); filtered adverb `-er/-est` POS leaks (`THI-03`). **[Modified.]**

### 1.3 `skypediacode-en-vi` (`skypediacode/english-vietnamese-dictionary`) — **UNRESOLVED HOLD**
- **Commit:** `1b702312fa422f0bf85a805c0e0cbc7dc2122237`.
- **Declared License:** `CC BY-SA 4.0` (subject to unresolved upstream provenance questions below).
- **Upstream Sources Credited:**
  - **MinhQND Dictionary** (`CC BY-SA 4.0`)
  - **Wiktionary** (`CC BY-SA 3.0 / 4.0`)
  - **vntk/dictionary** (`CC BY-SA`)
  - **Hồ Ngọc Đức Vietnamese Dictionary Project** *(open-source Vietnamese lexical data; exact SPDX license version not specified in upstream `ATTRIBUTION.md` — **UNRESOLVED**)*
  - **WikDict & `open-dict-data/ipa-dict`** (`CC BY-SA`)
  - **QuickVocab Phase 5 Physics (`data/physics`, Skypedia)**
  - **OVDP (`GPLv2`)** *(cited in upstream `ATTRIBUTION.md` as used to validate and correct 15,000+ headwords and merged into the MinhQND base — compatibility with `CC BY-SA 4.0` is **UNRESOLVED**)*
- **Modifications Made in LookEng Phase 4A:** Annotated DB pronunciation regions (`BrE`/`NAmE`), flagged synthetic template examples (`SKY-01`), cleaned/flagged wiki-domain markup (`SKY-05`), quarantined corrupted OCR/markup fragments (`SKY-03`), tagged every record with `SKY-08_UNRESOLVED_PROVENANCE_HOLD`. **[Modified.]**
