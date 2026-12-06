import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  OfflineDictionaryEngine,
  convertOfflineEntriesToLookupData,
  createInMemoryOfflineDictStorage,
  isSourceEligibleForMode,
  lookupDictionaryWithOfflineFallback,
  mergeEnLookupWithLocalData,
  mergeViLookupWithLocalData,
  verifyDecompressAndParseShard,
  type OfflineCanonicalEntry,
  type OfflineCanonicalInflection,
  type ShardManifest,
} from './index';
import {
  groupEnEntriesByPos,
  groupViSensesByPos,
} from '../dictionaryPresentation';
import { db as traTuDb } from '../db';
import type { EnLookupResponse, ViLookupResponse } from '../../types';

const ROOT_DIR = process.cwd();
const DIR_6D5_PKG = path.join(
  ROOT_DIR,
  'data-sources',
  'offline-dictionary-personal-6d5',
  'packages'
);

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

test('1. Multi-source eligibility allows 6D.4 public-compatible repos and strictly blocks all CONDITIONAL/HOLD repos', () => {
  const allowedRepos = [
    'cftc-glossary',
    'cncf-glossary',
    'cncf-glossary-vi',
    'codata-casrai-rdm',
    'eurovoc-econ-biz-fin',
    'google-ml-glossary',
    'iupac-goldbook-skos',
    'kaikki-en-law',
    'kaikki-en-tech-it',
    'kaikki-vi-wiktionary',
    'kubernetes-glossary-vi',
    'lookeng-6d4-context-llm',
    'mdn-web-docs-glossary',
    'nist-csrc-glossary',
    'oewn-2025-domain-filtered',
    'schema-org-marketing',
    'sec-investor-glossary',
    'uscourts-glossary',
    'wikipedia-wikidata-en-vi',
  ];
  for (const repo of allowedRepos) {
    assert.equal(isSourceEligibleForMode(repo, 'production'), true, `Expected ${repo} eligible`);
  }

  const prohibitedRepos = [
    'microsoft',
    'microsoft-terminology',
    'microsoft-terminology-pilot-ref',
    'sil-glossary',
    'silva-rhetoricae',
    'news-manual',
    'wipo-pearl',
    'fasb-ifrs-taxonomy',
    'oecd-glossary',
  ];
  for (const repo of prohibitedRepos) {
    assert.equal(
      isSourceEligibleForMode(repo, 'production'),
      false,
      `Expected prohibited ${repo} blocked in production`
    );
    // Even private-use override for skypediacode-en-vi must NEVER unlock prohibited third-party holds
    assert.equal(
      isSourceEligibleForMode(repo, 'production', { allowPrivateUsePromotedSources: true }),
      false,
      `Expected prohibited ${repo} blocked even with private-use flag`
    );
  }

  assert.equal(isSourceEligibleForMode('skypediacode-en-vi', 'production'), false);
  assert.equal(isSourceEligibleForMode('leipzig-glossing-rules', 'production'), false);
  assert.equal(
    isSourceEligibleForMode('skypediacode-en-vi', 'production', {
      allowPrivateUsePromotedSources: true,
    }),
    true
  );
});

test('2. convertOfflineEntriesToLookupData preserves Core primary senses before domain senses & propagates domainMeta/translationStatus', () => {
  const coreEntry: OfflineCanonicalEntry = {
    id: 'le4a:entry:equity-test',
    recordType: 'lexical',
    headword: 'equity',
    normalizedHeadword: 'equity',
    displayForms: ['equity'],
    headwordAliases: [],
    partOfSpeech: 'noun',
    originalPartOfSpeech: ['noun'],
    senses: [
      {
        id: 'core_sense:1',
        meaningVi: 'sự bình đẳng, công bằng',
        vietnameseMeanings: [
          {
            text: 'sự bình đẳng, công bằng',
            rawText: 'sự bình đẳng, công bằng',
            sourceRepo: 'thichhoc-dict',
            sourceRecordId: 'th:1',
            trustTier: 1,
            isPrimary: true,
            isSelfEchoMeaning: false,
          },
        ],
        definitionEn: 'The quality of being fair and impartial.',
        englishDefinitions: [],
        unalignedDefinitionsEn: [],
        examples: [],
        agreementCount: 1,
        trustTier: 1,
        confidenceProvenance: [],
        sourceRefs: [
          {
            sourceRepo: 'thichhoc-dict',
            sourceRecordId: 'th:1',
            license: 'CC BY-SA 4.0',
            originalPartOfSpeech: 'noun',
            legalHoldStatus: 'cc_by_sa_4_0_compatible',
            sourceMethod: 'legacy_db',
            llmConfidence: null,
            flags: [],
          },
        ],
        qualityFlags: [],
        isSelfEchoMeaning: false,
        isIsolatedOutlier: false,
        isSupplemental: false,
      },
      {
        id: '6d3_sense:eq_fin',
        meaningVi: 'vốn chủ sở hữu',
        vietnameseMeanings: [
          {
            text: 'vốn chủ sở hữu',
            rawText: 'vốn chủ sở hữu',
            sourceRepo: 'lookeng-6d4-context-llm',
            sourceRecordId: '6d4:eq',
            trustTier: 2,
            isPrimary: true,
            isSelfEchoMeaning: false,
          },
        ],
        definitionEn: 'Ownership interest in a company after liabilities.',
        englishDefinitions: [],
        unalignedDefinitionsEn: [],
        examples: [
          {
            textEn: 'Shareholders hold common equity in the firm.',
            textVi: null,
            sourceRepo: 'kaikki-en-finance-banking',
            sourceRecordId: 'kfin:eq',
            qualityTier: 'natural_or_unverified',
            isSyntheticExample: false,
          },
        ],
        agreementCount: 1,
        trustTier: 2,
        confidenceProvenance: [],
        sourceRefs: [
          {
            sourceRepo: 'kaikki-en-finance-banking',
            sourceRecordId: 'kfin:eq',
            license: 'CC BY-SA 4.0',
            originalPartOfSpeech: 'noun',
            legalHoldStatus: 'cc_by_sa_4_0_compatible',
            sourceMethod: 'wiktionary',
            llmConfidence: null,
            flags: ['domain:finance_banking'],
          },
        ],
        qualityFlags: ['phase_6d3_multidomain'],
        isSelfEchoMeaning: false,
        isIsolatedOutlier: false,
        isSupplemental: true,
        labels: ['Chuyên ngành · Tài chính – Ngân hàng'],
        domainMeta: {
          domainId: 'finance_banking',
          domainLabelEn: 'Finance & Banking',
          domainLabelVi: 'Tài chính – Ngân hàng',
        },
        translationStatus: 'HUMAN_REVIEW_REQUIRED',
        translationProvenance: {
          status: 'HUMAN_REVIEW_REQUIRED',
          sourceType: 'llm_context_translation',
          reviewReasons: ['polysemy_domain_check'],
        },
      },
    ],
    pronunciations: [],
    sourceRefs: [
      {
        sourceRepo: 'thichhoc-dict',
        sourceRecordId: 'th:1',
        license: 'CC BY-SA 4.0',
        originalPartOfSpeech: 'noun',
        legalHoldStatus: 'cc_by_sa_4_0_compatible',
        sourceMethod: 'legacy_db',
        llmConfidence: null,
        flags: [],
      },
    ],
    qualityFlags: [],
    legalHoldStatuses: ['cc_by_sa_4_0_compatible'],
    containsUnresolvedProvenance: false,
    freqTier: null,
    freq: null,
    license: 'CC BY-SA 4.0',
  };

  // Also test entry ordering when a domain-only new POS entry precedes Core in shard order
  const newPosFirst: OfflineCanonicalEntry = {
    ...coreEntry,
    id: '6d3_entry:eq-abbr',
    partOfSpeech: 'abbreviation',
    senses: [
      {
        ...coreEntry.senses[1],
        id: '6d3_sense:eq_abbr',
        meaningVi: 'vốn cổ phần (viết tắt)',
        isSupplemental: true,
      },
    ],
  };

  const converted = convertOfflineEntriesToLookupData('equity', [newPosFirst, coreEntry]);
  assert.equal(converted.viData.senses[0].meaningVi, 'sự bình đẳng, công bằng');
  assert.equal(converted.viData.senses[0].isSupplemental, undefined);
  assert.equal(converted.viData.senses[1].translationStatus, 'HUMAN_REVIEW_REQUIRED');
  assert.equal(converted.viData.senses[1].domainMeta?.domainId, 'finance_banking');
  assert.deepEqual(converted.viData.senses[1].reviewReasons, ['polysemy_domain_check']);

  const groupedVi = groupViSensesByPos(converted.viData.senses);
  assert.equal(groupedVi.groups[0].senses[0].meaningVi, 'sự bình đẳng, công bằng');
  assert.equal(groupedVi.groups[0].senses[1].translationStatus, 'HUMAN_REVIEW_REQUIRED');
  const groupedEn = groupEnEntriesByPos(converted.enData.entries);
  assert.equal(groupedEn.groups[0].senses[0].definition, 'The quality of being fair and impartial.');
  assert.equal(groupedEn.groups[0].senses[1].domainMeta?.domainId, 'finance_banking');

  // Verify mergeViLookupWithLocalData & mergeEnLookupWithLocalData retain domainMeta + translationStatus
  const onlineVi: ViLookupResponse = { word: 'equity', senses: [], sources: [] };
  const mergedVi = mergeViLookupWithLocalData(onlineVi, converted.viData, { mode: 'production' });
  assert.equal(
    mergedVi.data.senses.some((s) => s.domainMeta?.domainId === 'finance_banking' && s.translationStatus === 'HUMAN_REVIEW_REQUIRED'),
    true
  );
  const onlineEn: EnLookupResponse = { word: 'equity', entries: [], sources: [] };
  const mergedEn = mergeEnLookupWithLocalData(onlineEn, converted.enData, { mode: 'production' });
  assert.equal(
    mergedEn.data.entries.some((e) => e.senses.some((s) => s.domainMeta?.domainId === 'finance_banking')),
    true
  );
});

test('3. Phase 6D.5 leipzig hold triggers codec guard while point mass keeps personal override and 6D.6 resolves equity & -ees cleanly', async () => {
  const manifest6d5Path = path.join(DIR_6D5_PKG, 'shard-manifest.json');
  assert.equal(fs.existsSync(manifest6d5Path), true);
  const manifest6d5 = JSON.parse(fs.readFileSync(manifest6d5Path, 'utf8')) as ShardManifest;

  // 6D.5 shard containing "equity" also holds unverified leipzig-glossing-rules ("PRF") -> codec rejects it in public mode
  const eqShard6d5 = manifest6d5.entryShards.find(
    (s) => s.minKey <= 'equity' && s.maxKey >= 'equity'
  );
  assert.ok(eqShard6d5, 'Expected 6D.5 shard covering "equity"');
  const eqBytes6d5 = fs.readFileSync(path.join(DIR_6D5_PKG, eqShard6d5.relativePath));
  await assert.rejects(
    () => verifyDecompressAndParseShard(eqBytes6d5, eqShard6d5),
    /Excluded source leipzig-glossing-rules rejected/
  );

  // Verify a shard with skypedia_multiword_pos override ("point mass") passes personal-override codec validation
  const pmShard = manifest6d5.entryShards.find(
    (s) => s.minKey <= 'point mass' && s.maxKey >= 'point mass'
  );
  assert.ok(pmShard, 'Expected shard covering "point mass"');
  const pmBytes = fs.readFileSync(path.join(DIR_6D5_PKG, pmShard.relativePath));
  const parsedPm = await verifyDecompressAndParseShard(pmBytes, pmShard);
  const pmEntry = (parsedPm.records as OfflineCanonicalEntry[]).find(
    (e) => e.normalizedHeadword === 'point mass'
  );
  assert.ok(pmEntry, 'Expected point mass entry');
  assert.equal(pmEntry.containsUnresolvedProvenance, true);
  assert.equal(pmEntry.ownerPrivateUseOverride?.authorizedByOwner, true);
  assert.equal(
    pmEntry.senses.some((s) => s.translationProvenance?.sourceType === 'skypedia_multiword_pos'),
    true
  );

  // Now verify clean Public 6D.6 packages pass codec without any held sources and resolve equity & -ees
  const manifest6d6Dir = path.join(ROOT_DIR, 'public', 'dict-pack');
  const manifest6d6 = JSON.parse(
    fs.readFileSync(path.join(manifest6d6Dir, 'shard-manifest.json'), 'utf8')
  ) as ShardManifest;
  const eqShard6d6 = manifest6d6.entryShards.find(
    (s) => s.minKey <= 'equity' && s.maxKey >= 'equity'
  );
  assert.ok(eqShard6d6, 'Expected 6D.6 shard covering "equity"');
  const eqBytes6d6 = fs.readFileSync(path.join(manifest6d6Dir, eqShard6d6.relativePath));
  const parsedEq = await verifyDecompressAndParseShard(eqBytes6d6, eqShard6d6);
  assert.equal(parsedEq.kind, 'entries');
  const eqEntries = (parsedEq.records as OfflineCanonicalEntry[]).filter(
    (e) => e.normalizedHeadword === 'equity'
  );
  assert.ok(eqEntries.length >= 1);
  const eqNoun = eqEntries.find((e) => e.partOfSpeech === 'noun');
  assert.ok(eqNoun);
  assert.equal(Boolean(eqNoun.senses[0].isSupplemental), false);
  assert.equal(eqNoun.senses[0].domainMeta, undefined);
  assert.equal(
    eqNoun.senses.some((s) => s.domainMeta?.domainId === 'finance_banking'),
    true
  );
  assert.equal(
    eqNoun.senses.some((s) => s.domainMeta?.domainId === 'law'),
    true
  );

  // Verify real inflection & entry lookup via OfflineDictionaryEngine on public 6D.6
  let online = true;
  const engine = new OfflineDictionaryEngine({
    storage: createInMemoryOfflineDictStorage(),
    fetchFn: createDiskFetch(manifest6d6Dir),
    isOnlineFn: () => online,
  });
  const manifestLoad = await engine.loadManifest({ allowNetwork: true });
  assert.equal(manifestLoad.ok, true);

  // Lazy-install "equity" shard while online, then go offline and verify offline fallback
  const prewarmEq = await engine.lookupHeadword('equity', {
    allowNetwork: true,
    lazyInstall: true,
  });
  assert.equal(prewarmEq.ok, true);

  // Test 6D.2/6D.3 domain inflection ("-ees" -> "-ee") resolves via engine + lemma resolution
  const inflLookup = await engine.lookupInflection('-ees', {
    allowNetwork: true,
    lazyInstall: true,
    resolveEntriesForInflections: true,
  });
  assert.equal(inflLookup.ok, true);
  assert.ok(
    inflLookup.resolvedEntries.some(
      (e) => e.normalizedHeadword === '-ee' && e.senses.some((s) => s.domainMeta?.domainId === 'law')
    )
  );

  online = false;
  const lookupRes = await lookupDictionaryWithOfflineFallback('equity', 'vi', {
    offlineEngine: engine,
    isOnlineFn: () => false,
    preferences: {
      autoDownloadWhenOnline: false,
      maxCacheBytes: 256 * 1024 * 1024,
    },
  });
  assert.equal(lookupRes.ok, true);
  assert.equal(lookupRes.fromOfflineDictionary, true);
  assert.ok(lookupRes.viData && lookupRes.viData.senses.length >= 5);
  assert.equal(lookupRes.viData.senses[0].isSupplemental, undefined);
  assert.equal(
    lookupRes.viData.senses.some((s) => s.domainMeta?.domainId === 'finance_banking'),
    true
  );

  // Check sample inflection shard parses cleanly with codec
  const firstInflShard = manifest6d6.inflectionShards[0];
  const inflBytes = fs.readFileSync(path.join(manifest6d6Dir, firstInflShard.relativePath));
  const parsedInfl = await verifyDecompressAndParseShard(inflBytes, firstInflShard);
  assert.equal(parsedInfl.kind, 'inflections');
  assert.ok((parsedInfl.records as OfflineCanonicalInflection[]).length > 0);

  // Verify TraTuDB stays isolated
  assert.equal(traTuDb.name, 'TraTuDB');
});
