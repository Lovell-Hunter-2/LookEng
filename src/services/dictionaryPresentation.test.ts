import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildInflectionDisplayInfo,
  buildPronunciationDisplayItems,
  extractDefaultDisplayMeaning,
  groupEnEntriesByPos,
  groupViSensesByPos,
} from './dictionaryPresentation';
import type { EnLookupResponse, ViLookupResponse } from '../types';

test('1. Single POS with multiple meanings groups into one POS section without repeating POS', () => {
  const viSenses: ViLookupResponse['senses'] = [
    { partOfSpeech: 'Danh từ', meaningVi: 'quả táo', examples: [] },
    { partOfSpeech: 'danh từ', meaningVi: 'cây táo', examples: [] },
    { partOfSpeech: 'Danh từ', meaningVi: 'đồng tử (mắt)', examples: [] },
  ];

  const groupedVi = groupViSensesByPos(viSenses);
  assert.equal(groupedVi.groups.length, 1);
  assert.equal(groupedVi.isSinglePos, true);
  assert.equal(groupedVi.hasMultiplePos, false);
  assert.equal(groupedVi.groups[0].partOfSpeech, 'Danh từ');
  assert.deepEqual(
    groupedVi.groups[0].senses.map((s) => s.meaningVi),
    ['quả táo', 'cây táo', 'đồng tử (mắt)']
  );

  // Also verifies split EN entries sharing identical POS merge cleanly into one POS section
  const enEntries: EnLookupResponse['entries'] = [
    {
      partOfSpeech: 'noun',
      pronunciations: { uk: { ipa: '/ˈæp.əl/', audio: null }, us: { ipa: '/ˈæp.əl/', audio: null } },
      senses: [{ definition: 'A round fruit.', examples: [], synonyms: [], labels: [] }],
    },
    {
      partOfSpeech: 'Noun',
      pronunciations: { uk: { ipa: null, audio: null }, us: { ipa: null, audio: null } },
      senses: [{ definition: 'The tree bearing apples.', examples: [], synonyms: [], labels: [] }],
    },
  ];
  const groupedEn = groupEnEntriesByPos(enEntries);
  assert.equal(groupedEn.groups.length, 1);
  assert.equal(groupedEn.isSinglePos, true);
  assert.equal(groupedEn.groups[0].senses.length, 2);
});

test('2. Multiple POS groups deterministically in first-seen order and preserves expand limit counts', () => {
  const viSenses: ViLookupResponse['senses'] = [
    { partOfSpeech: 'Danh từ', meaningVi: 'cuộc chạy', examples: [] },
    { partOfSpeech: 'Động từ', meaningVi: 'chạy', examples: [] },
    { partOfSpeech: 'Danh từ', meaningVi: 'lượt chạy', examples: [] },
    { partOfSpeech: 'Động từ', meaningVi: 'vận hành', examples: [] },
    { partOfSpeech: 'Tính từ', meaningVi: 'chạy liên tục', examples: [] },
  ];

  const limited = groupViSensesByPos(viSenses, { limit: 3 });
  assert.equal(limited.totalCount, 5);
  assert.equal(limited.visibleCount, 3);
  assert.equal(limited.hasMore, true);
  assert.equal(limited.remainingCount, 2);
  assert.equal(limited.hasMultiplePos, true);
  assert.equal(limited.isSinglePos, false);
  assert.deepEqual(
    limited.groups.map((g) => g.partOfSpeech),
    ['Danh từ', 'Động từ']
  );
  assert.deepEqual(
    limited.groups[0].senses.map((s) => s.meaningVi),
    ['cuộc chạy', 'lượt chạy']
  );
  assert.deepEqual(
    limited.groups[1].senses.map((s) => s.meaningVi),
    ['chạy']
  );
});

test('3. Missing POS falls back gracefully without guessing any part of speech', () => {
  const viSenses: ViLookupResponse['senses'] = [
    { partOfSpeech: '', meaningVi: 'vàng', examples: [] },
    { partOfSpeech: 'unknown', meaningVi: 'màu vàng kim', examples: [] },
  ];

  const grouped = groupViSensesByPos(viSenses);
  assert.equal(grouped.groups.length, 1);
  assert.equal(grouped.isSinglePos, false);
  assert.equal(grouped.groups[0].partOfSpeech, null);
  assert.equal(grouped.groups[0].posKey, '__missing__');
  assert.equal(grouped.groups[0].senses.length, 2);
});

test('4. Missing phonetic/audio hides naturally with no fake placeholder and avoids duplicating general IPA', () => {
  const noPronEn: EnLookupResponse = {
    word: 'widget',
    entries: [
      {
        partOfSpeech: 'noun',
        pronunciations: { uk: { ipa: null, audio: null }, us: { ipa: null, audio: null } },
        senses: [{ definition: 'A small gadget.', examples: [], synonyms: [], labels: [] }],
      },
    ],
    sources: [],
  };
  assert.deepEqual(buildPronunciationDisplayItems(noPronEn), []);
  assert.deepEqual(buildPronunciationDisplayItems(null), []);

  // General identical UK & US IPA collapses into one shared pronunciation item
  const sharedIpaEn: EnLookupResponse = {
    word: 'hello',
    entries: [
      {
        partOfSpeech: 'interjection',
        pronunciations: { uk: { ipa: '/həˈləʊ/', audio: null }, us: { ipa: '/həˈləʊ/', audio: null } },
        senses: [{ definition: 'A greeting.', examples: [], synonyms: [], labels: [] }],
      },
    ],
    sources: [],
  };
  const sharedItems = buildPronunciationDisplayItems(sharedIpaEn);
  assert.equal(sharedItems.length, 1);
  assert.equal(sharedItems[0].id, 'shared');
  assert.equal(sharedItems[0].ipa, '/həˈləʊ/');

  // Scans later entries if entry[0] lacks phonetic and preserves audio-only without fake IPA text
  const laterEntryAudioOnly: EnLookupResponse = {
    word: 'schedule',
    entries: [
      {
        partOfSpeech: 'noun',
        pronunciations: { uk: { ipa: null, audio: null }, us: { ipa: null, audio: null } },
        senses: [{ definition: 'A plan.', examples: [], synonyms: [], labels: [] }],
      },
      {
        partOfSpeech: 'verb',
        pronunciations: {
          uk: { ipa: '/ˈʃedʒ.uːl/', audio: 'https://example.com/uk.mp3' },
          us: { ipa: 'Phát âm', audio: 'https://example.com/us.mp3' },
        },
        senses: [{ definition: 'To plan.', examples: [], synonyms: [], labels: [] }],
      },
    ],
    sources: [],
  };
  const items = buildPronunciationDisplayItems(laterEntryAudioOnly);
  assert.equal(items.length, 2);
  assert.equal(items[0].id, 'uk');
  assert.equal(items[0].ipa, '/ˈʃedʒ.uːl/');
  assert.equal(items[1].id, 'us');
  assert.equal(items[1].ipa, null);
  assert.equal(items[1].audio, 'https://example.com/us.mp3');
});

test('5. Missing English definition or missing Vietnamese meaning renders gracefully without crashing', () => {
  const mixed: ViLookupResponse['senses'] = [
    {
      partOfSpeech: 'Danh từ',
      meaningVi: 'cái bàn',
      examples: [],
    },
    {
      partOfSpeech: 'Động từ',
      meaningVi: '',
      definitionEn: 'To postpone consideration of a proposal.',
      isPendingTranslation: true,
      examples: [],
    },
  ];

  const grouped = groupViSensesByPos(mixed);
  assert.equal(grouped.groups.length, 2);
  assert.equal(grouped.groups[0].senses[0].meaningVi, 'cái bàn');
  assert.equal(grouped.groups[0].senses[0].definitionEn, null);
  assert.equal(grouped.groups[1].senses[0].meaningVi, '');
  assert.equal(grouped.groups[1].senses[0].definitionEn, 'To postpone consideration of a proposal.');
  assert.equal(grouped.groups[1].senses[0].isPendingTranslation, true);
});

test('6. Empty or placeholder meanings are neutralized and empty senses do not produce empty POS shells', () => {
  const viResponse: ViLookupResponse = {
    word: 'age',
    senses: [
      {
        partOfSpeech: 'Động từ',
        meaningVi: 'no exact matching verb',
        examples: [],
      },
      {
        partOfSpeech: 'Động từ',
        meaningVi: 'no exact matching verb',
        definitionEn: 'To grow older over time.',
        examples: [],
      },
      {
        partOfSpeech: 'Danh từ',
        meaningVi: '   ',
        examples: [],
      },
      {
        partOfSpeech: 'Danh từ',
        meaningVi: 'tuổi tác',
        examples: [],
      },
    ],
    sources: [],
  };

  const grouped = groupViSensesByPos(viResponse.senses);
  assert.equal(grouped.totalCount, 2);
  assert.equal(grouped.groups.length, 2);
  assert.equal(grouped.groups[0].partOfSpeech, 'Động từ');
  assert.equal(grouped.groups[0].senses[0].meaningVi, '');
  assert.equal(grouped.groups[0].senses[0].definitionEn, 'To grow older over time.');
  assert.equal(grouped.groups[1].partOfSpeech, 'Danh từ');
  assert.equal(grouped.groups[1].senses[0].meaningVi, 'tuổi tác');

  // Default saved meaning skips placeholder sense cleanly
  const defaultMeaning = extractDefaultDisplayMeaning(
    {
      word: 'age',
      senses: [
        { partOfSpeech: 'Động từ', meaningVi: 'no exact matching verb', examples: [] },
        { partOfSpeech: 'Danh từ', meaningVi: 'tuổi tác', examples: [] },
      ],
      sources: [],
    },
    null
  );
  assert.equal(defaultMeaning, 'tuổi tác');
});

test('7. Inflection relation clarity and safe deduplication of word forms', () => {
  const infoFromInflection = buildInflectionDisplayInfo({
    headword: 'run',
    matchedInflection: { variant: 'running', lemma: 'run' },
    wordForms: ['Running', 'running', 'ran', 'RAN', 'run', 'runs', '  runs  '],
  });

  assert.ok(infoFromInflection.relation);
  assert.equal(infoFromInflection.relation.variant, 'running');
  assert.equal(infoFromInflection.relation.lemma, 'run');
  assert.equal(infoFromInflection.relation.showQueryVariant, true);
  assert.equal(infoFromInflection.relation.lemmaClickable, false);
  assert.deepEqual(infoFromInflection.wordForms, ['Running', 'ran', 'runs']);

  const infoClickableLemma = buildInflectionDisplayInfo({
    headword: 'ran',
    matchedInflection: { variant: 'ran', lemma: 'run' },
  });
  assert.ok(infoClickableLemma.relation);
  assert.equal(infoClickableLemma.relation.lemmaClickable, true);
});

test('8. Rich entry separates meaningVi, definitionVi usage note, definitionEn, labels, and deduplicated examples', () => {
  const richSenses: Array<ViLookupResponse['senses'][number] & { labels?: string[] }> = [
    {
      partOfSpeech: 'Cụm động từ',
      meaningVi: 'từ bỏ',
      definitionVi: 'Ngừng làm hoặc theo đuổi một thói quen hay việc gì đó',
      definitionEn: 'To stop doing or having something.',
      labels: ['B1', 'Thân mật', 'b1'],
      examples: [
        { en: 'Never give up.', vi: 'Đừng bao giờ bỏ cuộc.' },
        { en: 'Never give up.', vi: 'Đừng bao giờ bỏ cuộc.' },
        { en: 'She gave up smoking.', vi: 'Cô ấy đã bỏ hút thuốc.' },
      ],
    },
  ];

  const grouped = groupViSensesByPos(richSenses);
  assert.equal(grouped.groups.length, 1);
  const s = grouped.groups[0].senses[0];
  assert.equal(s.meaningVi, 'từ bỏ');
  assert.equal(s.definitionVi, 'Ngừng làm hoặc theo đuổi một thói quen hay việc gì đó');
  assert.equal(s.definitionEn, 'To stop doing or having something.');
  assert.deepEqual(s.labels, ['B1', 'Thân mật']);
  assert.equal(s.examples.length, 2);
});

test('9. Safe presentation deduplication merges exact duplicates while preserving distinct short senses', () => {
  const senses: ViLookupResponse['senses'] = [
    {
      partOfSpeech: 'Động từ',
      meaningVi: 'chạy',
      examples: [{ en: 'He runs fast.', vi: 'Anh ấy chạy nhanh.' }],
    },
    {
      partOfSpeech: 'động từ',
      meaningVi: 'chạy',
      examples: [{ en: 'He runs fast.', vi: 'Anh ấy chạy nhanh.' }, { en: 'Run home!', vi: 'Chạy về nhà!' }],
    },
    {
      partOfSpeech: 'Động từ',
      meaningVi: 'vận hành',
      examples: [],
    },
    {
      partOfSpeech: 'Động từ',
      meaningVi: 'điều hành',
      examples: [],
    },
  ];

  const grouped = groupViSensesByPos(senses);
  assert.equal(grouped.totalCount, 3);
  assert.deepEqual(
    grouped.groups[0].senses.map((s) => s.meaningVi),
    ['chạy', 'vận hành', 'điều hành']
  );
  assert.equal(grouped.groups[0].senses[0].examples.length, 2);
});

test('10. UI components avoid fake "Phát âm" IPA placeholders and headword truncation classes', () => {
  const dictResultSrc = fs.readFileSync(
    path.resolve('src/components/DictionaryResult.tsx'),
    'utf8'
  );
  const popoverSrc = fs.readFileSync(
    path.resolve('src/components/StoryWordPopover.tsx'),
    'utf8'
  );

  assert.equal(dictResultSrc.includes("ukPron?.ipa || 'Phát âm'"), false);
  assert.equal(dictResultSrc.includes("usPron?.ipa || 'Phát âm'"), false);
  assert.equal(dictResultSrc.includes('groupViSensesByPos'), true);
  assert.equal(dictResultSrc.includes('groupEnEntriesByPos'), true);
  assert.equal(dictResultSrc.includes('break-words'), true);

  assert.equal(popoverSrc.includes('groupViSensesByPos'), true);
  assert.equal(popoverSrc.includes('groupEnEntriesByPos'), true);
  assert.equal(popoverSrc.includes('font-display text-lg font-extrabold leading-tight truncate'), false);
});

test('11. Presentation preserves primary-before-supplemental order and merges provenance on exact duplicate senses', () => {
  const viSenses: ViLookupResponse['senses'] = [
    {
      partOfSpeech: 'Danh từ',
      meaningVi: 'bờ sông',
      isSupplemental: true,
      provenance: [
        {
          sourceId: 'kor:bank',
          sourceRepo: 'koreader-en-vi',
          sourceRecordId: 'kor:bank',
          license: 'CC BY-SA 4.0',
        },
      ],
      examples: [],
    },
    {
      partOfSpeech: 'Danh từ',
      meaningVi: 'ngân hàng',
      isSupplemental: false,
      provenance: [
        {
          sourceId: 'online:bank',
          sourceRepo: 'Tra Câu',
          license: 'CC BY-SA',
        },
      ],
      examples: [],
    },
    {
      partOfSpeech: 'Danh từ',
      meaningVi: 'ngân hàng',
      isSupplemental: true,
      provenance: [
        {
          sourceId: 'thichhoc:bank',
          sourceRepo: 'thichhoc-dict',
          sourceRecordId: 'en:bank:n',
          license: 'CC BY-SA 4.0',
        },
      ],
      examples: [],
    },
  ];

  const grouped = groupViSensesByPos(viSenses);
  assert.equal(grouped.groups.length, 1);
  assert.equal(grouped.groups[0].senses.length, 2);
  // Primary sense stays first even if a supplemental sense appeared earlier
  assert.equal(grouped.groups[0].senses[0].meaningVi, 'ngân hàng');
  assert.equal(grouped.groups[0].senses[0].isSupplemental, undefined);
  assert.equal(grouped.groups[0].senses[0].provenance?.length, 2);
  assert.equal(grouped.groups[0].senses[1].meaningVi, 'bờ sông');
  assert.equal(grouped.groups[0].senses[1].isSupplemental, true);
});

