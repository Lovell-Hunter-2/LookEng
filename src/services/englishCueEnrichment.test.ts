import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { EN_IDIOMS, STATIC_PROVERBS } from '../data/expressions';
import { PHRASES_LIBRARY } from '../data/phrases';
import {
  formatRegisterLabelVi,
  formatSeparabilityLabelVi,
  getEnglishCueCollocationsForHeadword,
  getEnglishCueConfusedWordsForTerm,
  getEnglishCueIdioms,
  getEnglishCueLexicalEnrichment,
  getEnglishCuePhrasalVerbs,
  getEnglishCueTopicPhrases,
  getEnglishCueVerbForms,
} from './englishcue/enrichment';
import {
  OfflineDictionaryEngine,
  createInMemoryOfflineDictStorage,
  lookupDictionaryWithOfflineFallback,
  parsePacksManifestJson,
} from './offlineDictionary';
import { detectInputType, lookupSmartTerm } from './smartDictionary';
import { getSuggestions } from './wordIndex';

const ROOT_DIR = process.cwd();
const ENGLISHCUE_DIR = path.join(ROOT_DIR, 'data-sources', 'englishcue');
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

test('1. All 6 raw EnglishCue datasets match manifest SHA-256 and pass zero-defect quality audit', () => {
  const manifestPath = path.join(ENGLISHCUE_DIR, 'manifest.json');
  const auditPath = path.join(ENGLISHCUE_DIR, 'audit', 'englishcue_quality_audit.json');
  assert.equal(fs.existsSync(manifestPath), true);
  assert.equal(fs.existsSync(auditPath), true);

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
    license: string;
    totalDatasets: number;
    totalRows: number;
    datasets: Array<{
      relativePath: string;
      actualRows: number;
      bytes: number;
      sha256: string;
    }>;
  };
  assert.equal(manifest.license, 'CC BY 4.0');
  assert.equal(manifest.totalDatasets, 6);
  assert.equal(manifest.totalRows, 4656);

  for (const ds of manifest.datasets) {
    const filePath = path.join(ENGLISHCUE_DIR, ds.relativePath);
    assert.equal(fs.existsSync(filePath), true, `Missing raw snapshot ${ds.relativePath}`);
    const bytes = fs.readFileSync(filePath);
    assert.equal(bytes.byteLength, ds.bytes);
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), ds.sha256);
    const parsed = JSON.parse(bytes.toString('utf8')) as { data: unknown[] };
    assert.equal(parsed.data.length, ds.actualRows);
  }

  const audit = JSON.parse(fs.readFileSync(auditPath, 'utf8')) as {
    datasets: Record<
      string,
      {
        missingMeanings: number;
        missingExamples: number;
        invalidCefrLevels: number;
        malformedExpressions: number;
      }
    >;
    inflectionSafety: { overwritesOfExistingInflections: number };
  };
  for (const [name, stats] of Object.entries(audit.datasets)) {
    assert.equal(stats.missingMeanings, 0, `${name} should have 0 missingMeanings`);
    assert.equal(stats.missingExamples ?? 0, 0, `${name} should have 0 missingExamples`);
    assert.equal(stats.invalidCefrLevels, 0, `${name} should have 0 invalidCefrLevels`);
    assert.equal(stats.malformedExpressions ?? 0, 0, `${name} should have 0 malformedExpressions`);
  }
  assert.equal(audit.inflectionSafety.overwritesOfExistingInflections, 0);
});

test('2. Curated library counts remain intact and EnglishCue runtime packs load cleanly', () => {
  assert.equal(PHRASES_LIBRARY.length, 300);
  assert.equal(EN_IDIOMS.length, 50);
  assert.equal(STATIC_PROVERBS.length, 30);

  assert.ok(getEnglishCuePhrasalVerbs().length > 200);
  assert.ok(getEnglishCueIdioms().length > 200);
  assert.ok(getEnglishCueTopicPhrases().length > 350);
});

test('3. Multi-sense phrasal verbs preserve distinct meanings, separability, and base verb link', async () => {
  const putOffDetect = detectInputType('put off');
  assert.equal(putOffDetect.inputType, 'phrasalVerb');
  assert.ok(putOffDetect.matchedExpression);
  assert.equal(putOffDetect.matchedExpression?.baseVerb, 'put');
  assert.ok((putOffDetect.matchedExpression?.senses?.length ?? 0) >= 2);

  const takeOffEnrich = getEnglishCueLexicalEnrichment('take off');
  assert.ok(takeOffEnrich);
  assert.equal(takeOffEnrich?.baseVerb, 'take');
  assert.ok(takeOffEnrich?.separabilityTypes?.includes('separable'));
  assert.ok(takeOffEnrich?.separabilityTypes?.includes('intransitive'));
  assert.equal(formatSeparabilityLabelVi('separable'), 'Tách được (separable)');
  assert.equal(formatSeparabilityLabelVi('intransitive'), 'Nội động từ (intransitive)');

  const lookupRes = await lookupSmartTerm('put off', 'vi', {
    lookupEnFn: async () => ({ ok: false, reason: 'offline' }),
    lookupViFn: async () => ({ ok: false, reason: 'offline' }),
    isOnlineFn: () => false,
  });
  assert.equal(lookupRes.ok, true);
  assert.ok((lookupRes.viData?.senses.length ?? 0) >= 2);
  assert.ok(lookupRes.viData?.sources.some((s) => s.url.includes('englishcue.app')));
  assert.equal(lookupRes.lexicalEnrichment?.baseVerb, 'put');
});

test('4. Idioms retain register, topic, similar links, and topic multi-word isolation', async () => {
  const couch = detectInputType('a couch potato');
  assert.equal(couch.inputType, 'idiom');
  assert.equal(couch.matchedExpression?.register, 'informal');
  assert.equal(formatRegisterLabelVi('informal'), 'Thân mật / Khẩu ngữ');
  assert.equal(formatRegisterLabelVi('very informal'), 'Rất thân mật');

  const enrichment = getEnglishCueLexicalEnrichment('a blessing in disguise');
  assert.ok(enrichment);
  assert.ok(enrichment?.registerLabels?.length);

  const topicPhrase = detectInputType('on the verge of extinction');
  assert.ok(topicPhrase.matchedExpression);
  assert.equal(topicPhrase.inputType, 'expression');

  const suggestions = getSuggestions('a couch', 6, { includePhrases: true });
  assert.ok(suggestions.includes('a couch potato'));
});

test('5. Headword collocations, confused word pairs/tips, and verb forms enrich word lookups', async () => {
  const makeCols = getEnglishCueCollocationsForHeadword('make');
  assert.ok(makeCols);
  assert.ok(makeCols!.groups.length >= 2);
  assert.ok(makeCols!.groups.some((g) => g.items.some((i) => i.collocation === 'make a decision')));

  const payAttn = detectInputType('pay attention');
  assert.equal(payAttn.inputType, 'collocation');
  assert.equal(payAttn.matchedExpression?.baseVerb, 'attention');

  const acceptConfused = getEnglishCueConfusedWordsForTerm('accept');
  assert.ok(acceptConfused.length >= 1);
  assert.ok(acceptConfused[0].words.some((w) => w.normalizedWord === 'except'));
  assert.ok(acceptConfused[0].tip.length > 10);

  const affectConfused = getEnglishCueConfusedWordsForTerm('affect');
  assert.ok(affectConfused.length >= 1);
  assert.ok(affectConfused[0].words.some((w) => w.normalizedWord === 'effect'));

  const writeForms = getEnglishCueVerbForms('write');
  assert.ok(writeForms);
  assert.equal(writeForms?.pastSimple, 'wrote');
  assert.equal(writeForms?.pastParticiple, 'written');
  assert.equal(writeForms?.irregular, true);

  // Inflected lookup maps back to lemma verb forms & enrichment
  const wroteEnrich = getEnglishCueLexicalEnrichment('wrote');
  assert.equal(wroteEnrich?.verbForms?.verb, 'write');
});

test('6. Public offline dictionary pack includes EnglishCue CC BY 4.0 and excludes held sources', async () => {
  const manifestPath = path.join(DICT_PACK_DIR, 'packs-manifest.json');
  const rawManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const manifest = parsePacksManifestJson(rawManifest);

  assert.equal(manifest.datasetVersion, '6D6.1.0-public-domain-integrated');
  assert.ok(
    manifest.attribution.sources.some(
      (s) => s.repo === 'englishcue' && s.url === 'https://englishcue.app/datasets'
    ),
    'packs-manifest.json must include EnglishCue CC BY 4.0 attribution'
  );
  assert.equal(manifest.privatePersonalUsePromotion, undefined);
  assert.ok(manifest.attribution.excludedSources.includes('skypediacode-en-vi'));
  assert.ok(manifest.attribution.excludedSources.includes('leipzig-glossing-rules'));

  const storage = createInMemoryOfflineDictStorage();
  let online = true;
  const engine = new OfflineDictionaryEngine({
    storage,
    fetchFn: createDiskFetch(DICT_PACK_DIR),
    isOnlineFn: () => online,
  });

  const pvInstall = await engine.installOfflinePack('phrasal-verbs-open');
  assert.equal(pvInstall.ok, true);
  const exprInstall = await engine.installOfflinePack('expressions-koreader');
  assert.equal(exprInstall.ok, true);

  online = false;

  // Offline lookup via promoted phrasal-verbs-open pack preserves EnglishCue senses
  const putOffRes = await lookupDictionaryWithOfflineFallback('put off', 'vi', {
    isOnlineFn: () => false,
    offlineEngine: engine,
    lookupEnFn: async () => ({ ok: false, reason: 'offline' }),
    lookupViFn: async () => ({ ok: false, reason: 'offline' }),
  });
  assert.equal(putOffRes.ok, true);
  assert.ok(putOffRes.lexicalEnrichment?.separabilityTypes?.includes('separable'));
});
