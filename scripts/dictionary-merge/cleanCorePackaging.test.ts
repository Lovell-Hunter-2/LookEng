import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCanonicalInflections,
  cleanExtractedRecord,
  mergeCanonicalEntries,
} from './mergeCore';
import {
  assertNoSkypediacodeContribution,
  buildAdaptivePrefixShards,
  computeRoutingKey,
  packageShardGzipJsonl,
  resolveShardForTerm,
  verifyPackagedShardRoundTrip,
} from './cleanCorePackaging';

test('1. computeRoutingKey normalizes alphabetical keys and isolates non-alpha terms cleanly', () => {
  assert.equal(computeRoutingKey('a-bomb'), 'abomb');
  assert.equal(computeRoutingKey("can't"), 'cant');
  assert.equal(computeRoutingKey('-ation'), '!-ation');
  assert.equal(computeRoutingKey('24/7'), '!24/7');
  assert.ok(computeRoutingKey('-ation') < computeRoutingKey('a'));
});

test('2. clean-core build from Thichhoc + KOReader excludes all Skypediacode contributions while preserving mixed-headword data', () => {
  const korAcorn = cleanExtractedRecord({
    id: 'koreader-en-vi:acorn:noun:01',
    headword: 'acorn',
    normalizedHeadword: 'acorn',
    partOfSpeech: 'noun',
    meaningVi: 'hạt sồi',
    definitionEn: 'The fruit of the oak.',
    exampleEn: null,
    exampleVi: null,
    ipa: '/ˈeɪ.kɔɹn/',
    variants: ['acorns', 'achorn'],
    source: { repository: 'koreader-dicts', license: 'CC BY-SA 4.0' },
  }).cleaned!;

  const thiAcorn = cleanExtractedRecord({
    id: 'en:acorn:n',
    headword: 'acorn',
    normalizedHeadword: 'acorn',
    partOfSpeech: 'noun',
    meaningVi: 'hạt sồi',
    definitionEn: 'fruit of the oak tree',
    exampleEn: null,
    exampleVi: null,
    ipa: '/ˈeɪkɔɹn/',
    variants: ['acorns'],
    source: { repository: 'thichhoc-dict', license: 'CC BY-SA 4.0' },
  }).cleaned!;

  const merged = mergeCanonicalEntries([korAcorn, thiAcorn]);
  const inflections = buildCanonicalInflections([korAcorn, thiAcorn], merged.recordIdToEntryId);

  assert.equal(merged.entries.length, 1);
  const entry = merged.entries[0];
  assertNoSkypediacodeContribution(entry, inflections);
  assert.equal(entry.senses.length, 1);
  assert.equal(entry.senses[0].meaningVi, 'hạt sồi');
  assert.equal(entry.senses[0].examples.length, 0);
  assert.equal(entry.pronunciations.length, 1);
  assert.equal(entry.pronunciations[0].ipa, '/ˈeɪ.kɔɹn/');
  assert.ok(inflections.every((i) => i.canonicalEntryId === entry.id));
});

test('3. assertNoSkypediacodeContribution rejects any leaked Skypediacode flag or sourceRef', () => {
  const sky = cleanExtractedRecord({
    id: 'skypedia-en-vi:acorn:noun:01',
    headword: 'acorn',
    normalizedHeadword: 'acorn',
    partOfSpeech: 'noun',
    meaningVi: 'Quả đầu.',
    definitionEn: null,
    exampleEn: 'A small acorn fell near my shoe.',
    exampleVi: null,
    ipa: '/ˈeɪkɔːn/',
    variants: [],
    source: { repository: 'skypediacode-en-vi', license: 'CC-BY-SA-4.0' },
  }).cleaned!;

  const merged = mergeCanonicalEntries([sky]);
  assert.throws(() => assertNoSkypediacodeContribution(merged.entries[0]));
});

test('4. buildAdaptivePrefixShards packs, resolves, gzips, and round-trip verifies every shard without gaps', () => {
  const syntheticItems = [
    { headword: '-ation' },
    { headword: 'a' },
    { headword: 'a-bomb' },
    { headword: 'acorn' },
    { headword: 'co-op' },
    { headword: 'coal' },
    { headword: 'cob' },
    { headword: 'code' },
    { headword: 'coffee' },
    { headword: 'coin' },
    { headword: 'cold' },
    { headword: 'zebra' },
  ];

  const shards = buildAdaptivePrefixShards(syntheticItems, (x) => x.headword, {
    kind: 'entries',
    targetMaxRecords: 3,
  });

  assert.ok(shards.length >= 4);
  const totalCount = shards.reduce((acc, s) => acc + s.items.length, 0);
  assert.equal(totalCount, syntheticItems.length);

  for (const item of syntheticItems) {
    const targetShard = resolveShardForTerm(shards, item.headword);
    assert.ok(targetShard, `No shard resolved for ${item.headword}`);
    assert.ok(
      targetShard.items.some((x) => x.headword === item.headword),
      `Item ${item.headword} resolved to wrong shard ${targetShard.shardId}`
    );
  }

  for (const shard of shards) {
    const packaged = packageShardGzipJsonl(shard, 'entries');
    const check = verifyPackagedShardRoundTrip(packaged.gzipBuffer, packaged.meta);
    assert.equal(check.ok, true);
    assert.equal(check.parsedCount, shard.items.length);
  }
});
