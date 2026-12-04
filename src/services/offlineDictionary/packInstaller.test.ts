import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import { db as traTuDb } from '../db';
import {
  OFFLINE_DICT_DB_NAME,
  OfflineDictionaryEngine,
  classifyPackInstallError,
  createInMemoryOfflineDictStorage,
  lookupDictionaryWithOfflineFallback,
  parsePacksManifestJson,
  resolvePackDependencies,
  type OfflineCanonicalEntry,
  type OfflineCanonicalInflection,
  type OfflinePackDefinition,
  type PackDownloadProgress,
  type PackShardManifestItem,
  type PacksManifest,
} from './index';

const ROOT_DIR = process.cwd();
const DICT_PACK_DIR = path.join(ROOT_DIR, 'public', 'dict-pack');
const PACKS_MANIFEST_PATH = path.join(DICT_PACK_DIR, 'packs-manifest.json');
const PACKS_SCHEMA_PATH = path.join(
  ROOT_DIR,
  'data-sources',
  'offline-dictionary-packs',
  'production-pack-manifest.schema.json'
);

function makeCanonicalEntry(overrides: Partial<OfflineCanonicalEntry> = {}): OfflineCanonicalEntry {
  return {
    id: overrides.id ?? 'le4a:entry:test1',
    recordType: 'lexical',
    headword: overrides.headword ?? 'sample',
    normalizedHeadword: overrides.normalizedHeadword ?? 'sample',
    displayForms: overrides.displayForms ?? [overrides.headword ?? 'sample'],
    headwordAliases: [],
    partOfSpeech: overrides.partOfSpeech ?? 'noun',
    originalPartOfSpeech: ['noun'],
    senses: overrides.senses ?? [
      {
        id: `${overrides.id ?? 'le4a:entry:test1'}:s1`,
        meaningVi: 'mẫu thử',
        vietnameseMeanings: [
          {
            text: 'mẫu thử',
            rawText: 'mẫu thử',
            sourceRepo: 'thichhoc-dict',
            sourceRecordId: 'th-1',
            trustTier: 1,
            isPrimary: true,
            isSelfEchoMeaning: false,
          },
        ],
        definitionEn: 'a representative part',
        englishDefinitions: [
          {
            text: 'a representative part',
            sourceRepo: 'thichhoc-dict',
            sourceRecordId: 'th-1',
            alignmentStatus: 'matched',
          },
        ],
        unalignedDefinitionsEn: [],
        examples: [],
        agreementCount: 2,
        trustTier: 1,
        confidenceProvenance: [
          {
            sourceRepo: 'thichhoc-dict',
            sourceRecordId: 'th-1',
            sourceMethod: 'wiktionary',
            llmConfidence: null,
          },
        ],
        sourceRefs: [
          {
            sourceRepo: 'thichhoc-dict',
            sourceRecordId: 'th-1',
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
    pronunciations: overrides.pronunciations ?? [],
    sourceRefs: overrides.sourceRefs ?? [
      {
        sourceRepo: 'thichhoc-dict',
        sourceRecordId: 'th-1',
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

function makeCanonicalInflection(
  overrides: Partial<OfflineCanonicalInflection> = {}
): OfflineCanonicalInflection {
  return {
    id: overrides.id ?? 'le4a:infl:test1',
    normalizedVariant: overrides.normalizedVariant ?? 'samples',
    displayVariant: overrides.displayVariant ?? 'samples',
    normalizedLemma: overrides.normalizedLemma ?? 'sample',
    displayLemma: overrides.displayLemma ?? 'sample',
    canonicalEntryId: overrides.canonicalEntryId ?? 'le4a:entry:test1',
    partOfSpeech: overrides.partOfSpeech ?? 'noun',
    sourceRepo: 'thichhoc-dict',
    sourceRecordIds: ['th-1'],
    qualityTier: overrides.qualityTier ?? 'canonical',
    variantType: 'regular_or_irregular_inflection',
    provenanceRule: 'plural_s',
    qualityFlags: [],
    legalHoldStatus: 'cc_by_sa_4_0_compatible',
  };
}

async function buildPackShardAsset(
  files: Map<string, Uint8Array>,
  packId: string,
  shardId: string,
  kind: 'entries' | 'inflections',
  prefixStart: string,
  prefixEnd: string,
  records: Array<OfflineCanonicalEntry | OfflineCanonicalInflection>
): Promise<PackShardManifestItem> {
  const filename = `${shardId.split(':').pop()}.jsonl.gz`;
  const relativePath = `packs/${packId}/${kind}/${filename}`;
  const rawText = records.map((r) => JSON.stringify(r)).join('\n') + '\n';
  const rawBuf = Buffer.from(rawText, 'utf8');
  const gzBuf = zlib.gzipSync(rawBuf, { level: 9 });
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
    uncompressedSha256: crypto.createHash('sha256').update(rawBuf).digest('hex'),
    gzipSha256: crypto.createHash('sha256').update(gzBuf).digest('hex'),
  };
}

function buildPackSha256(obj: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex');
}

async function buildSyntheticPackFixture(datasetVersion: string = '4B0.1.0-clean-core') {
  const files = new Map<string, Uint8Array>();

  const attr = {
    license: 'CC BY-SA 4.0',
    excludedSources: ['skypediacode-en-vi'],
    attributionNotice: 'Adapted from thichhoc-dict & KOReader EN-VI under CC BY-SA 4.0.',
    sources: [
      {
        name: 'Từ điển Anh–Việt thichhoc.com (thichhoc-dict)',
        repo: 'thichhoc-dict' as const,
        url: 'https://github.com/thichhoc-org/thichhoc-dict',
        license: 'CC BY-SA 4.0 (Adapted)',
      },
    ],
  };

  // Base pack 1: core-single-word (2 shards)
  const coreE1 = await buildPackShardAsset(
    files,
    'core-single-word',
    'core-single-word:e-a',
    'entries',
    'a',
    'a',
    [makeCanonicalEntry({ id: 'le4a:e:acorn', headword: 'acorn', normalizedHeadword: 'acorn' })]
  );
  const coreI1 = await buildPackShardAsset(
    files,
    'core-single-word',
    'core-single-word:i-a',
    'inflections',
    'a',
    'a',
    [
      makeCanonicalInflection({
        id: 'le4a:i:acorns',
        normalizedVariant: 'acorns',
        displayVariant: 'acorns',
        normalizedLemma: 'acorn',
        displayLemma: 'acorn',
        canonicalEntryId: 'le4a:e:acorn',
      }),
    ]
  );

  // Base pack 2: phrasal-verbs-open (3 shards for interruption/retry testing)
  const pvE1 = await buildPackShardAsset(
    files,
    'phrasal-verbs-open',
    'phrasal-verbs-open:e-a-g',
    'entries',
    'a',
    'g',
    [
      makeCanonicalEntry({
        id: 'le4a:e:give-up',
        headword: 'give up',
        normalizedHeadword: 'give up',
        partOfSpeech: 'verb',
      }),
    ]
  );
  const pvE2 = await buildPackShardAsset(
    files,
    'phrasal-verbs-open',
    'phrasal-verbs-open:e-h-z',
    'entries',
    'h',
    'z',
    [
      makeCanonicalEntry({
        id: 'le4a:e:look-up',
        headword: 'look up',
        normalizedHeadword: 'look up',
        partOfSpeech: 'verb',
      }),
    ]
  );
  const pvI1 = await buildPackShardAsset(
    files,
    'phrasal-verbs-open',
    'phrasal-verbs-open:i-all',
    'inflections',
    'a',
    'z',
    [
      makeCanonicalInflection({
        id: 'le4a:i:gave-up',
        normalizedVariant: 'gave up',
        displayVariant: 'gave up',
        normalizedLemma: 'give up',
        displayLemma: 'give up',
        canonicalEntryId: 'le4a:e:give-up',
        partOfSpeech: 'verb',
      }),
    ]
  );

  const makePackDef = (
    packId: string,
    shards: PackShardManifestItem[],
    dependencies: string[],
    allShardsForComposite?: PackShardManifestItem[]
  ): OfflinePackDefinition => {
    const effective = allShardsForComposite ?? shards;
    const rawTotal = effective.reduce((a, s) => a + s.uncompressedBytes, 0);
    const gzTotal = effective.reduce((a, s) => a + s.gzipBytes, 0);
    return {
      packId,
      displayName: packId,
      description: `Test pack ${packId}`,
      packKind: allShardsForComposite ? 'composite_bundle' : 'base_segment',
      classificationRule: packId,
      classificationConfidence: 'high',
      recommendedDefault: packId === 'core-single-word',
      datasetVersion,
      packVersion: '4B3B.1.0',
      license: 'CC BY-SA 4.0',
      entryCount: effective.filter((s) => s.kind === 'entries').reduce((a, s) => a + s.recordCount, 0),
      senseCount: effective.filter((s) => s.kind === 'entries').reduce((a, s) => a + s.recordCount, 0),
      inflectionCount: effective
        .filter((s) => s.kind === 'inflections')
        .reduce((a, s) => a + s.recordCount, 0),
      requiredShardIds: effective.map((s) => s.shardId),
      dependencies,
      compressedSizeBytes: gzTotal,
      uncompressedSizeBytes: rawTotal,
      estimatedStorageSizeBytes: Math.ceil(rawTotal * 1.5),
      shardCount: effective.length,
      sha256: buildPackSha256(effective.map((s) => s.shardId)),
      attribution: attr,
      shards: allShardsForComposite ? [] : shards,
    };
  };

  const pCore = makePackDef('core-single-word', [coreE1, coreI1], []);
  const pPhrasal = makePackDef('phrasal-verbs-open', [pvE1, pvE2, pvI1], []);
  const pFull = makePackDef(
    'full-offline-dictionary',
    [],
    ['core-single-word', 'phrasal-verbs-open'],
    [coreE1, coreI1, pvE1, pvE2, pvI1]
  );

  const manifest: PacksManifest = {
    schemaVersion: 'lookeng-offline-packs-4b3b.v1',
    datasetVersion,
    packVersion: '4B3B.1.0',
    license: 'CC BY-SA 4.0',
    activePayloadFormat: 'canonical_entry_jsonl_gz',
    attribution: attr,
    sizeEstimationMethodology: {
      compressedSizeBytes: 'Exact gzip byte sum',
      uncompressedSizeBytes: 'Exact UTF-8 JSONL byte sum',
      estimatedStorageSizeBytes: 'Math.ceil(uncompressedSizeBytes * 1.5)',
    },
    packs: [pCore, pPhrasal, pFull],
    deferredCategories: [],
  };

  files.set('/dict-pack/packs-manifest.json', new TextEncoder().encode(JSON.stringify(manifest)));
  return { manifest, files };
}

function createDiskFetch(baseDir: string) {
  const requestedUrls: string[] = [];
  const fetchFn = (async (input: RequestInfo | URL) => {
    const urlStr = String(input);
    requestedUrls.push(urlStr);
    const rel = urlStr.replace(/^\/dict-pack\/?/, '');
    const fullPath = path.join(baseDir, rel);
    if (!fs.existsSync(fullPath)) {
      return new Response('Not Found', { status: 404 });
    }
    return new Response(fs.readFileSync(fullPath), { status: 200 });
  }) as unknown as typeof fetch;
  return { fetchFn, requestedUrls };
}

test('1. Production packs-manifest.json validates against schema, canonical disk files, and attribution rules', () => {
  assert.equal(fs.existsSync(PACKS_SCHEMA_PATH), true, 'production schema file must exist');
  assert.equal(fs.existsSync(PACKS_MANIFEST_PATH), true, 'public/dict-pack/packs-manifest.json must exist');

  const schemaRaw = JSON.parse(fs.readFileSync(PACKS_SCHEMA_PATH, 'utf8'));
  assert.equal(schemaRaw.properties.schemaVersion.const, 'lookeng-offline-packs-4b3b.v1');

  const rawManifest = JSON.parse(fs.readFileSync(PACKS_MANIFEST_PATH, 'utf8'));
  const manifest = parsePacksManifestJson(rawManifest);

  assert.equal(manifest.schemaVersion, 'lookeng-offline-packs-4b3b.v1');
  assert.equal(manifest.datasetVersion, '6C.1.0-personal-slanglane');
  assert.equal(manifest.activePayloadFormat, 'canonical_entry_jsonl_gz');
  assert.equal(manifest.license, 'CC BY-SA 4.0');
  assert.equal(manifest.privatePersonalUsePromotion?.authorizedByOwner, true);
  assert.equal(manifest.privatePersonalUsePromotion?.scope, 'private_personal_use_only');
  assert.equal(manifest.privatePersonalUsePromotion?.publicRedistributionApproved, false);
  assert.equal(manifest.privatePersonalUsePromotion?.upstreamHoldStatus, 'hold_unresolved_license');
  assert.ok(manifest.attribution.privateUsePromotedHolds?.includes('skypediacode-en-vi'));
  const skypediaSource = manifest.attribution.sources.find((s) => s.repo === 'skypediacode-en-vi');
  assert.ok(skypediaSource);
  assert.equal(skypediaSource.legalHoldStatus, 'hold_unresolved_license');
  assert.equal(skypediaSource.privateUseOverride, true);
  assert.equal(skypediaSource.publicRedistributionApproved, false);

  const packIds = manifest.packs.map((p) => p.packId);
  assert.deepEqual(packIds, [
    'core-single-word',
    'phrasal-verbs-open',
    'expressions-koreader',
    'extended-multiword',
    'full-offline-dictionary',
  ]);

  let uniqueBaseShards = 0;
  for (const pack of manifest.packs) {
    if (pack.packKind === 'base_segment') {
      assert.equal(pack.shards.length, pack.shardCount);
      uniqueBaseShards += pack.shards.length;
      const sumGz = pack.shards.reduce((acc, s) => acc + s.gzipBytes, 0);
      const sumRaw = pack.shards.reduce((acc, s) => acc + s.uncompressedBytes, 0);
      assert.equal(pack.compressedSizeBytes, sumGz);
      assert.equal(pack.uncompressedSizeBytes, sumRaw);
      assert.equal(pack.estimatedStorageSizeBytes, Math.ceil(sumRaw * 1.5));

      for (const sh of pack.shards) {
        const diskPath = path.join(DICT_PACK_DIR, sh.relativePath);
        assert.equal(fs.existsSync(diskPath), true, `Missing pack shard on disk: ${sh.relativePath}`);
        const diskBytes = fs.readFileSync(diskPath);
        assert.equal(diskBytes.byteLength, sh.gzipBytes);
        assert.equal(crypto.createHash('sha256').update(diskBytes).digest('hex'), sh.gzipSha256);
      }
    } else {
      assert.equal(pack.packId, 'full-offline-dictionary');
      assert.equal(pack.shards.length, 0);
      assert.equal(pack.entryCount, 260151);
      assert.equal(pack.senseCount, 498967);
      assert.equal(pack.inflectionCount, 212661);
      assert.equal(pack.shardCount, 362);
    }
  }
  assert.equal(uniqueBaseShards, 362);
  assert.equal(manifest.deferredCategories.length, 2);

  // Parser rejects duplicate shardId, cyclic dependency, and bad schemaVersion
  assert.throws(() => parsePacksManifestJson({ ...rawManifest, schemaVersion: 'bad.v1' }));
  const cyclic = structuredClone(rawManifest);
  cyclic.packs[0].dependencies = ['phrasal-verbs-open'];
  cyclic.packs[1].dependencies = ['core-single-word'];
  assert.throws(() => parsePacksManifestJson(cyclic), /Circular pack dependency/);
});

test('2. Pack dependency resolution & deduplication across overlapping/composite packs', async () => {
  const rawManifest = JSON.parse(fs.readFileSync(PACKS_MANIFEST_PATH, 'utf8'));
  const manifest = parsePacksManifestJson(rawManifest);

  const resolvedFull = resolvePackDependencies(manifest, 'full-offline-dictionary');
  assert.deepEqual(resolvedFull.orderedPackIds, [
    'core-single-word',
    'phrasal-verbs-open',
    'expressions-koreader',
    'extended-multiword',
    'full-offline-dictionary',
  ]);
  assert.equal(resolvedFull.uniqueShards.length, 362);
  assert.equal(new Set(resolvedFull.uniqueShardIds).size, 362);

  // Install expressions-koreader (2 shards) + phrasal-verbs-open (7 shards) from real disk pack
  const storage = createInMemoryOfflineDictStorage();
  const { fetchFn } = createDiskFetch(DICT_PACK_DIR);
  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn,
    isOnlineFn: () => true,
  });

  const expDef = manifest.packs.find((p) => p.packId === 'expressions-koreader')!;
  const pvDef = manifest.packs.find((p) => p.packId === 'phrasal-verbs-open')!;
  const fullDef = manifest.packs.find((p) => p.packId === 'full-offline-dictionary')!;

  const expRes = await engine.installOfflinePack('expressions-koreader');
  assert.equal(expRes.ok, true);
  assert.equal(expRes.installedShardIds.length, expDef.shardCount);

  const pvRes = await engine.installOfflinePack('phrasal-verbs-open');
  assert.equal(pvRes.ok, true);
  assert.equal(pvRes.installedShardIds.length, pvDef.shardCount);

  // Install plan for full-offline-dictionary skips all already-installed shards cleanly
  const fullPlanRes = await engine.resolvePackInstallPlan('full-offline-dictionary');
  assert.equal(fullPlanRes.ok, true);
  if (fullPlanRes.ok) {
    const expectedInstalled = expDef.shardCount + pvDef.shardCount;
    assert.equal(fullPlanRes.plan.alreadyInstalledShardIds.length, expectedInstalled);
    assert.equal(fullPlanRes.plan.missingShardIds.length, fullDef.shardCount - expectedInstalled);
    const installedGz = expDef.compressedSizeBytes + pvDef.compressedSizeBytes;
    assert.equal(fullPlanRes.plan.remainingCompressedBytes, fullDef.compressedSizeBytes - installedGz);
  }
});

test('3. Real packaged pack install enables offline headword, inflection, and fallback lookup without shard-manifest.json', async () => {
  const storage = createInMemoryOfflineDictStorage();
  const { fetchFn, requestedUrls } = createDiskFetch(DICT_PACK_DIR);
  let online = true;
  const progressEvents: PackDownloadProgress[] = [];

  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn,
    isOnlineFn: () => online,
  });

  // Startup triggers zero requests; installing phrasal-verbs-open fetches only packs-manifest + 7 shards
  assert.equal(requestedUrls.length, 0);
  const [res1, res2] = await Promise.all([
    engine.installOfflinePack('phrasal-verbs-open', {
      onProgress: (ev) => progressEvents.push(ev),
    }),
    engine.installOfflinePack('phrasal-verbs-open'),
  ]);

  assert.equal(res1.ok, true);
  assert.equal(res2.ok, true);
  assert.equal(res1.status, 'installed');
  assert.equal(res1.installedShardIds.length, 7);
  // Concurrent install calls deduplicated to 1 manifest fetch + 7 shard fetches
  assert.equal(requestedUrls.length, 8);
  assert.ok(!requestedUrls.some((u) => u.includes('shard-manifest.json')));

  const lastProgress = progressEvents[progressEvents.length - 1];
  assert.equal(lastProgress?.status, 'installed');
  assert.equal(lastProgress?.completedShards, 7);
  assert.equal(lastProgress?.downloadedBytes, res1.totalCompressedBytes);

  // Install expressions-koreader too
  const exprRes = await engine.installOfflinePack('expressions-koreader');
  assert.equal(exprRes.ok, true);

  // Switch completely OFFLINE
  online = false;

  // Inflection -> lemma lookup in phrasal-verbs-open offline
  const inflRes = await engine.lookupInflection('gave up', { allowNetwork: false });
  assert.equal(inflRes.ok, true);
  if (inflRes.ok) {
    assert.ok(inflRes.resolvedEntries.some((e) => e.normalizedHeadword === 'give up'));
  }

  // Headword lookup via integrated lookupDictionaryWithOfflineFallback
  // ("about to" is a native phrase in expressions-koreader, NOT in curated local expressions)
  const fallbackHit = await lookupDictionaryWithOfflineFallback('about to', 'vi', {
    isOnlineFn: () => false,
    offlineEngine: engine,
    preferences: { autoDownloadWhenOnline: false, maxCacheBytes: null },
  });
  assert.equal(fallbackHit.ok, true);
  assert.equal(fallbackHit.lookupStatus, 'found');
  assert.equal(fallbackHit.sourceLayer, 'offline_dictionary');
  assert.equal(fallbackHit.fromOfflineDictionary, true);

  // Word belonging to uninstalled pack ("acorn" -> core-single-word) returns unavailable_offline when offline
  const uninstalledHit = await lookupDictionaryWithOfflineFallback('acorn', 'vi', {
    isOnlineFn: () => false,
    offlineEngine: engine,
    preferences: { autoDownloadWhenOnline: false, maxCacheBytes: null },
  });
  assert.equal(uninstalledHit.ok, false);
  assert.equal(uninstalledHit.lookupStatus, 'unavailable_offline');
});

test('4-5. Interrupted download enters partial state and retry resumes ONLY missing shards; full composite skips already-installed shards', async () => {
  const { manifest, files } = await buildSyntheticPackFixture();
  const storage = createInMemoryOfflineDictStorage();
  let failSecondShard = true;
  const fetchedShardPaths: string[] = [];

  const fetchFn = (async (input: RequestInfo | URL) => {
    const urlStr = String(input);
    if (urlStr.includes('/packs/')) {
      fetchedShardPaths.push(urlStr);
    }
    if (failSecondShard && urlStr.endsWith('/e-h-z.jsonl.gz')) {
      return new Response('Upstream error', { status: 500 });
    }
    const payload = files.get(urlStr);
    if (!payload) return new Response('Not Found', { status: 404 });
    return new Response(Buffer.from(payload), { status: 200 });
  }) as unknown as typeof fetch;

  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn,
    isOnlineFn: () => true,
  });

  // Sequential concurrency=1 ensures first shard commits before second shard HTTP 500 fails
  const partialAttempt = await engine.installOfflinePack('phrasal-verbs-open', {
    concurrency: 1,
  });
  assert.equal(partialAttempt.ok, false);
  assert.equal(partialAttempt.status, 'partial');
  assert.equal(partialAttempt.failedShardId, 'phrasal-verbs-open:e-h-z');
  assert.deepEqual(partialAttempt.installedShardIds, ['phrasal-verbs-open:e-a-g']);

  const partialStatus = await engine.getPackStatus('phrasal-verbs-open');
  assert.equal(partialStatus.ok, true);
  if (partialStatus.ok) {
    assert.equal(partialStatus.summary.status, 'partial');
    assert.equal(partialStatus.summary.installedShardCount, 1);
    assert.equal(partialStatus.summary.missingShardCount, 2);
  }

  // Already-committed shard from partial download works immediately offline
  const giveUpOffline = await engine.lookupHeadword('give up', { allowNetwork: false });
  assert.equal(giveUpOffline.ok, true);

  // Resume download after transient error clears -> skips already-committed e-a-g
  failSecondShard = false;
  fetchedShardPaths.length = 0;
  const resumeAttempt = await engine.installOfflinePack('phrasal-verbs-open', {
    concurrency: 1,
  });
  assert.equal(resumeAttempt.ok, true);
  assert.equal(resumeAttempt.status, 'installed');
  assert.deepEqual(resumeAttempt.skippedAlreadyInstalledShardIds, ['phrasal-verbs-open:e-a-g']);
  assert.deepEqual(
    fetchedShardPaths.map((u) => path.basename(u)),
    ['e-h-z.jsonl.gz', 'i-all.jsonl.gz']
  );

  // Installing full-offline-dictionary skips all 3 phrasal-verbs-open shards and fetches ONLY core's 2 shards
  fetchedShardPaths.length = 0;
  const fullInstall = await engine.installOfflinePack('full-offline-dictionary');
  assert.equal(fullInstall.ok, true);
  assert.equal(fullInstall.skippedAlreadyInstalledShardIds.length, 3);
  assert.equal(fetchedShardPaths.length, 2);
  assert.equal(
    (await storage.countEntries(manifest.datasetVersion)),
    3
  );
  assert.equal(
    (await storage.countInflections(manifest.datasetVersion)),
    2
  );
});

test('6. Checksum corruption mid-pack fails cleanly without corrupting prior shards or marking pack installed', async () => {
  const { files } = await buildSyntheticPackFixture();
  const storage = createInMemoryOfflineDictStorage();

  const fetchFn = (async (input: RequestInfo | URL) => {
    const urlStr = String(input);
    const payload = files.get(urlStr);
    if (!payload) return new Response('Not Found', { status: 404 });
    if (urlStr.endsWith('/i-all.jsonl.gz')) {
      const tampered = new Uint8Array(payload);
      tampered[tampered.length - 1] ^= 0xff;
      return new Response(Buffer.from(tampered), { status: 200 });
    }
    return new Response(Buffer.from(payload), { status: 200 });
  }) as unknown as typeof fetch;

  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn,
    isOnlineFn: () => true,
  });

  const res = await engine.installOfflinePack('phrasal-verbs-open', { concurrency: 1 });
  assert.equal(res.ok, false);
  assert.equal(res.status, 'partial');
  assert.equal(res.errorCode, 'corrupted');
  assert.equal(res.failedShardId, 'phrasal-verbs-open:i-all');

  const status = await engine.getPackStatus('phrasal-verbs-open');
  assert.equal(status.ok, true);
  if (status.ok) {
    assert.notEqual(status.summary.status, 'installed');
    assert.equal(status.summary.installedShardCount, 2);
  }
  // Previously committed entry shard remains valid & queryable
  const hit = await engine.lookupHeadword('look up', { allowNetwork: false });
  assert.equal(hit.ok, true);
});

test('7. Safe removal respects pack dependencies and shared shards', async () => {
  const { files } = await buildSyntheticPackFixture();
  const storage = createInMemoryOfflineDictStorage();

  const fetchFn = (async (input: RequestInfo | URL) => {
    const payload = files.get(String(input));
    return payload
      ? new Response(Buffer.from(payload), { status: 200 })
      : new Response('Not Found', { status: 404 });
  }) as unknown as typeof fetch;

  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn,
    isOnlineFn: () => true,
  });

  // Install core-single-word first, then composite full-offline-dictionary
  assert.equal((await engine.installOfflinePack('core-single-word')).ok, true);
  assert.equal((await engine.installOfflinePack('full-offline-dictionary')).ok, true);

  // Removing core-single-word while full-offline-dictionary depends on it must be refused
  const blockedRemove = await engine.removeOfflinePack('core-single-word');
  assert.equal(blockedRemove.removed, false);
  assert.equal(blockedRemove.reason, 'required_by_installed_pack');
  assert.deepEqual(blockedRemove.blockingPackIds, ['full-offline-dictionary']);

  // Removing full-offline-dictionary removes ONLY unshared phrasal-verbs-open shards and keeps core-single-word intact
  const removeFull = await engine.removeOfflinePack('full-offline-dictionary');
  assert.equal(removeFull.removed, true);
  assert.equal(removeFull.removedShardIds.length, 3);
  assert.equal(removeFull.retainedSharedShardIds.length, 2);

  const coreStatus = await engine.getPackStatus('core-single-word');
  assert.equal(coreStatus.ok, true);
  if (coreStatus.ok) {
    assert.equal(coreStatus.summary.status, 'installed');
    assert.equal(coreStatus.summary.canRemoveSafely, true);
  }

  // Core entry + inflection still resolve offline; phrasal verb shard is gone offline
  assert.equal((await engine.lookupHeadword('acorn', { allowNetwork: false })).ok, true);
  assert.equal((await engine.lookupInflection('acorns', { allowNetwork: false })).ok, true);
  assert.equal((await engine.lookupHeadword('give up', { allowNetwork: false })).ok, false);

  // Now core-single-word can be safely removed
  const removeCore = await engine.removeOfflinePack('core-single-word');
  assert.equal(removeCore.removed, true);
  assert.equal(removeCore.removedShardIds.length, 2);
  assert.equal((await storage.countEntries()), 0);
  assert.equal((await storage.countInflections()), 0);
});

test('8-10. Dataset version mismatch, storage preflight, LRU eviction protection, and TraTuDB isolation', async () => {
  const { manifest, files } = await buildSyntheticPackFixture('4B0.1.0-clean-core');
  const storage = createInMemoryOfflineDictStorage();
  let availableBytes = 10_000_000;
  let now = 1_700_000_000_000;

  const fetchFn = (async (input: RequestInfo | URL) => {
    const payload = files.get(String(input));
    return payload
      ? new Response(Buffer.from(payload), { status: 200 })
      : new Response('Not Found', { status: 404 });
  }) as unknown as typeof fetch;

  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn,
    isOnlineFn: () => true,
    storageEstimateFn: async () => ({
      supported: true,
      quotaBytes: 50_000_000,
      usageBytes: 0,
      availableBytes,
    }),
    nowFn: () => {
      now += 1000;
      return now;
    },
  });

  // Dataset version mismatch rejected cleanly
  const mismatchRes = await engine.installOfflinePack('core-single-word', {
    datasetVersion: '999.0.0-incompatible',
  });
  assert.equal(mismatchRes.ok, false);
  assert.equal(mismatchRes.errorCode, 'version_mismatch');

  // Insufficient storage preflight fails cleanly before downloading
  availableBytes = 10;
  const lowStorageRes = await engine.installOfflinePack('core-single-word');
  assert.equal(lowStorageRes.ok, false);
  assert.equal(lowStorageRes.errorCode, 'insufficient_storage');

  // Install core-single-word normally
  availableBytes = 50_000_000;
  assert.equal((await engine.installOfflinePack('core-single-word')).ok, true);

  // Add an older unpinned lazy shard into storage; LRU eviction must evict ONLY the unpinned lazy shard
  // and NEVER evict installed pack shards
  await storage.runImportTransaction(async (tx) => {
    await tx.putShard({
      pk: `${manifest.datasetVersion}:e-lazy-old`,
      shardId: 'e-lazy-old',
      kind: 'entries',
      datasetVersion: manifest.datasetVersion,
      relativePath: 'entries/e-lazy-old.jsonl.gz',
      prefixStart: 'b',
      prefixEnd: 'b',
      minKey: 'banana',
      maxKey: 'banana',
      compressionFormat: 'gzip-level-9',
      decodeStatus: 'decoded',
      recordCount: 1,
      checksumSha256: 'a'.repeat(64),
      gzipSha256: 'b'.repeat(64),
      uncompressedBytes: 500,
      gzipBytes: 200,
      storageSizeBytes: 500,
      installedAt: 100,
      lastAccessedAt: 100,
      pinned: false,
    });
  });

  const eviction = await engine.evictLruShards(100_000);
  assert.deepEqual(eviction.evictedShardIds, ['e-lazy-old']);
  assert.ok(eviction.skippedPinnedShardIds.includes('core-single-word:e-a'));
  assert.ok(eviction.skippedPinnedShardIds.includes('core-single-word:i-a'));
  assert.equal((await engine.lookupHeadword('acorn', { allowNetwork: false })).ok, true);

  // Strict DB isolation check
  assert.equal(engine.dbName, OFFLINE_DICT_DB_NAME);
  assert.notEqual(engine.dbName, traTuDb.name);
  const traTuTables = traTuDb.tables.map((t) => t.name);
  assert.ok(!traTuTables.includes('shards'));
  assert.ok(!traTuTables.includes('packs'));
  assert.ok(!traTuTables.includes('entries'));
  assert.ok(!traTuTables.includes('inflections'));
});

test('11. Uninstalled IDB manifest cache refreshes online to 4D2 and HTTP 404 shard mismatch detects remote version drift', async () => {
  const { manifest: oldManifest } = await buildSyntheticPackFixture('4B0.1.0-clean-core');
  const { manifest: newManifest, files: newFiles } = await buildSyntheticPackFixture('4D2.1.0-personal-skypedia');

  const storage = createInMemoryOfflineDictStorage();
  // Simulate returning user whose IDB had 4B0 manifest cached from an earlier visit, with 0 installed shards
  await storage.putMeta({
    key: `packs_manifest:${oldManifest.datasetVersion}`,
    datasetVersion: oldManifest.datasetVersion,
    manifestSchemaVersion: oldManifest.schemaVersion,
    dbSchemaVersion: storage.dbSchemaVersion,
    installStatus: 'not_installed',
    lastUpdatedAt: 1000,
    packsManifest: oldManifest,
  });
  await storage.putMeta({
    key: 'pack_state',
    datasetVersion: oldManifest.datasetVersion,
    activeDatasetVersion: null,
    previousDatasetVersion: null,
    stagedDatasetVersion: null,
    dbSchemaVersion: storage.dbSchemaVersion,
    installStatus: 'not_installed',
    lastUpdatedAt: 1000,
  });

  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn: (async (input: RequestInfo | URL) => {
      const payload = newFiles.get(String(input));
      return payload
        ? new Response(Buffer.from(payload), { status: 200 })
        : new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch,
    isOnlineFn: () => true,
  });

  // Online listPacksWithStatus refreshes to 4D2 instead of staying stuck on stale 4B0 cache
  const packsRes = await engine.listPacksWithStatus({ allowNetwork: true });
  assert.equal(packsRes.ok, true);
  if (packsRes.ok) {
    assert.equal(packsRes.manifest.datasetVersion, newManifest.datasetVersion);
  }

  // Case B: User had 1 active shard from 4B0 (missing shard triggers HTTP 404 against 4D2 server)
  const driftStorage = createInMemoryOfflineDictStorage();
  await driftStorage.putMeta({
    key: `packs_manifest:${oldManifest.datasetVersion}`,
    datasetVersion: oldManifest.datasetVersion,
    manifestSchemaVersion: oldManifest.schemaVersion,
    dbSchemaVersion: driftStorage.dbSchemaVersion,
    installStatus: 'partial_lazy',
    lastUpdatedAt: 1000,
    packsManifest: oldManifest,
  });
  await driftStorage.putMeta({
    key: 'pack_state',
    datasetVersion: oldManifest.datasetVersion,
    activeDatasetVersion: oldManifest.datasetVersion,
    previousDatasetVersion: null,
    stagedDatasetVersion: null,
    dbSchemaVersion: driftStorage.dbSchemaVersion,
    installStatus: 'partial_lazy',
    lastUpdatedAt: 1000,
  });
  const missingShardPath = oldManifest.packs[0].shards[0].relativePath;
  await driftStorage.runImportTransaction(async (tx) => {
    await tx.putShard({
      pk: `${oldManifest.datasetVersion}:core-single-word:i-a`,
      shardId: 'core-single-word:i-a',
      packId: 'core-single-word',
      kind: 'inflections',
      datasetVersion: oldManifest.datasetVersion,
      relativePath: 'packs/core-single-word/inflections/i-a.jsonl.gz',
      prefixStart: 'a',
      prefixEnd: 'a',
      minKey: 'acorns',
      maxKey: 'acorns',
      compressionFormat: 'gzip-level-9',
      decodeStatus: 'decoded',
      recordCount: 1,
      checksumSha256: oldManifest.packs[0].shards[1].uncompressedSha256,
      gzipSha256: oldManifest.packs[0].shards[1].gzipSha256,
      uncompressedBytes: oldManifest.packs[0].shards[1].uncompressedBytes,
      gzipBytes: oldManifest.packs[0].shards[1].gzipBytes,
      storageSizeBytes: oldManifest.packs[0].shards[1].uncompressedBytes,
      installedAt: 1000,
      lastAccessedAt: 1000,
      pinned: true,
    });
  });

  const driftEngine = new OfflineDictionaryEngine({
    storage: driftStorage,
    fetchFn: (async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      if (urlStr.endsWith(missingShardPath)) {
        return new Response('Not Found', { status: 404 });
      }
      const payload = newFiles.get(urlStr);
      return payload
        ? new Response(Buffer.from(payload), { status: 200 })
        : new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch,
    isOnlineFn: () => true,
  });

  const driftInstall = await driftEngine.installOfflinePack('core-single-word');
  assert.equal(driftInstall.ok, false);
  assert.equal(driftInstall.errorCode, 'version_mismatch');
  assert.match(driftInstall.errorDetail ?? '', /4D2\.1\.0-personal-skypedia/);

  const classified404 = classifyPackInstallError('http_404', 'HTTP 404 downloading packs/core-single-word/entries/e-a-ae.jsonl.gz');
  assert.equal(classified404.category, 'version');
  assert.match(classified404.title, /HTTP 404/);
});
