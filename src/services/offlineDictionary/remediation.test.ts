import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';
import {
  OfflineDictionaryEngine,
  computeShardRoutingKey,
  convertOfflineEntriesToLookupData,
  createInMemoryOfflineDictStorage,
  evaluateBroadLookupMatches,
  isPlaceholderMeaningVi,
  lookupDictionaryWithOfflineFallback,
  sha256Hex,
  verifyDecompressAndParseShard,
  type InflectionMatchItem,
  type OfflineCanonicalEntry,
  type OfflineCanonicalInflection,
  type PacksManifest,
  type ShardManifest,
  type ShardManifestItem,
  type StorageLike,
} from './index';

function bytesResponse(bytes: Uint8Array, status = 200): Response {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Response(copy.buffer, { status });
}

function makeMemoryPrefsStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

function makeSimpleEntry(headword: string, pos: OfflineCanonicalEntry['partOfSpeech'], meaningVi: string, id?: string): OfflineCanonicalEntry {
  return {
    id: id ?? `le4a:entry:${headword}:${pos ?? 'null'}`,
    recordType: 'lexical',
    headword,
    normalizedHeadword: headword.toLowerCase(),
    displayForms: [headword],
    headwordAliases: [],
    partOfSpeech: pos,
    originalPartOfSpeech: pos ? [pos] : [],
    senses: [
      {
        id: `le4a:sense:${headword}:1`,
        meaningVi,
        vietnameseMeanings: [
          {
            text: meaningVi,
            rawText: meaningVi,
            sourceRepo: 'thichhoc-dict',
            sourceRecordId: `th:${headword}`,
            trustTier: 1,
            isPrimary: true,
            isSelfEchoMeaning: false,
          },
        ],
        definitionEn: `Definition of ${headword}`,
        englishDefinitions: [],
        unalignedDefinitionsEn: [],
        examples: [],
        agreementCount: 1,
        trustTier: 1,
        confidenceProvenance: [],
        sourceRefs: [
          {
            sourceRepo: 'thichhoc-dict',
            sourceRecordId: `th:${headword}`,
            license: 'CC BY-SA 4.0',
            originalPartOfSpeech: pos,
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
        sourceRecordId: `th:${headword}`,
        license: 'CC BY-SA 4.0',
        originalPartOfSpeech: pos,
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
    freq: 3,
    license: 'CC BY-SA 4.0',
  };
}

function makeMatchItem(overrides: Partial<InflectionMatchItem>): InflectionMatchItem {
  const lemma = overrides.normalizedLemma ?? 'second';
  return {
    inflectionId: overrides.inflectionId ?? `le4a:infl:${lemma}`,
    normalizedVariant: overrides.normalizedVariant ?? '"',
    displayVariant: overrides.displayVariant ?? overrides.normalizedVariant ?? '"',
    normalizedLemma: lemma,
    displayLemma: overrides.displayLemma ?? lemma,
    canonicalEntryId: overrides.canonicalEntryId ?? `le4a:entry:${lemma}:noun`,
    partOfSpeech: overrides.partOfSpeech ?? 'noun',
    qualityTier: overrides.qualityTier ?? 'broad_lookup',
    variantType: overrides.variantType ?? 'rule_overgenerated',
    sourceRepo: overrides.sourceRepo ?? 'koreader-en-vi',
    sourceRecordIds: overrides.sourceRecordIds ?? [`kor:${lemma}`],
    provenanceRule: overrides.provenanceRule ?? 'koreader_uncorroborated_syn_broad_lookup',
    qualityFlags: overrides.qualityFlags ?? [],
  };
}

function makeInflectionRecord(overrides: Partial<OfflineCanonicalInflection>): OfflineCanonicalInflection {
  return {
    id: overrides.id ?? 'le4a:infl:test',
    normalizedVariant: overrides.normalizedVariant ?? '1st',
    displayVariant: overrides.displayVariant ?? overrides.normalizedVariant ?? '1st',
    normalizedLemma: overrides.normalizedLemma ?? 'first',
    displayLemma: overrides.displayLemma ?? overrides.normalizedLemma ?? 'first',
    canonicalEntryId: overrides.canonicalEntryId ?? 'le4a:entry:first:adjective',
    partOfSpeech: overrides.partOfSpeech ?? 'adjective',
    sourceRepo: overrides.sourceRepo ?? 'koreader-en-vi',
    sourceRecordIds: overrides.sourceRecordIds ?? ['kor:test'],
    qualityTier: overrides.qualityTier ?? 'broad_lookup',
    variantType: overrides.variantType ?? 'rule_overgenerated',
    provenanceRule: overrides.provenanceRule ?? 'koreader_uncorroborated_syn_broad_lookup',
    qualityFlags: overrides.qualityFlags ?? [],
    legalHoldStatus: 'cc_by_sa_4_0_compatible',
  };
}

async function buildPackFiles(
  datasetVersion: string,
  entries: OfflineCanonicalEntry[],
  inflections: OfflineCanonicalInflection[]
): Promise<{ manifest: ShardManifest; files: Map<string, Uint8Array> }> {
  const files = new Map<string, Uint8Array>();

  const buildSingleShard = async <T extends { normalizedHeadword?: string; normalizedVariant?: string }>(
    kind: 'entries' | 'inflections',
    shardId: string,
    records: T[]
  ): Promise<ShardManifestItem> => {
    const jsonl = records.map((r) => JSON.stringify(r)).join('\n') + '\n';
    const rawBytes = new TextEncoder().encode(jsonl);
    const gzBytes = new Uint8Array(gzipSync(rawBytes));
    const relativePath = `shards/${kind}/${shardId}.jsonl.gz`;
    files.set(relativePath, gzBytes);
    const keys = records
      .map((r) =>
        computeShardRoutingKey(
          kind === 'entries' ? (r.normalizedHeadword as string) : (r.normalizedVariant as string)
        )
      )
      .sort();
    return {
      shardId,
      kind,
      relativePath,
      prefixStart: '!',
      prefixEnd: 'z',
      minKey: keys[0] ?? '!',
      maxKey: keys[keys.length - 1] ?? 'z',
      recordCount: records.length,
      uncompressedBytes: rawBytes.byteLength,
      gzipBytes: gzBytes.byteLength,
      uncompressedSha256: await sha256Hex(rawBytes),
      gzipSha256: await sha256Hex(gzBytes),
    };
  };

  const entryShard = await buildSingleShard('entries', 'e-all', entries);
  const inflShard = await buildSingleShard('inflections', 'i-all', inflections);
  const manifest: ShardManifest = {
    schemaVersion: 'lookeng-offline-pack-4b0.v1',
    datasetVersion,
    license: 'CC BY-SA 4.0',
    shardingStrategy: {
      algorithm: 'test-pack',
      entryTargetMaxRecords: 1600,
      inflectionTargetMaxRecords: 2200,
      compression: 'gzip-level-9',
      workboxPrecache: false,
    },
    entryShards: [entryShard],
    inflectionShards: [inflShard],
  };
  files.set('shard-manifest.json', new TextEncoder().encode(JSON.stringify(manifest)));

  return {
    manifest,
    files,
  };
}

// ===========================================================================
// 1. Unit tests for broadLookupSafety heuristics (reject unsafe, retain valid)
// ===========================================================================
test('Phase A: rejects unsafe broad_lookup categories (symbols, reconstructed, single dotted, fanout, gloss leak)', () => {
  const quoteEval = evaluateBroadLookupMatches(
    '"',
    [],
    [makeMatchItem({ normalizedVariant: '"', normalizedLemma: 'second' })]
  );
  assert.equal(quoteEval.decision, 'reject_unsafe_broad');
  assert.equal(quoteEval.primaryReason, 'punctuation_or_symbol_only');

  const emojiEval = evaluateBroadLookupMatches(
    '🐷',
    [],
    [makeMatchItem({ normalizedVariant: '🐷', normalizedLemma: 'pig', variantType: 'non_ascii_variant' })]
  );
  assert.equal(emojiEval.decision, 'reject_unsafe_broad');
  assert.equal(emojiEval.primaryReason, 'punctuation_or_symbol_only');

  const asteriskEval = evaluateBroadLookupMatches(
    '*bands',
    [],
    [makeMatchItem({ normalizedVariant: '*bands', normalizedLemma: 'band' })]
  );
  assert.equal(asteriskEval.decision, 'reject_unsafe_broad');
  assert.equal(asteriskEval.primaryReason, 'reconstructed_or_markup_prefix');

  const catalogEval = evaluateBroadLookupMatches(
    '(134340) pluto',
    [],
    [makeMatchItem({ normalizedVariant: '(134340) pluto', normalizedLemma: 'pluto', variantType: 'multiword_alias' })]
  );
  assert.equal(catalogEval.decision, 'reject_unsafe_broad');
  assert.equal(catalogEval.primaryReason, 'reconstructed_or_markup_prefix');

  const dottedEval = evaluateBroadLookupMatches(
    'a.',
    [],
    [makeMatchItem({ normalizedVariant: 'a.', normalizedLemma: 'acre' })]
  );
  assert.equal(dottedEval.decision, 'reject_unsafe_broad');
  assert.equal(dottedEval.primaryReason, 'single_ascii_letter_dotted');

  const highFanoutEval = evaluateBroadLookupMatches('tr.', [], [
    makeMatchItem({ inflectionId: '1', normalizedVariant: 'tr.', normalizedLemma: 'transitive' }),
    makeMatchItem({ inflectionId: '2', normalizedVariant: 'tr.', normalizedLemma: 'transpose' }),
    makeMatchItem({ inflectionId: '3', normalizedVariant: 'tr.', normalizedLemma: 'treasure' }),
    makeMatchItem({ inflectionId: '4', normalizedVariant: 'tr.', normalizedLemma: 'trustee' }),
  ]);
  assert.equal(highFanoutEval.decision, 'reject_unsafe_broad');
  assert.equal(highFanoutEval.primaryReason, 'excessive_fanout_ambiguity');

  const shortOvergenEval = evaluateBroadLookupMatches('al', [], [
    makeMatchItem({ inflectionId: '1', normalizedVariant: 'al', normalizedLemma: 'aluminium', variantType: 'rule_overgenerated' }),
    makeMatchItem({ inflectionId: '2', normalizedVariant: 'al', normalizedLemma: 'alabama', variantType: 'rule_overgenerated' }),
  ]);
  assert.equal(shortOvergenEval.decision, 'reject_unsafe_broad');
  assert.equal(shortOvergenEval.primaryReason, 'ambiguous_overgenerated_short_variant');

  const glossLeakEval = evaluateBroadLookupMatches('adverbials of time', [], [
    makeMatchItem({ normalizedVariant: 'adverbials of time', normalizedLemma: 'time', variantType: 'multiword_alias' }),
  ]);
  assert.equal(glossLeakEval.decision, 'reject_unsafe_broad');
  assert.equal(glossLeakEval.primaryReason, 'multiword_gloss_leak');
});

test('Phase A: preserves legitimate abbreviations, ordinals, hyphenless multiwords, and canonical precedence', () => {
  for (const [variant, lemma, vType] of [
    ['1st', 'first', 'rule_overgenerated'],
    ['2nd', 'second', 'rule_overgenerated'],
    ['10x', 'thanks', 'rule_overgenerated'],
    ['2ry', 'secondary', 'rule_overgenerated'],
    ['a. d.', 'ad', 'multiword_alias'],
    ['brother in law', 'brother-in-law', 'multiword_alias'],
    ["'irâq", 'iraq', 'archaic_or_dialectal'],
  ] as const) {
    const res = evaluateBroadLookupMatches(
      variant,
      [],
      [makeMatchItem({ normalizedVariant: variant, normalizedLemma: lemma, variantType: vType })]
    );
    assert.equal(res.decision, 'use_safe_broad', `Expected "${variant}" -> "${lemma}" to remain safe`);
    assert.equal(res.safeMatches.length, 1);
  }

  // Canonical matches always supersede broad_lookup
  const canonicalSuperseded = evaluateBroadLookupMatches(
    'acorns',
    [makeMatchItem({ normalizedVariant: 'acorns', normalizedLemma: 'acorn', qualityTier: 'canonical' })],
    [makeMatchItem({ normalizedVariant: 'acorns', normalizedLemma: 'other', qualityTier: 'broad_lookup' })]
  );
  assert.equal(canonicalSuperseded.decision, 'use_canonical');
  assert.equal(canonicalSuperseded.rejectedMatches[0].reason, 'superseded_by_canonical_match');
});

// ===========================================================================
// 2. End-to-end runtime fallback behavior with lookupDictionaryWithOfflineFallback
// ===========================================================================
test('Phase A + C runtime: unsafe broad_lookup blocked, valid 10x/1st resolved, age placeholder neutralized', async () => {
  const entries: OfflineCanonicalEntry[] = [
    makeSimpleEntry('second', 'noun', 'giây'),
    makeSimpleEntry('first', 'adjective', 'đầu tiên'),
    makeSimpleEntry('thanks', 'interjection', 'cảm ơn'),
    makeSimpleEntry('brother-in-law', 'noun', 'anh rể; em rể'),
    {
      ...makeSimpleEntry('age', 'verb', 'già đi'),
      senses: [
        {
          ...makeSimpleEntry('age', 'verb', 'no exact matching verb').senses[0],
          id: 'le4a:sense:6f0a4b3a5db9cb41',
          meaningVi: 'no exact matching verb',
          definitionEn: 'To grow aged; to become old or older; to show marks of age.',
        },
        {
          ...makeSimpleEntry('age', 'verb', 'già đi, cũ đi').senses[0],
          id: 'le4a:sense:age-valid',
          meaningVi: 'già đi, cũ đi',
          definitionEn: 'To become older.',
        },
      ],
    },
  ];

  const inflections: OfflineCanonicalInflection[] = [
    makeInflectionRecord({
      id: 'i-quote',
      normalizedVariant: '"',
      displayVariant: '"',
      normalizedLemma: 'second',
      canonicalEntryId: entries[0].id,
      qualityTier: 'broad_lookup',
      variantType: 'rule_overgenerated',
    }),
    makeInflectionRecord({
      id: 'i-1st',
      normalizedVariant: '1st',
      displayVariant: '1st',
      normalizedLemma: 'first',
      canonicalEntryId: entries[1].id,
      qualityTier: 'broad_lookup',
      variantType: 'rule_overgenerated',
    }),
    makeInflectionRecord({
      id: 'i-10x',
      normalizedVariant: '10x',
      displayVariant: '10x',
      normalizedLemma: 'thanks',
      canonicalEntryId: entries[2].id,
      qualityTier: 'broad_lookup',
      variantType: 'rule_overgenerated',
    }),
    makeInflectionRecord({
      id: 'i-bil',
      normalizedVariant: 'brother in law',
      displayVariant: 'brother in law',
      normalizedLemma: 'brother-in-law',
      canonicalEntryId: entries[3].id,
      qualityTier: 'broad_lookup',
      variantType: 'multiword_alias',
    }),
  ];

  const { files } = await buildPackFiles('test-remediation-v1', entries, inflections);
  const storage = createInMemoryOfflineDictStorage();
  const engine = new OfflineDictionaryEngine({
    storage,
    isOnlineFn: () => true,
    fetchFn: async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      const rel = url.replace(/^\/dict-pack\//, '');
      const bytes = files.get(rel);
      if (bytes) {
        return bytesResponse(bytes);
      }
      return new Response('Not found', { status: 404 });
    },
  });

  await engine.ensureShardInstalled('e-all');
  await engine.ensureShardInstalled('i-all');

  const prefs = makeMemoryPrefsStorage();

  // Unsafe symbol variant `"` must NOT return "second" -> "giây"
  const blockedQuote = await lookupDictionaryWithOfflineFallback('"', 'vi', {
    offlineEngine: engine,
    isOnlineFn: () => false,
    preferencesStorage: prefs,
  });
  assert.equal(blockedQuote.ok, false);
  assert.equal(blockedQuote.lookupStatus, 'not_found');
  assert.equal(blockedQuote.blockedBroadLookupCount, 1);

  // Valid broad abbreviations MUST resolve
  const ok1st = await lookupDictionaryWithOfflineFallback('1st', 'vi', {
    offlineEngine: engine,
    isOnlineFn: () => false,
    preferencesStorage: prefs,
  });
  assert.equal(ok1st.ok, true);
  assert.equal(ok1st.matchedInflection?.lemma, 'first');
  assert.equal(ok1st.matchedInflection?.qualityTier, 'broad_lookup');
  assert.equal(ok1st.viData?.senses[0].meaningVi, 'đầu tiên');

  const ok10x = await lookupDictionaryWithOfflineFallback('10x', 'vi', {
    offlineEngine: engine,
    isOnlineFn: () => false,
    preferencesStorage: prefs,
  });
  assert.equal(ok10x.ok, true);
  assert.equal(ok10x.matchedInflection?.lemma, 'thanks');

  const okBrotherInLaw = await lookupDictionaryWithOfflineFallback('brother in law', 'vi', {
    offlineEngine: engine,
    isOnlineFn: () => false,
    preferencesStorage: prefs,
  });
  assert.equal(okBrotherInLaw.ok, true);
  assert.equal(okBrotherInLaw.matchedInflection?.lemma, 'brother-in-law');

  // Placeholder "no exact matching verb" must be neutralized at runtime while preserving English def + sibling valid senses
  assert.equal(isPlaceholderMeaningVi('no exact matching verb'), true);
  const ageRes = await lookupDictionaryWithOfflineFallback('age', 'vi', {
    offlineEngine: engine,
    isOnlineFn: () => false,
    preferencesStorage: prefs,
  });
  assert.equal(ageRes.ok, true);
  const ageMeanings = ageRes.viData?.senses.map((s) => s.meaningVi) ?? [];
  assert.equal(ageMeanings.some((m) => /no exact matching/i.test(m)), false);
  assert.ok(ageMeanings.includes('già đi, cũ đi'));
  const pendingPlaceholderSense = ageRes.viData?.senses.find(
    (s) => s.definitionEn === 'To grow aged; to become old or older; to show marks of age.'
  );
  assert.ok(pendingPlaceholderSense);
  assert.equal(pendingPlaceholderSense.meaningVi, '');
  assert.equal(pendingPlaceholderSense.isPendingTranslation, true);
});

// ===========================================================================
// 3. Real Staging Remediation & Before/After Shard Verification (Phase B, C, D)
// ===========================================================================
test('Phase B, C, D: staging artifacts are consistent, deduplicated with full provenance, reversible, and leave production untouched', async () => {
  const root = process.cwd();
  const prodDir = path.join(root, 'public', 'dict-pack');
  const cleanCoreDir = path.join(root, 'data-sources', 'offline-dictionary-core', 'packages');
  const stagingDir = path.join(root, 'data-sources', 'dictionary-quality-audit', 'staging');

  const corrManifestPath = path.join(stagingDir, 'correction-manifest.json');
  const stagingManifestPath = path.join(stagingDir, 'staging-packs-manifest.json');
  const metricsPath = path.join(stagingDir, 'BEFORE_AFTER_METRICS.json');

  assert.ok(fs.existsSync(corrManifestPath), 'correction-manifest.json exists');
  assert.ok(fs.existsSync(stagingManifestPath), 'staging-packs-manifest.json exists');
  assert.ok(fs.existsSync(metricsPath), 'BEFORE_AFTER_METRICS.json exists');

  const corrManifest = JSON.parse(fs.readFileSync(corrManifestPath, 'utf8')) as {
    baselineLocks: { packsManifestSha256: string; shardManifestSha256: string };
    appliedTransformations: {
      phaseB_exactInflectionDeduplications: number;
      phaseB_variantNormFixes: number;
      phaseC_verifiedContentFixes: number;
    };
  };

  // Clean Core canonical baseline SHA-256 unchanged; public/dict-pack holds public 6D6.1.0-public-domain-integrated
  const sha = (p: string) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  assert.equal(
    sha(path.join(cleanCoreDir, 'packs-manifest.json')),
    corrManifest.baselineLocks.packsManifestSha256
  );
  assert.equal(
    sha(path.join(cleanCoreDir, 'shard-manifest.json')),
    corrManifest.baselineLocks.shardManifestSha256
  );
  const promotedProdManifest = JSON.parse(
    fs.readFileSync(path.join(prodDir, 'packs-manifest.json'), 'utf8')
  ) as PacksManifest;
  assert.equal(promotedProdManifest.datasetVersion, '6D6.1.0-public-domain-integrated');

  assert.equal(corrManifest.appliedTransformations.phaseB_exactInflectionDeduplications, 12985);
  assert.equal(corrManifest.appliedTransformations.phaseB_variantNormFixes, 1);
  assert.equal(corrManifest.appliedTransformations.phaseC_verifiedContentFixes, 4);

  const metrics = JSON.parse(fs.readFileSync(metricsPath, 'utf8')) as {
    phaseA_runtimeBroadLookupSafety: {
      exposedBroadVariantsWithoutCanonicalOrHeadword: number;
      after_exposedUnsafeVariantsBlockedAtRuntime: number;
      after_exposedSafeVariantsAcceptedAtRuntime: number;
    };
    phaseB_inflectionDeduplicationAndNorm: {
      before_totalInflections: number;
      after_totalInflections: number;
      before_exactTupleDuplicates: number;
      after_exactTupleDuplicates: number;
      before_variantNormalizationMismatches: number;
      after_variantNormalizationMismatches: number;
    };
    phaseC_verifiedContentFixesAndBacklog: {
      before_totalEntries: number;
      after_totalEntries: number;
      before_totalSenses: number;
      after_totalSenses: number;
      fabricatedVietnameseMeanings: number;
      after_placeholderMeaningsVi: number;
    };
  };

  assert.equal(metrics.phaseA_runtimeBroadLookupSafety.exposedBroadVariantsWithoutCanonicalOrHeadword, 36035);
  assert.equal(metrics.phaseA_runtimeBroadLookupSafety.after_exposedUnsafeVariantsBlockedAtRuntime, 472);
  assert.equal(metrics.phaseA_runtimeBroadLookupSafety.after_exposedSafeVariantsAcceptedAtRuntime, 35563);
  assert.equal(metrics.phaseB_inflectionDeduplicationAndNorm.before_totalInflections, 212543);
  assert.equal(metrics.phaseB_inflectionDeduplicationAndNorm.after_totalInflections, 199558);
  assert.equal(metrics.phaseB_inflectionDeduplicationAndNorm.before_exactTupleDuplicates, 12985);
  assert.equal(metrics.phaseB_inflectionDeduplicationAndNorm.after_exactTupleDuplicates, 0);
  assert.equal(metrics.phaseB_inflectionDeduplicationAndNorm.before_variantNormalizationMismatches, 1);
  assert.equal(metrics.phaseB_inflectionDeduplicationAndNorm.after_variantNormalizationMismatches, 0);
  assert.equal(metrics.phaseC_verifiedContentFixesAndBacklog.before_totalEntries, 160234);
  assert.equal(metrics.phaseC_verifiedContentFixesAndBacklog.after_totalEntries, 160234);
  assert.equal(metrics.phaseC_verifiedContentFixesAndBacklog.before_totalSenses, 189091);
  assert.equal(metrics.phaseC_verifiedContentFixesAndBacklog.after_totalSenses, 189091);
  assert.equal(metrics.phaseC_verifiedContentFixesAndBacklog.fabricatedVietnameseMeanings, 0);
  assert.equal(metrics.phaseC_verifiedContentFixesAndBacklog.after_placeholderMeaningsVi, 0);

  // Compare Clean Core baseline vs staged shard `i-a-ae`:
  // "aardvarks -> aardvark (noun)" was duplicated twice across thichhoc-dict & koreader-en-vi;
  // "adams -> adam" (proper_noun vs noun) and homograph variants must NOT be merged.
  const prodManifest = JSON.parse(
    fs.readFileSync(path.join(cleanCoreDir, 'packs-manifest.json'), 'utf8')
  ) as PacksManifest;
  const stagedManifest = JSON.parse(fs.readFileSync(stagingManifestPath, 'utf8')) as PacksManifest;

  const findShard = (m: PacksManifest, shardId: string) => {
    for (const p of m.packs) {
      const hit = p.shards.find((s) => s.shardId === shardId);
      if (hit) return hit;
    }
    throw new Error(`Shard not found: ${shardId}`);
  };

  const prodIAaeMeta = findShard(prodManifest, 'core-single-word:i-a-ae');
  const stagedIAaeMeta = findShard(stagedManifest, 'core-single-word:i-a-ae');

  const prodIAae = await verifyDecompressAndParseShard(
    new Uint8Array(fs.readFileSync(path.join(cleanCoreDir, prodIAaeMeta.relativePath))),
    prodIAaeMeta
  );
  const stagedIAae = await verifyDecompressAndParseShard(
    new Uint8Array(fs.readFileSync(path.join(stagingDir, stagedIAaeMeta.relativePath))),
    stagedIAaeMeta
  );
  assert.equal(prodIAae.kind, 'inflections');
  assert.equal(stagedIAae.kind, 'inflections');

  const prodAardvarks = prodIAae.records.filter(
    (r) => r.normalizedVariant === 'aardvarks' && r.normalizedLemma === 'aardvark'
  );
  const stagedAardvarks = stagedIAae.records.filter(
    (r) => r.normalizedVariant === 'aardvarks' && r.normalizedLemma === 'aardvark'
  );
  assert.equal(prodAardvarks.length, 2);
  assert.equal(stagedAardvarks.length, 1);

  const expectedSourceRecordIds = Array.from(
    new Set(prodAardvarks.flatMap((r) => r.sourceRecordIds))
  ).sort();
  assert.deepEqual([...stagedAardvarks[0].sourceRecordIds].sort(), expectedSourceRecordIds);

  // Distinct POS pairs ("adams -> adam" noun vs proper_noun) MUST NOT be merged
  const stagedAdams = stagedIAae.records.filter(
    (r) => r.normalizedVariant === 'adams' && r.normalizedLemma === 'adam'
  );
  assert.ok(new Set(stagedAdams.map((r) => r.partOfSpeech)).size >= 2);

  // Smart-quote normalizedVariant fix in staged extended-multiword:i-c-cg
  const stagedICcgMeta = findShard(stagedManifest, 'extended-multiword:i-c-cg');
  const stagedICcgBytes = new Uint8Array(fs.readFileSync(path.join(stagingDir, stagedICcgMeta.relativePath)));
  const stagedICcg = await verifyDecompressAndParseShard(stagedICcgBytes, stagedICcgMeta);
  assert.equal(stagedICcg.kind, 'inflections');
  const spoonInfl = stagedICcg.records.find((r) => r.id === 'le4a:infl:da586b14329908a5');
  assert.ok(spoonInfl);
  assert.equal(spoonInfl.normalizedVariant, 'call a spoon a "spoon" and a spade a "spade"');

  // Verify Cuba content fix in staged shard vs Clean Core baseline shard
  const prodCubaMeta = findShard(prodManifest, 'core-single-word:e-cu-cz');
  const stagedCubaMeta = findShard(stagedManifest, 'core-single-word:e-cu-cz');
  const prodCubaRaw = gunzipSync(fs.readFileSync(path.join(cleanCoreDir, prodCubaMeta.relativePath))).toString('utf8');
  const stagedCuba = await verifyDecompressAndParseShard(
    new Uint8Array(fs.readFileSync(path.join(stagingDir, stagedCubaMeta.relativePath))),
    stagedCubaMeta
  );
  assert.ok(prodCubaRaw.includes('Cu-ba, Quy Ba)'));
  assert.equal(stagedCuba.kind, 'entries');
  const cubaEntry = stagedCuba.records.find((e) => e.id === 'le4a:entry:e1a1833d39182195');
  assert.ok(cubaEntry);
  assert.equal(cubaEntry.senses[0].meaningVi, 'Cu-ba, Quy Ba');
  const cubaData = convertOfflineEntriesToLookupData('Cuba', [cubaEntry]);
  assert.equal(cubaData.viData.senses[0].meaningVi, 'Cu-ba, Quy Ba');
});
