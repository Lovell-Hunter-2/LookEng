import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  OfflineDictionaryEngine,
  convertOfflineEntriesToLookupData,
  createInMemoryOfflineDictStorage,
  lookupDictionaryWithOfflineFallback,
  mergeEnLookupWithLocalData,
  mergeViLookupWithLocalData,
  parseManifestJson,
  parsePacksManifestJson,
} from './index';
import {
  groupEnEntriesByPos,
  groupViSensesByPos,
} from '../dictionaryPresentation';
import { getSuggestions } from '../wordIndex';
import { db as traTuDb } from '../db';
import type { EnLookupResponse, ViLookupResponse } from '../../types';

const ROOT_DIR = process.cwd();
const SLANGLANE_DIR = path.join(ROOT_DIR, 'data-sources', 'slanglane');
const PROMO_6C_DIR = path.join(ROOT_DIR, 'data-sources', 'offline-dictionary-personal-6c');
const DICT_PACK_DIR = path.join(ROOT_DIR, 'public', 'dict-pack');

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

test('1. SlangLane raw snapshot, CC BY 4.0 attribution, audit report, and 6C promotion report verify cleanly', () => {
  const manifestPath = path.join(SLANGLANE_DIR, 'manifest.json');
  const attributionPath = path.join(SLANGLANE_DIR, 'ATTRIBUTION.md');
  const auditPath = path.join(SLANGLANE_DIR, 'audit', 'slanglane_quality_audit.json');
  const rejectedPath = path.join(SLANGLANE_DIR, 'normalized', 'slanglane_rejected.jsonl');
  const promoReportPath = path.join(PROMO_6C_DIR, 'promotion-report.json');

  assert.equal(fs.existsSync(manifestPath), true);
  assert.equal(fs.existsSync(attributionPath), true);
  assert.equal(fs.existsSync(auditPath), true);
  assert.equal(fs.existsSync(rejectedPath), true);
  assert.equal(fs.existsSync(promoReportPath), true);

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
    sourceId: string;
    releaseId: string;
    license: string;
    rawFiles: Record<string, { relativePath: string; bytes: number; sha256: string }>;
  };
  assert.equal(manifest.sourceId, 'slanglane');
  assert.equal(manifest.releaseId, 'daily-2026-12-04');
  assert.equal(manifest.license, 'CC BY 4.0');

  for (const meta of Object.values(manifest.rawFiles)) {
    const rawFile = path.join(SLANGLANE_DIR, meta.relativePath);
    assert.equal(fs.existsSync(rawFile), true);
    const bytes = fs.readFileSync(rawFile);
    assert.equal(bytes.byteLength, meta.bytes);
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), meta.sha256);
  }

  const attributionMd = fs.readFileSync(attributionPath, 'utf8');
  assert.match(attributionMd, /CC BY 4\.0/i);
  assert.match(attributionMd, /slanglane\.com\/data/i);

  const audit = JSON.parse(fs.readFileSync(auditPath, 'utf8')) as {
    counts: {
      rawRecords: number;
      validNormalizedRecords: number;
      rejectedRecords: number;
      exactDuplicatesSkippedSense: number;
      existingHeadwordNewSlangSense: number;
      newHeadwords: number;
    };
  };
  assert.equal(audit.counts.rawRecords, 1295);
  assert.equal(audit.counts.validNormalizedRecords, 1282);
  assert.equal(audit.counts.rejectedRecords, 13);
  assert.equal(audit.counts.exactDuplicatesSkippedSense, 2);
  assert.equal(audit.counts.existingHeadwordNewSlangSense, 231);
  assert.equal(audit.counts.newHeadwords, 1049);

  const promoReport = JSON.parse(fs.readFileSync(promoReportPath, 'utf8')) as {
    datasetVersion: string;
    packVersion: string;
    slanglanePromotion: {
      stagedCanonicalRecordsProcessed: number;
      existing6bEntriesEnriched: number;
      newEntriesCreated: number;
      addedNewSenses: number;
      skippedDuplicateSenses: number;
      addedAliasesAsInflections: number;
    };
    promotedTotals: {
      entriesTotal: number;
      sensesTotal: number;
      inflectionsTotal: number;
    };
  };
  assert.equal(promoReport.datasetVersion, '6C.1.0-personal-slanglane');
  assert.equal(promoReport.packVersion, '6C.1.0');
  assert.equal(promoReport.slanglanePromotion.stagedCanonicalRecordsProcessed, 1282);
  assert.equal(promoReport.slanglanePromotion.existing6bEntriesEnriched, 231);
  assert.equal(promoReport.slanglanePromotion.newEntriesCreated, 1049);
  assert.equal(promoReport.slanglanePromotion.addedNewSenses, 1280);
  assert.equal(promoReport.slanglanePromotion.skippedDuplicateSenses, 2);
  assert.equal(promoReport.slanglanePromotion.addedAliasesAsInflections, 115);
  assert.equal(promoReport.promotedTotals.entriesTotal, 260151);
  assert.equal(promoReport.promotedTotals.sensesTotal, 498967);
  assert.equal(promoReport.promotedTotals.inflectionsTotal, 212661);
});

test('2. Promoted public/dict-pack manifests declare 6D6.1.0-public-domain-integrated, SlangLane CC BY 4.0, and TraTuDB isolation', () => {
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
        s.repo === 'slanglane' &&
        s.license === 'CC BY 4.0' &&
        s.url === 'https://slanglane.com/data'
    )
  );
  assert.match(packsManifest.attribution.attributionNotice, /SlangLane Summary Dataset/i);
  assert.equal(traTuDb.name, 'TraTuDB');
  assert.equal(traTuDb.tables.some((t) => t.name === 'packs'), false);
});

test('3. Stage D safety rejections stay excluded from production shards and unsafe terms stay gated out of default learning lists', async () => {
  const rejectedLines = fs
    .readFileSync(path.join(SLANGLANE_DIR, 'normalized', 'slanglane_rejected.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as { slug: string; term: string; rejectionReason: string });
  assert.equal(rejectedLines.length, 13);

  const storage = createInMemoryOfflineDictStorage();
  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn: createDiskFetch(DICT_PACK_DIR),
    isOnlineFn: () => true,
  });

  for (const term of ['437737', '80085', '988twt', 'shtwt', 'suibait', 'pedobaiting', 'nazifur']) {
    const res = await engine.lookupHeadword(term);
    assert.equal(res.ok, false, `Excluded SlangLane term "${term}" must NOT resolve from production shards`);
  }

  // Sensitive / vulgar / mature SlangLane terms remain searchable safely with clear warnings,
  // and are flagged unsuitable for default learning lists and absent from curated word suggestions.
  const nsfwRes = await engine.lookupHeadword('NSFW');
  assert.equal(nsfwRes.ok, true);
  if (nsfwRes.ok) {
    const slSense = nsfwRes.entries.flatMap((e) => e.senses).find((s) =>
      s.sourceRefs.some((r) => r.sourceRepo === 'slanglane')
    );
    assert.ok(slSense);
    assert.equal(slSense.slangMeta?.safetyTier, 'mature');
    assert.equal(slSense.slangMeta?.suitableForDefaultLearningList, false);
    assert.ok(slSense.labels?.some((l) => /18\+|Người lớn/i.test(l)));
  }

  const aitaRes = await engine.lookupHeadword('AITA');
  assert.equal(aitaRes.ok, true);
  if (aitaRes.ok) {
    const slSense = aitaRes.entries[0]?.senses[0];
    assert.equal(slSense?.slangMeta?.safetyTier, 'vulgar');
    assert.equal(slSense?.slangMeta?.suitableForDefaultLearningList, false);
    assert.ok(slSense?.labels?.some((l) => /thô tục/i.test(l)));
  }

  // Mature / vulgar / offensive slang is not injected into curated autocomplete wordIndex
  assert.equal(getSuggestions('nazifur', 10).includes('nazifur'), false);
  assert.equal(getSuggestions('suibait', 10).includes('suibait'), false);
  assert.equal(getSuggestions('aita', 10).includes('aita'), false);
});

test('4. New SlangLane headwords (single-word & multi-word) resolve in EN-EN and EN-VI with labels and online translation fallback', async () => {
  const storage = createInMemoryOfflineDictStorage();
  let online = true;
  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn: createDiskFetch(DICT_PACK_DIR),
    isOnlineFn: () => online,
  });

  // Online EN-EN lookup when Free Dictionary API does not have net-new headword "delulu" -> offline engine lazy shard fallback
  const deluluEn = await lookupDictionaryWithOfflineFallback('delulu', 'en', {
    offlineEngine: engine,
    isOnlineFn: () => online,
    lookupEnFn: async () => ({ ok: false, reason: 'not_found' }),
    lookupViFn: async () => ({ ok: false, reason: 'not_found' }),
  });
  assert.equal(deluluEn.ok, true);
  assert.equal(deluluEn.sourceLayer, 'offline_dictionary');
  const groupedDeluluEn = groupEnEntriesByPos(deluluEn.enData?.entries);
  assert.ok(groupedDeluluEn.totalCount >= 1);
  assert.ok(
    groupedDeluluEn.groups[0]?.senses[0]?.labels.some((l) => /Tiếng lóng/i.test(l)),
    'EN-EN lookup must preserve SlangLane context labels'
  );
  assert.ok(
    deluluEn.enData?.sources.some((s) => s.name === 'SlangLane (CC BY 4.0)' && s.license === 'CC BY 4.0')
  );

  // Online EN-VI lookup hydrates pending SlangLane definition while preserving English definition & labels
  const deluluViOnline = await lookupDictionaryWithOfflineFallback('delulu', 'vi', {
    offlineEngine: engine,
    isOnlineFn: () => true,
    lookupEnFn: async () => ({ ok: false, reason: 'not_found' }),
    lookupViFn: async () => ({ ok: false, reason: 'not_found' }),
    translateTextsFn: async (text) => ({
      ok: true,
      data: {
        direction: 'en-vi',
        source: 'mymemory',
        paragraphs: text.split('\n').map((line) => ({
          source: line,
          target: /delusional/i.test(line)
            ? 'Phiên bản nói đùa của "ảo tưởng": lạc quan quá mức.'
            : line,
        })),
      },
    }),
  });
  assert.equal(deluluViOnline.ok, true);
  const groupedDeluluViOnline = groupViSensesByPos(deluluViOnline.viData?.senses);
  assert.equal(
    groupedDeluluViOnline.groups[0]?.senses[0]?.meaningVi,
    'Phiên bản nói đùa của "ảo tưởng": lạc quan quá mức.'
  );
  assert.ok(
    groupedDeluluViOnline.groups[0]?.senses[0]?.definitionEn?.length,
    'Original SlangLane English summary must remain visible'
  );
  assert.ok(
    groupedDeluluViOnline.groups[0]?.senses[0]?.labels.some((l) => /Tiếng lóng/i.test(l))
  );

  // Enriched existing headword "rizz" retains SlangLane sense and label cleanly
  const rizzEn = await lookupDictionaryWithOfflineFallback('rizz', 'en', {
    offlineEngine: engine,
    isOnlineFn: () => true,
    lookupEnFn: async () => ({ ok: false, reason: 'not_found' }),
    lookupViFn: async () => ({ ok: false, reason: 'not_found' }),
  });
  assert.equal(rizzEn.ok, true);
  const groupedRizzEn = groupEnEntriesByPos(rizzEn.enData?.entries);
  assert.ok(
    groupedRizzEn.groups.flatMap((g) => g.senses).some((s) => s.labels.some((l) => /Tiếng lóng/i.test(l)))
  );

  // Offline multi-word slang lookup after pack install ("awesome sauce" in expressions-koreader)
  const installExpr = await engine.installOfflinePack('expressions-koreader');
  assert.equal(installExpr.ok, true);
  online = false;

  const awesomeSauceOffline = await lookupDictionaryWithOfflineFallback('awesome sauce', 'vi', {
    offlineEngine: engine,
    isOnlineFn: () => false,
  });
  assert.equal(awesomeSauceOffline.ok, true);
  assert.equal(awesomeSauceOffline.fromOfflineDictionary, true);
  const groupedAwesome = groupViSensesByPos(awesomeSauceOffline.viData?.senses);
  assert.ok(groupedAwesome.totalCount >= 1);
  assert.ok(groupedAwesome.groups[0]?.senses[0]?.definitionEn?.length);
  assert.ok(groupedAwesome.groups[0]?.senses[0]?.labels.some((l) => /Tiếng lóng/i.test(l)));
});

test('5. Ordinary meanings stay first and distinct from appended slang senses on existing headwords', async () => {
  const storage = createInMemoryOfflineDictStorage();
  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn: createDiskFetch(DICT_PACK_DIR),
    isOnlineFn: () => true,
  });

  // Headword "aura": ordinary Clean Core + OEWN senses come first; SlangLane sense is appended as supplemental with label
  const auraHead = await engine.lookupHeadword('aura');
  assert.equal(auraHead.ok, true);
  if (auraHead.ok) {
    const converted = convertOfflineEntriesToLookupData('aura', auraHead.entries);
    const groupedVi = groupViSensesByPos(converted.viData.senses);
    const allViSenses = groupedVi.groups.flatMap((g) => g.senses);
    assert.ok(allViSenses.length >= 2);
    assert.notEqual(allViSenses[0]?.isSupplemental, true, 'Primary ordinary meaning must stay first');
    const slangSense = allViSenses.find((s) =>
      s.provenance?.some((p) => p.sourceRepo === 'slanglane')
    );
    assert.ok(slangSense, 'Appended SlangLane sense must exist on enriched headword "aura"');
    assert.equal(slangSense.isSupplemental, true);
    assert.ok(slangSense.labels.some((l) => /Tiếng lóng/i.test(l)));
    assert.match(slangSense.definitionEn || '', /coolness|confidence|presence/i);
  }

  // Merge check: online primary API lookup + local 6C shard preserves ordinary meaning first and merges labels cleanly
  const primaryMockVi: ViLookupResponse = {
    word: 'bet',
    senses: [
      {
        partOfSpeech: 'Danh từ',
        meaningVi: 'Sự đánh cược.',
        examples: [{ en: 'He won his bet.', vi: 'Anh ấy thắng cược.' }],
      },
    ],
    sources: [{ name: 'Tra Câu (tracau.vn)', url: 'https://tracau.vn', license: 'Public' }],
  };
  const primaryMockEn: EnLookupResponse = {
    word: 'bet',
    entries: [
      {
        partOfSpeech: 'noun',
        pronunciations: { uk: { ipa: '/bɛt/', audio: null }, us: { ipa: '/bɛt/', audio: null } },
        senses: [{ definition: 'An act of risking money on an outcome.', examples: [], synonyms: [], labels: [] }],
      },
    ],
    sources: [{ name: 'Free Dictionary API', url: 'https://dictionaryapi.dev', license: 'CC BY-SA 3.0' }],
  };

  const betHead = await engine.lookupHeadword('bet');
  assert.equal(betHead.ok, true);
  if (betHead.ok) {
    const localData = convertOfflineEntriesToLookupData('bet', betHead.entries);
    const mergedVi = mergeViLookupWithLocalData(primaryMockVi, localData.viData, { mode: 'production' });
    assert.equal(mergedVi.data.senses[0]?.meaningVi, 'Sự đánh cược.');
    assert.ok(
      mergedVi.data.senses.some(
        (s) =>
          s.provenance?.some((p) => p.sourceRepo === 'slanglane') &&
          s.labels?.some((l) => /Tiếng lóng/i.test(l))
      )
    );
    const mergedEn = mergeEnLookupWithLocalData(primaryMockEn, localData.enData, { mode: 'production' });
    assert.ok(
      mergedEn.data.entries.some((e) =>
        e.senses.some((s) => s.labels.some((l) => /Tiếng lóng/i.test(l)))
      )
    );
  }
});

test('6. SlangLane official cross-form aliases resolve cleanly to canonical headword offline', async () => {
  const storage = createInMemoryOfflineDictStorage();
  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn: createDiskFetch(DICT_PACK_DIR),
    isOnlineFn: () => true,
  });

  // Pre-install core-single-word so offline lookup works without network
  const coreInstall = await engine.installOfflinePack('core-single-word');
  assert.equal(coreInstall.ok, true);

  // "aura points" -> "aura"
  const auraPointsOffline = await lookupDictionaryWithOfflineFallback('aura points', 'vi', {
    offlineEngine: engine,
    isOnlineFn: () => false,
  });
  assert.equal(auraPointsOffline.ok, true);
  assert.equal(auraPointsOffline.fromOfflineDictionary, true);
  assert.equal(auraPointsOffline.matchedInflection?.lemma, 'aura');
  assert.ok(
    auraPointsOffline.viData?.senses.some((s) =>
      s.provenance?.some((p) => p.sourceRepo === 'slanglane')
    )
  );

  // "bants" -> "banter"
  const bantsOffline = await lookupDictionaryWithOfflineFallback('bants', 'en', {
    offlineEngine: engine,
    isOnlineFn: () => false,
  });
  assert.equal(bantsOffline.ok, true);
  assert.equal(bantsOffline.matchedInflection?.lemma, 'banter');
  assert.ok(
    bantsOffline.enData?.entries.some((e) =>
      e.senses.some((s) => s.labels.some((l) => /Tiếng lóng/i.test(l)))
    )
  );
});
