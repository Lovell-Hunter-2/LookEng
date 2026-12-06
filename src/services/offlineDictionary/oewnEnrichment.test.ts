import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  OfflineDictionaryEngine,
  convertOfflineEntriesToLookupData,
  createInMemoryOfflineDictStorage,
  enrichOnlineLookupWithLazyOfflineShard,
  lookupDictionaryWithOfflineFallback,
  mergeEnLookupWithLocalData,
  mergeViLookupWithLocalData,
  parseManifestJson,
  parsePacksManifestJson,
} from './index';
import {
  aggregateSemanticRelations,
  groupEnEntriesByPos,
  groupViSensesByPos,
} from '../dictionaryPresentation';
import { enhanceVietnameseLookupWithEnglishDefinitions } from '../smartDictionary';
import { db as traTuDb } from '../db';
import type { EnLookupResponse, ViLookupResponse } from '../../types';

const ROOT_DIR = process.cwd();
const OEWN_DIR = path.join(ROOT_DIR, 'data-sources', 'open-english-wordnet');
const PROMO_6B_DIR = path.join(ROOT_DIR, 'data-sources', 'offline-dictionary-personal-6b');
const DICT_PACK_DIR = path.join(ROOT_DIR, 'public', 'dict-pack');

const RAW_SYNSET_ID_RE = /(?:oewn-)?\d{6,}-[nvars]\b/i;

function createDiskFetch(baseDir: string): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const rawUrl = typeof input === 'string' ? input : input.toString();
    const rel = rawUrl.replace(/^\/dict-pack\/?/, '');
    const diskPath = path.join(baseDir, rel);
    if (!fs.existsSync(diskPath)) {
      return new Response('Not found', { status: 404 });
    }
    const bytes = fs.readFileSync(diskPath);
    return new Response(bytes, { status: 200 });
  }) as typeof fetch;
}

test('1. OEWN 2025+ archive, attribution, 14-metric audit, and 6B promotion artifacts verify cleanly', () => {
  const manifestPath = path.join(OEWN_DIR, 'manifest.json');
  const attributionPath = path.join(OEWN_DIR, 'ATTRIBUTION.md');
  const auditPath = path.join(OEWN_DIR, 'audit', 'oewn_quality_audit.json');
  const promoReportPath = path.join(PROMO_6B_DIR, 'promotion-report.json');

  assert.equal(fs.existsSync(manifestPath), true);
  assert.equal(fs.existsSync(attributionPath), true);
  assert.equal(fs.existsSync(auditPath), true);
  assert.equal(fs.existsSync(promoReportPath), true);

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
    edition: string;
    license: string;
    resolvedDownloadUrl: string;
    rawArchive: { relativePath: string; bytes: number; sha256: string; extractedJsonFiles: number };
  };
  assert.equal(manifest.edition, '2025+ (JSON)');
  assert.equal(manifest.license, 'CC BY 4.0');
  assert.match(manifest.resolvedDownloadUrl, /2025-plus/);

  const rawDir = path.join(OEWN_DIR, 'raw');
  const rawZipPath = path.join(OEWN_DIR, manifest.rawArchive.relativePath);
  if (fs.existsSync(rawDir)) {
    assert.equal(fs.existsSync(rawZipPath), true);
    const zipBytes = fs.readFileSync(rawZipPath);
    assert.equal(zipBytes.byteLength, manifest.rawArchive.bytes);
    assert.equal(
      crypto.createHash('sha256').update(zipBytes).digest('hex'),
      manifest.rawArchive.sha256
    );
    // Confirm standard non-plus 2025 archive was NOT downloaded
    const rawFiles = fs.readdirSync(rawDir);
    assert.deepEqual(rawFiles, ['english-wordnet-2025-plus-json.zip']);
  } else {
    assert.equal(fs.existsSync(path.join(OEWN_DIR, 'extracted')), true);
  }

  const attributionMd = fs.readFileSync(attributionPath, 'utf8');
  assert.match(attributionMd, /CC BY 4\.0/i);
  assert.match(attributionMd, /Princeton WordNet/i);

  const audit = JSON.parse(fs.readFileSync(auditPath, 'utf8')) as {
    metrics14: Record<string, unknown>;
  };
  assert.equal(Object.keys(audit.metrics14).length, 14);
  assert.equal(audit.metrics14['5_rejectedOrMalformedCount'], 0);
  assert.equal(audit.metrics14['7_netNewHeadwordsAdded'], 5140);

  const promoReport = JSON.parse(fs.readFileSync(promoReportPath, 'utf8')) as {
    datasetVersion: string;
    oewnPromotion: {
      stagedCanonicalRecordsProcessed: number;
      existing6aEntriesEnriched: number;
      newEntriesCreated: number;
      addedNewSenses: number;
      existingSensesEnriched: number;
    };
    promotedTotals: {
      entriesTotal: number;
      sensesTotal: number;
      inflectionsTotal: number;
    };
  };
  assert.equal(promoReport.datasetVersion, '6B.1.0-personal-oewn');
  assert.equal(promoReport.oewnPromotion.stagedCanonicalRecordsProcessed, 162171);
  assert.equal(
    promoReport.oewnPromotion.addedNewSenses + promoReport.oewnPromotion.existingSensesEnriched,
    212659
  );
  assert.equal(promoReport.promotedTotals.entriesTotal, 259102);
  assert.equal(promoReport.promotedTotals.sensesTotal, 497687);
  assert.equal(promoReport.promotedTotals.inflectionsTotal, 212546);
});

test('2. Promoted public/dict-pack manifests declare 6D6.1.0-public-domain-integrated, OEWN CC BY 4.0, and TraTuDB isolation', () => {
  const shardManifest = parseManifestJson(
    JSON.parse(fs.readFileSync(path.join(DICT_PACK_DIR, 'shard-manifest.json'), 'utf8'))
  );
  const packsManifest = parsePacksManifestJson(
    JSON.parse(fs.readFileSync(path.join(DICT_PACK_DIR, 'packs-manifest.json'), 'utf8'))
  );

  assert.equal(shardManifest.datasetVersion, '6D6.1.0-public-domain-integrated');
  assert.equal(packsManifest.datasetVersion, '6D6.1.0-public-domain-integrated');
  assert.equal(packsManifest.packVersion, '6D6.1.0');
  assert.ok(
    packsManifest.attribution.sources.some(
      (s) =>
        s.repo === 'open-english-wordnet' &&
        s.license === 'CC BY 4.0' &&
        s.url === 'https://en-word.net'
    )
  );
  assert.match(packsManifest.attribution.attributionNotice, /Princeton WordNet/i);
  assert.equal(traTuDb.name, 'TraTuDB');
  assert.equal(traTuDb.tables.some((t) => t.name === 'packs'), false);
});

test('3. Lowercase query prioritizes common noun ahead of proper_noun while explicit uppercase prioritizes exact case', async () => {
  const storage = createInMemoryOfflineDictStorage();
  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn: createDiskFetch(DICT_PACK_DIR),
    isOnlineFn: () => true,
  });

  const lowerBush = await engine.lookupHeadword('bush');
  assert.equal(lowerBush.ok, true);
  if (lowerBush.ok) {
    assert.equal(lowerBush.entries[0]?.headword, 'bush');
    assert.notEqual(lowerBush.entries[0]?.partOfSpeech, 'proper_noun');
    assert.ok(lowerBush.entries.some((e) => e.partOfSpeech === 'proper_noun'));
  }

  const upperBush = await engine.lookupHeadword('Bush');
  assert.equal(upperBush.ok, true);
  if (upperBush.ok) {
    assert.equal(upperBush.entries[0]?.headword, 'Bush');
    assert.equal(upperBush.entries[0]?.partOfSpeech, 'proper_noun');
  }
});

test('4. Real 6B offline shards provide WordNet definitions, semanticRelations, zero raw synset IDs, and zero fabricated VI meanings', async () => {
  const storage = createInMemoryOfflineDictStorage();
  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn: createDiskFetch(DICT_PACK_DIR),
    isOnlineFn: () => true,
  });

  const sharpRes = await engine.lookupHeadword('sharp');
  assert.equal(sharpRes.ok, true);
  if (!sharpRes.ok) return;

  const converted = convertOfflineEntriesToLookupData('sharp', sharpRes.entries);
  assert.ok(
    converted.enData.sources.some((s) => s.name === 'Open English WordNet'),
    'sharp should include Open English WordNet attribution'
  );

  const aggregated = aggregateSemanticRelations(converted.enData, converted.viData, 'sharp');
  assert.ok(aggregated, 'sharp should expose aggregated semantic relations');
  assert.ok(aggregated!.totalCount > 0);
  assert.ok(aggregated!.antonyms.length > 0, 'sharp should include WordNet antonyms (e.g. dull/flat)');

  // Check zero self-word and zero raw synset ID leakage across all presentation helpers
  const allRelTokens = [
    ...aggregated!.synonyms,
    ...aggregated!.antonyms,
    ...aggregated!.hypernyms,
    ...aggregated!.hyponyms,
    ...aggregated!.meronyms,
    ...aggregated!.holonyms,
    ...aggregated!.related,
  ];
  assert.equal(
    allRelTokens.some((t) => t.toLowerCase() === 'sharp'),
    false,
    'Exclude self-word from semantic relations'
  );
  for (const tok of allRelTokens) {
    assert.equal(RAW_SYNSET_ID_RE.test(tok), false, `Raw synset ID leaked: ${tok}`);
  }

  const groupedVi = groupViSensesByPos(converted.viData.senses);
  const groupedEn = groupEnEntriesByPos(converted.enData.entries);
  assert.ok(groupedVi.totalCount > 0);
  assert.ok(groupedEn.totalCount > 0);

  // Confirm any pending OEWN English-only senses keep meaningVi === "" & isPendingTranslation === true
  for (const g of groupedVi.groups) {
    for (const s of g.senses) {
      if (s.isPendingTranslation) {
        assert.equal(s.meaningVi, '');
        assert.ok(s.definitionEn && s.definitionEn.length > 0);
      }
      assert.equal(RAW_SYNSET_ID_RE.test(s.meaningVi), false);
      assert.equal(RAW_SYNSET_ID_RE.test(s.definitionEn || ''), false);
    }
  }
});

test('5. groupViSensesByPos enforces 3-tier sort: primary VI -> supplemental VI -> English-only pending', () => {
  const grouped = groupViSensesByPos([
    {
      partOfSpeech: 'Danh từ',
      meaningVi: '',
      definitionEn: 'a sharp cutting edge',
      isPendingTranslation: true,
      isSupplemental: true,
      examples: [],
      semanticRelations: { synonyms: ['keen'], antonyms: ['dull'] },
    },
    {
      partOfSpeech: 'Danh từ',
      meaningVi: 'nốt thăng (âm nhạc)',
      definitionEn: 'a musical notation indicating half a step higher',
      isSupplemental: true,
      examples: [],
    },
    {
      partOfSpeech: 'Danh từ',
      meaningVi: 'sự sắc bén',
      examples: [],
    },
  ]);

  assert.equal(grouped.groups.length, 1);
  const senses = grouped.groups[0].senses;
  assert.equal(senses.length, 3);
  assert.equal(senses[0].meaningVi, 'sự sắc bén');
  assert.equal(senses[1].meaningVi, 'nốt thăng (âm nhạc)');
  assert.equal(senses[2].meaningVi, '');
  assert.equal(senses[2].isPendingTranslation, true);
  assert.deepEqual(senses[2].synonyms, ['keen']);
  assert.deepEqual(senses[2].antonyms, ['dull']);
});

test('6. Online + lazy offline shard enrichment merges semanticRelations and respects no-network local probe', async () => {
  const storage = createInMemoryOfflineDictStorage();
  const fetchCalls: string[] = [];
  const diskFetch = createDiskFetch(DICT_PACK_DIR);
  const trackedFetch = (async (input: RequestInfo | URL) => {
    fetchCalls.push(String(input));
    return diskFetch(input);
  }) as typeof fetch;

  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn: trackedFetch,
    isOnlineFn: () => true,
  });

  const onlineEn: EnLookupResponse = {
    word: 'acorn',
    entries: [
      {
        partOfSpeech: 'noun',
        pronunciations: { uk: { ipa: '/ˈeɪ.kɔːn/', audio: null }, us: { ipa: '/ˈeɪ.kɔrn/', audio: null } },
        senses: [
          {
            definition: 'fruit of the oak tree',
            examples: [],
            synonyms: [],
            labels: [],
          },
        ],
      },
    ],
    sources: [{ name: 'Free Dictionary API', url: 'https://dictionaryapi.dev', license: 'CC BY-SA 3.0' }],
  };

  const onlineVi: ViLookupResponse = {
    word: 'acorn',
    senses: [
      {
        partOfSpeech: 'Danh từ',
        meaningVi: 'hạt sồi',
        examples: [],
      },
    ],
    sources: [{ name: 'Online VI', url: 'https://example.test', license: 'CC BY 4.0' }],
  };

  // First: lookupDictionaryWithOfflineFallback must NOT download shards during online API hit when shard isn't cached yet
  const initialRes = await lookupDictionaryWithOfflineFallback('acorn', 'vi', {
    offlineEngine: engine,
    isOnlineFn: () => true,
    lookupEnFn: async () => ({ ok: true, data: onlineEn }),
    lookupViFn: async () => ({ ok: true, data: onlineVi }),
    preferences: { autoDownloadWhenOnline: true, maxCacheBytes: 256 * 1024 * 1024 },
  });
  assert.equal(initialRes.ok, true);
  assert.equal(fetchCalls.length, 0, 'Online path must not block on shard fetch');

  // Second: non-blocking lazy enrichment fetches only the matching shard and merges WordNet relations
  const enriched = await enrichOnlineLookupWithLazyOfflineShard({
    term: 'acorn',
    mode: 'vi',
    currentEn: initialRes.enData,
    currentVi: initialRes.viData,
    offlineEngine: engine,
    preferences: { autoDownloadWhenOnline: true, maxCacheBytes: 256 * 1024 * 1024 },
  });
  assert.ok(enriched && enriched.matched);
  assert.ok(fetchCalls.some((u) => u.includes('e-ac.jsonl.gz')));

  const agg = aggregateSemanticRelations(enriched!.enData, enriched!.viData, 'acorn');
  assert.ok(agg && agg.hypernyms.length > 0, 'acorn should include WordNet hypernym relation');

  // Verify mergeEnLookupWithLocalData / mergeViLookupWithLocalData & enhanceVietnameseLookupWithEnglishDefinitions preserve relations
  const localConverted = convertOfflineEntriesToLookupData('sharp', [
    {
      id: 'test:sharp',
      recordType: 'lexical',
      headword: 'sharp',
      normalizedHeadword: 'sharp',
      displayForms: ['sharp'],
      headwordAliases: [],
      partOfSpeech: 'adjective',
      originalPartOfSpeech: ['adj'],
      senses: [
        {
          id: 's1',
          meaningVi: 'sắc bén',
          vietnameseMeanings: [],
          definitionEn: 'having a thin cutting edge',
          englishDefinitions: [],
          unalignedDefinitionsEn: [],
          examples: [],
          agreementCount: 1,
          trustTier: 1,
          confidenceProvenance: [],
          sourceRefs: [
            {
              sourceRepo: 'open-english-wordnet',
              sourceRecordId: 'oewn:sharp:a',
              license: 'CC BY 4.0',
              originalPartOfSpeech: 'a',
              legalHoldStatus: 'cc_by_sa_4_0_compatible',
              sourceMethod: 'other',
              llmConfidence: null,
              flags: [],
            },
          ],
          qualityFlags: [],
          isSelfEchoMeaning: false,
          isIsolatedOutlier: false,
          semanticRelations: {
            synonyms: ['keen'],
            antonyms: ['blunt'],
            related: ['sharpen'],
          },
        },
      ],
      pronunciations: [],
      sourceRefs: [],
      qualityFlags: [],
      legalHoldStatuses: ['cc_by_sa_4_0_compatible'],
      containsUnresolvedProvenance: false,
      freqTier: null,
      freq: null,
      license: 'CC BY 4.0',
    },
  ]);

  const mergedEn = mergeEnLookupWithLocalData(onlineEn, localConverted.enData, { mode: 'production' });
  const mergedVi = mergeViLookupWithLocalData(onlineVi, localConverted.viData, { mode: 'production' });
  assert.ok(mergedEn.data.semanticRelations?.antonyms?.includes('blunt'));
  assert.ok(mergedVi.data.semanticRelations?.synonyms?.includes('keen'));

  const hydratedVi = await enhanceVietnameseLookupWithEnglishDefinitions({
    word: 'sharp',
    viData: null,
    enData: localConverted.enData,
    isOnline: false,
  });
  assert.ok(hydratedVi);
  assert.ok(hydratedVi!.semanticRelations?.antonyms?.includes('blunt'));
  assert.ok(hydratedVi!.senses[0]?.antonyms?.includes('blunt'));
});
