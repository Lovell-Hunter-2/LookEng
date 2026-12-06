import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import {
  LookEngOfflineDictDB,
  OfflineDictionaryEngine,
  OFFLINE_DICT_DB_NAME,
  OFFLINE_DICT_DB_SCHEMA_VERSION,
  ShardValidationError,
  SOURCE_ELIGIBILITY_REGISTRY,
  convertOfflineEntriesToLookupData,
  createInMemoryOfflineDictStorage,
  lookupDictionaryWithOfflineFallback,
  parseManifestJson,
  parsePacksManifestJson,
  resolveManifestShard,
  verifyDecompressAndParseShard,
} from './index';
import { db as traTuDb } from '../db';
import type {
  OfflineCanonicalEntry,
  OfflineCanonicalInflection,
  ShardManifestItem,
} from './types';

const ROOT_DIR = process.cwd();
const DICT_PACK_DIR =
  process.env.DICT_PACK_TEST_DIR && process.env.DICT_PACK_TEST_DIR.trim().length > 0
    ? path.resolve(ROOT_DIR, process.env.DICT_PACK_TEST_DIR)
    : path.join(ROOT_DIR, 'public', 'dict-pack');

function createDiskFetch(baseDir: string): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const rawUrl = typeof input === 'string' ? input : input.toString();
    const rel = rawUrl.replace(/^\/dict-pack\/?/, '');
    const diskPath = path.join(baseDir, rel);
    if (!fs.existsSync(diskPath)) {
      return new Response('Not found', { status: 404 });
    }
    const bytes = fs.readFileSync(diskPath);
    return new Response(bytes, {
      status: 200,
      headers: {
        'Content-Type': rawUrl.endsWith('.json') ? 'application/json' : 'application/gzip',
      },
    });
  }) as typeof fetch;
}

const HELD_OR_PROHIBITED_REPOS = new Set<string>(
  Object.entries(SOURCE_ELIGIBILITY_REGISTRY)
    .filter(([, rec]) => rec.status !== 'eligible_production')
    .map(([repo]) => repo)
);

test('1. Phase 6D.6 manifests pass license & provenance gate with zero private override', () => {
  const shardManifestRaw = JSON.parse(
    fs.readFileSync(path.join(DICT_PACK_DIR, 'shard-manifest.json'), 'utf8')
  ) as unknown;
  const packsManifestRaw = JSON.parse(
    fs.readFileSync(path.join(DICT_PACK_DIR, 'packs-manifest.json'), 'utf8')
  ) as unknown;

  const shardManifest = parseManifestJson(shardManifestRaw);
  const packsManifest = parsePacksManifestJson(packsManifestRaw);

  assert.equal(shardManifest.datasetVersion, '6D6.1.0-public-domain-integrated');
  assert.equal(packsManifest.datasetVersion, '6D6.1.0-public-domain-integrated');
  assert.equal(packsManifest.packVersion, '6D6.1.0');
  assert.equal(packsManifest.privatePersonalUsePromotion, undefined);

  // Held & unresolved sources must appear in excludedSources and NEVER in active sources
  assert.ok(packsManifest.attribution.excludedSources.includes('skypediacode-en-vi'));
  assert.ok(packsManifest.attribution.excludedSources.includes('leipzig-glossing-rules'));
  for (const src of packsManifest.attribution.sources) {
    assert.equal(
      HELD_OR_PROHIBITED_REPOS.has(src.repo as never),
      false,
      `Source "${src.repo}" must not appear in public packs-manifest.json`
    );
  }
  assert.equal(packsManifest.attribution.privateUsePromotedHolds?.length ?? 0, 0);

  // Verify 5 disjoint packs & exact totals
  assert.equal(packsManifest.packs.length, 5);
  const fullPack = packsManifest.packs.find((p) => p.packId === 'full-offline-dictionary');
  assert.ok(fullPack);
  assert.equal(fullPack.packKind, 'composite_bundle');
  assert.equal(fullPack.entryCount, 214730);
  assert.equal(fullPack.senseCount, 358074);
  assert.equal(fullPack.inflectionCount, 223795);
  assert.equal(fullPack.shardCount, 333);

  const basePacks = packsManifest.packs.filter((p) => p.packKind === 'base_segment');
  assert.equal(basePacks.length, 4);
  assert.equal(
    basePacks.reduce((sum, p) => sum + p.entryCount, 0),
    fullPack.entryCount
  );
  assert.equal(
    basePacks.reduce((sum, p) => sum + p.senseCount, 0),
    fullPack.senseCount
  );
  assert.equal(
    basePacks.reduce((sum, p) => sum + p.inflectionCount, 0),
    fullPack.inflectionCount
  );
  assert.equal(
    basePacks.reduce((sum, p) => sum + p.shardCount, 0),
    fullPack.shardCount
  );
});

test('2. Sampled .jsonl.gz shards pass codec SHA-256 verification and contain zero held/prohibited records', async () => {
  const shardManifest = parseManifestJson(
    JSON.parse(fs.readFileSync(path.join(DICT_PACK_DIR, 'shard-manifest.json'), 'utf8'))
  );

  const sampleEntryIds = ['e-ac', 'e-eq-et', 'e-dec-deo', 'e-nor-ny', 'e-spi-st', 'e-ps-px'];
  for (const shardId of sampleEntryIds) {
    const meta = shardManifest.entryShards.find((s) => s.shardId === shardId);
    assert.ok(meta, `Missing shard metadata ${shardId}`);
    const fullPath = path.join(DICT_PACK_DIR, meta.relativePath);
    const bytes = new Uint8Array(fs.readFileSync(fullPath));
    const parsed = await verifyDecompressAndParseShard(bytes, meta);
    assert.equal(parsed.kind, 'entries');
    const records = parsed.records as OfflineCanonicalEntry[];
    assert.equal(records.length, meta.recordCount);

    for (const entry of records) {
      for (const ref of entry.sourceRefs) {
        assert.equal(
          HELD_OR_PROHIBITED_REPOS.has(ref.sourceRepo),
          false,
          `Held sourceRef ${ref.sourceRepo} leaked into ${shardId} (${entry.headword})`
        );
      }
      for (const sense of entry.senses) {
        for (const ref of sense.sourceRefs) {
          assert.equal(
            HELD_OR_PROHIBITED_REPOS.has(ref.sourceRepo),
            false,
            `Held sense sourceRef ${ref.sourceRepo} leaked into ${shardId} (${entry.headword})`
          );
        }
      }
      for (const pron of entry.pronunciations) {
        for (const repo of pron.sourceRepos) {
          assert.equal(
            HELD_OR_PROHIBITED_REPOS.has(repo),
            false,
            `Held pron sourceRepo ${repo} leaked into ${shardId} (${entry.headword})`
          );
        }
      }
    }
  }

  // Codec must strictly reject synthetic shard payload containing held sources
  const fakeInflection: OfflineCanonicalInflection = {
    id: 'inf:held-test',
    normalizedVariant: 'testform',
    displayVariant: 'testform',
    normalizedLemma: 'test',
    displayLemma: 'test',
    canonicalEntryId: 'held:1',
    partOfSpeech: 'noun',
    variantType: 'regular_or_irregular_inflection',
    qualityTier: 'canonical',
    provenanceRule: 'test',
    qualityFlags: [],
    sourceRecordIds: ['leipzig:1'],
    sourceRepo: 'leipzig-glossing-rules' as never,
    legalHoldStatus: 'hold_unresolved_license',
  };
  const rawBuf = Buffer.from(`${JSON.stringify(fakeInflection)}\n`, 'utf8');
  const fakeGz = new Uint8Array(gzipSync(rawBuf));
  const fakeGzSha = createHash('sha256').update(fakeGz).digest('hex');
  const fakeRawSha = createHash('sha256').update(rawBuf).digest('hex');
  const fakeMeta: ShardManifestItem = {
    shardId: 'i-test-held',
    kind: 'inflections',
    relativePath: 'inflections/i-test-held.jsonl.gz',
    prefixStart: 'test',
    prefixEnd: 'test',
    minKey: 'testform',
    maxKey: 'testform',
    recordCount: 1,
    gzipBytes: fakeGz.byteLength,
    uncompressedBytes: rawBuf.byteLength,
    gzipSha256: fakeGzSha,
    uncompressedSha256: fakeRawSha,
  };
  await assert.rejects(
    () => verifyDecompressAndParseShard(fakeGz, fakeMeta),
    (err: unknown) => err instanceof ShardValidationError && err.code === 'corrupted'
  );
});

test('3. Offline disconnected lookups cover common, polysemy, phrasal verb, expression, slang, domain, inflection, and held-exclusion', async () => {
  const shardManifest = parseManifestJson(
    JSON.parse(fs.readFileSync(path.join(DICT_PACK_DIR, 'shard-manifest.json'), 'utf8'))
  );
  const storage = createInMemoryOfflineDictStorage();
  let online = true;
  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn: createDiskFetch(DICT_PACK_DIR),
    isOnlineFn: () => online,
  });

  // Install compact packs + targeted shards for all representative QA categories
  assert.equal((await engine.installOfflinePack('expressions-koreader')).ok, true);
  assert.equal((await engine.installOfflinePack('phrasal-verbs-open')).ok, true);

  for (const term of ['acacia', 'equity', 'delulu', 'nsfw', 'sql injection', 'put off']) {
    const eShard = resolveManifestShard(shardManifest.entryShards, term);
    assert.ok(eShard, `No entry shard found for ${term}`);
    assert.equal((await engine.ensureShardInstalled(eShard.shardId)).ok, true);
  }
  const gaveUpInflShard = resolveManifestShard(shardManifest.inflectionShards, 'gave up');
  const giveUpEntryShard = resolveManifestShard(shardManifest.entryShards, 'give up');
  assert.ok(gaveUpInflShard && giveUpEntryShard);
  assert.equal((await engine.ensureShardInstalled(gaveUpInflShard.shardId)).ok, true);
  assert.equal((await engine.ensureShardInstalled(giveUpEntryShard.shardId)).ok, true);

  online = false;

  // 1) Common word ("acacia")
  const acaciaRes = await lookupDictionaryWithOfflineFallback('acacia', 'vi', {
    offlineEngine: engine,
    isOnlineFn: () => false,
  });
  assert.equal(acaciaRes.ok, true);
  assert.equal(acaciaRes.sourceLayer, 'offline_dictionary');

  // 2) Polysemy watch word ("equity"): primary Core non-domain meaning first + domain tags retained
  const equityHead = await engine.lookupHeadword('equity', { allowNetwork: false });
  assert.equal(equityHead.ok, true);
  if (equityHead.ok) {
    assert.equal(equityHead.entries[0]?.senses[0]?.domainMeta, undefined);
    const converted = convertOfflineEntriesToLookupData('equity', equityHead.entries);
    assert.ok(
      converted.viData.senses.some((s) => s.domainMeta?.domainId === 'finance_banking'),
      'equity should carry finance_banking domain sense'
    );
  }

  // 3) Phrasal verb ("put off" in phrasal-verbs-open + offline fallback)
  const putOffHead = await engine.lookupHeadword('put off', { allowNetwork: false });
  assert.equal(putOffHead.ok, true);
  const putOffRes = await lookupDictionaryWithOfflineFallback('put off', 'vi', {
    offlineEngine: engine,
    isOnlineFn: () => false,
  });
  assert.equal(putOffRes.ok, true);
  const aboundInRes = await lookupDictionaryWithOfflineFallback('abound in', 'vi', {
    offlineEngine: engine,
    isOnlineFn: () => false,
  });
  assert.equal(aboundInRes.ok, true);
  assert.equal(aboundInRes.fromOfflineDictionary, true);

  // 4) Expression ("about to" in expressions-koreader & "above the fold" via offline fallback)
  const aboutToHead = await engine.lookupHeadword('about to', { allowNetwork: false });
  assert.equal(aboutToHead.ok, true);
  const aboveFoldRes = await lookupDictionaryWithOfflineFallback('above the fold', 'vi', {
    offlineEngine: engine,
    isOnlineFn: () => false,
  });
  assert.equal(aboveFoldRes.ok, true);
  assert.equal(aboveFoldRes.fromOfflineDictionary, true);

  // 5) Slang ("awesome sauce", "delulu")
  const awesomeRes = await lookupDictionaryWithOfflineFallback('awesome sauce', 'vi', {
    offlineEngine: engine,
    isOnlineFn: () => false,
  });
  assert.equal(awesomeRes.ok, true);
  const deluluRes = await lookupDictionaryWithOfflineFallback('delulu', 'en', {
    offlineEngine: engine,
    isOnlineFn: () => false,
  });
  assert.equal(deluluRes.ok, true);

  // 6) Domain term ("sql injection")
  const sqlRes = await lookupDictionaryWithOfflineFallback('sql injection', 'vi', {
    offlineEngine: engine,
    isOnlineFn: () => false,
  });
  assert.equal(sqlRes.ok, true);
  assert.ok(
    sqlRes.viData?.senses.some((s) => s.domainMeta?.domainId === 'tech_it'),
    'sql injection should resolve tech_it sense offline'
  );

  // 7) Inflection ("abided by" -> "abide by" via offline fallback + direct "gave up" lookup)
  const abidedRes = await lookupDictionaryWithOfflineFallback('abided by', 'vi', {
    offlineEngine: engine,
    isOnlineFn: () => false,
  });
  assert.equal(abidedRes.ok, true);
  assert.equal(abidedRes.fromOfflineDictionary, true);
  assert.equal(abidedRes.matchedInflection?.lemma, 'abide by');
  const gaveUpInfl = await engine.lookupInflection('gave up', { allowNetwork: false });
  assert.equal(gaveUpInfl.ok, true);
  if (gaveUpInfl.ok) {
    assert.ok(gaveUpInfl.canonicalMatches.some((m) => m.normalizedLemma === 'give up'));
  }

  // 8) Held-back SkyPedia-only ("academese") must NOT resolve
  const academeseRes = await lookupDictionaryWithOfflineFallback('academese', 'vi', {
    offlineEngine: engine,
    isOnlineFn: () => false,
  });
  assert.equal(academeseRes.ok, false);
});

test('4. LookEngOfflineDictDB v2 and TraTuDB schema isolation remain intact', () => {
  assert.equal(OFFLINE_DICT_DB_NAME, 'LookEngOfflineDictDB');
  assert.equal(OFFLINE_DICT_DB_SCHEMA_VERSION, 2);
  const offlineDb = new LookEngOfflineDictDB();
  assert.ok(offlineDb.tables.some((t) => t.name === 'packs'));
  assert.ok(offlineDb.tables.some((t) => t.name === 'shards'));
  assert.ok(offlineDb.tables.some((t) => t.name === 'entries'));
  assert.ok(offlineDb.tables.some((t) => t.name === 'inflections'));

  assert.equal(traTuDb.name, 'TraTuDB');
  assert.equal(traTuDb.tables.some((t) => t.name === 'packs'), false);
  assert.equal(traTuDb.tables.some((t) => t.name === 'shards'), false);
  assert.equal(traTuDb.tables.some((t) => t.name === 'entries'), false);
});
