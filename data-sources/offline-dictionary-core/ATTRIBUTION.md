# Attribution & Provenance Notice — LookEng Clean Core Dataset

> **Dataset Status:** Adapted & merged clean-core `CC BY-SA 4.0` dataset (`thichhoc-dict` + `koreader-en-vi` only).
>
> **Exclusion Notice:** `skypediacode/english-vietnamese-dictionary` (`skypediacode-en-vi`) is **excluded** from this dataset. Its upstream `OVDP (GPLv2)` and `Hồ Ngọc Đức` license/provenance questions remain **unresolved** and are not claimed resolved.

---

## 1. Combined Sources & Required Attributions

### 1.1 `thichhoc-dict` (`thichhoc-org/thichhoc-dict`)
- **Commit / Release Tag:** `4d6e92e8bcf8e3e762410c2b0a9f98fea8e62e5b` (`v0.9.0`)
- **Data License:** `CC BY-SA 4.0` (`dict-en-vi/LICENSE-DATA`, preserved verbatim in `LICENSE-THICHHOC.txt`; repository scripts are `MIT`)
- **Mandatory End-User Credit Text (preserved from upstream `ATTRIBUTION.md`):**
  - *Vietnamese:* `Dữ liệu từ điển: Từ điển Anh–Việt thichhoc.com (thichhoc-dict), giấy phép CC BY-SA 4.0. https://github.com/thichhoc-org/thichhoc-dict — Nguồn gốc: WordNet 3.1 (Princeton), CMUdict (CMU), Wiktionary. [Đã chỉnh sửa dữ liệu.]`
  - *English:* `Dictionary data: Từ điển Anh–Việt thichhoc.com (thichhoc-dict), licensed CC BY-SA 4.0. https://github.com/thichhoc-org/thichhoc-dict [Modified.]`
- **Mandatory In-Dictionary Entry Preserved:** `en:thichhoc:meta` (`headword: "thichhoc"`, aliases `["thichhoc-dict", "thichhoc.com"]`) is preserved verbatim as canonical record `id: "le4a:meta:thichhoc"`.
- **Upstream Sources Credited:**
  - **Princeton WordNet 3.1:** `WordNet 3.1 Copyright 2011 The Trustees of Princeton University. All rights reserved.` (`WordNet License`)
  - **CMUdict (`cmusphinx/cmudict`):** `BSD 2-Clause`, Carnegie Mellon University
  - **English Wiktionary via `kaikki.org`:** `CC BY-SA`
  - **`LemmInflect`:** `MIT`
  - **`wordfreq`:** `MIT` / compiled open frequency data

### 1.2 `koreader-en-vi` (`DanielGregorini/koreader-dicts`)
- **Commit:** `9548d7e8e49414592e408b8575e3226f81d7cf77` (`en-vi` pair; **built locally from source commit — NOT an official published GitHub Release asset**, as upstream `releases/latest/download/en-vi.zip` returned HTTP 404).
- **Data License:** `CC BY-SA 4.0` (preserved verbatim in `LICENSE-KOREADER.txt`; `kdicts` toolchain is `MIT`).
- **Upstream Sources Credited:**
  - **Princeton University WordNet 3.0 (`pwn30`):** `WordNet-3.0` License
  - **English Wiktionary via `kaikki.org` (`wiktextract`, `wikt-en-vi`):** `CC BY-SA 4.0`
  - *(OpenSubtitles 2018 top-50k was used upstream as a selection cutoff list only; not redistributed.)*

---

## 2. Modifications Performed in LookEng Clean Core (`[Modified / Đã chỉnh sửa dữ liệu.]`)

This dataset is an **adapted and merged derivative** licensed under **`CC BY-SA 4.0`**:
1. Rebuilt directly from verified `thichhoc-dict` (`182,139` records) and `koreader-en-vi` (`19,538` records), excluding `skypediacode-en-vi` completely.
2. Rejoined `thichhoc-dict` raw `source` and `extra.llm_confidence` (`high`/`medium`/`low`) metadata from commit `4d6e92e8`.
3. Fixed `thichhoc` English definition alignment (`senses_en[idx]` / single-sense `gloss_en[0]` only; unaligned multi-gloss entries moved to `unalignedDefinitionsEn` with `THI-01_UNALIGNED_GLOSS_EN`).
4. Preserved case-distinct headword entries (`Bush`/`bush`, `Cold War`/`cold war`, `AD`/`ad`) and promoted single-entity `proper_noun` matches (`Achilles`).
5. Filtered `2` Braille Unicode variants (`KOR-03`) and `605` non-gradable adverb `-er/-est` comparative leaks (`THI-03`), while splitting inflections into `canonical` and `broad_lookup` tiers.
6. Merged provably equivalent Vietnamese senses and deduplicated phonemic IPA (preserving syllable dots and dialect distinctions) while retaining all original source record IDs and provenance.
