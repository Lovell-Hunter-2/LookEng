# Offline Dictionary Runtime Architecture Proposal — LookEng Phase 3

> **Scope:** Architectural blueprint for integrating a merged `CC BY-SA 4.0` offline dictionary (`151.3k–201.5k` headwords) into LookEng without breaking PWA build limits, boot latency, or existing online API / IndexedDB behavior. **No runtime code was modified in Phase 3.**

---

## 1. Current LookEng Runtime Constraints (Verified from Codebase)

1. **Workbox Precache Limit (`vite.config.ts`):**
   - `VitePWA` currently sets `globPatterns: ['**/*.{js,css,html,ico,png,svg,json,woff,woff2}']` and `maximumFileSizeToCacheInBytes: 8 * 1024 * 1024` (`8 MiB`), with `includeAssets` currently precaching `data/wordlist.json`.
   - **Implication:** Raw JSONL datasets (`70.9 MB` `skypediacode`, `69.5 MB` `thichhoc`, `8.6 MB` `koreader`) **cannot** be placed in `public/**/*.json` if `globPatterns` matches `*.json` — doing so would bloat initial PWA install precache by tens of megabytes or exceed the `8 MiB` per-file cap.
2. **Existing IndexedDB (`src/services/db.ts`):**
   - `TraTuDatabase` (`TraTuDB`, currently schema `v5`) stores `lookups: '&key, word, lang, cachedAt'` (`EnLookupResponse | ViLookupResponse`) and `definitionTranslations: '&key, targetLang, cachedAt'` alongside user study data (`vocabEntries`, `cards`, `learningActivities`, `favorites`, `history`).
   - `exportAllDataJson()` / `importAllDataJson()` export/import all tables in `TraTuDB`.
   - **Implication:** User backup JSONs must **never** include hundreds of thousands of static dictionary entries! Offline dictionary packs must either live in a separate IndexedDB (`LookEngOfflineDictDB`) or be explicitly excluded from `exportAllDataJson()`.
3. **Current Lookup Pipeline (`src/services/smartDictionary.ts`):**
   - `lookupSmartTerm(rawTerm, mode, options)` follows:
     1. Instant local curated dataset (`PHRASES_LIBRARY`, `EN_IDIOMS`, `PHRASAL_VERBS`)
     2. `db.lookups` IndexedDB cache (plus offline `en:term` -> `vi:term` fallback)
     3. Offline short-circuit (`!isOnline` -> `{ ok: false, reason: 'offline' }`)
     4. Online `Free Dictionary API` / `/api/*` lookup + `/api/translate` definition translation (cached via `NetworkFirst` in Workbox for `/api/(en|vi)/.*`).

---

## 2. Recommended Target Architecture: Hybrid Online-First + Prefix-Sharded Offline Pack

### 2.1 Lookup Priority Order (`lookupSmartTerm` Evolution)
1. **Tier 0 — Curated LookEng Expressions (In-Memory Bundle, Instant):** Existing `PHRASES_LIBRARY`, `EN_IDIOMS`, `PHRASAL_VERBS`, `IRREGULAR_VERBS`.
2. **Tier 1 — User Cache (`TraTuDB.lookups`):** Previously viewed words & rich API/AI results.
3. **Tier 2 — Online APIs (when `isOnline === true`):** Existing `Free Dictionary API` + `/api/*` endpoints (gives live audio MP3s, fresh examples, full Wiktionary/Tra Câu results), supplemented immediately by local offline dictionary data if the online API misses (`404`) or times out (`NetworkFirst` 3s timeout).
4. **Tier 3 — Local Offline Dictionary Index (when offline, API misses, or instant preview):**
   - Step A: Exact `normalizedHeadword` lookup in active offline shard / IndexedDB store.
   - Step B: If no direct headword hit, resolve via `canonical-inflections` (`normalizedForm` -> `targetHeadwords[]`, e.g., `ran` -> `run`, `geese` -> `goose`, `stopped` -> `stop`) and return the lemma entry with a *"Dạng biến thể của **run**"* banner.
   - Step C: Offline sentence word-by-word fallback (`translateWordByWordFallback` in `smartDictionary.ts`) can also query the loaded offline shard/IndexedDB store instead of only the small `CORE_EN_VI_GLOSSARY`.

### 2.2 Storage & Packaging Strategy: Prefix-Sharded Gzipped NDJSON/JSON

Do **not** ship a single monolithic JSON file and do **not** put dictionary shards into Workbox's eager `globPatterns` precache.

- **Recommended Shard Layout (outside Workbox `globPatterns`):**
  - Place generated artifacts under `public/dict-pack/` (and exclude `dict-pack/**` in `vite.config.ts` `workbox.globIgnores: ['**/dict-pack/**']`), or serve from a versioned static CDN path:
    - `dict-manifest.json` (~2 KB): pack version (`sha256`, `entryCount`, `inflectionCount`, `shardList` with byte sizes & hashes, `attribution` metadata).
    - **Prefix shards** partitioned by 2-character normalized prefix (`[a-z0-9_]{2}` — ~`676` max buckets, or ~`64–128` balanced hash/prefix buckets of ~`150–350 KB` gzipped each; e.g. `entries/ab.json.gz`, `inflections/ab.json.gz`).
    - Total estimated compressed size for the clean `thichhoc + koreader` (`151.3k` headwords) pack: **~12–18 MiB gzipped** across balanced shards (or **~20–26 MiB** if `skypediacode` is cleared later).

### 2.3 Progressive Caching + Opt-In Full Offline Pack Download

1. **Zero-Install Lazy Mode (Default):**
   - Looking up any word triggers fetching only its 2-letter shard (`~150–300 KB` compressed, ~`20–50 ms` on 4G), parsing via native `DecompressionStream('gzip')` (or pre-parsed JSON), caching the shard in CacheStorage / `LookEngOfflineDictDB`, and keeping an LRU of recently accessed shards in memory.
   - **Boot cost:** `0 KB` added to main JS bundle, `0 KB` added to initial PWA install precache.
2. **Full Offline Pack Toggle (Settings Page):**
   - In `src/pages/SettingsPage.tsx` (and surfaced on `AboutPage.tsx`), offer a **"Tải từ điển Anh–Việt offline (~15 MB)"** control with progress bar, pause/resume, version check (`dict-manifest.json`), and delete-pack button.
   - Downloading fetches all shards listed in `dict-manifest.json` sequentially (concurrency 3–4) and persists them into a dedicated IndexedDB (`LookEngOfflineDictDB` with stores `entries: '&normalizedHeadword'`, `inflections: '&normalizedForm'`, `meta: '&key'`) — completely isolated from `TraTuDB` user backups (`exportAllDataJson`).
   - Persist `en:thichhoc:meta` in the `entries` store and render consolidated attribution in `src/pages/AboutPage.tsx`.

### 2.4 Mapping Merged Schema to Existing LookEng UI Contracts (`src/types/index.ts`)

| Merged Canonical Field | Target LookEng Type (`ViLookupResponse` / `EnLookupResponse`) | Notes |
|---|---|---|
| `senses[].meaningVi` | `ViSense.meaningVi` | Ordered by provenance tier (Tier 1 Wiktionary -> Tier 2 High LLM -> Tier 3 Medium) |
| `senses[].definitionEn` | `ViSense.definitionEn` & `EnSense.definition` | Eliminates need to call `/api/translate` offline for `95%+` of entries because `meaningVi` is already paired |
| `pronunciations[]` (`uk` / `us`) | `EnEntry.pronunciations.uk` / `.us` | Maps UK (`koreader`) + US (`thichhoc` CMUdict); `audio: null` offline (falls back to Web Speech API) |
| `senses[].examples[]` | `ViSense.examples` / `EnSense.examples` | Only `qualityTier: "curated"` examples shown by default; synthetic templates hidden |
| `canonical-inflections` | Lookup pre-resolution + lemma redirect banner | `broad_lookup` redirects silently; `canonical` forms optionally shown as word-form chips |
| `ATTRIBUTION.json` / `sourceRefs` | `ViLookupResponse.sources` / `EnLookupResponse.sources` + `AboutPage.tsx` | Surfaces `CC BY-SA 4.0`, `thichhoc-dict`, `koreader-dicts`, `WordNet 3.1/3.0`, `CMUdict`, `Wiktionary` |

---

## 3. Recommended Phased Rollout

1. **Phase 4A (Merge Pipeline & Legal Gate):**
   - Resolve `skypediacode` `OVDP (GPLv2)` / `Hồ Ngọc Đức` status (or formally exclude `skypediacode` from the `CC BY-SA 4.0` core).
   - Re-extract `thichhoc` `llm_confidence` + `source` provenance and execute deterministic merge of `thichhoc-dict` + `koreader-en-vi` into `canonical-entries.jsonl` + `canonical-inflections.jsonl` with automated unit & regression tests (`abacus`, `acorn`, `ad`, `achilles`, `stop`, `thichhoc`).
2. **Phase 4B (Shard Builder & Browser Verification):**
   - Build prefix-shard generator emitting `public/dict-pack/` + `dict-manifest.json`, excluding `dict-pack/**` from Workbox `globPatterns`.
   - Implement `LookEngOfflineDictDB` adapter + `lookupSmartTerm` Tier-3 fallback + `SettingsPage` offline-pack manager + `AboutPage` mandatory `CC BY-SA 4.0` attributions, verified offline in headless Playwright (`computer-use`).
