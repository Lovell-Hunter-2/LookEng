import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import zlib from 'node:zlib';
import { db as traTuDb } from '../db';
import {
  OFFLINE_DICTIONARY_SETTINGS_ROUTE,
  OfflineDictionaryEngine,
  buildHomeDiscoverabilityModel,
  buildLookupDiscoverabilityModel,
  createInMemoryOfflineDictStorage,
  getOfflineDiscoverabilityDismissed,
  probeLocalOfflineAvailability,
  readOfflineDiscoverabilitySnapshot,
  setOfflineDiscoverabilityDismissed,
  type OfflineCanonicalEntry,
  type OfflineCanonicalInflection,
  type OfflinePackDefinition,
  type PackShardManifestItem,
  type PacksManifest,
  type StorageLike,
} from './index';

function sha256(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function makeMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

function makeEntry(headword: string, meaningVi: string, partOfSpeech: OfflineCanonicalEntry['partOfSpeech'] = 'noun'): OfflineCanonicalEntry {
  return {
    id: `le4a:entry:${headword}`,
    recordType: 'lexical',
    headword,
    normalizedHeadword: headword.toLowerCase(),
    displayForms: [headword],
    headwordAliases: [],
    partOfSpeech,
    originalPartOfSpeech: [partOfSpeech ?? 'noun'],
    senses: [
      {
        id: `le4a:sense:${headword}:1`,
        meaningVi,
        vietnameseMeanings: [
          {
            text: meaningVi,
            rawText: meaningVi,
            sourceRepo: 'thichhoc-dict',
            sourceRecordId: `th-${headword}`,
            trustTier: 1,
            isPrimary: true,
            isSelfEchoMeaning: false,
          },
        ],
        definitionEn: `Definition for ${headword}`,
        englishDefinitions: [
          {
            text: `Definition for ${headword}`,
            sourceRepo: 'thichhoc-dict',
            sourceRecordId: `th-${headword}`,
            alignmentStatus: 'matched',
          },
        ],
        unalignedDefinitionsEn: [],
        examples: [],
        agreementCount: 1,
        trustTier: 1,
        confidenceProvenance: [
          {
            sourceRepo: 'thichhoc-dict',
            sourceRecordId: `th-${headword}`,
            sourceMethod: 'wiktionary',
            llmConfidence: null,
          },
        ],
        sourceRefs: [
          {
            sourceRepo: 'thichhoc-dict',
            sourceRecordId: `th-${headword}`,
            license: 'CC BY-SA 4.0',
            originalPartOfSpeech: partOfSpeech ?? 'noun',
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
    pronunciations: [],
    sourceRefs: [
      {
        sourceRepo: 'thichhoc-dict',
        sourceRecordId: `th-${headword}`,
        license: 'CC BY-SA 4.0',
        originalPartOfSpeech: partOfSpeech ?? 'noun',
        legalHoldStatus: 'cc_by_sa_4_0_compatible',
        sourceMethod: 'wiktionary',
        llmConfidence: null,
        flags: [],
      },
    ],
    qualityFlags: [],
    legalHoldStatuses: ['cc_by_sa_4_0_compatible'],
    containsUnresolvedProvenance: false,
    freqTier: 2,
    freq: 400,
    license: 'CC BY-SA 4.0',
  };
}

function buildTestPackFixture() {
  const files = new Map<string, Uint8Array>();
  const datasetVersion = '4B0.1.0-clean-core';
  const packVersion = '4B3B.1.0';

  const makeShard = (
    packId: string,
    shardSuffix: string,
    kind: 'entries' | 'inflections',
    records: Array<OfflineCanonicalEntry | OfflineCanonicalInflection>
  ): PackShardManifestItem => {
    const shardId = `${packId}:${shardSuffix}`;
    const relativePath = `packs/${packId}/${shardSuffix}.jsonl.gz`;
    const jsonl = records.map((r) => JSON.stringify(r)).join('\n') + '\n';
    const raw = new Uint8Array(Buffer.from(jsonl, 'utf8'));
    const gz = new Uint8Array(zlib.gzipSync(raw, { level: 9 }));
    files.set(`/dict-pack/${relativePath}`, gz);
    return {
      shardId,
      packId,
      kind,
      relativePath,
      prefixStart: 'a',
      prefixEnd: 'z',
      minKey: 'a',
      maxKey: 'z',
      recordCount: records.length,
      uncompressedBytes: raw.byteLength,
      gzipBytes: gz.byteLength,
      uncompressedSha256: sha256(raw),
      gzipSha256: sha256(gz),
    };
  };

  const coreEntryShard = makeShard('core-single-word', 'e-hello', 'entries', [
    makeEntry('hello', 'xin chào', 'interjection'),
  ]);
  const suppEntryShard = makeShard('expressions-koreader', 'e-all', 'entries', [
    makeEntry('by the way', 'nhân tiện', 'phrase'),
  ]);

  const attr = {
    license: 'CC BY-SA 4.0' as const,
    excludedSources: ['skypediacode-en-vi'],
    attributionNotice: 'Adapted from thichhoc-dict & KOReader EN-VI under CC BY-SA 4.0.',
    sources: [
      {
        name: 'Từ điển Anh–Việt thichhoc.com (thichhoc-dict)',
        repo: 'thichhoc-dict' as const,
        url: 'https://github.com/thichhoc-org/thichhoc-dict',
        license: 'CC BY-SA 4.0',
      },
    ],
  };

  const corePack: OfflinePackDefinition = {
    packId: 'core-single-word',
    displayName: 'Từ điển cốt lõi Anh–Việt (Từ đơn)',
    description: 'Core single words',
    packKind: 'base_segment',
    classificationRule: 'wordCount === 1',
    classificationConfidence: 'high',
    recommendedDefault: true,
    datasetVersion,
    packVersion,
    license: 'CC BY-SA 4.0',
    entryCount: 1,
    senseCount: 1,
    inflectionCount: 0,
    requiredShardIds: [coreEntryShard.shardId],
    dependencies: [],
    compressedSizeBytes: coreEntryShard.gzipBytes,
    uncompressedSizeBytes: coreEntryShard.uncompressedBytes,
    estimatedStorageSizeBytes: Math.ceil(coreEntryShard.uncompressedBytes * 1.5),
    shardCount: 1,
    sha256: sha256(Buffer.from('core')),
    attribution: attr,
    shards: [coreEntryShard],
  };

  const suppPack: OfflinePackDefinition = {
    packId: 'expressions-koreader',
    displayName: 'Cụm giao tiếp & Tục ngữ (KOReader)',
    description: 'KOReader phrases',
    packKind: 'base_segment',
    classificationRule: 'partOfSpeech === "phrase"',
    classificationConfidence: 'native_pos_heterogeneous',
    recommendedDefault: false,
    datasetVersion,
    packVersion,
    license: 'CC BY-SA 4.0',
    entryCount: 1,
    senseCount: 1,
    inflectionCount: 0,
    requiredShardIds: [suppEntryShard.shardId],
    dependencies: [],
    compressedSizeBytes: suppEntryShard.gzipBytes,
    uncompressedSizeBytes: suppEntryShard.uncompressedBytes,
    estimatedStorageSizeBytes: Math.ceil(suppEntryShard.uncompressedBytes * 1.5),
    shardCount: 1,
    sha256: sha256(Buffer.from('expr')),
    attribution: attr,
    shards: [suppEntryShard],
  };

  const fullPack: OfflinePackDefinition = {
    packId: 'full-offline-dictionary',
    displayName: 'Toàn bộ từ điển offline Anh–Việt',
    description: 'Full bundle',
    packKind: 'composite_bundle',
    classificationRule: 'union',
    classificationConfidence: 'high',
    recommendedDefault: false,
    datasetVersion,
    packVersion,
    license: 'CC BY-SA 4.0',
    entryCount: 2,
    senseCount: 2,
    inflectionCount: 0,
    requiredShardIds: [coreEntryShard.shardId, suppEntryShard.shardId],
    dependencies: ['core-single-word', 'expressions-koreader'],
    compressedSizeBytes: coreEntryShard.gzipBytes + suppEntryShard.gzipBytes,
    uncompressedSizeBytes: coreEntryShard.uncompressedBytes + suppEntryShard.uncompressedBytes,
    estimatedStorageSizeBytes: Math.ceil(
      (coreEntryShard.uncompressedBytes + suppEntryShard.uncompressedBytes) * 1.5
    ),
    shardCount: 2,
    sha256: sha256(Buffer.from('full')),
    attribution: attr,
    shards: [],
  };

  const manifest: PacksManifest = {
    schemaVersion: 'lookeng-offline-packs-4b3b.v1',
    datasetVersion,
    packVersion,
    license: 'CC BY-SA 4.0',
    activePayloadFormat: 'canonical_entry_jsonl_gz',
    attribution: attr,
    sizeEstimationMethodology: {
      compressedSizeBytes: 'exact',
      uncompressedSizeBytes: 'exact',
      estimatedStorageSizeBytes: '1.5x',
    },
    packs: [corePack, suppPack, fullPack],
    deferredCategories: [],
  };

  files.set('/dict-pack/packs-manifest.json', new TextEncoder().encode(JSON.stringify(manifest)));
  return { files };
}

test('Phase 4B-3D discoverability performs zero network requests when reading empty state and building no-packs prompt', async () => {
  const { files } = buildTestPackFixture();
  let networkCalls = 0;
  const fetchFn: typeof fetch = async (input) => {
    networkCalls += 1;
    const url = String(input);
    const body = files.get(url);
    return body
      ? new Response(body.slice().buffer, { status: 200 })
      : new Response(null, { status: 404 });
  };

  const engine = new OfflineDictionaryEngine({
    storage: createInMemoryOfflineDictStorage(),
    fetchFn,
    isOnlineFn: () => true,
  });

  const snapshot = await readOfflineDiscoverabilitySnapshot(engine);
  assert.equal(networkCalls, 0, 'Discoverability snapshot must never issue network requests');
  assert.equal(snapshot.installedShardCount, 0);
  assert.equal(snapshot.installedBasePacks.length, 0);
  assert.equal(snapshot.hasManifestMetadata, false);

  const model = buildHomeDiscoverabilityModel({
    snapshot,
    isOnline: true,
    dismissed: false,
  });
  assert.equal(model.mode, 'no_packs');
  assert.equal(model.title, 'Tra từ khi không có mạng');
  assert.equal(model.settingsRoute, OFFLINE_DICTIONARY_SETTINGS_ROUTE);
  assert.equal(model.isPromptToDownload, true);
  assert.equal(model.canDismiss, true);

  // Offline state clarifies download requires connectivity without hiding personal vocab note
  const offlineModel = buildHomeDiscoverabilityModel({
    snapshot,
    isOnline: false,
    dismissed: true,
  });
  assert.equal(offlineModel.mode, 'no_packs');
  assert.match(offlineModel.description, /ngoại tuyến/i);
  assert.equal(offlineModel.canDismiss, false);
});

test('Phase 4B-3D reflects installed core and supplementary packs accurately after install and removal', async () => {
  const { files } = buildTestPackFixture();
  let networkCalls = 0;
  const fetchFn: typeof fetch = async (input) => {
    networkCalls += 1;
    const url = String(input);
    const body = files.get(url);
    return body
      ? new Response(body.slice().buffer, { status: 200 })
      : new Response(null, { status: 404 });
  };

  const engine = new OfflineDictionaryEngine({
    storage: createInMemoryOfflineDictStorage(),
    fetchFn,
    isOnlineFn: () => true,
  });

  // Install supplementary pack first
  const suppInstall = await engine.installOfflinePack('expressions-koreader');
  assert.equal(suppInstall.ok, true);

  const callsAfterInstall = networkCalls;
  const suppSnapshot = await readOfflineDiscoverabilitySnapshot(engine);
  assert.equal(networkCalls, callsAfterInstall, 'Snapshot must reuse cached manifest & IndexedDB only');
  assert.equal(suppSnapshot.installedBasePacks.length, 1);
  assert.equal(suppSnapshot.installedBasePacks[0].packId, 'expressions-koreader');
  assert.equal(suppSnapshot.allBasePacksInstalled, false);

  const suppHome = buildHomeDiscoverabilityModel({
    snapshot: suppSnapshot,
    isOnline: true,
    dismissed: false,
  });
  assert.equal(suppHome.mode, 'packs_ready');
  assert.equal(suppHome.isPromptToDownload, false);
  assert.match(suppHome.description, /Cụm giao tiếp & Tục ngữ \(KOReader\)/);

  // Install core pack -> all base packs in fixture now installed -> all_ready
  const coreInstall = await engine.installOfflinePack('core-single-word');
  assert.equal(coreInstall.ok, true);
  const fullSnapshot = await readOfflineDiscoverabilitySnapshot(engine);
  assert.equal(fullSnapshot.allBasePacksInstalled, true);
  const fullHome = buildHomeDiscoverabilityModel({
    snapshot: fullSnapshot,
    isOnline: true,
    dismissed: false,
  });
  assert.equal(fullHome.mode, 'all_ready');

  // Remove core pack -> reflects removal cleanly without stale state
  const removeRes = await engine.removeOfflinePack('core-single-word');
  assert.equal(removeRes.removed, true);
  const postRemoveSnapshot = await readOfflineDiscoverabilitySnapshot(engine);
  assert.equal(postRemoveSnapshot.allBasePacksInstalled, false);
  assert.deepEqual(
    postRemoveSnapshot.installedBasePacks.map((p) => p.packId),
    ['expressions-koreader']
  );

  // Remove supplementary pack -> reverts cleanly to no_packs
  await engine.removeOfflinePack('expressions-koreader');
  const emptySnapshot = await readOfflineDiscoverabilitySnapshot(engine);
  assert.equal(emptySnapshot.installedShardCount, 0);
  assert.equal(emptySnapshot.installedBasePacks.length, 0);
});

test('Phase 4B-3D probes local offline availability with zero network calls and never guesses uninstalled packs', async () => {
  const { files } = buildTestPackFixture();
  let networkCalls = 0;
  const fetchFn: typeof fetch = async (input) => {
    networkCalls += 1;
    const url = String(input);
    const body = files.get(url);
    return body
      ? new Response(body.slice().buffer, { status: 200 })
      : new Response(null, { status: 404 });
  };

  const engine = new OfflineDictionaryEngine({
    storage: createInMemoryOfflineDictStorage(),
    fetchFn,
    isOnlineFn: () => true,
  });

  await engine.installOfflinePack('core-single-word');
  const snapshot = await readOfflineDiscoverabilitySnapshot(engine);
  const callsBaseline = networkCalls;

  // 1. Online lookup for "hello" -> available in installed core-single-word
  const helloAvail = await probeLocalOfflineAvailability({
    term: 'hello',
    mode: 'vi',
    sourceLayer: 'online_api',
    snapshot,
    engine,
  });
  assert.equal(networkCalls, callsBaseline, 'Local availability probe must never hit the network');
  assert.equal(helloAvail, 'available_offline');

  const helloHint = buildLookupDiscoverabilityModel({
    snapshot,
    lookupStatus: 'found',
    availability: helloAvail,
    isOnline: true,
    dismissed: false,
  });
  assert.equal(helloHint.mode, 'none', 'No download prompt when word is already available offline');

  // 2. Online lookup for "by the way" (in uninstalled pack) OR unknown phrase "make a decision"
  const phraseAvail = await probeLocalOfflineAvailability({
    term: 'by the way',
    mode: 'vi',
    sourceLayer: 'online_api',
    snapshot,
    engine,
  });
  assert.equal(networkCalls, callsBaseline);
  assert.equal(phraseAvail, 'not_in_installed_packs');

  const phraseHint = buildLookupDiscoverabilityModel({
    snapshot,
    lookupStatus: 'found',
    availability: phraseAvail,
    isOnline: true,
    dismissed: false,
  });
  assert.equal(phraseHint.mode, 'not_installed_hint');
  assert.equal(phraseHint.settingsRoute, OFFLINE_DICTIONARY_SETTINGS_ROUTE);
  // Ensure hint does NOT guess a specific pack name
  assert.doesNotMatch(phraseHint.description, /KOReader|phrasal-verbs-open|extended-multiword/i);

  // 3. Curated local expression fast path -> always available offline
  const localExprAvail = await probeLocalOfflineAvailability({
    term: 'give up',
    mode: 'vi',
    sourceLayer: 'local_expressions',
    snapshot,
    engine,
  });
  assert.equal(localExprAvail, 'available_offline');
});

test('Phase 4B-3D dismissal persists safely without hiding unavailable_offline or touching TraTuDB', () => {
  const memStore = makeMemoryStorage();
  assert.equal(getOfflineDiscoverabilityDismissed(memStore), false);
  setOfflineDiscoverabilityDismissed(true, memStore);
  assert.equal(getOfflineDiscoverabilityDismissed(memStore), true);

  const emptySnapshot = {
    installedShardCount: 0,
    entryRecordCount: 0,
    inflectionRecordCount: 0,
    installedBasePacks: [],
    totalBasePackCount: 4,
    hasFullBundleInstalled: false,
    allBasePacksInstalled: false,
    hasManifestMetadata: true,
    activeDatasetVersion: null,
  };

  // Dismissed online lookup hint stops nagging
  const dismissedLookupHint = buildLookupDiscoverabilityModel({
    snapshot: emptySnapshot,
    lookupStatus: 'found',
    availability: 'not_in_installed_packs',
    isOnline: true,
    dismissed: true,
  });
  assert.equal(dismissedLookupHint.mode, 'none');

  // TraTuDB stays isolated (only learner tables, no offline pack tables)
  assert.equal(
    traTuDb.tables.some((t) => t.name === 'packs' || t.name === 'shards'),
    false
  );
  assert.equal(
    traTuDb.tables.some((t) => t.name === 'vocabEntries'),
    true
  );
});
