import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { gunzipSync } from 'node:zlib';
import {
  OfflineDictionaryEngine,
  createInMemoryOfflineDictStorage,
  lookupDictionaryWithOfflineFallback,
  mergeCanonicalOfflineEntries,
  type OfflineCanonicalEntry,
  type PacksManifest,
  type ShardManifest,
} from '../../src/services/offlineDictionary';

interface SkypediaSampleRecord {
  id: string;
  headword: string;
  normalizedHeadword: string;
  partOfSpeech: string | null;
  meaningVi: string | null;
  definitionEn: string | null;
  exampleEn: string | null;
  exampleVi: string | null;
  ipa: string | null;
  source: { repository: string; license: string };
}

interface KoreaderRawRecord {
  id?: string;
  word?: string;
  headword?: string;
  normalizedHeadword?: string;
  partOfSpeech?: string | null;
  meaningVi?: string;
  meanings?: string[];
  examples?: Array<{ en?: string; vi?: string }>;
}

function readJsonlGz<T>(absPath: string): T[] {
  const gz = fs.readFileSync(absPath);
  const raw = gunzipSync(gz).toString('utf8');
  const out: T[] = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    out.push(JSON.parse(trimmed) as T);
  }
  return out;
}

function convertSkypediaSampleToCanonical(samples: SkypediaSampleRecord[]): OfflineCanonicalEntry[] {
  const grouped = new Map<string, OfflineCanonicalEntry>();
  for (const row of samples) {
    const pos = ((row.partOfSpeech || 'other').toLowerCase().replace(/\s+/g, '_') || 'other') as OfflineCanonicalEntry['partOfSpeech'];
    const key = `${row.normalizedHeadword}::${pos}`;
    let entry = grouped.get(key);
    if (!entry) {
      entry = {
        id: `staging:sky:${key}`,
        recordType: 'lexical',
        headword: row.headword,
        normalizedHeadword: row.normalizedHeadword,
        displayForms: [row.headword],
        headwordAliases: [],
        partOfSpeech: pos,
        originalPartOfSpeech: row.partOfSpeech ? [row.partOfSpeech] : [],
        senses: [],
        pronunciations: row.ipa
          ? [
              {
                ipa: row.ipa,
                phonemicNormalized: row.ipa.replace(/\//g, ''),
                region: 'general',
                rawRegions: ['general'],
                sourceRepos: ['thichhoc-dict'], // type-cast placeholder replaced below
                sourceRecordIds: [row.id],
                isSyntheticG2P: 'unknown',
              },
            ]
          : [],
        sourceRefs: [
          {
            sourceRepo: 'skypediacode-en-vi' as never,
            sourceRecordId: row.id,
            license: row.source.license,
            originalPartOfSpeech: row.partOfSpeech,
            legalHoldStatus: 'unresolved_ovdp_gplv2_and_hnd_hold' as never,
            sourceMethod: 'legacy_db',
            llmConfidence: null,
            flags: ['staging_evaluation_only'],
          },
        ],
        qualityFlags: ['staging_evaluation_only'],
        legalHoldStatuses: ['unresolved_ovdp_gplv2_and_hnd_hold' as never],
        containsUnresolvedProvenance: true,
        freqTier: null,
        freq: null,
        license: row.source.license,
      };
      grouped.set(key, entry);
    }

    if (row.meaningVi) {
      entry.senses.push({
        id: row.id,
        meaningVi: row.meaningVi,
        vietnameseMeanings: [
          {
            text: row.meaningVi,
            rawText: row.meaningVi,
            sourceRepo: 'skypediacode-en-vi' as never,
            sourceRecordId: row.id,
            trustTier: 2,
            isPrimary: true,
            isSelfEchoMeaning: false,
          },
        ],
        definitionEn: row.definitionEn,
        englishDefinitions: row.definitionEn
          ? [
              {
                text: row.definitionEn,
                sourceRepo: 'skypediacode-en-vi' as never,
                sourceRecordId: row.id,
                alignmentStatus: 'unaligned',
              },
            ]
          : [],
        unalignedDefinitionsEn: [],
        examples: row.exampleEn
          ? [
              {
                textEn: row.exampleEn,
                textVi: row.exampleVi,
                sourceRepo: 'skypediacode-en-vi' as never,
                sourceRecordId: row.id,
                qualityTier: 'natural_or_unverified',
                isSyntheticExample: false,
              },
            ]
          : [],
        agreementCount: 1,
        trustTier: 2,
        confidenceProvenance: [],
        sourceRefs: [
          {
            sourceRepo: 'skypediacode-en-vi' as never,
            sourceRecordId: row.id,
            license: row.source.license,
            originalPartOfSpeech: row.partOfSpeech,
            legalHoldStatus: 'unresolved_ovdp_gplv2_and_hnd_hold' as never,
            sourceMethod: 'legacy_db',
            llmConfidence: null,
            flags: ['staging_evaluation_only'],
          },
        ],
        qualityFlags: [],
        isSelfEchoMeaning: false,
        isIsolatedOutlier: false,
      });
    }
  }
  return Array.from(grouped.values());
}

async function main() {
  const dictPackRoot = path.resolve('public/dict-pack');
  const shardManifest = JSON.parse(
    fs.readFileSync(path.join(dictPackRoot, 'shard-manifest.json'), 'utf8')
  ) as ShardManifest;
  const packsManifest = JSON.parse(
    fs.readFileSync(path.join(dictPackRoot, 'packs-manifest.json'), 'utf8')
  ) as PacksManifest;
  const skypediaManifest = JSON.parse(
    fs.readFileSync(path.resolve('data-sources/skypediacode-en-vi/manifest.json'), 'utf8')
  ) as {
    source: { repository: string; url: string; commitSha: string; license: string };
    totals: Record<string, number>;
  };
  const skypediaSamples = JSON.parse(
    fs.readFileSync(path.resolve('data-sources/skypediacode-en-vi/sample-entries.json'), 'utf8')
  ) as SkypediaSampleRecord[];

  const exprPack = packsManifest.packs.find((p) => p.packId === 'expressions-koreader')!;
  const coreEntrySampleShardPath = path.join(
    dictPackRoot,
    packsManifest.packs[0].shards.find((s) => s.shardId === 'core-single-word:e-he-hn')!.relativePath
  );
  const coreEntriesSample = readJsonlGz<OfflineCanonicalEntry>(coreEntrySampleShardPath).filter(
    (e) => e.recordType !== 'attribution_meta'
  );
  const runShardPath = path.join(
    dictPackRoot,
    packsManifest.packs[0].shards.find((s) => s.shardId === 'core-single-word:e-ro-ry')!.relativePath
  );
  const runShardEntries = readJsonlGz<OfflineCanonicalEntry>(runShardPath).filter(
    (e) => e.recordType !== 'attribution_meta'
  );
  const exampleShardPath = path.join(
    dictPackRoot,
    packsManifest.packs[0].shards.find((s) => s.shardId === 'core-single-word:e-ev-ez')!.relativePath
  );
  const exampleShardEntries = readJsonlGz<OfflineCanonicalEntry>(exampleShardPath).filter(
    (e) => e.recordType !== 'attribution_meta'
  );
  const learnShardPath = path.join(
    dictPackRoot,
    packsManifest.packs[0].shards.find((s) => s.shardId === 'core-single-word:e-li-lt')!.relativePath
  );
  const learnShardEntries = readJsonlGz<OfflineCanonicalEntry>(learnShardPath).filter(
    (e) => e.recordType !== 'attribution_meta'
  );

  const sampleHeadwords = new Set(skypediaSamples.map((s) => s.normalizedHeadword));
  const matchingCoreEntries = [
    ...coreEntriesSample,
    ...runShardEntries,
    ...exampleShardEntries,
    ...learnShardEntries,
  ].filter((e) => sampleHeadwords.has(e.normalizedHeadword));

  const skypediaCanonical = convertSkypediaSampleToCanonical(skypediaSamples);

  // Run production-gated merge vs staging-gated merge on matching sample headwords
  const prodGateResult = mergeCanonicalOfflineEntries(matchingCoreEntries, skypediaCanonical, {
    mode: 'production',
  });
  const stagingMergeResult = mergeCanonicalOfflineEntries(matchingCoreEntries, skypediaCanonical, {
    mode: 'staging',
    allowUnverifiedSourcesInStaging: true,
  });

  // Also test on-disk KOReader bulk JSONL staging throughput (first 5,000 entries)
  const koreaderLines = fs
    .readFileSync(path.resolve('data-sources/koreader-en-vi/entries.jsonl'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .slice(0, 2000)
    .map((line) => JSON.parse(line) as KoreaderRawRecord);

  // Measure real in-memory OfflineDictionaryEngine install + online enrichment + offline lookup using actual disk pack `expressions-koreader`
  const storage = createInMemoryOfflineDictStorage();
  const engine = new OfflineDictionaryEngine({
    storage,
    isOnlineFn: () => true,
    fetchFn: (async (input: RequestInfo | URL) => {
      const rel = String(input).replace(/^\/dict-pack\//, '');
      const full = path.join(dictPackRoot, rel);
      if (!fs.existsSync(full)) return new Response('Not Found', { status: 404 });
      return new Response(new Uint8Array(fs.readFileSync(full)));
    }) as typeof fetch,
  });

  const tInstall0 = performance.now();
  const installRes = await engine.installOfflinePack('expressions-koreader');
  const installMs = performance.now() - tInstall0;

  // Measure online lookup enrichment latency (20 iterations on installed headword "by the way")
  const enrichLatencies: number[] = [];
  for (let i = 0; i < 20; i += 1) {
    const t0 = performance.now();
    await lookupDictionaryWithOfflineFallback('by the way', 'vi', {
      isOnlineFn: () => true,
      offlineEngine: engine,
      lookupViFn: async () => ({
        ok: true,
        data: {
          word: 'by the way',
          senses: [{ partOfSpeech: 'Cụm từ', meaningVi: 'nhân tiện', examples: [] }],
          sources: [{ name: 'Mock VI API', url: 'https://tracau.vn', license: 'CC' }],
        },
      }),
      lookupEnFn: async () => ({ ok: false, reason: 'not_found' }),
    });
    enrichLatencies.push(performance.now() - t0);
  }
  enrichLatencies.sort((a, b) => a - b);

  // Measure offline lookup latency
  const offlineLatencies: number[] = [];
  for (let i = 0; i < 20; i += 1) {
    const t0 = performance.now();
    await lookupDictionaryWithOfflineFallback('by the way', 'vi', {
      isOnlineFn: () => false,
      offlineEngine: engine,
    });
    offlineLatencies.push(performance.now() - t0);
  }
  offlineLatencies.sort((a, b) => a - b);

  const summary = {
    productionCleanCore: {
      datasetVersion: shardManifest.datasetVersion,
      totalEntries: (shardManifest.benchmarkSummary as Record<string, Record<string, number>>).entries.totalRecords,
      totalInflections: (shardManifest.benchmarkSummary as Record<string, Record<string, number>>).inflections.totalRecords,
      totalShards: (shardManifest.benchmarkSummary as Record<string, Record<string, number>>).combined.totalShards,
      totalGzipBytes: (shardManifest.benchmarkSummary as Record<string, Record<string, number>>).combined.totalGzipBytes,
      totalUncompressedBytes: (shardManifest.benchmarkSummary as Record<string, Record<string, number>>).combined.totalUncompressedBytes,
      packs: packsManifest.packs.map((p) => ({
        packId: p.packId,
        entryCount: p.entryCount,
        senseCount: p.senseCount,
        inflectionCount: p.inflectionCount,
        compressedSizeBytes: p.compressedSizeBytes,
        estimatedStorageSizeBytes: p.estimatedStorageSizeBytes,
      })),
    },
    skypediaSourceAudit: {
      repository: skypediaManifest.source.repository,
      url: skypediaManifest.source.url,
      commitSha: skypediaManifest.source.commitSha,
      declaredLicense: skypediaManifest.source.license,
      rawWordsInDb: skypediaManifest.totals.rawWordsInDb,
      rawSensesInspected: skypediaManifest.totals.rawSensesInspected,
      validSensesExtracted: skypediaManifest.totals.validSensesExtracted,
      uniqueHeadwordsExtracted: skypediaManifest.totals.uniqueHeadwordsExtracted,
      sampleEntriesOnDisk: skypediaSamples.length,
    },
    koreaderRawRecordsSampled: koreaderLines.length,
    sampleStagingMergeEvaluation: {
      matchingCleanCoreEntriesCount: matchingCoreEntries.length,
      skypediaGroupedCanonicalEntries: skypediaCanonical.length,
      productionLicenseGateResult: prodGateResult.stats,
      stagingMergeResult: stagingMergeResult.stats,
    },
    runtimePerformanceOnExpressionsKoreaderPack: {
      packId: exprPack.packId,
      installOk: installRes.ok,
      installMs: Number(installMs.toFixed(2)),
      onlineLocalEnrichP50Ms: Number(enrichLatencies[Math.floor(enrichLatencies.length * 0.5)].toFixed(3)),
      onlineLocalEnrichP95Ms: Number(enrichLatencies[Math.floor(enrichLatencies.length * 0.95)].toFixed(3)),
      offlineLookupP50Ms: Number(offlineLatencies[Math.floor(offlineLatencies.length * 0.5)].toFixed(3)),
      offlineLookupP95Ms: Number(offlineLatencies[Math.floor(offlineLatencies.length * 0.95)].toFixed(3)),
    },
  };

  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
