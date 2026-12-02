# Offline Dictionary Packaging & Runtime Storage Proposal — LookEng Phase 4B-0

> **Status:** Staging benchmark & architecture specification for Phase 4B-1 (`not yet runtime-integrated`).  
> **Scope:** `CC BY-SA 4.0` Clean Core (`thichhoc-dict` + `koreader-en-vi` only; `skypediacode-en-vi` excluded).  
> **Runtime Guarantee:** Zero changes were made in Phase 4B-0 to `src/`, `public/`, `vite.config.ts`, `TraTuDB`, or Workbox precache rules.

---

## 1. Clean Core Size & Prefix-Sharding Benchmark (Verified Actuals)

Packaging was executed and round-trip verified across **262 adaptive prefix-sharded `.jsonl.gz` files** (`gzip` level 9, `mtime=0`, zero-gap lexicographic routing over `normalizedHeadword` / `normalizedVariant`) under `data-sources/offline-dictionary-core/packages/`:

| Dataset Group | Records | Shards | Target Max Records / Shard | Uncompressed Size | Gzipped Size | Compression Ratio | Avg Gzip / Shard | Median Gzip / Shard | Largest Shard (Gzip) | Smallest Shard (Gzip) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|---|
| **Canonical Entries** (`canonical-entries.jsonl`) | `160,234` (`151,262` unique headwords) | `133` | `1,600` | `401,562,298 B` (`382.96 MiB`) | `29,699,581 B` (`28.32 MiB`) | `0.0740` (`7.40%`) | `223,305 B` (`218.1 KiB`) | `239,101 B` (`233.5 KiB`) | `e-gen` (`547,674 B`, `3,917` rec) | `e-other` (`21,513 B`, `132` rec) |
| **Canonical Inflections** (`canonical-inflections.jsonl`) | `212,543` (`183,173` unique variants) | `129` | `2,200` | `112,844,249 B` (`107.62 MiB`) | `8,476,209 B` (`8.08 MiB`) | `0.0751` (`7.51%`) | `65,707 B` (`64.2 KiB`) | `68,414 B` (`66.8 KiB`) | `i-gen` (`180,836 B`, `4,014` rec) | `i-ny-nz` (`4,105 B`, `79` rec) |
| **Combined Full Canonical Pack** | `372,777` | `262` | — | `514,406,547 B` (`490.58 MiB`) | `38,175,790 B` (`36.41 MiB`) | `0.0742` | — | — | — | — |
| **Compact Runtime Projection (Entries Only, In-Memory Benchmark)** | `160,234` | `133` | `1,600` | `107,554,347 B` (`102.57 MiB`) | `18,067,892 B` (`17.23 MiB`) | `0.1680` | — | — | — | — |
| **Compact Runtime Combined Pack (Entries Projected + Inflections)** | `372,777` | `262` | — | `220,398,596 B` (`210.19 MiB`) | **`26,544,101 B` (`25.31 MiB`)** | — | — | — | — | — |
| **Shard Routing Index (`packages/shard-manifest.json`)** | `262` shard descriptors | `1` | — | `134,207 B` (`131.06 KiB`) | **`34,342 B` (`33.54 KiB`)** | `0.2559` | — | — | — | — |

### 1.1 Representative Common-Word Lookup Payloads

| Query Term | Entry Shard | Entry Records | Canonical Entry Gzip | Compact Entry Gzip | Inflection Shard | Infl Records | Inflection Gzip | Total First-Hit Download (Compact Entry + Infl) |
|---|---|---:|---:|---:|---|---:|---:|---:|
| `the` | `e-th` | `1,285` | `240,392 B` (`234.8 KiB`) | `149,218 B` (`145.7 KiB`) | `i-th` | `2,057` | `90,889 B` (`88.8 KiB`) | **`240,107 B` (`234.5 KiB`)** |
| `make` | `e-m-man` | `1,599` | `299,260 B` (`292.2 KiB`) | `182,751 B` (`178.5 KiB`) | `i-m-maq` | `2,155` | `88,845 B` (`86.8 KiB`) | **`271,596 B` (`265.2 KiB`)** |
| `study` | `e-stj-sua` | `1,207` | `235,146 B` (`229.6 KiB`) | `139,837 B` (`136.6 KiB`) | `i-sti-sua` | `2,134` | `81,217 B` (`79.3 KiB`) | **`221,054 B` (`215.9 KiB`)** |
| `stop` | `e-stj-sua` | `1,207` | `235,146 B` (`229.6 KiB`) | `139,837 B` (`136.6 KiB`) | `i-sti-sua` | `2,134` | `81,217 B` (`79.3 KiB`) | **`221,054 B` (`215.9 KiB`)** |
| `acorn` | `e-a-ac` | `1,469` | `274,276 B` (`267.8 KiB`) | `167,901 B` (`164.0 KiB`) | `i-a-ac` | `1,905` | `75,764 B` (`74.0 KiB`) | **`243,665 B` (`238.0 KiB`)** |
| `cooperate` | `e-con-cop` | `1,591` | `315,697 B` (`308.3 KiB`) | `184,433 B` (`180.1 KiB`) | `i-con-coo` | `2,035` | `73,739 B` (`72.0 KiB`) | **`258,172 B` (`252.1 KiB`)** |
| `zebra` | `e-z` | `458` | `83,154 B` (`81.2 KiB`) | `52,665 B` (`51.4 KiB`) | `i-z` | `568` | `24,230 B` (`23.7 KiB`) | **`76,895 B` (`75.1 KiB`)** |
| `thichhoc` | `e-th` | `1,285` | `240,392 B` (`234.8 KiB`) | `149,218 B` (`145.7 KiB`) | `i-th` | `2,057` | `90,889 B` (`88.8 KiB`) | **`240,107 B` (`234.5 KiB`)** |

**Key Takeaway:** Projecting canonical entries to the compact runtime schema (`compact_entry_projection` — preserving `id`, `recordType`, `headword`, `normalizedHeadword`, `displayForms`, `partOfSpeech`, `senses[]` with `meaningVi`/`definitionEn`/`englishDefinitions`/`trustTier`/`sourceRefs`, `pronunciations[]`, `freqTier`, and `CC BY-SA 4.0` provenance while dropping redundant audit booleans and verbose long-form keys) cuts raw entry JSONL by **`73.2%`** (`382.96 MiB` -> `102.57 MiB`) and gzip download size by **`39.2%`** (`28.32 MiB` -> `17.23 MiB`). Together with `inflections` (`8.08 MiB` gzip), the **entire clean-core offline pack fits in `~25.31 MiB` compressed**, while lazy single-word cold lookup downloads only **`~75–270 KiB`**.

> **Note on `gen` shard (`e-gen` / `i-gen`):** Even after splitting 2-char prefixes down to 3-char prefixes, `gen` (biological genera such as *genus ...* from WordNet) contains `3,917` entries (`547.7 KiB` gzip full / even smaller compact) and `4,014` inflections (`180.8 KiB` gzip). If Phase 4B-1 uses runtime compact projection, `e-gen` can optionally split at 4-char (`geni`/`genu`/`gene`), or remain at `3,917` records (`< 350 KiB` compact gzip, well within mobile fetch tolerance).

---

## 2. Why Dictionary Shards Must Stay Outside Workbox Precache

In `vite.config.ts`, `VitePWA` configures:
- `globPatterns: ['**/*.{js,css,html,ico,png,svg,json,woff,woff2}']`
- `maximumFileSizeToCacheInBytes: 8 * 1024 * 1024` (`8 MiB`)

Placing `dict-pack/**` or `.json`/`.jsonl.gz` shard bundles under `public/` without excluding them from Workbox precache would cause:
1. **PWA Install Hang / Failure:** Workbox's install-time precache manifest would eagerly queue all `262` shards (`25.3–36.4 MiB`) on first visit before the service worker reaches `activated`.
2. **Broken `autoUpdate` Cycles:** Every dictionary patch release would force all `262` shards to re-precache in the background even for users who only look up words online.

**Phase 4B-1 Rule:** Serve runtime shards under `public/dict-pack/` (compact `.jsonl.gz` format) **and** add `'**/dict-pack/**'` to `workbox.globIgnores` in `vite.config.ts` (never matching `dict-pack` in `globPatterns`), letting our dedicated IndexedDB loader + optional `Cache` storage manage shard fetching explicitly.

---

## 3. Recommended `LookEngOfflineDictDB` IndexedDB Architecture

### 3.1 Separate Database Isolation (`TraTuDB` vs `LookEngOfflineDictDB`)

`src/services/db.ts` defines `TraTuDatabase('TraTuDB')` (Dexie v5), and `exportAllDataJson()` exports all `TraTuDB` tables directly into user backup JSON files (`SettingsPage.tsx`).

**Decision:** Keep `LookEngOfflineDictDB` in a **completely separate IndexedDB instance** (via Dexie):
- `exportAllDataJson()` / `importAllDataJson()` never serialize `160k+` static dictionary entries or `212k+` inflections into user study backups.
- Installing, upgrading, clearing, or rolling back the offline dictionary never risks user flashcards (`cards`), vocabulary (`vocabEntries`), learning heatmap (`learningActivities`), favorites, or lookup history.

### 3.2 Object Stores & Indexes

```ts
// Proposed Dexie schema for Phase 4B-1 (not created in Phase 4B-0)
// Database name: 'LookEngOfflineDictDB'
{
  meta: '&key',
  // keys:
  //   'activePack' -> { key: 'activePack', datasetVersion, manifestSha256, mode: 'lazy' | 'full', installedAt, attributionNotice }
  //   'pendingPack' -> staging metadata during upgrades (for atomic swap & rollback)
  //   'rollbackPack' -> previous datasetVersion pointer if retained during migration

  shards: '&shardId, [datasetVersion+kind], kind, prefixStart, status, lastAccessedAt',
  // record: { shardId, datasetVersion, kind: 'entries' | 'inflections', relativePath, prefixStart, prefixEnd,
  //           recordCount, gzipBytes, gzipSha256, uncompressedSha256, status: 'installed' | 'evicted' | 'failed',
  //           pinned: boolean, installedAt, lastAccessedAt }

  entries: '&pk, datasetVersion, normalizedHeadword, [datasetVersion+normalizedHeadword], [datasetVersion+shardId]',
  // pk = `${datasetVersion}:${canonicalEntryId}` (supports side-by-side staged upgrade + instant rollback)
  // fields: { pk, datasetVersion, id, shardId, recordType, headword, normalizedHeadword, displayForms,
  //           partOfSpeech, senses, pronunciations, freqTier, license }

  inflections: '&pk, datasetVersion, normalizedVariant, [datasetVersion+normalizedVariant], [datasetVersion+shardId]',
  // pk = `${datasetVersion}:${normalizedVariant}` (bucketed by variant -> target array to keep index small)
  // value: { pk, datasetVersion, shardId, normalizedVariant,
  //          targets: Array<{ canonicalEntryId, normalizedLemma, partOfSpeech, qualityTier, variantType }> }
}
```

**Why bucket `inflections` by `normalizedVariant` (`183,173` records instead of `212,543` rows) and use `[datasetVersion+normalizedHeadword]`?**
1. Bucketing `targets[]` per `normalizedVariant` reduces IndexedDB B-tree index writes by `~29k` entries while returning all ambiguous lemma candidates in one single `get()` / `equals()` read (e.g., `saw` -> `see` + `saw`).
2. Scoping keys with `datasetVersion` enables **zero-downtime staged upgrades** and deterministic rollback if an update fails mid-download.

---

## 4. Incremental Shard Loading & Full-Pack Download Strategy

1. **Boot Cost = `0 KB`:**
   - App startup does **not** fetch `shard-manifest.json` or any dictionary shard.
   - `shard-manifest.json` (`33.5 KiB` gzipped) is fetched lazily on the first offline/fallback lookup or when opening the Offline Dictionary section in `SettingsPage.tsx`, then cached in `meta` (`'manifest:' + datasetVersion`).
2. **Routing Resolution (`resolveShardForTerm`):**
   - Normalize query with Unicode `NFC`, trim, lowercase; strip non-`[a-z]` characters if leading char is ASCII `[a-z]`, otherwise route to `"!"` (`e-other` / `i-other`).
   - Run monotonic binary search over `shard.prefixStart` (verified `100%` accurate across all `160,234` entry records and `212,543` inflection records in `package_clean_core.py`).
   - *Important boundary check for Phase 4B-1:* If `prefixStart` of the first sub-shard under a split letter (e.g., `'a'` split to `'aa'..'ac'`) skips a bare 1-char query like `'a'`, normalize empty/short missing prefix edge cases by pinning the first chunk of a split `p1` bucket to `p1` (verified: currently `'a'` headword has `p2 = 'a'`, `'co'` has `p3 = 'co'`, so `prefixStart` already covers the bare prefix whenever it exists).
3. **On-Demand Lazy Lookup Pipeline (`lookupOfflineCore(term)`):**
   - Check `LookEngOfflineDictDB.entries` by `[activeVersion + normalizedHeadword]`.
   - If the covering entry shard is **not** marked `installed` in `shards` and `navigator.onLine`:
     - Fetch `entryShard` (`~140–185 KiB` compact gzipped).
     - Verify `SHA-256` against `shardMeta.gzipSha256` using `crypto.subtle.digest('SHA-256', buf)`.
     - Decompress via native `DecompressionStream('gzip')` (with lightweight JS fallback if absent), verify `uncompressedSha256`, parse NDJSON lines, bulkPut into `entries` in chunks of `500` records inside an IndexedDB write transaction, and mark shard `installed` (`pinned: false`).
   - If exact headword misses, check `inflections` (fetching `inflectionShard` `~64 KiB` avg gzipped if missing & online), resolve `targets[]` -> fetch target lemma's entry shard if needed -> return entry with *"Dạng biến thể của **<lemma>**"* metadata.
4. **Opt-In Full Offline Pack Downloader (`SettingsPage.tsx`):**
   - Displays exact download size (`~25.3 MiB` compact pack across `262` shards) and estimated local IndexedDB footprint (`~160–240 MiB` including IDB indexes).
   - Fetches missing shards with bounded concurrency (`3–4` workers), abort controller (Pause/Resume), real-time byte & shard progress bar, `pinned: true` on all shards, and writes `en:thichhoc:meta` (`le4a:meta:thichhoc`) + `CC BY-SA 4.0` attribution into `meta`.

---

## 5. Dataset Versioning, Atomic Pointer Swap & Rollback

When `shard-manifest.json` advertises a newer `datasetVersion` (e.g., `4B0.1.0-clean-core` -> `4B1.1.0`):

1. **Preflight:** Read `activePack` from `meta`. Keep `activePack.datasetVersion` serving lookups uninterrupted during background/manual upgrade.
2. **Stage New Version (`pendingPack`):**
   - Download & verify new/changed shards into `entries` / `inflections` keyed under `newVersion` (reusing identical unchanged shards where `uncompressedSha256` matches by cloning or referencing immutable shard metadata).
3. **Verify Integrity Before Cutover:**
   - Assert `installedShards.length === expectedShards.length` (for full pack) and every shard's `uncompressedSha256` + `recordCount` matches `shard-manifest.json`.
   - Assert `le4a:meta:thichhoc` exists in `entries` for `newVersion`.
4. **Atomic Metadata Cutover (`db.transaction('rw', [meta])`):**
   - Save old `activePack` into `rollbackPack`.
   - Update `activePack` pointer to `newVersion`.
5. **Deferred Cleanup & Rollback Safety:**
   - Only delete `oldVersion` rows from `entries` / `inflections` / `shards` *after* the first successful read on `newVersion` (or after user confirmation), freeing space cleanly.
   - If cutover fails, checksum validation fails, or `QuotaExceededError` occurs mid-upgrade, delete only `newVersion` staged records (`entries.where('datasetVersion').equals(newVersion).delete()`) and restore/keep `activePack` pointing to `oldVersion` — zero broken state.

---

## 6. Storage Quota Handling (`navigator.storage.estimate()`)

1. **Pre-Flight Check Before Full-Pack Download:**
   - Query `const { quota = 0, usage = 0 } = await navigator.storage.estimate()`.
   - Require `available = quota - usage >= requiredHeadroomBytes`, where `requiredHeadroomBytes` for the compact full pack (`~210 MiB` raw records + IDB B-tree index overhead) is conservatively **`320 MiB`** (`~1.5x` raw payload).
   - If `navigator.storage.persist` is available and full pack is requested, call `await navigator.storage.persist()` so the browser does not silently evict pinned offline dictionary data under pressure.
2. **Handling Low Quota / `QuotaExceededError`:**
   - **If `available < 320 MiB`:** Disable or warn before full-pack download with exact remaining space in `SettingsPage.tsx`, and recommend **Lazy On-Demand Shard Mode** (consumes `< 5–20 MiB` for typical learner lookups).
   - **If `QuotaExceededError` occurs during lazy shard caching:**
     - Evict oldest **unpinned** (`pinned: false`) shards by `lastAccessedAt` (LRU cache eviction keeping at least the active lookup shard and recent `10` shards).
     - If eviction still fails (e.g., private browsing / tight mobile quota), serve the current parsed shard from an **in-memory LRU (`Map` capped at 8 shards)** without crashing lookup UX, and surface a non-blocking storage warning.

---

## 7. Explicit User-Facing UX States for Missing Shards (Offline)

When `navigator.onLine === false` (or network fetch fails) and the required prefix shard is not yet installed in `LookEngOfflineDictDB`:

1. **Never Fail Silently or Show Generic "Word Not Found":**
   - Distinguish clearly between:
     - **`shard_installed_word_missing`:** *"Không tìm thấy từ '**\<term\>**' trong từ điển offline."*
     - **`offline_shard_not_downloaded`:** *"Chưa tải dữ liệu từ điển offline cho nhóm chữ '**\<prefixLabel\>**' (~`<shardGzipKB>` KB). Hãy kết nối mạng để tra tự động, hoặc vào **Cài đặt → Từ điển offline** để tải toàn bộ bộ từ điển."*
2. **Fallback Behavior During Missing Shard Offline:**
   - Still check `Tier 0` (`PHRASES_LIBRARY`, `EN_IDIOMS`, `PHRASAL_VERBS`, `IRREGULAR_VERBS`), `Tier 1` (`TraTuDB.lookups`), and `CORE_EN_VI_GLOSSARY` before reporting `offline_shard_not_downloaded`.
3. **Settings Status Card (`SettingsPage.tsx`):**
   - Show exact state: **Chưa tải (Chế độ tra cứu theo nhu cầu — `X` gói chữ đã lưu)**, **Đang tải (`N / 262` gói, `X.X MB / 25.3 MB`)**, **Đã sẵn sàng offline hoàn toàn (`151,262` từ, `CC BY-SA 4.0`)**, or **Không đủ dung lượng thiết bị** with 1-click **"Xóa dữ liệu từ điển offline"** cleanup.
