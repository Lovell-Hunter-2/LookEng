import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { db as traTuDb } from '../db';
import type { EnLookupResponse, ViLookupResponse } from '../../types';
import {
  OfflineDictionaryEngine,
  SOURCE_ELIGIBILITY_REGISTRY,
  buildSenseComparisonKey,
  computeShardRoutingKey,
  createInMemoryOfflineDictStorage,
  isSourceEligibleForMode,
  lookupDictionaryWithOfflineFallback,
  mergeCanonicalOfflineEntries,
  mergeEnLookupWithLocalData,
  mergeViLookupWithLocalData,
  sha256Hex,
  type OfflineCanonicalEntry,
  type OfflineCanonicalInflection,
  type ShardManifest,
  type ShardManifestItem,
} from './index';

function bytesResponse(bytes: Uint8Array, status = 200): Response {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Response(copy.buffer, { status });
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

function makeCanonicalEntry(overrides: Partial<OfflineCanonicalEntry>): OfflineCanonicalEntry {
  const headword = overrides.headword ?? 'bank';
  return {
    id: overrides.id ?? `le4d:entry:${headword}`,
    recordType: overrides.recordType ?? 'lexical',
    headword,
    normalizedHeadword: overrides.normalizedHeadword ?? headword.toLowerCase(),
    displayForms: overrides.displayForms ?? [headword],
    headwordAliases: overrides.headwordAliases ?? [],
    partOfSpeech: overrides.partOfSpeech ?? 'noun',
    originalPartOfSpeech: overrides.originalPartOfSpeech ?? ['noun'],
    senses: overrides.senses ?? [
      {
        id: `le4d:sense:${headword}:1`,
        meaningVi: 'ngân hàng',
        vietnameseMeanings: [
          {
            text: 'ngân hàng',
            rawText: 'ngân hàng',
            sourceRepo: 'thichhoc-dict',
            sourceRecordId: `en:${headword}:n:1`,
            trustTier: 1,
            isPrimary: true,
            isSelfEchoMeaning: false,
          },
        ],
        definitionEn: 'A financial institution.',
        englishDefinitions: [
          {
            text: 'A financial institution.',
            sourceRepo: 'thichhoc-dict',
            sourceRecordId: `en:${headword}:n:1`,
            alignmentStatus: 'thichhoc_verified_aligned',
          },
        ],
        unalignedDefinitionsEn: [],
        examples: [
          {
            textEn: 'She works at a local bank.',
            textVi: 'Cô ấy làm việc ở một ngân hàng địa phương.',
            sourceRepo: 'thichhoc-dict',
            sourceRecordId: `en:${headword}:n:1`,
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
            sourceRecordId: `en:${headword}:n:1`,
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
        ipa: '/bæŋk/',
        phonemicNormalized: 'bæŋk',
        region: 'uk',
        rawRegions: ['uk'],
        sourceRepos: ['thichhoc-dict'],
        sourceRecordIds: [`en:${headword}:n:1`],
        isSyntheticG2P: false,
      },
      {
        ipa: '/bæŋk/',
        phonemicNormalized: 'bæŋk',
        region: 'us',
        rawRegions: ['us'],
        sourceRepos: ['thichhoc-dict'],
        sourceRecordIds: [`en:${headword}:n:1`],
        isSyntheticG2P: false,
      },
    ],
    sourceRefs: overrides.sourceRefs ?? [
      {
        sourceRepo: 'thichhoc-dict',
        sourceRecordId: `en:${headword}:n:1`,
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
    freqTier: 2,
    freq: 4.5,
    license: overrides.license ?? 'CC BY-SA 4.0',
  };
}

function makeInflection(
  overrides: Partial<OfflineCanonicalInflection>
): OfflineCanonicalInflection {
  return {
    id: overrides.id ?? 'le4d:infl:1',
    normalizedVariant: overrides.normalizedVariant ?? 'banks',
    displayVariant: overrides.displayVariant ?? 'banks',
    normalizedLemma: overrides.normalizedLemma ?? 'bank',
    displayLemma: overrides.displayLemma ?? 'bank',
    canonicalEntryId: overrides.canonicalEntryId ?? 'le4d:entry:bank',
    partOfSpeech: overrides.partOfSpeech ?? 'noun',
    sourceRepo: overrides.sourceRepo ?? 'thichhoc-dict',
    sourceRecordIds: overrides.sourceRecordIds ?? ['en:bank:n:1'],
    qualityTier: overrides.qualityTier ?? 'canonical',
    variantType: overrides.variantType ?? 'regular_or_irregular_inflection',
    provenanceRule: overrides.provenanceRule ?? 'corroborated_inflection',
    qualityFlags: overrides.qualityFlags ?? [],
    legalHoldStatus: overrides.legalHoldStatus ?? 'cc_by_sa_4_0_compatible',
  };
}

async function buildTestPack(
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
): Promise<{ files: Map<string, Uint8Array>; manifest: ShardManifest }> {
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
            records: [makeInflection({ id: 'le4d:infl:default' })],
          },
        ];
  const inflectionShards = await buildItems('inflections', effectiveInflGroups);
  const manifest: ShardManifest = {
    schemaVersion: 'lookeng-offline-pack-4b0.v1',
    datasetVersion: '4D1-test.v1',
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
  return { files, manifest };
}

function makePackFetch(files: Map<string, Uint8Array>): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const rel = String(input).replace(/^\/dict-pack\//, '');
    const bytes = files.get(rel);
    return bytes ? bytesResponse(bytes, 200) : new Response('Not Found', { status: 404 });
  }) as typeof fetch;
}

test('1. License gate blocks skypediacode-en-vi in production and allows controlled staging merge of new meaning', () => {
  assert.equal(SOURCE_ELIGIBILITY_REGISTRY['skypediacode-en-vi'].status, 'hold_unresolved_license');
  assert.equal(isSourceEligibleForMode('skypediacode-en-vi', 'production'), false);
  assert.equal(
    isSourceEligibleForMode('skypediacode-en-vi', 'staging', { allowUnverifiedSourcesInStaging: true }),
    true
  );

  const primary: ViLookupResponse = {
    word: 'example',
    senses: [
      {
        partOfSpeech: 'Danh từ',
        meaningVi: 'ví dụ',
        examples: [],
      },
    ],
    sources: [{ name: 'thichhoc-dict', url: 'https://github.com/thichhoc-org/thichhoc-dict', license: 'CC BY-SA 4.0' }],
  };

  const skypediaCandidate: ViLookupResponse = {
    word: 'example',
    senses: [
      {
        partOfSpeech: 'Danh từ',
        meaningVi: 'Mẫu, gương mẫu, gương.',
        examples: [{ en: 'You should set a good example for children.', vi: '' }],
        provenance: [
          {
            sourceId: 'skypedia-en-vi:example:noun:02',
            sourceRepo: 'skypediacode-en-vi',
            sourceRecordId: 'skypedia-en-vi:example:noun:02',
            license: 'CC-BY-SA-4.0',
          },
        ],
      },
    ],
    sources: [
      {
        name: 'skypediacode-en-vi',
        url: 'https://github.com/skypediacode/english-vietnamese-dictionary',
        license: 'CC-BY-SA-4.0',
      },
    ],
  };

  // Bare un-overridden skypediacode-en-vi is still rejected by production gate
  const prodRes = mergeViLookupWithLocalData(primary, skypediaCandidate, { mode: 'production' });
  assert.equal(prodRes.data.senses.length, 1);
  assert.equal(prodRes.stats.addedCount, 0);
  assert.equal(prodRes.stats.rejectedByLicenseGateCount, 1);

  // Explicit owner private-use override allows merging SkyPedia in personal production while retaining hold status
  const privateUseRes = mergeViLookupWithLocalData(primary, skypediaCandidate, {
    mode: 'production',
    allowPrivateUsePromotedSources: true,
  });
  assert.equal(privateUseRes.data.senses.length, 2);
  assert.equal(privateUseRes.stats.addedCount, 1);
  assert.equal(privateUseRes.data.senses[1].meaningVi, 'Mẫu, gương mẫu, gương.');
  assert.equal(privateUseRes.data.senses[1].isSupplemental, true);

  // Staging mode (explicit opt-in) also merges the genuinely new meaning cleanly
  const stagingRes = mergeViLookupWithLocalData(primary, skypediaCandidate, {
    mode: 'staging',
    allowUnverifiedSourcesInStaging: true,
  });
  assert.equal(stagingRes.data.senses.length, 2);
  assert.equal(stagingRes.stats.addedCount, 1);
  assert.equal(stagingRes.data.senses[1].meaningVi, 'Mẫu, gương mẫu, gương.');
  assert.equal(stagingRes.data.senses[1].isSupplemental, true);
});

test('2. Existing clean-core / primary meanings are never overwritten by secondary sources', () => {
  const primary: ViLookupResponse = {
    word: 'run',
    senses: [
      {
        partOfSpeech: 'Động từ',
        meaningVi: 'chạy',
        definitionEn: 'Move at a speed faster than a walk.',
        examples: [{ en: 'He runs every morning.', vi: 'Anh ấy chạy mỗi sáng.' }],
      },
    ],
    sources: [{ name: 'Primary API', url: 'https://tracau.vn', license: 'CC' }],
  };

  const secondary: ViLookupResponse = {
    word: 'run',
    senses: [
      {
        partOfSpeech: 'Động từ',
        meaningVi: 'chạy',
        definitionEn: 'Secondary gloss should not replace primary definitionEn.',
        examples: [{ en: 'They ran fast.', vi: 'Họ chạy nhanh.' }],
      },
    ],
    sources: [{ name: 'koreader-en-vi', url: 'https://github.com/DanielGregorini/koreader-dicts', license: 'CC BY-SA 4.0' }],
  };

  const merged = mergeViLookupWithLocalData(primary, secondary);
  assert.equal(merged.data.senses.length, 1);
  assert.equal(merged.data.senses[0].meaningVi, 'chạy');
  assert.equal(merged.data.senses[0].definitionEn, 'Move at a speed faster than a walk.');
  assert.equal(merged.data.senses[0].isSupplemental, false);
  assert.equal(merged.data.senses[0].examples.length, 2);
});

test('3. Exact duplicate (case/spacing/trailing punctuation difference) merges cleanly while preserving provenance', () => {
  const primary: ViLookupResponse = {
    word: 'hello',
    senses: [
      {
        partOfSpeech: 'Thán từ',
        meaningVi: 'Xin chào',
        examples: [],
        provenance: [
          {
            sourceId: 'thichhoc:hello:1',
            sourceRepo: 'thichhoc-dict',
            sourceRecordId: 'en:hello:interj:1',
            license: 'CC BY-SA 4.0',
          },
        ],
      },
    ],
    sources: [{ name: 'thichhoc-dict', url: 'https://github.com/thichhoc-org/thichhoc-dict', license: 'CC BY-SA 4.0' }],
  };

  const secondary: ViLookupResponse = {
    word: 'hello',
    senses: [
      {
        partOfSpeech: 'interjection',
        meaningVi: '  xin chào.  ',
        examples: [{ en: 'Hello there!', vi: 'Xin chào!' }],
        provenance: [
          {
            sourceId: 'koreader:hello:1',
            sourceRepo: 'koreader-en-vi',
            sourceRecordId: 'kor:hello:1',
            license: 'CC BY-SA 4.0',
          },
        ],
      },
    ],
    sources: [{ name: 'koreader-en-vi', url: 'https://github.com/DanielGregorini/koreader-dicts', license: 'CC BY-SA 4.0' }],
  };

  const merged = mergeViLookupWithLocalData(primary, secondary);
  assert.equal(merged.data.senses.length, 1);
  assert.equal(merged.stats.deduplicatedCount, 1);
  assert.equal(merged.stats.addedCount, 0);
  assert.equal(merged.data.senses[0].provenance?.length, 2);
  assert.equal(merged.data.senses[0].examples.length, 1);
});

test('4. Conservative deduplication preserves near-synonyms, polysemy, and short Vietnamese glosses', () => {
  const primary: ViLookupResponse = {
    word: 'bank',
    senses: [
      { partOfSpeech: 'Danh từ', meaningVi: 'ngân hàng', examples: [] },
      { partOfSpeech: 'Danh từ', meaningVi: 'bờ', examples: [] },
      { partOfSpeech: 'Tính từ', meaningVi: 'mưa lớn', examples: [] },
    ],
    sources: [],
  };

  const secondary: ViLookupResponse = {
    word: 'bank',
    senses: [
      { partOfSpeech: 'Danh từ', meaningVi: 'bờ sông', examples: [] },
      { partOfSpeech: 'Danh từ', meaningVi: 'cờ', examples: [] },
      { partOfSpeech: 'Tính từ', meaningVi: 'mưa to', examples: [] },
    ],
    sources: [],
  };

  const merged = mergeViLookupWithLocalData(primary, secondary);
  assert.equal(merged.data.senses.length, 6);
  assert.equal(merged.stats.addedCount, 3);
  assert.equal(merged.stats.deduplicatedCount, 0);
  assert.equal(merged.stats.preservedConflictCount, 3);
});

test('5. Different POS entries (noun vs verb) never merge or collapse into one another', () => {
  const primary: ViLookupResponse = {
    word: 'run',
    senses: [{ partOfSpeech: 'Danh từ', meaningVi: 'chạy', examples: [] }],
    sources: [],
  };
  const secondary: ViLookupResponse = {
    word: 'run',
    senses: [{ partOfSpeech: 'Động từ', meaningVi: 'chạy', examples: [] }],
    sources: [],
  };

  const merged = mergeViLookupWithLocalData(primary, secondary);
  assert.equal(merged.data.senses.length, 2);
  assert.equal(merged.stats.addedCount, 1);
  assert.equal(merged.stats.deduplicatedCount, 0);
  assert.notEqual(
    buildSenseComparisonKey('Danh từ', 'chạy'),
    buildSenseComparisonKey('Động từ', 'chạy')
  );

  // EN–EN cross-POS must also stay separate
  const enMerged = mergeEnLookupWithLocalData(
    {
      word: 'run',
      entries: [
        {
          partOfSpeech: 'noun',
          pronunciations: { uk: { ipa: null, audio: null }, us: { ipa: null, audio: null } },
          senses: [{ definition: 'Move quickly.', examples: [], synonyms: [], labels: [] }],
        },
      ],
      sources: [],
    },
    {
      word: 'run',
      entries: [
        {
          partOfSpeech: 'verb',
          pronunciations: { uk: { ipa: null, audio: null }, us: { ipa: null, audio: null } },
          senses: [{ definition: 'Move quickly.', examples: [], synonyms: [], labels: [] }],
        },
      ],
      sources: [],
    }
  );
  assert.equal(enMerged.data.entries.length, 2);
  assert.equal(enMerged.stats.addedCount, 1);
  assert.equal(enMerged.stats.deduplicatedCount, 0);
});

test('6. Source provenance fields (sourceId, sourceRepo, sourceRecordId, license, originalMeaning, normalizedComparisonKey) are preserved', () => {
  const pEntry = makeCanonicalEntry({ headword: 'bank' });
  const sEntry = makeCanonicalEntry({
    id: 'le4d:entry:bank:kor',
    headword: 'bank',
    senses: [
      {
        ...pEntry.senses[0],
        id: 'kor:sense:bank:2',
        meaningVi: 'bờ sông',
        definitionEn: 'Sloping land beside a river.',
        sourceRefs: [
          {
            sourceRepo: 'koreader-en-vi',
            sourceRecordId: 'kor:bank:n:2',
            license: 'CC BY-SA 4.0',
            originalPartOfSpeech: 'noun',
            legalHoldStatus: 'cc_by_sa_4_0_compatible',
            sourceMethod: 'wiktionary',
            llmConfidence: null,
            flags: [],
          },
        ],
      },
    ],
    sourceRefs: [
      {
        sourceRepo: 'koreader-en-vi',
        sourceRecordId: 'kor:bank:n:2',
        license: 'CC BY-SA 4.0',
        originalPartOfSpeech: 'noun',
        legalHoldStatus: 'cc_by_sa_4_0_compatible',
        sourceMethod: 'wiktionary',
        llmConfidence: null,
        flags: [],
      },
    ],
  });

  const mergedCanonical = mergeCanonicalOfflineEntries([pEntry], [sEntry], { mode: 'production' });
  assert.equal(mergedCanonical.entries.length, 1);
  assert.equal(mergedCanonical.entries[0].senses.length, 2);
  assert.equal(mergedCanonical.entries[0].sourceRefs.length, 2);
  assert.equal(mergedCanonical.entries[0].senses[1].sourceRefs[0].sourceRepo, 'koreader-en-vi');

  // Also verify lookup-level provenance generation
  const lookupMerge = mergeViLookupWithLocalData(
    {
      word: 'bank',
      senses: [{ partOfSpeech: 'Danh từ', meaningVi: 'ngân hàng', examples: [] }],
      sources: [{ name: 'Primary', url: 'https://tracau.vn', license: 'CC' }],
    },
    {
      word: 'bank',
      senses: [
        {
          partOfSpeech: 'Danh từ',
          meaningVi: 'bờ sông',
          examples: [],
          provenance: [
            {
              sourceId: 'koreader-en-vi:kor:bank:n:2',
              sourceRepo: 'koreader-en-vi',
              sourceRecordId: 'kor:bank:n:2',
              license: 'CC BY-SA 4.0',
              originalMeaning: 'bờ sông',
              normalizedComparisonKey: buildSenseComparisonKey('Danh từ', 'bờ sông'),
            },
          ],
        },
      ],
      sources: [{ name: 'koreader-en-vi', url: 'https://github.com/DanielGregorini/koreader-dicts', license: 'CC BY-SA 4.0' }],
    }
  );
  const prov = lookupMerge.data.senses[1].provenance?.[0];
  assert.ok(prov);
  assert.equal(prov.sourceId, 'koreader-en-vi:kor:bank:n:2');
  assert.equal(prov.sourceRepo, 'koreader-en-vi');
  assert.equal(prov.sourceRecordId, 'kor:bank:n:2');
  assert.equal(prov.license, 'CC BY-SA 4.0');
  assert.equal(prov.originalMeaning, 'bờ sông');
  assert.equal(prov.normalizedComparisonKey, 'noun::bờ sông');
});

test('7 & 8. Online lookup (vi & en) enriches from installed local dictionary without network, and offline lookup works with merged senses', async () => {
  const bankEntry = makeCanonicalEntry({
    headword: 'bank',
    senses: [
      ...makeCanonicalEntry({ headword: 'bank' }).senses,
      {
        id: 'kor:sense:bank:2',
        meaningVi: 'bờ sông',
        vietnameseMeanings: [
          {
            text: 'bờ sông',
            rawText: 'bờ sông',
            sourceRepo: 'koreader-en-vi',
            sourceRecordId: 'kor:bank:2',
            trustTier: 1,
            isPrimary: true,
            isSelfEchoMeaning: false,
          },
        ],
        definitionEn: 'The land alongside or sloping down to a river.',
        englishDefinitions: [
          {
            text: 'The land alongside or sloping down to a river.',
            sourceRepo: 'koreader-en-vi',
            sourceRecordId: 'kor:bank:2',
            alignmentStatus: 'kor_aligned',
          },
        ],
        unalignedDefinitionsEn: [],
        examples: [],
        agreementCount: 1,
        trustTier: 1,
        confidenceProvenance: [],
        sourceRefs: [
          {
            sourceRepo: 'koreader-en-vi',
            sourceRecordId: 'kor:bank:2',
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
  });

  const pack = await buildTestPack(
    [{ shardId: 'e-ba-bz', prefixStart: 'ba', prefixEnd: 'bz', records: [bankEntry] }],
    [{ shardId: 'i-ba-bz', prefixStart: 'ba', prefixEnd: 'bz', records: [makeInflection({})] }]
  );

  let fetchCallsAfterInstall = 0;
  let installed = false;
  const storage = createInMemoryOfflineDictStorage();
  const baseFetch = makePackFetch(pack.files);
  const engine = new OfflineDictionaryEngine({
    storage,
    isOnlineFn: () => true,
    fetchFn: (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (installed) fetchCallsAfterInstall += 1;
      return baseFetch(input, init);
    }) as typeof fetch,
  });

  await engine.ensureShardInstalled('e-ba-bz');
  installed = true;

  const cache = makeMemoryLookupCache();

  // 7a. Online VI lookup gets enriched from local shard with 0 shard network calls
  const onlineVi = await lookupDictionaryWithOfflineFallback('bank', 'vi', {
    isOnlineFn: () => true,
    cache: cache.adapter,
    offlineEngine: engine,
    lookupViFn: async () => ({
      ok: true,
      data: {
        word: 'bank',
        senses: [{ partOfSpeech: 'Danh từ', meaningVi: 'ngân hàng', examples: [] }],
        sources: [{ name: 'Tra Câu', url: 'https://tracau.vn', license: 'CC BY-SA' }],
      },
    }),
    lookupEnFn: async () => ({
      ok: true,
      data: {
        word: 'bank',
        entries: [
          {
            partOfSpeech: 'noun',
            pronunciations: { uk: { ipa: null, audio: null }, us: { ipa: null, audio: null } },
            senses: [{ definition: 'A financial institution.', examples: [], synonyms: [], labels: [] }],
          },
        ],
        sources: [{ name: 'Free Dictionary API', url: 'https://dictionaryapi.dev', license: 'CC BY-SA 3.0' }],
      },
    }),
  });

  assert.equal(onlineVi.ok, true);
  assert.equal(onlineVi.sourceLayer, 'online_api');
  assert.equal(onlineVi.fromOfflineDictionary, false);
  assert.equal(fetchCallsAfterInstall, 0);
  assert.ok(onlineVi.viData?.senses.some((s) => s.meaningVi === 'ngân hàng' && !s.isSupplemental));
  assert.ok(onlineVi.viData?.senses.some((s) => s.meaningVi === 'bờ sông' && s.isSupplemental));
  assert.ok((onlineVi.enrichmentStats?.addedSensesCount ?? 0) >= 1);
  // Missing IPA enriched cleanly
  assert.equal(onlineVi.enData?.entries[0].pronunciations.uk.ipa, '/bæŋk/');

  // 7b. Online EN lookup also gets non-duplicate supplemental English definition
  const onlineEn = await lookupDictionaryWithOfflineFallback('bank', 'en', {
    isOnlineFn: () => true,
    offlineEngine: engine,
    lookupEnFn: async () => ({
      ok: true,
      data: {
        word: 'bank',
        entries: [
          {
            partOfSpeech: 'noun',
            pronunciations: { uk: { ipa: null, audio: null }, us: { ipa: null, audio: null } },
            senses: [{ definition: 'A financial institution.', examples: [], synonyms: [], labels: [] }],
          },
        ],
        sources: [{ name: 'Free Dictionary API', url: 'https://dictionaryapi.dev', license: 'CC BY-SA 3.0' }],
      },
    }),
  });
  assert.equal(onlineEn.ok, true);
  assert.equal(onlineEn.enData?.entries[0].senses.length, 2);
  assert.equal(onlineEn.enData?.entries[0].senses[0].isSupplemental, false);
  assert.equal(onlineEn.enData?.entries[0].senses[1].isSupplemental, true);
  assert.equal(fetchCallsAfterInstall, 0);

  // 8. Offline mode resolves full merged entry from installed local shard
  const offlineVi = await lookupDictionaryWithOfflineFallback('bank', 'vi', {
    isOnlineFn: () => false,
    offlineEngine: engine,
  });
  assert.equal(offlineVi.ok, true);
  assert.equal(offlineVi.sourceLayer, 'offline_dictionary');
  assert.equal(offlineVi.fromOfflineDictionary, true);
  assert.ok(offlineVi.viData?.senses.some((s) => s.meaningVi === 'ngân hàng'));
  assert.ok(offlineVi.viData?.senses.some((s) => s.meaningVi === 'bờ sông'));
});

test('9. Online provider failure still falls back to offline engine / personal cache without throwing', async () => {
  const storage = createInMemoryOfflineDictStorage();
  const engine = new OfflineDictionaryEngine({ storage, isOnlineFn: () => true });
  const cache = makeMemoryLookupCache();
  await cache.adapter.put({
    key: 'vi:resilience',
    word: 'resilience',
    lang: 'vi',
    cachedAt: Date.now(),
    data: {
      word: 'resilience',
      senses: [{ partOfSpeech: 'Danh từ', meaningVi: 'khả năng phục hồi', examples: [] }],
      sources: [],
    },
  });

  const res = await lookupDictionaryWithOfflineFallback('resilience', 'vi', {
    isOnlineFn: () => true,
    cache: cache.adapter,
    offlineEngine: engine,
    preferences: { autoDownloadWhenOnline: false, maxCacheBytes: null },
    lookupViFn: async () => ({ ok: false, reason: 'unavailable' }),
    lookupEnFn: async () => ({ ok: false, reason: 'unavailable' }),
  });

  assert.equal(res.ok, true);
  assert.equal(res.sourceLayer, 'personal_cache');
  assert.equal(res.viData?.senses[0].meaningVi, 'khả năng phục hồi');
});

test('10. broadLookupSafety still blocks unsafe broad matches during both online enrichment and offline lookup', async () => {
  const lemmas = ['private', 'pivot', 'prevents', 'poverty'];
  const entries = lemmas.map((lemma) =>
    makeCanonicalEntry({
      id: `le4d:entry:${lemma}`,
      headword: lemma,
      normalizedHeadword: lemma,
      senses: [
        {
          ...makeCanonicalEntry({ headword: lemma }).senses[0],
          id: `le4d:sense:${lemma}:1`,
          meaningVi: `nghĩa của ${lemma}`,
          definitionEn: `Definition for ${lemma}.`,
        },
      ],
    })
  );

  const broadMatches = lemmas.map((lemma, idx) =>
    makeInflection({
      id: `le4d:infl:broad-pvt-${idx}`,
      normalizedVariant: 'pvt',
      displayVariant: 'pvt',
      normalizedLemma: lemma,
      displayLemma: lemma,
      canonicalEntryId: `le4d:entry:${lemma}`,
      qualityTier: 'broad_lookup',
      variantType: 'archaic_or_dialectal',
      provenanceRule: 'abbreviation_fanout',
    })
  );

  const pack = await buildTestPack(
    [{ shardId: 'e-pa-pz', prefixStart: 'pa', prefixEnd: 'pz', records: entries }],
    [{ shardId: 'i-pa-pz', prefixStart: 'pa', prefixEnd: 'pz', records: broadMatches }]
  );

  const storage = createInMemoryOfflineDictStorage();
  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn: makePackFetch(pack.files),
    isOnlineFn: () => true,
  });
  assert.equal((await engine.ensureShardInstalled('e-pa-pz')).ok, true);
  assert.equal((await engine.ensureShardInstalled('i-pa-pz')).ok, true);

  // Online enrichment for "pvt" must NOT inject ambiguous broad_lookup fanout lemmas
  const onlineRes = await lookupDictionaryWithOfflineFallback('pvt', 'en', {
    isOnlineFn: () => true,
    offlineEngine: engine,
    lookupEnFn: async () => ({
      ok: true,
      data: {
        word: 'pvt',
        entries: [
          {
            partOfSpeech: 'noun',
            pronunciations: { uk: { ipa: null, audio: null }, us: { ipa: null, audio: null } },
            senses: [{ definition: 'Abbreviation for private.', examples: [], synonyms: [], labels: [] }],
          },
        ],
        sources: [],
      },
    }),
  });
  assert.equal(onlineRes.ok, true);
  assert.equal(onlineRes.enData?.entries[0].senses.length, 1);
  assert.equal(onlineRes.enData?.entries[0].senses[0].definition, 'Abbreviation for private.');

  // Offline lookup for "pvt" must block broad_lookup fanout fallback too
  const offlineRes = await lookupDictionaryWithOfflineFallback('pvt', 'vi', {
    isOnlineFn: () => false,
    offlineEngine: engine,
  });
  assert.equal(offlineRes.ok, false);
  assert.equal(offlineRes.lookupStatus, 'not_found');
  assert.equal(offlineRes.blockedBroadLookupCount, 4);
});

test('11. Online pack enrichment does not pollute TraTuDB personal cache', async () => {
  const pack = await buildTestPack(
    [
      {
        shardId: 'e-ba-bz',
        prefixStart: 'ba',
        prefixEnd: 'bz',
        records: [
          makeCanonicalEntry({
            headword: 'bank',
            senses: [
              {
                ...makeCanonicalEntry({ headword: 'bank' }).senses[0],
                meaningVi: 'bờ sông',
                definitionEn: 'Edge of a river.',
              },
            ],
          }),
        ],
      },
    ],
    []
  );

  const storage = createInMemoryOfflineDictStorage();
  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn: makePackFetch(pack.files),
    isOnlineFn: () => true,
  });
  assert.equal((await engine.ensureShardInstalled('e-ba-bz')).ok, true);

  const cache = makeMemoryLookupCache();
  const res = await lookupDictionaryWithOfflineFallback('bank', 'vi', {
    isOnlineFn: () => true,
    cache: cache.adapter,
    offlineEngine: engine,
    lookupViFn: async () => ({
      ok: true,
      data: {
        word: 'bank',
        senses: [{ partOfSpeech: 'Danh từ', meaningVi: 'ngân hàng', examples: [] }],
        sources: [{ name: 'Tra Câu', url: 'https://tracau.vn', license: 'CC' }],
      },
    }),
    lookupEnFn: async () => ({ ok: false, reason: 'not_found' }),
  });

  // Live response is enriched with "bờ sông", while TraTuDB cache keeps ONLY clean online "ngân hàng"
  assert.equal(res.viData?.senses.length, 2);
  const cachedVi = cache.store.get('vi:bank')?.data as ViLookupResponse;
  assert.ok(cachedVi);
  assert.equal(cachedVi.senses.length, 1);
  assert.equal(cachedVi.senses[0].meaningVi, 'ngân hàng');
  assert.equal(traTuDb.name, 'TraTuDB');
  assert.equal(traTuDb.tables.some((t) => t.name === 'entries'), false);
});

test('12. App initialization makes 0 dictionary pack fetch requests and public packs exclude unverified/private-use sources', () => {
  const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
  const codecSrc = fs.readFileSync(path.resolve('src/services/offlineDictionary/codec.ts'), 'utf8');
  const packsManifest = JSON.parse(
    fs.readFileSync(path.resolve('public/dict-pack/packs-manifest.json'), 'utf8')
  ) as {
    datasetVersion?: string;
    privatePersonalUsePromotion?: unknown;
    attribution?: {
      excludedSources?: string[];
      sources?: Array<{ repo: string }>;
    };
  };

  // App boot never triggers eager pack download
  assert.equal(appSrc.includes('installOfflinePack'), false);
  assert.equal(appSrc.includes('ensureShardInstalled'), false);
  // codec enforces hold boundary on skypediacode-en-vi & leipzig-glossing-rules, and public manifest excludes both
  assert.equal(codecSrc.includes('skypediacode'), true);
  assert.equal(codecSrc.includes('leipzig-glossing-rules'), true);
  assert.equal(codecSrc.includes('hasValidOwnerPrivateUseOverride'), true);
  assert.equal(packsManifest.datasetVersion, '6D6.1.0-public-domain-integrated');
  assert.equal(packsManifest.privatePersonalUsePromotion, undefined);
  assert.ok(packsManifest.attribution?.excludedSources?.includes('skypediacode-en-vi'));
  assert.ok(packsManifest.attribution?.excludedSources?.includes('leipzig-glossing-rules'));
  assert.equal(
    packsManifest.attribution?.sources?.some(
      (s) => s.repo === 'skypediacode-en-vi' || s.repo === 'leipzig-glossing-rules'
    ),
    false
  );
});
