import assert from 'node:assert/strict';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { db as traTuDb } from '../db';
import type { EnLookupResponse, ViLookupResponse } from '../../types';
import {
  DEFAULT_OFFLINE_DICTIONARY_PREFERENCES,
  OFFLINE_DICT_DB_NAME,
  OfflineDictionaryEngine,
  computeShardRoutingKey,
  convertOfflineEntriesToLookupData,
  createInMemoryOfflineDictStorage,
  enforceOfflineCacheLimit,
  getOfflineDictionaryPreferences,
  lookupDictionaryWithOfflineFallback,
  saveOfflineDictionaryPreferences,
  sha256Hex,
  type OfflineCanonicalEntry,
  type OfflineCanonicalInflection,
  type OfflineDictStorageAdapter,
  type ShardManifest,
  type ShardManifestItem,
  type StorageLike,
} from './index';

function bytesResponse(bytes: Uint8Array, status = 200): Response {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Response(copy.buffer, { status });
}

function makeMemoryPrefsStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

function makeMemoryLookupCache() {
  const store = new Map<
    string,
    {
      key: string;
      word: string;
      lang: 'en' | 'vi';
      data: EnLookupResponse | ViLookupResponse;
      cachedAt: number;
    }
  >();
  return {
    store,
    adapter: {
      get: async (key: string) => store.get(key),
      put: async (rec: {
        key: string;
        word: string;
        lang: 'en' | 'vi';
        data: EnLookupResponse | ViLookupResponse;
        cachedAt: number;
      }) => {
        store.set(rec.key, rec);
      },
    },
  };
}

function makeEntry(overrides: Partial<OfflineCanonicalEntry>): OfflineCanonicalEntry {
  const headword = overrides.headword ?? 'acorn';
  return {
    id: overrides.id ?? `le4a:entry:${headword}`,
    recordType: overrides.recordType ?? 'lexical',
    headword,
    normalizedHeadword: overrides.normalizedHeadword ?? headword.toLowerCase(),
    displayForms: overrides.displayForms ?? [headword],
    headwordAliases: overrides.headwordAliases ?? [],
    partOfSpeech: overrides.partOfSpeech ?? 'noun',
    originalPartOfSpeech: overrides.originalPartOfSpeech ?? ['noun'],
    senses: overrides.senses ?? [
      {
        id: `le4a:sense:${headword}:1`,
        meaningVi: 'quả sồi',
        vietnameseMeanings: [
          {
            text: 'quả sồi',
            rawText: 'quả sồi',
            sourceRepo: 'thichhoc-dict',
            sourceRecordId: `en:${headword}:n`,
            trustTier: 1,
            isPrimary: true,
            isSelfEchoMeaning: false,
          },
        ],
        definitionEn: 'The fruit of an oak tree.',
        englishDefinitions: [
          {
            text: 'The fruit of an oak tree.',
            sourceRepo: 'thichhoc-dict',
            sourceRecordId: `en:${headword}:n`,
            alignmentStatus: 'thichhoc_verified_aligned',
          },
        ],
        unalignedDefinitionsEn: [],
        examples: [
          {
            textEn: 'Squirrels collect acorns before winter.',
            textVi: 'Sóc thu thập quả sồi trước mùa đông.',
            sourceRepo: 'thichhoc-dict',
            sourceRecordId: `en:${headword}:n`,
            qualityTier: 'natural_or_unverified',
            isSyntheticExample: false,
          },
        ],
        agreementCount: 2,
        trustTier: 1,
        confidenceProvenance: [],
        sourceRefs: [
          {
            sourceRepo: 'thichhoc-dict',
            sourceRecordId: `en:${headword}:n`,
            license: 'CC BY-SA 4.0',
            originalPartOfSpeech: 'noun',
            legalHoldStatus: 'cc_by_sa_4_0_compatible',
            sourceMethod: 'wiktionary',
            llmConfidence: null,
            flags: [],
          },
        ],
        qualityFlags: [],
        isSelfEchoMeaning: false,
        isIsolatedOutlier: false,
      },
    ],
    pronunciations: overrides.pronunciations ?? [
      {
        ipa: '/ˈeɪ.kɔːn/',
        phonemicNormalized: 'ˈeɪ.kɔːn',
        region: 'uk',
        rawRegions: ['uk'],
        sourceRepos: ['thichhoc-dict'],
        sourceRecordIds: [`en:${headword}:n`],
        isSyntheticG2P: false,
      },
      {
        ipa: '/ˈeɪ.kɔːrn/',
        phonemicNormalized: 'ˈeɪ.kɔːrn',
        region: 'us',
        rawRegions: ['us'],
        sourceRepos: ['thichhoc-dict'],
        sourceRecordIds: [`en:${headword}:n`],
        isSyntheticG2P: false,
      },
    ],
    sourceRefs: overrides.sourceRefs ?? [
      {
        sourceRepo: 'thichhoc-dict',
        sourceRecordId: `en:${headword}:n`,
        license: 'CC BY-SA 4.0',
        originalPartOfSpeech: 'noun',
        legalHoldStatus: 'cc_by_sa_4_0_compatible',
        sourceMethod: 'wiktionary',
        llmConfidence: null,
        flags: [],
      },
      {
        sourceRepo: 'koreader-en-vi',
        sourceRecordId: `kor:${headword}`,
        license: 'CC BY-SA 4.0',
        originalPartOfSpeech: 'noun',
        legalHoldStatus: 'cc_by_sa_4_0_compatible',
        sourceMethod: 'wiktionary',
        llmConfidence: null,
        flags: [],
      },
    ],
    qualityFlags: overrides.qualityFlags ?? [],
    legalHoldStatuses: overrides.legalHoldStatuses ?? ['cc_by_sa_4_0_compatible'],
    containsUnresolvedProvenance: false,
    freqTier: 3,
    freq: 3.1,
    license: 'CC BY-SA 4.0',
  };
}

function makeInflection(
  overrides: Partial<OfflineCanonicalInflection>
): OfflineCanonicalInflection {
  return {
    id: overrides.id ?? 'le4a:infl:1',
    normalizedVariant: overrides.normalizedVariant ?? 'acorns',
    displayVariant: overrides.displayVariant ?? 'acorns',
    normalizedLemma: overrides.normalizedLemma ?? 'acorn',
    displayLemma: overrides.displayLemma ?? 'acorn',
    canonicalEntryId: overrides.canonicalEntryId ?? 'le4a:entry:acorn',
    partOfSpeech: overrides.partOfSpeech ?? 'noun',
    sourceRepo: overrides.sourceRepo ?? 'thichhoc-dict',
    sourceRecordIds: overrides.sourceRecordIds ?? ['en:acorn:n'],
    qualityTier: overrides.qualityTier ?? 'canonical',
    variantType: overrides.variantType ?? 'regular_or_irregular_inflection',
    provenanceRule: overrides.provenanceRule ?? 'corroborated_inflection',
    qualityFlags: overrides.qualityFlags ?? [],
    legalHoldStatus: overrides.legalHoldStatus ?? 'cc_by_sa_4_0_compatible',
  };
}

async function buildSyntheticPack(
  datasetVersion: string,
  entryGroups: Array<{
    shardId: string;
    prefixStart: string;
    prefixEnd: string;
    records: OfflineCanonicalEntry[];
  }>,
  inflGroups: Array<{
    shardId: string;
    prefixStart: string;
    prefixEnd: string;
    records: OfflineCanonicalInflection[];
  }>
): Promise<{
  manifest: ShardManifest;
  files: Map<string, Uint8Array>;
}> {
  const files = new Map<string, Uint8Array>();

  const buildItems = async <T extends { normalizedHeadword?: string; normalizedVariant?: string }>(
    kind: 'entries' | 'inflections',
    groups: Array<{ shardId: string; prefixStart: string; prefixEnd: string; records: T[] }>
  ): Promise<ShardManifestItem[]> => {
    const items: ShardManifestItem[] = [];
    for (const grp of groups) {
      const jsonl = grp.records.map((r) => JSON.stringify(r)).join('\n') + '\n';
      const rawBytes = new TextEncoder().encode(jsonl);
      const gzBytes = new Uint8Array(gzipSync(rawBytes));
      const relativePath = `shards/${kind}/${grp.shardId}.jsonl.gz`;
      files.set(relativePath, gzBytes);
      const keys = grp.records
        .map((r) =>
          computeShardRoutingKey(
            ('normalizedHeadword' in r ? r.normalizedHeadword : r.normalizedVariant) ?? ''
          )
        )
        .sort();
      items.push({
        shardId: grp.shardId,
        kind,
        relativePath,
        prefixStart: grp.prefixStart,
        prefixEnd: grp.prefixEnd,
        minKey: keys[0] ?? grp.prefixStart,
        maxKey: keys[keys.length - 1] ?? grp.prefixEnd,
        recordCount: grp.records.length,
        uncompressedBytes: rawBytes.byteLength,
        gzipBytes: gzBytes.byteLength,
        uncompressedSha256: await sha256Hex(rawBytes),
        gzipSha256: await sha256Hex(gzBytes),
      });
    }
    return items;
  };

  const entryShards = await buildItems('entries', entryGroups);
  const effectiveInflGroups =
    inflGroups.length > 0
      ? inflGroups
      : [
          {
            shardId: 'i-a',
            prefixStart: 'a',
            prefixEnd: 'a',
            records: [makeInflection({ id: 'le4a:infl:default' })],
          },
        ];
  const inflectionShards = await buildItems('inflections', effectiveInflGroups);
  const manifest: ShardManifest = {
    schemaVersion: 'lookeng-offline-pack-4b0.v1',
    datasetVersion,
    license: 'CC BY-SA 4.0',
    shardingStrategy: {
      algorithm: 'contiguous_normalized_prefix_ranges_v1',
      entryTargetMaxRecords: 1000,
      inflectionTargetMaxRecords: 1500,
      compression: 'gzip-jsonl',
      workboxPrecache: false,
    },
    entryShards,
    inflectionShards,
  };
  files.set('shard-manifest.json', new TextEncoder().encode(JSON.stringify(manifest)));
  return { manifest, files };
}

function makePackFetch(files: Map<string, Uint8Array>, failUrls?: Set<string>): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    const rel = url.replace(/^\/dict-pack\//, '');
    if (failUrls?.has(rel) || failUrls?.has(url)) {
      return new Response('Not Found', { status: 404 });
    }
    const bytes = files.get(rel);
    if (!bytes) {
      return new Response('Not Found', { status: 404 });
    }
    return bytesResponse(bytes, 200);
  }) as typeof fetch;
}

test('convertOfflineEntriesToLookupData maps IPA, POS, senses, and CC BY-SA 4.0 clean-core attribution', () => {
  const entry = makeEntry({ headword: 'acorn', partOfSpeech: 'proper_noun' });
  const converted = convertOfflineEntriesToLookupData('acorn', [entry]);
  assert.equal(converted.headword, 'acorn');
  assert.equal(converted.enData.entries[0].partOfSpeech, 'proper noun');
  assert.equal(converted.enData.entries[0].pronunciations.uk.ipa, '/ˈeɪ.kɔːn/');
  assert.equal(converted.enData.entries[0].pronunciations.us.ipa, '/ˈeɪ.kɔːrn/');
  assert.equal(converted.viData.senses[0].partOfSpeech, 'Danh từ riêng');
  assert.equal(converted.viData.senses[0].meaningVi, 'quả sồi');
  assert.ok(converted.viData.sources.some((s) => s.url.includes('thichhoc-dict')));
  assert.ok(converted.viData.sources.some((s) => s.url.includes('koreader-dicts')));
  assert.ok(!converted.viData.sources.some((s) => s.name.toLowerCase().includes('skypedia')));
});

test('1. Online API succeeds -> preserves online API priority and optionally enriches locally with zero network requests', async () => {
  let offlineCalled = false;
  const mockEngine = {
    lookupHeadword: async () => {
      offlineCalled = true;
      throw new Error('Should not be called');
    },
    lookupInflection: async () => {
      offlineCalled = true;
      throw new Error('Should not be called');
    },
    getDictionaryStorageStats: async () => {
      throw new Error('Should not be called');
    },
    evictLruShards: async () => {
      throw new Error('Should not be called');
    },
  };
  const cache = makeMemoryLookupCache();

  // Case 1a: enrichOnlineWithLocal: false never touches offlineEngine
  const resNoEnrich = await lookupDictionaryWithOfflineFallback('acorn', 'en', {
    isOnlineFn: () => true,
    cache: cache.adapter,
    offlineEngine: mockEngine,
    enrichOnlineWithLocal: false,
    lookupEnFn: async () => ({
      ok: true,
      data: {
        word: 'acorn',
        entries: [
          {
            partOfSpeech: 'noun',
            pronunciations: {
              uk: { ipa: '/ˈeɪ.kɔːn/', audio: 'https://example.com/uk.mp3' },
              us: { ipa: '/ˈeɪ.kɔːrn/', audio: null },
            },
            senses: [{ definition: 'Fruit of the oak.', examples: [], synonyms: [], labels: [] }],
          },
        ],
        sources: [{ name: 'Free Dictionary API', url: 'https://dictionaryapi.dev', license: 'CC BY-SA 3.0' }],
      },
    }),
  });

  assert.equal(resNoEnrich.ok, true);
  assert.equal(resNoEnrich.lookupStatus, 'found');
  assert.equal(resNoEnrich.sourceLayer, 'online_api');
  assert.equal(resNoEnrich.fromOfflineDictionary, false);
  assert.equal(offlineCalled, false);
  assert.ok(cache.store.has('en:acorn'));

  // Case 1b: default enrichOnlineWithLocal queries local shards strictly with allowNetwork:false & lazyInstall:false,
  // and keeps online result intact even if local storage throws
  const observedFlags: Array<{ allowNetwork?: boolean; lazyInstall?: boolean }> = [];
  const resEnrichResilient = await lookupDictionaryWithOfflineFallback('acorn', 'en', {
    isOnlineFn: () => true,
    cache: cache.adapter,
    offlineEngine: {
      ...mockEngine,
      lookupHeadword: async (_q, opts) => {
        observedFlags.push({ allowNetwork: opts?.allowNetwork, lazyInstall: opts?.lazyInstall });
        throw new Error('Simulated local storage hiccup');
      },
    },
    lookupEnFn: async () => ({
      ok: true,
      data: {
        word: 'acorn',
        entries: [
          {
            partOfSpeech: 'noun',
            pronunciations: {
              uk: { ipa: '/ˈeɪ.kɔːn/', audio: 'https://example.com/uk.mp3' },
              us: { ipa: '/ˈeɪ.kɔːrn/', audio: null },
            },
            senses: [{ definition: 'Fruit of the oak.', examples: [], synonyms: [], labels: [] }],
          },
        ],
        sources: [{ name: 'Free Dictionary API', url: 'https://dictionaryapi.dev', license: 'CC BY-SA 3.0' }],
      },
    }),
  });

  assert.equal(resEnrichResilient.ok, true);
  assert.equal(resEnrichResilient.sourceLayer, 'online_api');
  assert.deepEqual(observedFlags, [{ allowNetwork: false, lazyInstall: false }]);
});

test('2 & 3. Online API network error or not_found falls back cleanly to Offline Dictionary Engine (with lazy install)', async () => {
  const pack = await buildSyntheticPack(
    '4B0.1.0-test',
    [{ shardId: 'e-aa-az', prefixStart: 'aa', prefixEnd: 'az', records: [makeEntry({ headword: 'acorn' })] }],
    [{ shardId: 'i-aa-az', prefixStart: 'aa', prefixEnd: 'az', records: [makeInflection({})] }]
  );
  const storage = createInMemoryOfflineDictStorage();
  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn: makePackFetch(pack.files),
    isOnlineFn: () => true,
  });
  const cache = makeMemoryLookupCache();

  // Case A: Online VI API has network error ('unavailable') + EN API fails -> offline engine lazy-installs shard
  const viRes = await lookupDictionaryWithOfflineFallback('acorn', 'vi', {
    isOnlineFn: () => true,
    cache: cache.adapter,
    offlineEngine: engine,
    preferences: { autoDownloadWhenOnline: true, maxCacheBytes: 50 * 1024 * 1024 },
    lookupViFn: async () => ({ ok: false, reason: 'unavailable' }),
    lookupEnFn: async () => ({ ok: false, reason: 'unavailable' }),
  });

  assert.equal(viRes.ok, true);
  assert.equal(viRes.lookupStatus, 'found');
  assert.equal(viRes.sourceLayer, 'offline_dictionary');
  assert.equal(viRes.fromOfflineDictionary, true);
  assert.equal(viRes.viData?.senses[0].meaningVi, 'quả sồi');
  // Offline dictionary results must NOT pollute TraTuDB personal lookup cache
  assert.equal(cache.store.has('vi:acorn'), false);

  // Case B: Online EN API returns 404 not_found for inflected form "acorns" -> offline inflection resolves "acorn"
  const enInflectionRes = await lookupDictionaryWithOfflineFallback('acorns', 'en', {
    isOnlineFn: () => true,
    cache: cache.adapter,
    offlineEngine: engine,
    preferences: { autoDownloadWhenOnline: true, maxCacheBytes: 50 * 1024 * 1024 },
    lookupEnFn: async () => ({ ok: false, reason: 'not_found' }),
  });

  assert.equal(enInflectionRes.ok, true);
  assert.equal(enInflectionRes.lookupStatus, 'found');
  assert.equal(enInflectionRes.sourceLayer, 'offline_dictionary');
  assert.equal(enInflectionRes.matchedInflection?.lemma, 'acorn');
  assert.equal(enInflectionRes.enData?.word, 'acorn');
});

test('4, 5 & 6. Offline mode distinguishes installed found, missing-shard unavailable_offline, and installed not_found', async () => {
  const pack = await buildSyntheticPack(
    '4B0.1.0-test',
    [
      { shardId: 'e-aa-az', prefixStart: 'aa', prefixEnd: 'az', records: [makeEntry({ headword: 'acorn' })] },
      { shardId: 'e-ba-bz', prefixStart: 'ba', prefixEnd: 'bz', records: [makeEntry({ headword: 'banana' })] },
    ],
    [
      {
        shardId: 'i-aa-az',
        prefixStart: 'aa',
        prefixEnd: 'az',
        records: [makeInflection({ normalizedVariant: 'acorns', normalizedLemma: 'acorn' })],
      },
      {
        shardId: 'i-ba-bz',
        prefixStart: 'ba',
        prefixEnd: 'bz',
        records: [makeInflection({ id: 'le4a:infl:2', normalizedVariant: 'bananas', displayVariant: 'bananas', normalizedLemma: 'banana', displayLemma: 'banana', canonicalEntryId: 'le4a:entry:banana' })],
      },
    ]
  );

  let online = true;
  const storage = createInMemoryOfflineDictStorage();
  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn: makePackFetch(pack.files),
    isOnlineFn: () => online,
  });

  // Pre-install only `e-aa-az` and `i-aa-az` and `i-ba-bz` (leave `e-ba-bz` uninstalled!)
  await engine.ensureShardInstalled('e-aa-az');
  await engine.ensureShardInstalled('i-aa-az');
  await engine.ensureShardInstalled('i-ba-bz');

  online = false;
  let networkCalls = 0;
  const failIfNetwork = async () => {
    networkCalls += 1;
    return { ok: false as const, reason: 'offline' };
  };

  // 4. Installed offline shard -> found with 0 network calls
  const hit = await lookupDictionaryWithOfflineFallback('acorn', 'vi', {
    isOnlineFn: () => false,
    offlineEngine: engine,
    lookupEnFn: failIfNetwork,
    lookupViFn: failIfNetwork,
  });
  assert.equal(hit.ok, true);
  assert.equal(hit.lookupStatus, 'found');
  assert.equal(hit.sourceLayer, 'offline_dictionary');
  assert.equal(networkCalls, 0);

  // 5a. Uninstalled shard offline -> unavailable_offline (NOT not_found)
  const missingBoth = await lookupDictionaryWithOfflineFallback('zebra', 'vi', {
    isOnlineFn: () => false,
    offlineEngine: engine,
  });
  assert.equal(missingBoth.ok, false);
  assert.equal(missingBoth.lookupStatus, 'unavailable_offline');

  // 5b. Partial shard offline: inflection `bananas -> banana` found in `i-ba-bz`, but lemma shard `e-ba-bz` NOT installed -> MUST be unavailable_offline (never false not_found)
  const partialMissingLemma = await lookupDictionaryWithOfflineFallback('bananas', 'vi', {
    isOnlineFn: () => false,
    offlineEngine: engine,
  });
  assert.equal(partialMissingLemma.ok, false);
  assert.equal(partialMissingLemma.lookupStatus, 'unavailable_offline');

  // 6. Both `e-aa-az` and `i-aa-az` ARE installed, word "aardvark" truly absent -> not_found
  const trueNotFound = await lookupDictionaryWithOfflineFallback('aardvark', 'vi', {
    isOnlineFn: () => false,
    offlineEngine: engine,
  });
  assert.equal(trueNotFound.ok, false);
  assert.equal(trueNotFound.lookupStatus, 'not_found');
});

test('7 & 8. TraTuDB personal cache fallback works when offline shard is missing, and returns accurate failure when neither has it', async () => {
  const storage = createInMemoryOfflineDictStorage();
  const engine = new OfflineDictionaryEngine({
    storage,
    isOnlineFn: () => false,
  });
  const cache = makeMemoryLookupCache();
  await cache.adapter.put({
    key: 'vi:serendipity',
    word: 'serendipity',
    lang: 'vi',
    cachedAt: Date.now(),
    data: {
      word: 'serendipity',
      senses: [
        {
          partOfSpeech: 'Danh từ',
          meaningVi: 'sự tình cờ may mắn',
          examples: [],
        },
      ],
      sources: [],
    },
  });

  // 7. Offline shard missing -> falls back to personal cache
  const cacheHit = await lookupDictionaryWithOfflineFallback('serendipity', 'vi', {
    isOnlineFn: () => false,
    cache: cache.adapter,
    offlineEngine: engine,
  });
  assert.equal(cacheHit.ok, true);
  assert.equal(cacheHit.lookupStatus, 'found');
  assert.equal(cacheHit.sourceLayer, 'personal_cache');
  assert.equal(cacheHit.fromCache, true);
  assert.equal(cacheHit.viData?.senses[0].meaningVi, 'sự tình cờ may mắn');

  // 8a. Offline, missing shard, not in cache -> unavailable_offline
  const offlineMiss = await lookupDictionaryWithOfflineFallback('ephemeral', 'vi', {
    isOnlineFn: () => false,
    cache: cache.adapter,
    offlineEngine: engine,
  });
  assert.equal(offlineMiss.ok, false);
  assert.equal(offlineMiss.lookupStatus, 'unavailable_offline');

  // 8b. Online, API network error, autoDownload disabled, not in cache -> network_error
  const onlineNetErr = await lookupDictionaryWithOfflineFallback('ephemeral', 'en', {
    isOnlineFn: () => true,
    cache: cache.adapter,
    offlineEngine: engine,
    preferences: { autoDownloadWhenOnline: false, maxCacheBytes: null },
    lookupEnFn: async () => ({ ok: false, reason: 'unavailable' }),
  });
  assert.equal(onlineNetErr.ok, false);
  assert.equal(onlineNetErr.lookupStatus, 'network_error');
});

test('9. Storage/IndexedDB exception never crashes lookup; falls back to personal cache or returns storage_error', async () => {
  const brokenStorage: OfflineDictStorageAdapter = {
    dbName: 'LookEngOfflineDictDB',
    dbSchemaVersion: 2,
    getMeta: async () => {
      throw new Error('IndexedDB read failure');
    },
    putMeta: async () => {
      throw new Error('IndexedDB write failure');
    },
    deleteMeta: async () => {
      throw new Error('IndexedDB delete failure');
    },
    getPack: async () => {
      throw new Error('IndexedDB read failure');
    },
    putPack: async () => {
      throw new Error('IndexedDB write failure');
    },
    listPacks: async () => [],
    deletePack: async () => {},
    listShards: async () => [],
    getShard: async () => {
      throw new Error('IndexedDB read failure');
    },
    touchShardAccess: async () => {},
    queryEntriesByNormalizedHeadword: async () => [],
    queryEntryByCanonicalId: async () => undefined,
    queryInflectionsByNormalizedVariant: async () => [],
    countEntries: async () => 0,
    countInflections: async () => 0,
    runImportTransaction: async () => {},
    removeShardAndRecords: async () => {},
    deleteDatasetVersionData: async () => {},
    clearAll: async () => {},
  };
  const brokenEngine = new OfflineDictionaryEngine({
    storage: brokenStorage,
    isOnlineFn: () => false,
  });

  const cache = makeMemoryLookupCache();
  await cache.adapter.put({
    key: 'en:cachedword',
    word: 'cachedword',
    lang: 'en',
    cachedAt: Date.now(),
    data: {
      word: 'cachedword',
      entries: [
        {
          partOfSpeech: 'noun',
          pronunciations: { uk: { ipa: null, audio: null }, us: { ipa: null, audio: null } },
          senses: [{ definition: 'A personally cached word.', examples: [], synonyms: [], labels: [] }],
        },
      ],
      sources: [],
    },
  });

  // Falls back cleanly to personal cache if present
  const fallbackHit = await lookupDictionaryWithOfflineFallback('cachedword', 'en', {
    isOnlineFn: () => false,
    cache: cache.adapter,
    offlineEngine: brokenEngine,
  });
  assert.equal(fallbackHit.ok, true);
  assert.equal(fallbackHit.sourceLayer, 'personal_cache');

  // Returns clean storage_error when not in personal cache
  const errRes = await lookupDictionaryWithOfflineFallback('otherword', 'en', {
    isOnlineFn: () => false,
    cache: cache.adapter,
    offlineEngine: brokenEngine,
  });
  assert.equal(errRes.ok, false);
  assert.equal(errRes.lookupStatus, 'storage_error');
});

test('10. clearOfflineDictionary clears only LookEngOfflineDictDB and keeps TraTuDB & user preferences completely isolated', async () => {
  const pack = await buildSyntheticPack(
    '4B0.1.0-test',
    [{ shardId: 'e-aa-az', prefixStart: 'aa', prefixEnd: 'az', records: [makeEntry({ headword: 'acorn' })] }],
    []
  );
  const storage = createInMemoryOfflineDictStorage();
  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn: makePackFetch(pack.files),
    isOnlineFn: () => true,
  });
  await engine.ensureShardInstalled('e-aa-az');

  // Verify database separation & zero offline dictionary tables inside TraTuDB
  assert.notEqual(engine.dbName, traTuDb.name);
  assert.equal(engine.dbName, OFFLINE_DICT_DB_NAME);
  assert.equal(traTuDb.name, 'TraTuDB');
  const traTuTableNames = traTuDb.tables.map((t) => t.name);
  assert.equal(traTuTableNames.includes('entries'), false);
  assert.equal(traTuTableNames.includes('inflections'), false);
  assert.equal(traTuTableNames.includes('shards'), false);

  // User preferences & TraTuDB personal cache remain intact when LookEngOfflineDictDB clears
  const memPrefs = makeMemoryPrefsStorage();
  saveOfflineDictionaryPreferences(
    { autoDownloadWhenOnline: false, maxCacheBytes: 100 * 1024 * 1024 },
    memPrefs
  );

  // Clear ONLY offline dictionary
  await engine.clearOfflineDictionary();

  const statsAfterClear = await engine.getDictionaryStorageStats();
  assert.equal(statsAfterClear.installedShardCount, 0);
  assert.equal(statsAfterClear.entryRecordCount, 0);
  assert.equal(statsAfterClear.activeDatasetVersion, null);

  // User preferences remain preserved
  const preservedPrefs = getOfflineDictionaryPreferences(memPrefs);
  assert.equal(preservedPrefs.autoDownloadWhenOnline, false);
  assert.equal(preservedPrefs.maxCacheBytes, 100 * 1024 * 1024);
});

test('11. checkForDatasetUpdate and stageAndActivateDatasetUpdate rollback cleanly on failure without losing active version', async () => {
  const v1 = await buildSyntheticPack(
    '4B0.1.0',
    [{ shardId: 'e-aa-az', prefixStart: 'aa', prefixEnd: 'az', records: [makeEntry({ headword: 'acorn' })] }],
    []
  );
  const v2 = await buildSyntheticPack(
    '4B0.2.0',
    [{ shardId: 'e-aa-az', prefixStart: 'aa', prefixEnd: 'az', records: [makeEntry({ headword: 'acorn' })] }],
    []
  );

  let currentFiles = v1.files;
  let failV2Shard = false;
  const storage = createInMemoryOfflineDictStorage();
  const engine = new OfflineDictionaryEngine({
    storage,
    isOnlineFn: () => true,
    fetchFn: (async (input: RequestInfo | URL) => {
      const rel = String(input).replace(/^\/dict-pack\//, '');
      if (failV2Shard && rel.startsWith('shards/')) {
        return new Response('Server Error', { status: 500 });
      }
      const bytes = currentFiles.get(rel);
      return bytes ? bytesResponse(bytes, 200) : new Response('Not Found', { status: 404 });
    }) as typeof fetch,
  });

  await engine.ensureShardInstalled('e-aa-az');
  const checkSame = await engine.checkForDatasetUpdate();
  assert.equal(checkSame.ok, true);
  assert.equal(checkSame.hasUpdate, false);
  assert.equal(checkSame.currentVersion, '4B0.1.0');

  // Publish v2 manifest, fail shard download -> must roll back safely and keep v1 working
  currentFiles = v2.files;
  const checkNew = await engine.checkForDatasetUpdate();
  assert.equal(checkNew.ok, true);
  assert.equal(checkNew.hasUpdate, true);
  assert.equal(checkNew.remoteVersion, '4B0.2.0');

  failV2Shard = true;
  const failedUpdate = await engine.stageAndActivateDatasetUpdate(['e-aa-az']);
  assert.equal(failedUpdate.ok, false);
  assert.equal(failedUpdate.rolledBack, true);
  assert.equal(failedUpdate.activeDatasetVersion, '4B0.1.0');

  // Verify v1 still resolves offline cleanly!
  const v1Lookup = await engine.lookupHeadword('acorn', { allowNetwork: false, lazyInstall: false });
  assert.equal(v1Lookup.ok, true);
  assert.equal(v1Lookup.datasetVersion, '4B0.1.0');

  // Now allow v2 download to succeed and verify clean cutover + rollbackDatasetVersion
  failV2Shard = false;
  const okUpdate = await engine.stageAndActivateDatasetUpdate(['e-aa-az']);
  assert.equal(okUpdate.ok, true);
  assert.equal(okUpdate.activeDatasetVersion, '4B0.2.0');
  assert.equal(okUpdate.previousDatasetVersion, '4B0.1.0');

  const rolledBack = await engine.rollbackDatasetVersion();
  assert.equal(rolledBack.ok, true);
  assert.equal(rolledBack.activeDatasetVersion, '4B0.1.0');
});

test('12. Preferences persistence, LRU cache limit enforcement, and real engine stats reflect actual state', async () => {
  const memPrefs = makeMemoryPrefsStorage();
  assert.deepEqual(
    getOfflineDictionaryPreferences(memPrefs),
    DEFAULT_OFFLINE_DICTIONARY_PREFERENCES
  );

  const saved = saveOfflineDictionaryPreferences(
    { autoDownloadWhenOnline: false, maxCacheBytes: 1024 },
    memPrefs
  );
  assert.equal(saved.autoDownloadWhenOnline, false);
  assert.equal(saved.maxCacheBytes, 1024);
  assert.deepEqual(getOfflineDictionaryPreferences(memPrefs), saved);

  // Build 2 shards where shard A is accessed earlier than shard B
  const pack = await buildSyntheticPack(
    '4B0.1.0',
    [
      {
        shardId: 'e-aa-az',
        prefixStart: 'aa',
        prefixEnd: 'az',
        records: [makeEntry({ headword: 'acorn' }), makeEntry({ id: 'le4a:entry:anchor', headword: 'anchor' })],
      },
      {
        shardId: 'e-ba-bz',
        prefixStart: 'ba',
        prefixEnd: 'bz',
        records: [makeEntry({ id: 'le4a:entry:banana', headword: 'banana' })],
      },
    ],
    []
  );

  let clock = 1000;
  const storage = createInMemoryOfflineDictStorage();
  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn: makePackFetch(pack.files),
    isOnlineFn: () => true,
    nowFn: () => {
      clock += 100;
      return clock;
    },
  });

  await engine.ensureShardInstalled('e-aa-az');
  await engine.ensureShardInstalled('e-ba-bz');
  // Touch e-ba-bz more recently than e-aa-az
  await engine.lookupHeadword('banana');

  const beforeStats = await engine.getDictionaryStorageStats();
  assert.equal(beforeStats.installedShardCount, 2);
  const shardB = (await engine.getInstalledShardStatus()).installedEntryShards.find(
    (s) => s.shardId === 'e-ba-bz'
  )!;
  const targetLimit = shardB.storageSizeBytes + 50; // strictly above shardB alone, below shardA + shardB

  const eviction = await enforceOfflineCacheLimit(engine, targetLimit);
  assert.ok(eviction);
  assert.ok(eviction.evictedShardIds.includes('e-aa-az'));

  const statusAfter = await engine.getInstalledShardStatus();
  const remainingIds = statusAfter.installedEntryShards.map((s) => s.shardId);
  assert.deepEqual(remainingIds, ['e-ba-bz']);
});

test('13. Phase 5 read resilience & 6-state failure classification (touch failure, missing pack for multi-word query, prefix miss, quota, IDB unavailable, pack integrity)', async () => {
  const pack = await buildSyntheticPack(
    '4B0.1.0-test',
    [
      { shardId: 'core-single-word:e-aa-az', prefixStart: 'aa', prefixEnd: 'az', records: [makeEntry({ headword: 'acorn' })] },
      { shardId: 'extended-multiword:e-pa-pz', prefixStart: 'pa', prefixEnd: 'pz', records: [makeEntry({ id: 'le4a:entry:put_up', headword: 'put up', normalizedHeadword: 'put up' })] },
    ],
    [{ shardId: 'core-single-word:i-aa-az', prefixStart: 'aa', prefixEnd: 'az', records: [makeInflection({})] }]
  );

  // 13a. Non-fatal touchShardAccess throw must NEVER turn a valid offline hit into storage_error
  const baseStorage = createInMemoryOfflineDictStorage();
  const resilientStorage: OfflineDictStorageAdapter = {
    ...baseStorage,
    touchShardAccess: async () => {
      throw new DOMException('Quota exceeded on access touch', 'QuotaExceededError');
    },
  };
  const resilientEngine = new OfflineDictionaryEngine({
    storage: resilientStorage,
    fetchFn: makePackFetch(pack.files),
    isOnlineFn: () => true,
  });
  await resilientEngine.ensureShardInstalled('core-single-word:e-aa-az');
  await resilientEngine.ensureShardInstalled('core-single-word:i-aa-az');

  const hitDespiteTouchErr = await lookupDictionaryWithOfflineFallback('acorn', 'vi', {
    isOnlineFn: () => false,
    offlineEngine: resilientEngine,
  });
  assert.equal(hitDespiteTouchErr.ok, true);
  assert.equal(hitDespiteTouchErr.lookupStatus, 'found');
  assert.equal(hitDespiteTouchErr.viData?.senses[0].meaningVi, 'quả sồi');

  // 13b. Multi-word phrase "put in this way" offline when only core shard installed (missing p-shard) -> missing_offline_pack (NEVER storage_error)
  const missingPackPhrase = await lookupDictionaryWithOfflineFallback('put in this way', 'vi', {
    isOnlineFn: () => false,
    offlineEngine: resilientEngine,
  });
  assert.equal(missingPackPhrase.ok, false);
  assert.equal(missingPackPhrase.lookupStatus, 'unavailable_offline');
  assert.equal(missingPackPhrase.offlineFailure?.kind, 'missing_offline_pack');

  // 13c. Offline with all shards covering p installed, but "put in this way" absent -> not_found_in_installed_packs
  await resilientEngine.ensureShardInstalled('extended-multiword:e-pa-pz');
  const absentInstalledPhrase = await lookupDictionaryWithOfflineFallback('put in this way', 'vi', {
    isOnlineFn: () => false,
    offlineEngine: resilientEngine,
  });
  assert.equal(absentInstalledPhrase.ok, false);
  assert.equal(absentInstalledPhrase.lookupStatus, 'not_found');
  assert.equal(absentInstalledPhrase.offlineFailure?.kind, 'not_found_in_installed_packs');

  // 13d. Prefix shard miss ("zebra" not in aa-az / pa-pz ranges) -> not_found (NOT failed / storage_error)
  const prefixMiss = await lookupDictionaryWithOfflineFallback('zebra', 'vi', {
    isOnlineFn: () => false,
    offlineEngine: resilientEngine,
  });
  assert.equal(prefixMiss.ok, false);
  assert.equal(prefixMiss.lookupStatus, 'not_found');
  assert.equal(prefixMiss.offlineFailure?.kind, 'not_found_in_installed_packs');

  // 13e. Corrupt shard on read -> storage_error + pack_integrity_error with pack ID & name
  const corruptStorage = createInMemoryOfflineDictStorage();
  const corruptEngine = new OfflineDictionaryEngine({
    storage: corruptStorage,
    fetchFn: makePackFetch(pack.files),
    isOnlineFn: () => true,
  });
  await corruptEngine.ensureShardInstalled('core-single-word:e-aa-az');
  await corruptEngine.ensureShardInstalled('core-single-word:i-aa-az');
  const shardBeforeCorrupt = await corruptStorage.getShard('4B0.1.0-test', 'core-single-word:e-aa-az');
  assert.ok(shardBeforeCorrupt);
  await corruptStorage.runImportTransaction(async (tx) => {
    await tx.deleteEntriesByShard('4B0.1.0-test', 'core-single-word:e-aa-az');
  });
  const corruptLookup = await lookupDictionaryWithOfflineFallback('acorn', 'vi', {
    isOnlineFn: () => false,
    offlineEngine: corruptEngine,
  });
  assert.equal(corruptLookup.ok, false);
  assert.equal(corruptLookup.lookupStatus, 'storage_error');
  assert.equal(corruptLookup.offlineFailure?.kind, 'pack_integrity_error');
  assert.equal(corruptLookup.offlineFailure?.affectedPackId, 'core-single-word');
  assert.equal(corruptLookup.offlineFailure?.affectedPackName, 'Gói từ vựng cốt lõi (A–Z)');

  // 13f. QuotaExceededError -> quota_exceeded
  const quotaStorage: OfflineDictStorageAdapter = {
    ...baseStorage,
    getMeta: async () => {
      throw new DOMException('QuotaExceededError: storage full', 'QuotaExceededError');
    },
  };
  const quotaEngine = new OfflineDictionaryEngine({
    storage: quotaStorage,
    isOnlineFn: () => false,
  });
  const quotaRes = await lookupDictionaryWithOfflineFallback('acorn', 'vi', {
    isOnlineFn: () => false,
    offlineEngine: quotaEngine,
  });
  assert.equal(quotaRes.ok, false);
  assert.equal(quotaRes.lookupStatus, 'storage_error');
  assert.equal(quotaRes.offlineFailure?.kind, 'quota_exceeded');

  // 13g. IndexedDB unavailable/blocked (nested Dexie-like error chain) -> indexeddb_unavailable
  const idbUnavailableStorage: OfflineDictStorageAdapter = {
    ...baseStorage,
    getMeta: async () => {
      const inner = new DOMException('The operation is insecure.', 'SecurityError');
      const wrapped = Object.assign(new Error('DatabaseClosedError'), {
        name: 'DatabaseClosedError',
        inner,
      });
      throw wrapped;
    },
  };
  const idbUnavailableEngine = new OfflineDictionaryEngine({
    storage: idbUnavailableStorage,
    isOnlineFn: () => false,
  });
  const idbRes = await lookupDictionaryWithOfflineFallback('acorn', 'vi', {
    isOnlineFn: () => false,
    offlineEngine: idbUnavailableEngine,
  });
  assert.equal(idbRes.ok, false);
  assert.equal(idbRes.lookupStatus, 'storage_error');
  assert.equal(idbRes.offlineFailure?.kind, 'indexeddb_unavailable');
});

