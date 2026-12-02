import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import zlib from 'node:zlib';
import { db as traTuDb } from '../db';
import {
  LookEngOfflineDictDB,
  OFFLINE_DICT_DB_NAME,
  OFFLINE_DICT_DB_SCHEMA_VERSION,
  OfflineDictionaryEngine,
  classifyPackInstallError,
  createInMemoryOfflineDictStorage,
  parseManifestJson,
  parsePacksManifestJson,
  resolvePackDependencies,
  verifyDecompressAndParseShard,
  type OfflineCanonicalEntry,
  type OfflineCanonicalInflection,
  type OfflinePackDefinition,
  type PackShardManifestItem,
  type PacksManifest,
  type ShardManifest,
  type ShardManifestItem,
} from './index';

function sha256Buf(buf: Uint8Array): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function makeEntry(id: string, headword: string, meaningVi = 'nghĩa thử'): OfflineCanonicalEntry {
  return {
    id,
    recordType: 'lexical',
    headword,
    normalizedHeadword: headword.toLowerCase(),
    displayForms: [headword],
    headwordAliases: [],
    partOfSpeech: 'noun',
    originalPartOfSpeech: ['noun'],
    senses: [
      {
        id: `${id}:s1`,
        meaningVi,
        vietnameseMeanings: [
          {
            text: meaningVi,
            rawText: meaningVi,
            sourceRepo: 'thichhoc-dict',
            sourceRecordId: `${id}:src`,
            trustTier: 1,
            isPrimary: true,
            isSelfEchoMeaning: false,
          },
        ],
        definitionEn: `definition of ${headword}`,
        englishDefinitions: [
          {
            text: `definition of ${headword}`,
            sourceRepo: 'thichhoc-dict',
            sourceRecordId: `${id}:src`,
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
            sourceRecordId: `${id}:src`,
            sourceMethod: 'wiktionary',
            llmConfidence: null,
          },
        ],
        sourceRefs: [
          {
            sourceRepo: 'thichhoc-dict',
            sourceRecordId: `${id}:src`,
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
    pronunciations: [],
    sourceRefs: [
      {
        sourceRepo: 'thichhoc-dict',
        sourceRecordId: `${id}:src`,
        license: 'CC BY-SA 4.0',
        originalPartOfSpeech: 'noun',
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
    freq: 500,
    license: 'CC BY-SA 4.0',
  };
}

function makeInflection(
  id: string,
  variant: string,
  lemma: string,
  canonicalEntryId: string
): OfflineCanonicalInflection {
  return {
    id,
    normalizedVariant: variant.toLowerCase(),
    displayVariant: variant,
    normalizedLemma: lemma.toLowerCase(),
    displayLemma: lemma,
    canonicalEntryId,
    partOfSpeech: 'noun',
    sourceRepo: 'thichhoc-dict',
    sourceRecordIds: [`${id}:src`],
    qualityTier: 'canonical',
    variantType: 'regular_or_irregular_inflection',
    provenanceRule: 'plural_s',
    qualityFlags: [],
    legalHoldStatus: 'cc_by_sa_4_0_compatible',
  };
}

function buildShardBytes(
  records: Array<OfflineCanonicalEntry | OfflineCanonicalInflection>
): {
  rawBuf: Buffer;
  gzBuf: Buffer;
  rawSha: string;
  gzSha: string;
} {
  const rawText = records.map((r) => JSON.stringify(r)).join('\n') + '\n';
  const rawBuf = Buffer.from(rawText, 'utf8');
  const gzBuf = zlib.gzipSync(rawBuf, { level: 9 });
  return {
    rawBuf,
    gzBuf,
    rawSha: sha256Buf(rawBuf),
    gzSha: sha256Buf(gzBuf),
  };
}

function buildPackItem(
  files: Map<string, Uint8Array>,
  packId: string,
  shardId: string,
  kind: 'entries' | 'inflections',
  prefixStart: string,
  prefixEnd: string,
  records: Array<OfflineCanonicalEntry | OfflineCanonicalInflection>,
  versionTag = 'v1'
): PackShardManifestItem {
  const { rawBuf, gzBuf, rawSha, gzSha } = buildShardBytes(records);
  const shortName = shardId.split(':').pop() ?? shardId;
  const relativePath = `packs/${packId}/${kind}/${versionTag}-${shortName}.jsonl.gz`;
  files.set(`/dict-pack/${relativePath}`, new Uint8Array(gzBuf));
  const keys = records
    .map((r) => ('normalizedHeadword' in r ? r.normalizedHeadword : r.normalizedVariant))
    .sort();
  return {
    shardId,
    packId,
    kind,
    relativePath,
    prefixStart,
    prefixEnd,
    minKey: keys[0] ?? prefixStart,
    maxKey: keys[keys.length - 1] ?? prefixEnd,
    recordCount: records.length,
    uncompressedBytes: rawBuf.byteLength,
    gzipBytes: gzBuf.byteLength,
    uncompressedSha256: rawSha,
    gzipSha256: gzSha,
  };
}

function buildManifestShardItem(
  files: Map<string, Uint8Array>,
  shardId: string,
  kind: 'entries' | 'inflections',
  prefixStart: string,
  prefixEnd: string,
  records: Array<OfflineCanonicalEntry | OfflineCanonicalInflection>,
  versionTag = 'v1'
): ShardManifestItem {
  const { rawBuf, gzBuf, rawSha, gzSha } = buildShardBytes(records);
  const relativePath = `${kind}/${versionTag}-${shardId}.jsonl.gz`;
  files.set(`/dict-pack/${relativePath}`, new Uint8Array(gzBuf));
  const keys = records
    .map((r) => ('normalizedHeadword' in r ? r.normalizedHeadword : r.normalizedVariant))
    .sort();
  return {
    shardId,
    kind,
    relativePath,
    prefixStart,
    prefixEnd,
    minKey: keys[0] ?? prefixStart,
    maxKey: keys[keys.length - 1] ?? prefixEnd,
    recordCount: records.length,
    uncompressedBytes: rawBuf.byteLength,
    gzipBytes: gzBuf.byteLength,
    uncompressedSha256: rawSha,
    gzipSha256: gzSha,
  };
}

function bytesResponse(bytes: Uint8Array, status = 200): Response {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Response(copy.buffer, { status });
}

function makeAttribution(datasetVersion: string) {
  return {
    license: 'CC BY-SA 4.0',
    attributionNotice: `Test clean core (${datasetVersion})`,
    excludedSources: ['skypediacode-en-vi'],
    sources: [
      {
        repo: 'thichhoc-dict' as const,
        name: 'ThichHoc Dict',
        url: 'https://example.org/thichhoc',
        license: 'CC BY-SA 4.0',
      },
    ],
  };
}

function makePackDef(
  packId: string,
  packKind: OfflinePackDefinition['packKind'],
  shards: PackShardManifestItem[],
  dependencies: string[] = [],
  datasetVersion = '4B0.1.0-test'
): OfflinePackDefinition {
  const inlineShards = packKind === 'composite_bundle' ? [] : shards;
  const uncompressedSizeBytes = shards.reduce((a, s) => a + s.uncompressedBytes, 0);
  const compressedSizeBytes = shards.reduce((a, s) => a + s.gzipBytes, 0);
  return {
    packId,
    displayName: packId,
    description: `Test ${packId}`,
    packKind,
    classificationRule: 'test_rule',
    classificationConfidence: 'high',
    recommendedDefault: packId === 'core-single-word',
    datasetVersion,
    packVersion: '1.0.0',
    license: 'CC BY-SA 4.0',
    entryCount: shards.filter((s) => s.kind === 'entries').reduce((a, s) => a + s.recordCount, 0),
    senseCount: shards.filter((s) => s.kind === 'entries').reduce((a, s) => a + s.recordCount, 0),
    inflectionCount: shards
      .filter((s) => s.kind === 'inflections')
      .reduce((a, s) => a + s.recordCount, 0),
    requiredShardIds: shards.map((s) => s.shardId),
    dependencies,
    compressedSizeBytes,
    uncompressedSizeBytes,
    estimatedStorageSizeBytes: Math.ceil(uncompressedSizeBytes * 1.35),
    shardCount: shards.length,
    sha256: sha256Buf(Buffer.from(shards.map((s) => s.uncompressedSha256).join('|'))),
    attribution: makeAttribution(datasetVersion),
    shards: inlineShards,
  };
}

function createSyntheticDataset(datasetVersion = '4B0.1.0-test') {
  const files = new Map<string, Uint8Array>();

  const coreE1 = buildPackItem(files, 'core-single-word', 'core-single-word:e-a', 'entries', 'a', 'az', [
    makeEntry('e:apple', 'apple', 'quả táo'),
  ]);
  const coreE2 = buildPackItem(files, 'core-single-word', 'core-single-word:e-b', 'entries', 'b', 'bz', [
    makeEntry('e:book', 'book', 'quyển sách'),
  ]);
  const coreI1 = buildPackItem(
    files,
    'core-single-word',
    'core-single-word:i-a',
    'inflections',
    'a',
    'az',
    [makeInflection('i:apples', 'apples', 'apple', 'e:apple')]
  );
  const exprE1 = buildPackItem(
    files,
    'expressions-koreader',
    'expressions-koreader:e-a',
    'entries',
    'a',
    'az',
    [makeEntry('e:about_to', 'about to', 'sắp sửa')]
  );

  const corePack = makePackDef(
    'core-single-word',
    'base_segment',
    [coreE1, coreE2, coreI1],
    [],
    datasetVersion
  );
  const exprPack = makePackDef(
    'expressions-koreader',
    'base_segment',
    [exprE1],
    [],
    datasetVersion
  );
  const fullShards = [coreE1, coreE2, coreI1, exprE1];
  const fullPack = makePackDef(
    'full-offline-dictionary',
    'composite_bundle',
    fullShards,
    ['core-single-word', 'expressions-koreader'],
    datasetVersion
  );

  const packsManifest: PacksManifest = {
    schemaVersion: 'lookeng-offline-packs-4b3b.v1',
    datasetVersion,
    packVersion: '1.0.0',
    license: 'CC BY-SA 4.0',
    activePayloadFormat: 'canonical_entry_jsonl_gz',
    attribution: makeAttribution(datasetVersion),
    sizeEstimationMethodology: {
      compressedSizeBytes: 'exact sum of gzip bytes',
      uncompressedSizeBytes: 'exact sum of jsonl bytes',
      estimatedStorageSizeBytes: '1.35x uncompressed',
    },
    packs: [corePack, exprPack, fullPack],
    deferredCategories: [
      {
        categoryId: 'audio',
        proposedName: 'Audio',
        status: 'deferred_unreliable_in_clean_core',
        cleanCoreTaggedCount: 0,
        reason: 'not bundled',
        futureRequirement: 'none',
      },
    ],
  };

  const shardE1 = buildManifestShardItem(files, 'e-a', 'entries', 'a', 'az', [
    makeEntry('e:apple', 'apple', 'quả táo'),
  ]);
  const shardE2 = buildManifestShardItem(files, 'e-b', 'entries', 'b', 'bz', [
    makeEntry('e:book', 'book', 'quyển sách'),
  ]);
  const shardI1 = buildManifestShardItem(files, 'i-a', 'inflections', 'a', 'az', [
    makeInflection('i:apples', 'apples', 'apple', 'e:apple'),
  ]);

  const shardManifest: ShardManifest = {
    schemaVersion: 'lookeng-offline-pack-4b0.v1',
    datasetVersion,
    license: 'CC BY-SA 4.0',
    shardingStrategy: {
      algorithm: 'normalized_prefix_bucket',
      entryTargetMaxRecords: 1000,
      inflectionTargetMaxRecords: 1000,
      compression: 'gzip-level-9',
      workboxPrecache: false,
    },
    entryShards: [shardE1, shardE2],
    inflectionShards: [shardI1],
  };

  files.set('/dict-pack/packs-manifest.json', Buffer.from(JSON.stringify(packsManifest), 'utf8'));
  files.set('/dict-pack/shard-manifest.json', Buffer.from(JSON.stringify(shardManifest), 'utf8'));

  return { files, packsManifest, shardManifest };
}

test('1. LookEngOfflineDictDB v1 -> v2 schema isolation from TraTuDB', () => {
  const dictDb = new LookEngOfflineDictDB();
  assert.equal(dictDb.name, OFFLINE_DICT_DB_NAME);
  assert.equal(dictDb.verno, OFFLINE_DICT_DB_SCHEMA_VERSION);
  assert.equal(OFFLINE_DICT_DB_SCHEMA_VERSION, 2);
  assert.notEqual(dictDb.name, traTuDb.name);
  assert.equal(traTuDb.name, 'TraTuDB');

  const dictTables = dictDb.tables.map((t) => t.name).sort();
  assert.deepEqual(dictTables, ['entries', 'inflections', 'meta', 'packs', 'shards']);

  const traTuTables = traTuDb.tables.map((t) => t.name);
  assert.ok(traTuTables.includes('vocabEntries'));
  assert.ok(traTuTables.includes('favorites'));
  assert.ok(traTuTables.includes('history'));
  assert.ok(!traTuTables.includes('shards'));
  assert.ok(!traTuTables.includes('packs'));
});

test('2. Manifest hardening rejects duplicate shardIds, duplicate/self dependencies, circular deps, and bad deferredCategories', () => {
  const { shardManifest, packsManifest } = createSyntheticDataset();

  // Duplicate entry shardId
  const dupEntryManifest: ShardManifest = {
    ...shardManifest,
    entryShards: [shardManifest.entryShards[0], shardManifest.entryShards[0]],
  };
  assert.throws(() => parseManifestJson(dupEntryManifest), /Duplicate .*shardId/i);

  // Cross-kind duplicate shardId
  const crossDupManifest: ShardManifest = {
    ...shardManifest,
    inflectionShards: [
      {
        ...shardManifest.inflectionShards[0],
        shardId: shardManifest.entryShards[0].shardId,
      },
    ],
  };
  assert.throws(() => parseManifestJson(crossDupManifest), /Duplicate .*shardId/i);

  // Duplicate requiredShardId in pack
  const badReqPack: PacksManifest = {
    ...packsManifest,
    packs: packsManifest.packs.map((p) =>
      p.packId === 'core-single-word'
        ? { ...p, requiredShardIds: [p.requiredShardIds[0], p.requiredShardIds[0]] }
        : p
    ),
  };
  assert.throws(() => parsePacksManifestJson(badReqPack), /invalid or duplicate shardId/i);

  // Self dependency
  const selfDepPack: PacksManifest = {
    ...packsManifest,
    packs: packsManifest.packs.map((p) =>
      p.packId === 'core-single-word' ? { ...p, dependencies: ['core-single-word'] } : p
    ),
  };
  assert.throws(() => parsePacksManifestJson(selfDepPack), /self, or duplicate packId/i);

  // Non-object deferredCategories entry
  const badDeferred: PacksManifest = {
    ...packsManifest,
    deferredCategories: ['not-an-object' as unknown as PacksManifest['deferredCategories'][number]],
  };
  assert.throws(() => parsePacksManifestJson(badDeferred), /deferredCategories/i);

  // Circular dependencies detected at resolution time
  const circularManifest: PacksManifest = {
    ...packsManifest,
    packs: packsManifest.packs.map((p) => {
      if (p.packId === 'core-single-word') return { ...p, dependencies: ['expressions-koreader'] };
      if (p.packId === 'expressions-koreader') return { ...p, dependencies: ['core-single-word'] };
      return p;
    }),
  };
  assert.throws(() => resolvePackDependencies(circularManifest, 'core-single-word'), /Circular/i);
});

test('3. Codec hardening rejects gzipBytes mismatch, nested excluded sourceRefs, empty entry fields, and invalid inflection', async () => {
  const validEntry = makeEntry('e:valid', 'valid', 'hợp lệ');
  const { rawBuf, gzBuf, rawSha, gzSha } = buildShardBytes([validEntry]);

  const meta: ShardManifestItem = {
    shardId: 'e-v',
    kind: 'entries',
    relativePath: 'entries/e-v.jsonl.gz',
    prefixStart: 'v',
    prefixEnd: 'vz',
    minKey: 'valid',
    maxKey: 'valid',
    recordCount: 1,
    uncompressedBytes: rawBuf.byteLength,
    gzipBytes: gzBuf.byteLength,
    uncompressedSha256: rawSha,
    gzipSha256: gzSha,
  };

  // gzipBytes mismatch
  await assert.rejects(
    verifyDecompressAndParseShard(gzBuf, { ...meta, gzipBytes: gzBuf.byteLength + 10 }),
    /Gzip byte size mismatch/i
  );

  // Truncated gzip stream
  const truncated = gzBuf.subarray(0, Math.max(4, Math.floor(gzBuf.byteLength / 2)));
  await assert.rejects(
    verifyDecompressAndParseShard(truncated, {
      ...meta,
      gzipBytes: truncated.byteLength,
      gzipSha256: sha256Buf(truncated),
    }),
    /decompress/i
  );

  // Nested sense sourceRefs containing excluded skypediacode-en-vi
  const taintedEntry = makeEntry('e:tainted', 'tainted', 'bẩn');
  taintedEntry.senses[0].sourceRefs[0].sourceRepo =
    'skypediacode-en-vi' as unknown as OfflineCanonicalEntry['sourceRefs'][number]['sourceRepo'];
  const tainted = buildShardBytes([taintedEntry]);
  await assert.rejects(
    verifyDecompressAndParseShard(tainted.gzBuf, {
      ...meta,
      recordCount: 1,
      uncompressedBytes: tainted.rawBuf.byteLength,
      gzipBytes: tainted.gzBuf.byteLength,
      uncompressedSha256: tainted.rawSha,
      gzipSha256: tainted.gzSha,
    }),
    /excluded source/i
  );

  // Empty headword
  const emptyHw = makeEntry('e:empty', '   ', 'trống');
  const emptyPacked = buildShardBytes([emptyHw]);
  await assert.rejects(
    verifyDecompressAndParseShard(emptyPacked.gzBuf, {
      ...meta,
      recordCount: 1,
      uncompressedBytes: emptyPacked.rawBuf.byteLength,
      gzipBytes: emptyPacked.gzBuf.byteLength,
      uncompressedSha256: emptyPacked.rawSha,
      gzipSha256: emptyPacked.gzSha,
    }),
    /Malformed entry fields/i
  );

  // Invalid inflection canonicalEntryId
  const badInfl = makeInflection('i:bad', 'tests', 'test', '   ');
  const badInflPacked = buildShardBytes([badInfl]);
  await assert.rejects(
    verifyDecompressAndParseShard(badInflPacked.gzBuf, {
      ...meta,
      shardId: 'i-b',
      kind: 'inflections',
      recordCount: 1,
      uncompressedBytes: badInflPacked.rawBuf.byteLength,
      gzipBytes: badInflPacked.gzBuf.byteLength,
      uncompressedSha256: badInflPacked.rawSha,
      gzipSha256: badInflPacked.gzSha,
    }),
    /Malformed inflection fields/i
  );
});

test('4. Stale interrupted downloading pack record recovers on reload/reopen without phantom lock', async () => {
  const { files, packsManifest } = createSyntheticDataset();
  const storage = createInMemoryOfflineDictStorage();

  const engine = new OfflineDictionaryEngine({
    storage,
    assetBaseUrl: '/dict-pack/',
    fetchFn: async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      const hit = files.get(url);
      return hit ? bytesResponse(hit) : new Response('not found', { status: 404 });
    },
    isOnlineFn: () => true,
  });

  // Case A: Crash left a pack in `status: 'downloading'` with 0 committed shards + orphan composite downloading record
  await storage.putPack({
    pk: `${packsManifest.datasetVersion}:core-single-word`,
    packId: 'core-single-word',
    datasetVersion: packsManifest.datasetVersion,
    packVersion: '1.0.0',
    packKind: 'base_segment',
    status: 'downloading',
    requiredShardIds: packsManifest.packs[0].requiredShardIds,
    installedShardIds: [],
    dependencies: [],
    sha256: packsManifest.packs[0].sha256,
    installedAt: null,
    lastUpdatedAt: 1000,
  });
  await storage.putPack({
    pk: `${packsManifest.datasetVersion}:full-offline-dictionary`,
    packId: 'full-offline-dictionary',
    datasetVersion: packsManifest.datasetVersion,
    packVersion: '1.0.0',
    packKind: 'composite_bundle',
    status: 'downloading',
    requiredShardIds: packsManifest.packs[2].requiredShardIds,
    installedShardIds: [],
    dependencies: ['core-single-word', 'expressions-koreader'],
    sha256: packsManifest.packs[2].sha256,
    installedAt: null,
    lastUpdatedAt: 1000,
  });

  const statusRes = await engine.getPackStatus('core-single-word');
  assert.equal(statusRes.ok, true);
  if (!statusRes.ok) return;
  assert.equal(statusRes.summary.status, 'failed');
  assert.equal(statusRes.summary.record?.lastErrorCode, 'interrupted');
  assert.equal(statusRes.summary.canRemoveSafely, true);
  assert.deepEqual(statusRes.summary.dependentInstalledPackIds, []);

  const uiErr = classifyPackInstallError(statusRes.summary.record?.lastErrorCode, null, {
    hasValidatedPartialShards: false,
  });
  assert.equal(uiErr.category, 'network');
  assert.equal(uiErr.canRetry, true);

  // Removing after crash should NOT be blocked by the dead 0-shard composite record
  const remRes = await engine.removeOfflinePack('core-single-word');
  assert.equal(remRes.removed, true);

  // Now retry install completes cleanly from scratch
  const retryRes = await engine.installOfflinePack('core-single-word');
  assert.equal(retryRes.ok, true);
  assert.equal(retryRes.status, 'installed');
});

test('5. Pre-aborted signal, QuotaExceededError in storage metadata writes, and DB failure resilience', async () => {
  const { files } = createSyntheticDataset();
  const baseStorage = createInMemoryOfflineDictStorage();

  // Abort before start
  const abortController = new AbortController();
  abortController.abort();
  const abortEngine = new OfflineDictionaryEngine({
    storage: baseStorage,
    assetBaseUrl: '/dict-pack/',
    fetchFn: async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      const hit = files.get(url);
      return hit ? bytesResponse(hit) : new Response('not found', { status: 404 });
    },
    isOnlineFn: () => true,
  });
  const abortedRes = await abortEngine.installOfflinePack('expressions-koreader', {
    signal: abortController.signal,
  });
  assert.equal(abortedRes.ok, false);
  assert.equal(abortedRes.errorCode, 'aborted');

  // QuotaExceededError during putPack (metadata write after shard import)
  let throwQuotaOnPutPack = true;
  const quotaPackStorage: typeof baseStorage = {
    ...baseStorage,
    async putPack(rec) {
      if (throwQuotaOnPutPack && rec.status === 'installed') {
        const err = new Error('Storage quota exhausted on putPack');
        err.name = 'QuotaExceededError';
        throw err;
      }
      return baseStorage.putPack(rec);
    },
  };
  const quotaEngine = new OfflineDictionaryEngine({
    storage: quotaPackStorage,
    assetBaseUrl: '/dict-pack/',
    fetchFn: async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      const hit = files.get(url);
      return hit ? bytesResponse(hit) : new Response('not found', { status: 404 });
    },
    isOnlineFn: () => true,
  });

  const quotaFail = await quotaEngine.installOfflinePack('expressions-koreader');
  assert.equal(quotaFail.ok, false);
  assert.equal(quotaFail.errorCode, 'quota_exceeded');
  assert.equal(quotaFail.status, 'partial');
  assert.equal(quotaFail.installedShardIds.length, 1);

  // Storage failure on removeOfflinePack returns structured storage_error
  throwQuotaOnPutPack = false;
  const brokenRemoveStorage: typeof baseStorage = {
    ...baseStorage,
    async getMeta() {
      throw new Error('DatabaseClosedError');
    },
  };
  const brokenRemoveEngine = new OfflineDictionaryEngine({
    storage: brokenRemoveStorage,
    assetBaseUrl: '/dict-pack/',
    fetchFn: async () => new Response('offline', { status: 503 }),
    isOnlineFn: () => false,
  });
  const removeErr = await brokenRemoveEngine.removeOfflinePack('expressions-koreader');
  assert.equal(removeErr.removed, false);
  assert.equal(removeErr.reason, 'storage_error');

  // Retry succeeds once storage error clears and preserves existing shard
  let downloadHits = 0;
  const retryEngine = new OfflineDictionaryEngine({
    storage: quotaPackStorage,
    assetBaseUrl: '/dict-pack/',
    fetchFn: async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (!url.endsWith('.json')) downloadHits += 1;
      const hit = files.get(url);
      return hit ? bytesResponse(hit) : new Response('not found', { status: 404 });
    },
    isOnlineFn: () => true,
  });
  const recovered = await retryEngine.installOfflinePack('expressions-koreader');
  assert.equal(recovered.ok, true);
  assert.equal(downloadHits, 0);
});

test('6. Corrupt decoded shard with missing rows auto-heals on install and lookup; orphaned staging auto-cleans', async () => {
  const { files, packsManifest } = createSyntheticDataset();
  const storage = createInMemoryOfflineDictStorage();

  const engine = new OfflineDictionaryEngine({
    storage,
    assetBaseUrl: '/dict-pack/',
    fetchFn: async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      const hit = files.get(url);
      return hit ? bytesResponse(hit) : new Response('not found', { status: 404 });
    },
    isOnlineFn: () => true,
  });

  // Install core pack first
  const installed = await engine.installOfflinePack('core-single-word');
  assert.equal(installed.ok, true);
  assert.equal(await storage.countEntries(packsManifest.datasetVersion), 2);

  // Simulate partial DB corruption: wipe entries rows for core-single-word:e-a while leaving shard metadata as decoded
  await storage.runImportTransaction(async (tx) => {
    await tx.deleteEntriesByShard(packsManifest.datasetVersion, 'core-single-word:e-a');
  });
  assert.equal(await storage.countEntriesByShard?.(packsManifest.datasetVersion, 'core-single-word:e-a'), 0);

  // Offline lookup detects corrupt shard metadata, cleans it up, and returns missing/not installed cleanly
  const lookupMiss = await engine.lookupHeadword('apple', { allowNetwork: false });
  assert.equal(lookupMiss.ok, false);
  assert.equal(await storage.getShard(packsManifest.datasetVersion, 'core-single-word:e-a'), undefined);

  // Re-installing core pack heals ONLY the missing/corrupt shard
  let shardFetches = 0;
  const healEngine = new OfflineDictionaryEngine({
    storage,
    assetBaseUrl: '/dict-pack/',
    fetchFn: async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/entries/') || url.includes('/inflections/')) shardFetches += 1;
      const hit = files.get(url);
      return hit ? bytesResponse(hit) : new Response('not found', { status: 404 });
    },
    isOnlineFn: () => true,
  });
  const healed = await healEngine.installOfflinePack('core-single-word');
  assert.equal(healed.ok, true);
  assert.equal(shardFetches, 1);
  const afterHealLookup = await healEngine.lookupHeadword('apple', { allowNetwork: false });
  assert.equal(afterHealLookup.ok, true);

  // Orphaned staging_update cleanup preserves active dataset
  await storage.runImportTransaction(async (tx) => {
    await tx.putShard({
      pk: '4B0.9.9-crashed:e-a',
      shardId: 'e-a',
      kind: 'entries',
      datasetVersion: '4B0.9.9-crashed',
      relativePath: 'entries/e-a.jsonl.gz',
      prefixStart: 'a',
      prefixEnd: 'az',
      minKey: 'apple',
      maxKey: 'apple',
      compressionFormat: 'gzip-level-9',
      decodeStatus: 'staged',
      recordCount: 1,
      checksumSha256: 'abc',
      gzipSha256: 'def',
      uncompressedBytes: 100,
      gzipBytes: 50,
      storageSizeBytes: 100,
      installedAt: 1,
      lastAccessedAt: 1,
      pinned: true,
    });
  });
  const currentState = await storage.getMeta('pack_state');
  await storage.putMeta({
    ...currentState!,
    stagedDatasetVersion: '4B0.9.9-crashed',
    installStatus: 'staging_update',
  });

  const statusSummary = await healEngine.getInstalledShardStatus();
  assert.equal(statusSummary.activeDatasetVersion, packsManifest.datasetVersion);
  assert.equal(statusSummary.stagedDatasetVersion, null);
  assert.equal(statusSummary.installStatus, 'partial_lazy');
  assert.equal((await storage.listShards('4B0.9.9-crashed')).length, 0);
  // Active working shard stays intact!
  const verifyApple = await healEngine.lookupHeadword('apple', { allowNetwork: false });
  assert.equal(verifyApple.ok, true);
});

test('7. Concurrent pack installs, pack-shard updates, atomic same-version rollback, version rollback & externally wiped DB recovery', async () => {
  const { files, packsManifest, shardManifest } = createSyntheticDataset('4B0.1.0-v1');
  const storage = createInMemoryOfflineDictStorage();

  const engine = new OfflineDictionaryEngine({
    storage,
    assetBaseUrl: '/dict-pack/',
    fetchFn: async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      const hit = files.get(url);
      return hit ? bytesResponse(hit) : new Response('not found', { status: 404 });
    },
    isOnlineFn: () => true,
  });

  // Concurrent install of base pack + overlapping composite pack
  const [resCore, resFull] = await Promise.all([
    engine.installOfflinePack('core-single-word'),
    engine.installOfflinePack('full-offline-dictionary'),
  ]);
  assert.equal(resCore.ok, true);
  assert.equal(resFull.ok, true);
  assert.equal(await storage.countEntries('4B0.1.0-v1'), 3); // apple, book, about to (no duplicates)

  // Test same-version atomic rollback when second shard checksum fails mid-update
  const updatedCoreE1 = buildPackItem(
    files,
    'core-single-word',
    'core-single-word:e-a',
    'entries',
    'a',
    'az',
    [makeEntry('e:apple', 'apple', 'táo đỏ mới')],
    'v1-patch'
  );
  const corruptCoreE2: PackShardManifestItem = {
    ...packsManifest.packs[0].shards[1],
    uncompressedSha256: '0'.repeat(64), // force checksum failure on shard #2
  };
  const badSameVersionManifest: PacksManifest = {
    ...packsManifest,
    packs: packsManifest.packs.map((p) =>
      p.packId === 'core-single-word'
        ? { ...p, shards: [updatedCoreE1, corruptCoreE2, p.shards[2]] }
        : p
    ),
  };
  files.set(
    '/dict-pack/packs-manifest.json',
    Buffer.from(JSON.stringify(badSameVersionManifest), 'utf8')
  );

  const failedSameVersionUpdate = await engine.stageAndActivateDatasetUpdate([
    'core-single-word:e-a',
    'core-single-word:e-b',
  ]);
  assert.equal(failedSameVersionUpdate.ok, false);
  assert.equal(failedSameVersionUpdate.rolledBack, true);

  // Original active entry MUST remain untouched after aborted same-version update!
  const beforeApple = await engine.lookupHeadword('apple', { allowNetwork: false });
  assert.equal(beforeApple.ok, true);
  if (beforeApple.ok) {
    assert.equal(beforeApple.entries[0]?.senses[0]?.meaningVi, 'quả táo');
  }

  // Test cross-version pack-shard update -> rollback
  const v2 = createSyntheticDataset('4B0.2.0-v2');
  const v2Apple = makeEntry('e:apple', 'apple', 'táo phiên bản 2');
  v2.packsManifest.packs[0].shards[0] = buildPackItem(
    v2.files,
    'core-single-word',
    'core-single-word:e-a',
    'entries',
    'a',
    'az',
    [v2Apple],
    'v2'
  );
  v2.files.set(
    '/dict-pack/packs-manifest.json',
    Buffer.from(JSON.stringify(v2.packsManifest), 'utf8')
  );
  v2.files.set(
    '/dict-pack/shard-manifest.json',
    Buffer.from(JSON.stringify(v2.shardManifest), 'utf8')
  );

  const v2Engine = new OfflineDictionaryEngine({
    storage,
    assetBaseUrl: '/dict-pack/',
    fetchFn: async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      const hit = v2.files.get(url);
      return hit ? bytesResponse(hit) : new Response('not found', { status: 404 });
    },
    isOnlineFn: () => true,
  });

  // Restore v1 manifest meta so rollbackDatasetVersion can verify full pack state
  await storage.putMeta({
    key: 'packs_manifest:4B0.1.0-v1',
    datasetVersion: '4B0.1.0-v1',
    dbSchemaVersion: OFFLINE_DICT_DB_SCHEMA_VERSION,
    installStatus: 'installed_full',
    packsManifest,
    lastUpdatedAt: Date.now(),
  });
  await storage.putMeta({
    key: 'manifest:4B0.1.0-v1',
    datasetVersion: '4B0.1.0-v1',
    dbSchemaVersion: OFFLINE_DICT_DB_SCHEMA_VERSION,
    installStatus: 'installed_full',
    manifest: shardManifest,
    lastUpdatedAt: Date.now(),
  });

  const updateOk = await v2Engine.stageAndActivateDatasetUpdate([
    'core-single-word:e-a',
    'core-single-word:e-b',
    'core-single-word:i-a',
    'expressions-koreader:e-a',
  ]);
  assert.equal(updateOk.ok, true);
  assert.equal(updateOk.activeDatasetVersion, '4B0.2.0-v2');
  assert.equal(updateOk.previousDatasetVersion, '4B0.1.0-v1');

  const v2AppleRes = await v2Engine.lookupHeadword('apple', { allowNetwork: false });
  assert.equal(v2AppleRes.ok, true);
  if (v2AppleRes.ok) {
    assert.equal(v2AppleRes.entries[0]?.senses[0]?.meaningVi, 'táo phiên bản 2');
  }

  // Rollback back to v1 and check installStatus is restored to installed_full
  const rb = await v2Engine.rollbackDatasetVersion();
  assert.equal(rb.ok, true);
  assert.equal(rb.activeDatasetVersion, '4B0.1.0-v1');
  const postRbStatus = await v2Engine.getInstalledShardStatus();
  assert.equal(postRbStatus.installStatus, 'installed_full');

  // External DB clear while RAM caches are warm: loadPacksManifest recovers by persisting cached manifest again
  await storage.clearAll();
  const reloadedPacks = await v2Engine.getAvailablePacks({ allowNetwork: true });
  assert.equal(reloadedPacks.ok, true);
  const persistedMeta = await storage.getMeta(`packs_manifest:${v2.packsManifest.datasetVersion}`);
  assert.ok(persistedMeta?.packsManifest);
});
