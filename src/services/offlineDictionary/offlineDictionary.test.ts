import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import Dexie from 'dexie';
import { db as traTuDb } from '../db';
import {
  LookEngOfflineDictDB,
  OFFLINE_DICT_DB_NAME,
  OFFLINE_DICT_DB_SCHEMA_VERSION,
  OfflineDictionaryEngine,
  computeShardRoutingKey,
  convertOfflineEntriesToLookupData,
  createInMemoryOfflineDictStorage,
  lookupDictionaryWithOfflineFallback,
  normalizeDictionaryQuery,
  parseManifestJson,
  resolveManifestShard,
  resolveShardAssetUrl,
  sha256Hex,
  verifyDecompressAndParseShard,
  type OfflineCanonicalEntry,
  type OfflineCanonicalInflection,
  type ShardManifest,
  type ShardManifestItem,
} from './index';

const ROOT_DIR = process.cwd();
const DICT_PACK_DIR = path.join(ROOT_DIR, 'public', 'dict-pack');

function bytesResponse(bytes: Uint8Array, status = 200): Response {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Response(copy.buffer, { status });
}

function makeEntry(overrides: Partial<OfflineCanonicalEntry>): OfflineCanonicalEntry {
  const headword = overrides.headword ?? 'example';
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
        meaningVi: 'ví dụ',
        vietnameseMeanings: [
          {
            text: 'ví dụ',
            rawText: 'ví dụ',
            sourceRepo: 'thichhoc-dict',
            sourceRecordId: `en:${headword}:n`,
            trustTier: 1,
            isPrimary: true,
            isSelfEchoMeaning: false,
          },
        ],
        definitionEn: 'A representative instance.',
        englishDefinitions: [
          {
            text: 'A representative instance.',
            sourceRepo: 'thichhoc-dict',
            sourceRecordId: `en:${headword}:n`,
            alignmentStatus: 'thichhoc_verified_aligned',
          },
        ],
        unalignedDefinitionsEn: [],
        examples: [],
        agreementCount: 1,
        trustTier: 1,
        confidenceProvenance: [
          {
            sourceRepo: 'thichhoc-dict',
            sourceRecordId: `en:${headword}:n`,
            sourceMethod: 'wiktionary',
            llmConfidence: null,
          },
        ],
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
    pronunciations: overrides.pronunciations ?? [],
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
    ],
    qualityFlags: overrides.qualityFlags ?? [],
    legalHoldStatuses: overrides.legalHoldStatuses ?? ['cc_by_sa_4_0_compatible'],
    containsUnresolvedProvenance: overrides.containsUnresolvedProvenance ?? false,
    ...(overrides.ownerPrivateUseOverride !== undefined
      ? { ownerPrivateUseOverride: overrides.ownerPrivateUseOverride }
      : {}),
    freqTier: overrides.freqTier ?? 3,
    freq: overrides.freq ?? 3.5,
    license: overrides.license ?? 'CC BY-SA 4.0',
  };
}

function makeInflection(overrides: Partial<OfflineCanonicalInflection>): OfflineCanonicalInflection {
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

  const makeShard = async (
    kind: 'entries' | 'inflections',
    shardId: string,
    prefixStart: string,
    prefixEnd: string,
    records: Array<OfflineCanonicalEntry | OfflineCanonicalInflection>
  ): Promise<ShardManifestItem> => {
    const jsonl = records.map((r) => JSON.stringify(r)).join('\n') + '\n';
    const rawBytes = new TextEncoder().encode(jsonl);
    const gzBytes = new Uint8Array(gzipSync(rawBytes, { level: 9 }));
    const relativePath = `${kind}/${shardId}.jsonl.gz`;
    files.set(`/dict-pack/${relativePath}`, gzBytes);
    const keys = records
      .map((r) =>
        computeShardRoutingKey(
          'normalizedHeadword' in r ? r.normalizedHeadword : r.normalizedVariant
        )
      )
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
      uncompressedBytes: rawBytes.byteLength,
      gzipBytes: gzBytes.byteLength,
      uncompressedSha256: await sha256Hex(rawBytes),
      gzipSha256: await sha256Hex(gzBytes),
    };
  };

  const entryShards: ShardManifestItem[] = [];
  for (const g of entryGroups) {
    entryShards.push(await makeShard('entries', g.shardId, g.prefixStart, g.prefixEnd, g.records));
  }
  const inflectionShards: ShardManifestItem[] = [];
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
  for (const g of effectiveInflGroups) {
    inflectionShards.push(
      await makeShard('inflections', g.shardId, g.prefixStart, g.prefixEnd, g.records)
    );
  }

  const manifest: ShardManifest = {
    schemaVersion: 'lookeng-offline-pack-4b0.v1',
    datasetVersion,
    license: 'CC BY-SA 4.0',
    shardingStrategy: {
      algorithm: 'adaptive-lexicographic-prefix-bucketing',
      entryTargetMaxRecords: 1600,
      inflectionTargetMaxRecords: 2200,
      compression: 'gzip-level-9',
      workboxPrecache: false,
    },
    entryShards,
    inflectionShards,
  };

  files.set(
    '/dict-pack/shard-manifest.json',
    new TextEncoder().encode(JSON.stringify(manifest))
  );

  return { manifest, files };
}

function createDiskPackFetch(baseDir: string): {
  fetchFn: typeof fetch;
  requestedUrls: string[];
} {
  const requestedUrls: string[] = [];
  const fetchFn = (async (input: RequestInfo | URL) => {
    const urlStr = String(input);
    requestedUrls.push(urlStr);
    const rel = urlStr.replace(/^\/dict-pack\/?/, '');
    const fullPath = path.join(baseDir, rel);
    if (!fs.existsSync(fullPath)) {
      return new Response('Not Found', { status: 404 });
    }
    const data = fs.readFileSync(fullPath);
    return new Response(data, { status: 200 });
  }) as unknown as typeof fetch;

  return { fetchFn, requestedUrls };
}

test('1-2. LookEngOfflineDictDB schema definition, upgrade path, and strict isolation from TraTuDB', () => {
  assert.equal(OFFLINE_DICT_DB_NAME, 'LookEngOfflineDictDB');
  assert.equal(OFFLINE_DICT_DB_SCHEMA_VERSION, 2);
  assert.notEqual(OFFLINE_DICT_DB_NAME, traTuDb.name);

  const dbV2 = new LookEngOfflineDictDB('LookEngOfflineDictDB');
  assert.equal(dbV2.name, 'LookEngOfflineDictDB');
  assert.equal(dbV2.verno, 2);
  assert.deepEqual(
    dbV2.tables.map((t) => t.name).sort(),
    ['entries', 'inflections', 'meta', 'packs', 'shards']
  );

  // Verify clean Dexie schema upgrade path (v2 -> v3)
  class UpgradedOfflineDb extends LookEngOfflineDictDB {
    constructor() {
      super('LookEngOfflineDictDB');
      this.version(3).stores({
        meta: '&key',
        shards:
          '&pk, [datasetVersion+shardId], [datasetVersion+kind], [datasetVersion+lastAccessedAt], [datasetVersion+packId], datasetVersion',
        entries: '&pk, [datasetVersion+normalizedHeadword], [datasetVersion+shardId], id, datasetVersion',
        inflections:
          '&pk, [datasetVersion+normalizedVariant], [datasetVersion+normalizedLemma], [datasetVersion+canonicalEntryId], [datasetVersion+shardId], [datasetVersion+qualityTier], datasetVersion',
        packs: '&pk, [datasetVersion+packId], datasetVersion',
      });
    }
  }
  const dbV3 = new UpgradedOfflineDb();
  assert.equal(dbV3.verno, 3);
  assert.ok(dbV3 instanceof Dexie);
  assert.equal(traTuDb.name, 'TraTuDB');
  assert.equal(traTuDb.verno, 5);
});

test('3-4. Real packaged shard-manifest.json parsing & shard URL resolution', () => {
  const manifestPath = path.join(DICT_PACK_DIR, 'shard-manifest.json');
  assert.equal(fs.existsSync(manifestPath), true, 'public/dict-pack/shard-manifest.json must exist');

  const rawManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const manifest = parseManifestJson(rawManifest);

  assert.equal(manifest.datasetVersion, '6C.1.0-personal-slanglane');
  assert.equal(manifest.ownerPrivateUseOverride?.authorizedByOwner, true);
  assert.equal(manifest.ownerPrivateUseOverride?.scope, 'private_personal_use_only');
  assert.equal(manifest.ownerPrivateUseOverride?.publicRedistributionApproved, false);
  assert.equal(manifest.entryShards.length, 201);
  assert.equal(manifest.inflectionShards.length, 129);
  assert.equal(manifest.shardingStrategy.workboxPrecache, false);

  const acornShard = resolveManifestShard(manifest.entryShards, 'acorn');
  const bushShard = resolveManifestShard(manifest.entryShards, 'Bush');
  const symbolShard = resolveManifestShard(manifest.entryShards, '-ation');
  const zebraShard = resolveManifestShard(manifest.entryShards, 'zebra');

  assert.equal(acornShard?.shardId, 'e-ac');
  assert.equal(bushShard?.shardId, 'e-bul-by');
  assert.equal(symbolShard?.shardId, 'e-other');
  assert.equal(zebraShard?.shardId, 'e-z');

  assert.equal(
    resolveShardAssetUrl('/dict-pack/', acornShard!.relativePath),
    '/dict-pack/entries/e-ac.jsonl.gz'
  );
  assert.throws(() => resolveShardAssetUrl('/dict-pack', '../secret.json'));
  assert.throws(() => resolveShardAssetUrl('/dict-pack', 'https://evil.example/a.gz'));
});

test('5-6 & 8-12. Real packaged shard decompression, SHA-256 checksum, multi-sense/case-collision/proper-noun/inflection tiers lookup', async () => {
  const storage = createInMemoryOfflineDictStorage();
  const { fetchFn, requestedUrls } = createDiskPackFetch(DICT_PACK_DIR);
  let now = 1_700_000_000_000;

  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn,
    isOnlineFn: () => true,
    nowFn: () => {
      now += 1000;
      return now;
    },
  });

  // Startup creates zero network requests
  assert.equal(requestedUrls.length, 0);

  // Lookup "acorn" lazily fetches manifest + e-ac.jsonl.gz only
  const acornRes = await engine.lookupHeadword('  “Acorn” '.replace(/[“”]/g, ''));
  assert.equal(acornRes.ok, true);
  if (acornRes.ok) {
    assert.equal(acornRes.shardId, 'e-ac');
    assert.equal(acornRes.shardInstalledJustNow, true);
    assert.equal(acornRes.entries[0]?.senses[0]?.meaningVi, 'hạt sồi');
    assert.ok(acornRes.entries[0]?.sourceRefs.length >= 2);
  }
  assert.deepEqual(requestedUrls, [
    '/dict-pack/shard-manifest.json',
    '/dict-pack/entries/e-ac.jsonl.gz',
  ]);

  // Second lookup inside same shard ("act") costs 0 network calls
  const actRes = await engine.lookupHeadword('act');
  assert.equal(actRes.ok, true);
  if (actRes.ok) {
    assert.equal(actRes.shardInstalledJustNow, false);
    assert.ok(actRes.entries.length >= 2); // multiple POS entries for 'act'
  }
  assert.equal(requestedUrls.length, 2);

  // Case-collision & proper noun preservation: "Bush" vs "bush"
  const bushProper = await engine.lookupHeadword('Bush');
  assert.equal(bushProper.ok, true);
  if (bushProper.ok) {
    assert.equal(bushProper.hasCaseCollisions, true);
    assert.equal(bushProper.hasProperNoun, true);
    assert.equal(bushProper.entries[0]?.headword, 'Bush');
    assert.equal(bushProper.entries[0]?.partOfSpeech, 'proper_noun');
    assert.ok(bushProper.entries.some((e) => e.headword === 'bush' && e.partOfSpeech === 'noun'));
  }

  // Inflection lookup preserving canonical vs broad_lookup tiers separately ("a" has broad_lookup from KOReader +/or inflections like "acorns")
  const acornsInfl = await engine.lookupInflection('acorns');
  assert.equal(acornsInfl.ok, true);
  if (acornsInfl.ok) {
    assert.equal(acornsInfl.inflectionShardId, 'i-a-ac');
    assert.ok(acornsInfl.canonicalMatches.length >= 1);
    assert.equal(acornsInfl.canonicalMatches[0]?.normalizedLemma, 'acorn');
    assert.equal(acornsInfl.resolvedEntries[0]?.normalizedHeadword, 'acorn');
  }

  const aInfl = await engine.lookupInflection('a');
  assert.equal(aInfl.ok, true);
  if (aInfl.ok) {
    assert.ok(aInfl.broadLookupMatches.length >= 1);
    assert.ok(aInfl.broadLookupMatches.every((m) => m.qualityTier === 'broad_lookup'));
    assert.ok(aInfl.canonicalMatches.every((m) => m.qualityTier === 'canonical'));
  }

  // Not found inside ALREADY INSTALLED shard -> reason: 'not_found'
  const missingInInstalled = await engine.lookupHeadword('acornzzzznotaword');
  assert.equal(missingInInstalled.ok, false);
  if (!missingInInstalled.ok) {
    assert.equal(missingInInstalled.reason, 'not_found');
    assert.equal(missingInInstalled.shardId, 'e-ac');
    assert.equal(missingInInstalled.shardStatus, 'installed');
  }
});

test('7 & 18. Transactional shard import rollback on failure & corrupted shard rejection', async () => {
  const pack = await buildSyntheticPack(
    '4B0.1.0-clean-core',
    [
      {
        shardId: 'e-a',
        prefixStart: 'a',
        prefixEnd: 'a',
        records: [makeEntry({ id: 'le4a:entry:apple', headword: 'apple', normalizedHeadword: 'apple' })],
      },
    ],
    []
  );

  // 7. Mid-import error leaves ZERO partial entries or shard rows
  const failingStorage = createInMemoryOfflineDictStorage({
    onBeforeShardCommit: () => {
      throw new Error('Simulated mid-transaction crash');
    },
  });
  const failingFetch = (async (url: RequestInfo | URL) => {
    const bytes = pack.files.get(String(url));
    return bytes ? bytesResponse(bytes, 200) : new Response('Missing', { status: 404 });
  }) as unknown as typeof fetch;

  const engine1 = new OfflineDictionaryEngine({
    storage: failingStorage,
    fetchFn: failingFetch,
    isOnlineFn: () => true,
  });

  const failedImport = await engine1.ensureShardInstalled('e-a');
  assert.equal(failedImport.ok, false);
  assert.equal(await failingStorage.countEntries(), 0);
  assert.equal((await failingStorage.listShards()).length, 0);

  // 18a. Corrupted gzip payload (tampered byte -> gzip SHA mismatch) rejected cleanly
  const badStorage = createInMemoryOfflineDictStorage();
  const corruptBytes = new Uint8Array(pack.files.get('/dict-pack/entries/e-a.jsonl.gz')!);
  corruptBytes[corruptBytes.length - 1] ^= 0xff;
  const corruptFetch = (async (url: RequestInfo | URL) => {
    const u = String(url);
    if (u.endsWith('e-a.jsonl.gz')) return bytesResponse(corruptBytes, 200);
    const bytes = pack.files.get(u);
    return bytes ? bytesResponse(bytes, 200) : new Response('Missing', { status: 404 });
  }) as unknown as typeof fetch;

  const engine2 = new OfflineDictionaryEngine({
    storage: badStorage,
    fetchFn: corruptFetch,
    isOnlineFn: () => true,
  });

  const corruptRes = await engine2.ensureShardInstalled('e-a');
  assert.equal(corruptRes.ok, false);
  assert.equal(corruptRes.status, 'corrupted');
  assert.equal(await badStorage.countEntries(), 0);

  // 18b. Excluded skypediacode entry rejected even if gzip checksum matches tampered manifest
  const skyEntry = makeEntry({
    id: 'le4a:entry:skybad',
    headword: 'skybad',
    sourceRefs: [
      {
        sourceRepo: 'skypediacode-en-vi' as unknown as 'thichhoc-dict',
        sourceRecordId: 'sky:1',
        license: 'CC BY-SA 4.0',
        originalPartOfSpeech: 'noun',
        legalHoldStatus: 'cc_by_sa_4_0_compatible',
        sourceMethod: 'legacy_db',
        llmConfidence: null,
        flags: [],
      },
    ],
  });
  const skyRaw = new TextEncoder().encode(JSON.stringify(skyEntry) + '\n');
  const skyGz = new Uint8Array(gzipSync(skyRaw, { level: 9 }));
  const skyMeta: ShardManifestItem = {
    shardId: 'e-s',
    kind: 'entries',
    relativePath: 'entries/e-s.jsonl.gz',
    prefixStart: 's',
    prefixEnd: 's',
    minKey: 'skybad',
    maxKey: 'skybad',
    recordCount: 1,
    uncompressedBytes: skyRaw.byteLength,
    gzipBytes: skyGz.byteLength,
    uncompressedSha256: await sha256Hex(skyRaw),
    gzipSha256: await sha256Hex(skyGz),
  };
  await assert.rejects(
    () => verifyDecompressAndParseShard(skyGz, skyMeta),
    /Excluded source skypediacode-en-vi rejected/
  );

  // 18c. Authorized personal-use override allows skypediacode-en-vi while preserving hold status
  const skyAuthorizedEntry = makeEntry({
    id: 'le4d2:entry:skyok',
    headword: 'skyok',
    legalHoldStatuses: ['hold_unresolved_license'],
    containsUnresolvedProvenance: true,
    ownerPrivateUseOverride: {
      authorizedByOwner: true,
      scope: 'private_personal_use_only',
      publicRedistributionApproved: false,
      heldSource: 'skypediacode-en-vi',
      upstreamHoldStatus: 'hold_unresolved_license',
      reason: 'Owner personal-use override',
    },
    sourceRefs: [
      {
        sourceRepo: 'skypediacode-en-vi',
        sourceRecordId: 'skypedia-wd:1',
        license: 'CC-BY-SA-4.0 (Private Personal Use Override · Unresolved Hold)',
        originalPartOfSpeech: 'noun',
        legalHoldStatus: 'hold_unresolved_license',
        sourceMethod: 'legacy_db',
        llmConfidence: null,
        flags: ['private_personal_use_override'],
      },
    ],
  });
  const skyAuthRaw = new TextEncoder().encode(JSON.stringify(skyAuthorizedEntry) + '\n');
  const skyAuthGz = new Uint8Array(gzipSync(skyAuthRaw, { level: 9 }));
  const skyAuthMeta: ShardManifestItem = {
    shardId: 'e-s',
    kind: 'entries',
    relativePath: 'entries/e-s.jsonl.gz',
    prefixStart: 's',
    prefixEnd: 's',
    minKey: 'skyok',
    maxKey: 'skyok',
    recordCount: 1,
    uncompressedBytes: skyAuthRaw.byteLength,
    gzipBytes: skyAuthGz.byteLength,
    uncompressedSha256: await sha256Hex(skyAuthRaw),
    gzipSha256: await sha256Hex(skyAuthGz),
  };
  const decodedAuthorized = await verifyDecompressAndParseShard(skyAuthGz, skyAuthMeta);
  assert.equal(decodedAuthorized.kind, 'entries');
  assert.equal(decodedAuthorized.records[0]?.ownerPrivateUseOverride?.authorizedByOwner, true);
  assert.equal(decodedAuthorized.records[0]?.legalHoldStatuses[0], 'hold_unresolved_license');
});

test('13-15. Offline missing-shard behavior, non-installed vs not_found, and concurrent download deduplication', async () => {
  const pack = await buildSyntheticPack(
    '4B0.1.0-clean-core',
    [
      {
        shardId: 'e-a',
        prefixStart: 'a',
        prefixEnd: 'a',
        records: [makeEntry({ id: 'le4a:entry:apple', headword: 'apple', normalizedHeadword: 'apple' })],
      },
      {
        shardId: 'e-z',
        prefixStart: 'z',
        prefixEnd: 'z',
        records: [makeEntry({ id: 'le4a:entry:zebra', headword: 'zebra', normalizedHeadword: 'zebra' })],
      },
    ],
    []
  );

  const fetchCounts = new Map<string, number>();
  let online = true;
  const mockFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    fetchCounts.set(url, (fetchCounts.get(url) ?? 0) + 1);
    // Slight delay so concurrent calls overlap on inFlightShards
    await new Promise((r) => setTimeout(r, 15));
    const bytes = pack.files.get(url);
    return bytes ? bytesResponse(bytes, 200) : new Response('Missing', { status: 404 });
  }) as unknown as typeof fetch;

  const storage = createInMemoryOfflineDictStorage();
  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn: mockFetch,
    isOnlineFn: () => online,
  });

  // Concurrent requests for the same shard "e-a" trigger only 1 fetch for manifest and 1 for e-a.jsonl.gz
  const [r1, r2, r3] = await Promise.all([
    engine.lookupHeadword('apple'),
    engine.lookupHeadword('APPLE'),
    engine.ensureShardInstalled('e-a'),
  ]);
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.equal(r3.ok, true);
  assert.equal(fetchCounts.get('/dict-pack/shard-manifest.json'), 1);
  assert.equal(fetchCounts.get('/dict-pack/entries/e-a.jsonl.gz'), 1);

  // When online with lazyInstall=false, missing shard returns 'shard_not_installed' (never 'not_found')
  const lazyDisabled = await engine.lookupHeadword('zebra', { lazyInstall: false });
  assert.equal(lazyDisabled.ok, false);
  if (!lazyDisabled.ok) {
    assert.equal(lazyDisabled.reason, 'shard_not_installed');
    assert.equal(lazyDisabled.shardId, 'e-z');
  }

  // Go offline: installed "apple" still resolves, missing "zebra" returns 'unavailable_offline'
  online = false;
  const offlineHit = await engine.lookupHeadword('apple');
  assert.equal(offlineHit.ok, true);

  const offlineMissing = await engine.lookupHeadword('zebra');
  assert.equal(offlineMissing.ok, false);
  if (!offlineMissing.ok) {
    assert.equal(offlineMissing.reason, 'unavailable_offline');
    assert.equal(offlineMissing.shardId, 'e-z');
    assert.equal(offlineMissing.shardStatus, 'unavailable_offline');
  }
});

test('16-17. Storage estimate preflight, QuotaExceededError handling, safe LRU eviction, and active-shard lock protection', async () => {
  const entryA = makeEntry({ id: 'le4a:entry:alpha', headword: 'alpha', normalizedHeadword: 'alpha' });
  const entryB = makeEntry({ id: 'le4a:entry:beta', headword: 'beta', normalizedHeadword: 'beta' });
  const entryC = makeEntry({ id: 'le4a:entry:gamma', headword: 'gamma', normalizedHeadword: 'gamma' });

  const pack = await buildSyntheticPack(
    '4B0.1.0-clean-core',
    [
      { shardId: 'e-a', prefixStart: 'a', prefixEnd: 'a', records: [entryA] },
      { shardId: 'e-b', prefixStart: 'b', prefixEnd: 'b', records: [entryB] },
      { shardId: 'e-g', prefixStart: 'g', prefixEnd: 'g', records: [entryC] },
    ],
    []
  );

  let availableEstimate: number | null = 10_000_000;
  let estimateSupported = true;
  let now = 1000;
  const storage = createInMemoryOfflineDictStorage();
  const mockFetch = (async (url: RequestInfo | URL) => {
    const bytes = pack.files.get(String(url));
    return bytes ? bytesResponse(bytes, 200) : new Response('Missing', { status: 404 });
  }) as unknown as typeof fetch;

  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn: mockFetch,
    isOnlineFn: () => true,
    nowFn: () => {
      now += 1000;
      return now;
    },
    storageEstimateFn: async () =>
      estimateSupported
        ? {
            supported: true,
            quotaBytes: 10_000_000,
            usageBytes: 10_000_000 - (availableEstimate ?? 0),
            availableBytes: availableEstimate,
          }
        : { supported: false, quotaBytes: null, usageBytes: null, availableBytes: null },
  });

  // Install e-a (older access) then e-b (newer access)
  assert.equal((await engine.ensureShardInstalled('e-a')).ok, true);
  assert.equal((await engine.ensureShardInstalled('e-b')).ok, true);

  // Preflight insufficient storage rejects e-g without deleting e-a or e-b
  availableEstimate = 50;
  const preflightFail = await engine.ensureShardInstalled('e-g');
  assert.equal(preflightFail.ok, false);
  assert.equal(preflightFail.status, 'insufficient_storage');
  assert.equal((await engine.getDictionaryStorageStats()).installedShardCount, 2);

  // Graceful fallback when navigator.storage.estimate() is unavailable + QuotaExceededError during tx preserves existing shards
  estimateSupported = false;
  storage.setQuotaLimit(storage.getUsedBytesEstimate() + 10);
  const quotaFail = await engine.ensureShardInstalled('e-g');
  assert.equal(quotaFail.ok, false);
  assert.equal(quotaFail.status, 'quota_exceeded');
  assert.equal((await engine.getDictionaryStorageStats()).installedShardCount, 2);

  // Lift quota, install e-g pinned, and verify LRU evicts e-a (oldest unpinned), never pinned e-g
  storage.setQuotaLimit(undefined);
  assert.equal((await engine.ensureShardInstalled('e-g', { pinned: true })).ok, true);
  const evictRes = await engine.evictLruShards(100);
  assert.deepEqual(evictRes.evictedShardIds, ['e-a']);
  assert.equal((await engine.lookupHeadword('beta', { allowNetwork: false })).ok, true);
  assert.equal((await engine.lookupHeadword('gamma', { allowNetwork: false })).ok, true);

  // Verify active-operation lock protects e-b from eviction during an active query
  const origQuery = storage.queryEntriesByNormalizedHeadword.bind(storage);
  let releaseQuery!: () => void;
  const queryGate = new Promise<void>((res) => {
    releaseQuery = res;
  });
  let enteredQuery!: () => void;
  const queryEntered = new Promise<void>((res) => {
    enteredQuery = res;
  });
  storage.queryEntriesByNormalizedHeadword = async (dv, nw) => {
    enteredQuery();
    await queryGate;
    return origQuery(dv, nw);
  };

  const activeLookupPromise = engine.lookupHeadword('beta');
  await queryEntered;
  const protectedEvict = await engine.evictLruShards(1_000_000, { includePinned: true });
  assert.ok(protectedEvict.skippedActiveShardIds.includes('e-b'));
  releaseQuery();
  const activeLookup = await activeLookupPromise;
  assert.equal(activeLookup.ok, true);
});

test('19-20. Dataset version staging, mismatch rejection, rollback to previous active version, and clearOfflineDictionary isolation', async () => {
  const v1Pack = await buildSyntheticPack(
    '4B0.1.0-clean-core',
    [
      {
        shardId: 'e-a',
        prefixStart: 'a',
        prefixEnd: 'a',
        records: [
          makeEntry({
            id: 'le4a:entry:acorn',
            headword: 'acorn',
            normalizedHeadword: 'acorn',
            senses: [
              {
                ...makeEntry({ headword: 'acorn' }).senses[0],
                meaningVi: 'hạt sồi v1',
              },
            ],
          }),
        ],
      },
    ],
    []
  );

  const v2Pack = await buildSyntheticPack(
    '4B1.2.0-clean-core',
    [
      {
        shardId: 'e-a',
        prefixStart: 'a',
        prefixEnd: 'a',
        records: [
          makeEntry({
            id: 'le4a:entry:acorn',
            headword: 'acorn',
            normalizedHeadword: 'acorn',
            senses: [
              {
                ...makeEntry({ headword: 'acorn' }).senses[0],
                meaningVi: 'hạt sồi v2',
              },
            ],
          }),
        ],
      },
    ],
    []
  );

  let activeRemote = v1Pack;
  let corruptV2Shard = false;
  const storage = createInMemoryOfflineDictStorage();
  const mockFetch = (async (input: RequestInfo | URL) => {
    const u = String(input);
    if (corruptV2Shard && u.endsWith('e-a.jsonl.gz')) {
      return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
    }
    const bytes = activeRemote.files.get(u);
    return bytes ? bytesResponse(bytes, 200) : new Response('Missing', { status: 404 });
  }) as unknown as typeof fetch;

  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn: mockFetch,
    isOnlineFn: () => true,
  });

  // Install v1
  assert.equal((await engine.ensureShardInstalled('e-a')).ok, true);
  // Explicit datasetVersion mismatch rejection
  const mismatch = await engine.ensureShardInstalled('e-a', { datasetVersion: '999.0.0' });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.status, 'version_mismatch');

  // Failed v2 stage (corrupted shard) preserves active v1 intact!
  activeRemote = v2Pack;
  corruptV2Shard = true;
  const failedStage = await engine.stageAndActivateDatasetUpdate(['e-a']);
  assert.equal(failedStage.ok, false);
  assert.equal(failedStage.rolledBack, true);
  assert.equal(failedStage.activeDatasetVersion, '4B0.1.0-clean-core');
  const v1StillWorking = await engine.lookupHeadword('acorn', { allowNetwork: false });
  assert.equal(v1StillWorking.ok, true);
  if (v1StillWorking.ok) {
    assert.equal(v1StillWorking.entries[0]?.senses[0]?.meaningVi, 'hạt sồi v1');
  }

  // Successful v2 stage + activation, then manual rollback back to v1
  corruptV2Shard = false;
  const okStage = await engine.stageAndActivateDatasetUpdate(['e-a']);
  assert.equal(okStage.ok, true);
  assert.equal(okStage.activeDatasetVersion, '4B1.2.0-clean-core');
  assert.equal(okStage.previousDatasetVersion, '4B0.1.0-clean-core');

  const v2Lookup = await engine.lookupHeadword('acorn', { allowNetwork: false });
  assert.equal(v2Lookup.ok, true);
  if (v2Lookup.ok) {
    assert.equal(v2Lookup.entries[0]?.senses[0]?.meaningVi, 'hạt sồi v2');
  }

  const rolledBack = await engine.rollbackDatasetVersion();
  assert.equal(rolledBack.ok, true);
  assert.equal(rolledBack.activeDatasetVersion, '4B0.1.0-clean-core');

  const afterRollback = await engine.lookupHeadword('acorn', { allowNetwork: false });
  assert.equal(afterRollback.ok, true);
  if (afterRollback.ok) {
    assert.equal(afterRollback.entries[0]?.senses[0]?.meaningVi, 'hạt sồi v1');
  }

  // clearOfflineDictionary clears LookEngOfflineDictDB only (TraTuDB untouched)
  await engine.clearOfflineDictionary();
  const status = await engine.getInstalledShardStatus();
  assert.equal(status.activeDatasetVersion, null);
  assert.equal(status.installedEntryShards.length, 0);
  assert.equal(traTuDb.name, 'TraTuDB');
});

test('21. Query normalization, HTTP 500 error, AbortError, and recordCount mismatch handling', async () => {
  assert.equal(normalizeDictionaryQuery('  “It’s   OK” '), '"it\'s ok"');

  const pack = await buildSyntheticPack(
    '4B0.1.0-clean-core',
    [
      {
        shardId: 'e-a',
        prefixStart: 'a',
        prefixEnd: 'a',
        records: [makeEntry({ id: 'le4a:entry:alpha', headword: 'alpha', normalizedHeadword: 'alpha' })],
      },
    ],
    []
  );

  // HTTP 500 on shard fetch
  const httpErrEngine = new OfflineDictionaryEngine({
    storage: createInMemoryOfflineDictStorage(),
    fetchFn: (async (url: RequestInfo | URL) => {
      if (String(url).endsWith('shard-manifest.json')) {
        const b = pack.files.get('/dict-pack/shard-manifest.json')!;
        return bytesResponse(b, 200);
      }
      return new Response('Internal Server Error', { status: 500 });
    }) as unknown as typeof fetch,
    isOnlineFn: () => true,
  });
  const httpRes = await httpErrEngine.ensureShardInstalled('e-a');
  assert.equal(httpRes.ok, false);
  assert.equal(httpRes.status, 'failed');
  assert.equal(httpRes.errorCode, 'http_500');

  // AbortSignal cancellation
  const abortCtrl = new AbortController();
  abortCtrl.abort();
  const abortEngine = new OfflineDictionaryEngine({
    storage: createInMemoryOfflineDictStorage(),
    fetchFn: (async () => {
      const err = new Error('Aborted');
      err.name = 'AbortError';
      throw err;
    }) as unknown as typeof fetch,
    isOnlineFn: () => true,
  });
  const abortRes = await abortEngine.lookupHeadword('alpha', { signal: abortCtrl.signal });
  assert.equal(abortRes.ok, false);
  if (!abortRes.ok) {
    assert.equal(abortRes.reason, 'aborted');
  }

  // RecordCount mismatch in manifest vs shard
  const tamperedManifest: ShardManifest = {
    ...pack.manifest,
    entryShards: [{ ...pack.manifest.entryShards[0], recordCount: 99 }],
  };
  const countMismatchEngine = new OfflineDictionaryEngine({
    storage: createInMemoryOfflineDictStorage(),
    fetchFn: (async (url: RequestInfo | URL) => {
      if (String(url).endsWith('shard-manifest.json')) {
        return new Response(JSON.stringify(tamperedManifest), { status: 200 });
      }
      const b = pack.files.get('/dict-pack/entries/e-a.jsonl.gz')!;
      return bytesResponse(b, 200);
    }) as unknown as typeof fetch,
    isOnlineFn: () => true,
  });
  const mismatchRes = await countMismatchEngine.ensureShardInstalled('e-a');
  assert.equal(mismatchRes.ok, false);
  assert.equal(mismatchRes.status, 'corrupted');
});

test('23. Phase 4D-2 promoted shards resolve SkyPedia-enriched Clean Core and SkyPedia-only entries offline and enrich online with provenance', async () => {
  const storage = createInMemoryOfflineDictStorage();
  const { fetchFn } = createDiskPackFetch(DICT_PACK_DIR);
  let online = true;
  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn,
    isOnlineFn: () => online,
  });

  // Install shard e-ac cleanly while online
  const installed = await engine.ensureShardInstalled('e-ac');
  assert.equal(installed.ok, true);

  // Switch offline -> verify Clean Core + SkyPedia enriched entry ("acacia")
  online = false;
  const acaciaOffline = await lookupDictionaryWithOfflineFallback('acacia', 'vi', {
    isOnlineFn: () => false,
    offlineEngine: engine,
    preferences: { autoDownloadWhenOnline: false, maxCacheBytes: null },
  });
  assert.equal(acaciaOffline.ok, true);
  assert.equal(acaciaOffline.sourceLayer, 'offline_dictionary');
  assert.ok(acaciaOffline.viData);
  assert.ok(acaciaOffline.viData.senses.length >= 2);
  assert.equal(acaciaOffline.viData.senses[0].isSupplemental, undefined);
  assert.equal(acaciaOffline.viData.senses.some((s) => s.isSupplemental === true), true);
  assert.ok(
    acaciaOffline.viData.senses.some((s) =>
      s.provenance?.some(
        (p) =>
          p.sourceRepo === 'skypediacode-en-vi' &&
          p.legalHoldStatus === 'hold_unresolved_license' &&
          p.ownerPrivateUseOverride === true
      )
    )
  );

  // Verify SkyPedia-only entry ("academese") resolves offline with IPA, example, and disclosure
  const academeseOffline = await lookupDictionaryWithOfflineFallback('academese', 'vi', {
    isOnlineFn: () => false,
    offlineEngine: engine,
    preferences: { autoDownloadWhenOnline: false, maxCacheBytes: null },
  });
  assert.equal(academeseOffline.ok, true);
  assert.equal(academeseOffline.sourceLayer, 'offline_dictionary');
  assert.ok(academeseOffline.viData);
  assert.equal(academeseOffline.viData.senses[0]?.meaningVi, 'Phong cách hàn lâm viện.');
  assert.equal(academeseOffline.viData.senses[0]?.examples[0]?.en, 'The essay used too much academese.');
  assert.ok(academeseOffline.enData?.entries[0]?.pronunciations.uk.ipa);
  assert.ok(
    academeseOffline.viData.sources.some((s) => s.name.includes('SkyPedia EN–VI'))
  );

  // Verify online enrichment adds SkyPedia supplemental sense onto primary online result without overwriting
  online = true;
  const enrichedOnline = await lookupDictionaryWithOfflineFallback('acacia', 'vi', {
    isOnlineFn: () => true,
    offlineEngine: engine,
    lookupViFn: async () => ({
      ok: true,
      data: {
        word: 'acacia',
        senses: [
          {
            partOfSpeech: 'Danh từ',
            meaningVi: 'cây keo',
            examples: [],
          },
        ],
        sources: [{ name: 'Tra Câu', url: 'https://tracau.vn', license: 'CC' }],
      },
    }),
    lookupEnFn: async () => ({ ok: false, reason: 'not_found' }),
  });
  assert.equal(enrichedOnline.ok, true);
  assert.equal(enrichedOnline.sourceLayer, 'online_api');
  assert.equal(enrichedOnline.viData?.senses[0]?.meaningVi, 'cây keo');
  assert.ok((enrichedOnline.viData?.senses.length ?? 0) >= 2);
  assert.ok((enrichedOnline.enrichmentStats?.addedSensesCount ?? 0) >= 1);

  // Verify convertOfflineEntriesToLookupData keeps non-supplemental sense priority when deduplicating
  const rawHead = await engine.lookupHeadword('acacia', { allowNetwork: false });
  assert.equal(rawHead.ok, true);
  if (rawHead.ok) {
    const converted = convertOfflineEntriesToLookupData('acacia', rawHead.entries);
    assert.equal(converted.viData.senses[0].isSupplemental, undefined);
  }
});
