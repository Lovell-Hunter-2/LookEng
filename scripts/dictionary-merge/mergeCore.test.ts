import test from 'node:test';
import assert from 'node:assert/strict';
import {
  areVietnameseMeaningsEquivalent,
  buildCanonicalInflections,
  cleanExtractedRecord,
  cleanSkypediaDomainMarkup,
  deterministicSha1Id,
  hasUnbalancedBrackets,
  isSyntheticSkypediaExample,
  isValidAdverbComparativeVariant,
  mergeCanonicalEntries,
  normalizePhonemicIpa,
  rejoinThichHocMetadata,
  type ExtractedSourceRecord,
  type RawThichHocEntry,
} from './mergeCore';

function makeThichHocRawIndex(): Map<string, RawThichHocEntry> {
  const entries: RawThichHocEntry[] = [
    {
      id: 'en:thichhoc:meta',
      headword: 'thichhoc',
      pos: '',
      senses_vi: ['Từ điển Anh-Việt thichhoc.com (CC BY-SA 4.0)'],
      source: 'thichhoc',
      freq_tier: 0,
      freq: 0,
    },
    {
      id: 'en:abacus:n',
      headword: 'abacus',
      pos: 'n',
      pron: '/ˈæbəkəs/',
      inflections: ['abaci', 'abacuses'],
      gloss_en: [
        'a tablet placed horizontally on top of the capital of a column as an aid in supporting the architrave',
        'a calculator that performs arithmetic functions by manually sliding counters on rods or in grooves',
      ],
      senses_vi: ['bàn tính', 'đầu cột; đỉnh cột'],
      source: 'wordnet+cmudict+llm',
      freq_tier: 3,
      freq: 1.2e-6,
      extra: { llm_confidence: 'high' },
    },
    {
      id: 'en:kb:n',
      headword: 'kb',
      pos: 'n',
      inflections: ['kbs'],
      gloss_en: [
        'a unit of information equal to 1000 bits',
        'a unit of information equal to 1000 bytes',
        'a unit of information equal to 1024 bytes',
      ],
      senses_vi: ['kilobyte (KB)', 'kilobit (Kb)', 'kilobyte (kB)'],
      senses_en: [
        'unit of information = 1024 bytes',
        'unit of information = 1000 bits',
        'unit of information = 1000 bytes',
      ],
      source: 'wordnet+llm',
      extra: { llm_confidence: 'medium' },
    },
    {
      id: 'en:acorn:n',
      headword: 'acorn',
      pos: 'n',
      pron: '/ˈeɪkɔɹn/',
      inflections: ['acorns'],
      gloss_en: ['fruit of the oak tree: a smooth thin-walled nut in a woody cup-shaped base'],
      senses_vi: ['hạt sồi'],
      source: 'wordnet+cmudict+wiktionary',
      freq_tier: 2,
      freq: 4.5e-6,
    },
    {
      id: 'en:ad:adv',
      headword: 'ad',
      pos: 'adv',
      inflections: ['adder'],
      gloss_en: ['in the Christian era; used before dates after the supposed year Christ was born'],
      senses_vi: ['sau Công nguyên'],
      source: 'wordnet+llm',
      extra: { llm_confidence: 'high' },
    },
    {
      id: 'en:fast:adv',
      headword: 'fast',
      pos: 'adv',
      inflections: ['faster', 'fastest'],
      gloss_en: ['quickly or rapidly'],
      senses_vi: ['nhanh'],
      source: 'wordnet+cmudict+wiktionary',
    },
    {
      id: 'en:achilles:n',
      headword: 'achilles',
      pos: 'n',
      pron: '/əˈkɪliz/',
      inflections: ['achilleses'],
      gloss_en: ['a mythical Greek hero of the Iliad'],
      senses_vi: ['Achilles (anh hùng Hy Lạp trong Iliad)'],
      source: 'wordnet+cmudict+llm',
      extra: { llm_confidence: 'low' },
    },
    {
      id: 'en:abkhazia:n',
      headword: 'abkhazia',
      pos: 'n',
      gloss_en: ['a republic in the Caucasus'],
      senses_vi: ['abkhazia'],
      source: 'wordnet+llm',
      extra: { llm_confidence: 'low' },
    },
  ];
  return new Map(entries.map((e) => [e.id, e]));
}

test('1. thichhoc metadata rejoin matches exact IDs, <base>:<NN> ordinals, and preserves llm_confidence', () => {
  const rawIndex = makeThichHocRawIndex();
  const extracted: ExtractedSourceRecord = {
    id: 'en:acorn:n',
    headword: 'acorn',
    normalizedHeadword: 'acorn',
    partOfSpeech: 'noun',
    meaningVi: 'hạt sồi',
    definitionEn: 'fruit of the oak tree: a smooth thin-walled nut in a woody cup-shaped base',
    exampleEn: null,
    exampleVi: null,
    ipa: '/ˈeɪkɔɹn/',
    variants: ['acorns'],
    source: { repository: 'thichhoc-dict', license: 'CC BY-SA 4.0' },
  };
  const rejoined = rejoinThichHocMetadata(extracted, rawIndex);
  assert.equal(rejoined.matched, true);
  assert.equal(rejoined.sourceMethod, 'wiktionary');
  assert.equal(rejoined.llmConfidence, null);
  assert.equal(rejoined.alignmentStatus, 'single_vi_single_gloss');
});

test('2. thichhoc alignment guard nulls swapped gloss_en when senses_en is missing and preserves exact senses_en when present', () => {
  const rawIndex = makeThichHocRawIndex();

  const abacus01: ExtractedSourceRecord = {
    id: 'en:abacus:n:01',
    headword: 'abacus',
    normalizedHeadword: 'abacus',
    partOfSpeech: 'noun',
    meaningVi: 'bàn tính',
    definitionEn: 'a tablet placed horizontally on top of the capital...',
    exampleEn: null,
    exampleVi: null,
    ipa: '/ˈæbəkəs/',
    variants: ['abaci', 'abacuses'],
    source: { repository: 'thichhoc-dict', license: 'CC BY-SA 4.0' },
  };
  const resAbacus = cleanExtractedRecord(abacus01, { thichhocRawById: rawIndex });
  assert.equal(resAbacus.cleaned?.definitionEn, null);
  assert.equal(resAbacus.cleaned?.unalignedDefinitionsEn.length, 2);
  assert.ok(resAbacus.cleaned?.flags.includes('THI-01_UNALIGNED_GLOSS_EN'));
  assert.equal(resAbacus.cleaned?.llmConfidence, 'high');

  const kb01: ExtractedSourceRecord = {
    id: 'en:kb:n:01',
    headword: 'kb',
    normalizedHeadword: 'kb',
    partOfSpeech: 'noun',
    meaningVi: 'kilobyte (KB)',
    definitionEn: 'wrong gloss',
    exampleEn: null,
    exampleVi: null,
    ipa: null,
    variants: ['kbs'],
    source: { repository: 'thichhoc-dict', license: 'CC BY-SA 4.0' },
  };
  const resKb = cleanExtractedRecord(kb01, { thichhocRawById: rawIndex });
  assert.equal(resKb.cleaned?.definitionEn, 'unit of information = 1024 bytes');
  assert.equal(resKb.cleaned?.llmConfidence, 'medium');
  assert.ok(!resKb.cleaned?.flags.includes('THI-01_UNALIGNED_GLOSS_EN'));
});

test('3. en:thichhoc:meta is preserved verbatim as attribution_meta', () => {
  const rawIndex = makeThichHocRawIndex();
  const meta: ExtractedSourceRecord = {
    id: 'en:thichhoc:meta',
    headword: 'thichhoc',
    normalizedHeadword: 'thichhoc',
    partOfSpeech: null,
    meaningVi: 'Từ điển Anh-Việt thichhoc.com (CC BY-SA 4.0)',
    definitionEn: null,
    exampleEn: null,
    exampleVi: null,
    ipa: null,
    variants: ['thichhoc-dict', 'thichhoc.com'],
    source: { repository: 'thichhoc-dict', license: 'CC BY-SA 4.0' },
  };
  const cleaned = cleanExtractedRecord(meta, { thichhocRawById: rawIndex }).cleaned!;
  const merged = mergeCanonicalEntries([cleaned]);
  assert.equal(merged.entries.length, 1);
  assert.equal(merged.entries[0].recordType, 'attribution_meta');
  assert.equal(merged.entries[0].originalId, 'en:thichhoc:meta');
  assert.deepEqual(merged.entries[0].headwordAliases, ['thichhoc-dict', 'thichhoc.com']);
});

test('4. adverb -er/-est leak guard filters ad->adder/ader/adest while keeping fast->faster/fastest', () => {
  assert.equal(isValidAdverbComparativeVariant('ad', 'adder'), false);
  assert.equal(isValidAdverbComparativeVariant('aft', 'after'), false);
  assert.equal(isValidAdverbComparativeVariant('fast', 'faster'), true);
  assert.equal(isValidAdverbComparativeVariant('fast', 'fastest'), true);
  assert.equal(isValidAdverbComparativeVariant('well', 'better'), true);
});

test('5. skypediacode synthetic template examples are flagged without discarding natural/curated examples', () => {
  assert.equal(isSyntheticSkypediaExample('She saw the acorn yesterday.'), true);
  assert.equal(isSyntheticSkypediaExample('They kick the bucket the data carefully.'), true);
  assert.equal(isSyntheticSkypediaExample('People say tbt in old texts.'), true);
  assert.equal(isSyntheticSkypediaExample('A small acorn fell near my shoe.'), false);
  assert.equal(
    isSyntheticSkypediaExample('You must stop smoking if you want to stay healthy.'),
    false
  );
});

test('6. skypediacode domain markup, unbalanced brackets, and corrupted OCR handling', () => {
  const cleanDomain = cleanSkypediaDomainMarkup('<động> cá tráp.');
  assert.equal(cleanDomain.hadMarkup, true);
  assert.equal(cleanDomain.isCorrupted, false);
  assert.equal(cleanDomain.cleaned, '(động) cá tráp.');

  const emptyAfterStrip = cleanSkypediaDomainMarkup('Xem [[|]]');
  assert.equal(emptyAfterStrip.isCorrupted, true);

  const validStandaloneNhu = cleanSkypediaDomainMarkup('Như.');
  assert.equal(validStandaloneNhu.hadMarkup, false);
  assert.equal(validStandaloneNhu.isCorrupted, false);
  assert.equal(validStandaloneNhu.cleaned, 'Như.');

  const ocrCorrupt = cleanSkypediaDomainMarkup('Ghuậy ngốc [[oành[stu:p]]].');
  assert.equal(ocrCorrupt.isCorrupted, true);

  assert.equal(hasUnbalancedBrackets('Lòng trung thành (nghĩa đen)).'), true);
  assert.equal(hasUnbalancedBrackets('Lòng trung thành (nghĩa đen).'), false);
});

test('7. skypediacode OVDP GPLv2 / HND legal hold provenance is retained on every skypedia sourceRef', () => {
  const skyRecord: ExtractedSourceRecord = {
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
  };
  const res = cleanExtractedRecord(skyRecord, {
    skypediaPronRegion: { ipa: '/ˈeɪkɔːn/', region: 'uk', rawRegion: 'BrE' },
  });
  assert.equal(res.cleaned?.legalHoldStatus, 'unresolved_ovdp_gplv2_and_hnd_hold');
  assert.equal(res.cleaned?.ipaRegion, 'uk');
  assert.equal(res.cleaned?.isSyntheticG2P, 'unknown');
  assert.ok(res.cleaned?.flags.includes('SKY-08_UNRESOLVED_PROVENANCE_HOLD'));
  assert.ok(res.cleaned?.flags.includes('SKY-02_IPA_SYNTHETIC_G2P_UNKNOWN'));
});

test('8. case-distinct collisions (Bush/bush, AD/ad) remain separate canonical entries', () => {
  const bushUpper = cleanExtractedRecord({
    id: 'koreader-en-vi:bush:proper_noun:01',
    headword: 'Bush',
    normalizedHeadword: 'bush',
    partOfSpeech: 'proper_noun',
    meaningVi: 'Bush (họ)',
    definitionEn: 'A surname.',
    exampleEn: null,
    exampleVi: null,
    ipa: '/bʊʃ/',
    variants: [],
    source: { repository: 'koreader-dicts', license: 'CC BY-SA 4.0' },
  }).cleaned!;

  const bushLower = cleanExtractedRecord({
    id: 'koreader-en-vi:bush:noun:01',
    headword: 'bush',
    normalizedHeadword: 'bush',
    partOfSpeech: 'noun',
    meaningVi: 'bụi cây',
    definitionEn: 'A woody plant.',
    exampleEn: null,
    exampleVi: null,
    ipa: '/bʊʃ/',
    variants: ['bushes'],
    source: { repository: 'koreader-dicts', license: 'CC BY-SA 4.0' },
  }).cleaned!;

  const merged = mergeCanonicalEntries([bushUpper, bushLower]);
  assert.equal(merged.entries.length, 2);
  assert.deepEqual(
    merged.entries.map((e) => [e.headword, e.partOfSpeech]),
    [
      ['bush', 'noun'],
      ['Bush', 'proper_noun'],
    ]
  );
  assert.ok(merged.entries[0].qualityFlags.includes('KOR-01_CASE_COLLISION_PRESERVED'));
});

test('9. proper_noun promotion aligns Achilles (proper_noun + noun) into canonical Achilles proper_noun', () => {
  const rawIndex = makeThichHocRawIndex();
  const korAchilles = cleanExtractedRecord({
    id: 'koreader-en-vi:achilles:proper_noun:01',
    headword: 'Achilles',
    normalizedHeadword: 'achilles',
    partOfSpeech: 'proper_noun',
    meaningVi: 'A-sin',
    definitionEn: 'A male given name from Ancient Greek.',
    exampleEn: null,
    exampleVi: null,
    ipa: '/əˈkɪliːz/',
    variants: ['Achilleus'],
    source: { repository: 'koreader-dicts', license: 'CC BY-SA 4.0' },
  }).cleaned!;

  const thiAchilles = cleanExtractedRecord(
    {
      id: 'en:achilles:n',
      headword: 'achilles',
      normalizedHeadword: 'achilles',
      partOfSpeech: 'noun',
      meaningVi: 'Achilles (anh hùng Hy Lạp trong Iliad)',
      definitionEn: 'a mythical Greek hero of the Iliad',
      exampleEn: null,
      exampleVi: null,
      ipa: '/əˈkɪliz/',
      variants: ['achilleses'],
      source: { repository: 'thichhoc-dict', license: 'CC BY-SA 4.0' },
    },
    { thichhocRawById: rawIndex }
  ).cleaned!;

  const merged = mergeCanonicalEntries([korAchilles, thiAchilles]);
  assert.equal(merged.entries.length, 1);
  assert.equal(merged.entries[0].headword, 'Achilles');
  assert.equal(merged.entries[0].partOfSpeech, 'proper_noun');
  assert.deepEqual(merged.entries[0].originalPartOfSpeech, ['noun', 'proper_noun']);
  assert.ok(merged.entries[0].qualityFlags.includes('MRG-02_POS_PROMOTED_PROPER_NOUN'));
  assert.equal(merged.entries[0].pronunciations.length, 2);
});

test('10. self-echo with definitionEn is retained & flagged; self-echo without definitionEn is quarantined', () => {
  const withDef = cleanExtractedRecord({
    id: 'koreader-en-vi:abkhazia:proper_noun:01',
    headword: 'Abkhazia',
    normalizedHeadword: 'abkhazia',
    partOfSpeech: 'proper_noun',
    meaningVi: 'Abkhazia',
    definitionEn: 'A republic in the Caucasus.',
    exampleEn: null,
    exampleVi: null,
    ipa: null,
    variants: [],
    source: { repository: 'koreader-dicts', license: 'CC BY-SA 4.0' },
  });
  assert.ok(withDef.cleaned);
  assert.equal(withDef.quarantined.length, 0);
  assert.ok(withDef.cleaned.flags.includes('KOR-02_SELF_ECHO_WITH_DEF'));

  const noDef = cleanExtractedRecord({
    id: 'koreader-en-vi:foo:noun:01',
    headword: 'foo',
    normalizedHeadword: 'foo',
    partOfSpeech: 'noun',
    meaningVi: 'foo',
    definitionEn: null,
    exampleEn: null,
    exampleVi: null,
    ipa: null,
    variants: [],
    source: { repository: 'koreader-dicts', license: 'CC BY-SA 4.0' },
  });
  assert.equal(noDef.cleaned, null);
  assert.equal(noDef.quarantined.length, 1);
});

test('11. Braille variants and adverb leaks are quarantined from inflections', () => {
  const rawIndex = makeThichHocRawIndex();
  const korBraille = cleanExtractedRecord({
    id: 'koreader-en-vi:ation:suffix:01',
    headword: '-ation',
    normalizedHeadword: '-ation',
    partOfSpeech: 'suffix',
    meaningVi: 'hậu tố danh từ',
    definitionEn: 'Forming nouns of action.',
    exampleEn: null,
    exampleVi: null,
    ipa: null,
    variants: ['⠠⠝', 'ations'],
    source: { repository: 'koreader-dicts', license: 'CC BY-SA 4.0' },
  });
  assert.equal(korBraille.quarantined.length, 1);
  assert.equal(korBraille.quarantined[0].reasonCode, 'KOR-03_BRAILLE_VARIANT_EXCLUDED');
  assert.deepEqual(korBraille.cleaned?.variants, ['ations']);

  const thiAdvLeak = cleanExtractedRecord(
    {
      id: 'en:ad:adv',
      headword: 'ad',
      normalizedHeadword: 'ad',
      partOfSpeech: 'adverb',
      meaningVi: 'sau Công nguyên',
      definitionEn: 'in the Christian era',
      exampleEn: null,
      exampleVi: null,
      ipa: null,
      variants: ['adder'],
      source: { repository: 'thichhoc-dict', license: 'CC BY-SA 4.0' },
    },
    { thichhocRawById: rawIndex }
  );
  assert.equal(thiAdvLeak.quarantined.length, 1);
  assert.equal(thiAdvLeak.quarantined[0].reasonCode, 'THI-03_ADV_INFLECTION_LEAK');
  assert.deepEqual(thiAdvLeak.cleaned?.variants, []);
});

test('12. koreader .syn variants split cleanly into canonical vs broad_lookup tiers', () => {
  const rawIndex = makeThichHocRawIndex();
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

  const thiAcorn = cleanExtractedRecord(
    {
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
    },
    { thichhocRawById: rawIndex }
  ).cleaned!;

  const merged = mergeCanonicalEntries([korAcorn, thiAcorn]);
  const infls = buildCanonicalInflections([korAcorn, thiAcorn], merged.recordIdToEntryId);
  const korAcorns = infls.find(
    (i) => i.sourceRepo === 'koreader-en-vi' && i.normalizedVariant === 'acorns'
  );
  const korAchorn = infls.find(
    (i) => i.sourceRepo === 'koreader-en-vi' && i.normalizedVariant === 'achorn'
  );
  assert.equal(korAcorns?.qualityTier, 'canonical');
  assert.equal(korAcorns?.variantType, 'shared_inflection');
  assert.equal(korAchorn?.qualityTier, 'broad_lookup');
  assert.equal(korAchorn?.variantType, 'rule_overgenerated');
  assert.ok(merged.entries.some((e) => e.id === korAchorn?.canonicalEntryId));
});

test('13. equivalent Vietnamese meanings merge with complementary English definitions while distinct senses stay separate', () => {
  assert.equal(areVietnameseMeaningsEquivalent('Bàn tính.', 'bàn tính'), true);
  assert.equal(areVietnameseMeaningsEquivalent('bến xe, trạm', 'dấu chấm câu'), false);

  const rawIndex = makeThichHocRawIndex();
  const kor = cleanExtractedRecord({
    id: 'koreader-en-vi:acorn:noun:01',
    headword: 'acorn',
    normalizedHeadword: 'acorn',
    partOfSpeech: 'noun',
    meaningVi: 'hạt sồi',
    definitionEn: 'The fruit of the oak, being an oval nut growing in a woody cup.',
    exampleEn: null,
    exampleVi: null,
    ipa: '/ˈeɪ.kɔɹn/',
    variants: ['acorns'],
    source: { repository: 'koreader-dicts', license: 'CC BY-SA 4.0' },
  }).cleaned!;

  const thi = cleanExtractedRecord(
    {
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
    },
    { thichhocRawById: rawIndex }
  ).cleaned!;

  const skyOutlier = cleanExtractedRecord(
    {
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
    },
    { skypediaPronRegion: { ipa: '/ˈeɪkɔːn/', region: 'uk', rawRegion: 'BrE' } }
  ).cleaned!;

  const merged = mergeCanonicalEntries([skyOutlier, thi, kor]);
  assert.equal(merged.entries.length, 1);
  const entry = merged.entries[0];
  assert.equal(entry.senses.length, 2);
  // Consensus sense ranks #1 with both English definitions preserved
  assert.equal(entry.senses[0].meaningVi, 'hạt sồi');
  assert.equal(entry.senses[0].agreementCount, 2);
  assert.equal(entry.senses[0].englishDefinitions.length, 2);
  // Isolated skypedia outlier stays separate and flagged
  assert.equal(entry.senses[1].meaningVi, 'Quả đầu.');
  assert.equal(entry.senses[1].isIsolatedOutlier, true);
  assert.ok(entry.senses[1].qualityFlags.includes('MRG-03_ISOLATED_OUTLIER_MEANING'));
  // Pronunciations keep UK /ˈeɪkɔːn/ and US /ˈeɪ.kɔɹn/ (with syllable dot preserved for /ˈeɪkɔɹn/ == /ˈeɪ.kɔɹn/)
  assert.equal(normalizePhonemicIpa('/ˈeɪ.kɔɹn/'), normalizePhonemicIpa('/ˈeɪkɔɹn/'));
  assert.equal(entry.pronunciations.length, 2);
  assert.ok(entry.qualityFlags.includes('MRG-01_IPA_DIALECT_OR_VARIANT_CONFLICT'));
});

test('14. deterministic IDs & sorting remain invariant under shuffled input order', () => {
  const rawIndex = makeThichHocRawIndex();
  const records = [
    cleanExtractedRecord({
      id: 'koreader-en-vi:acorn:noun:01',
      headword: 'acorn',
      normalizedHeadword: 'acorn',
      partOfSpeech: 'noun',
      meaningVi: 'hạt sồi',
      definitionEn: 'The fruit of the oak.',
      exampleEn: null,
      exampleVi: null,
      ipa: '/ˈeɪ.kɔɹn/',
      variants: ['acorns'],
      source: { repository: 'koreader-dicts', license: 'CC BY-SA 4.0' },
    }).cleaned!,
    cleanExtractedRecord(
      {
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
      },
      { thichhocRawById: rawIndex }
    ).cleaned!,
    cleanExtractedRecord({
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
    }).cleaned!,
  ];

  const runA = mergeCanonicalEntries(records);
  const runB = mergeCanonicalEntries([...records].reverse());
  assert.deepEqual(runA.entries, runB.entries);
  assert.ok(runA.entries[0].id.startsWith('le4a:entry:'));
  assert.ok(runA.entries[0].senses[0].id.startsWith('le4a:sense:'));
  assert.equal(
    deterministicSha1Id('le4a:entry', 'acorn\0acorn\0noun'),
    runA.entries[0].id
  );
});
