import assert from 'node:assert/strict';
import test from 'node:test';
import { PHRASES_LIBRARY } from '../data/phrases';
import {
  applyVocabSm2Review,
  buildReviewQueues,
  buildUnifiedEntriesFromLegacy,
  buildVocabEntryId,
  computeVocabDashboardStats,
  deriveLearningStatus,
  extractSaveInputFromDictionary,
  filterAndSortVocabEntries,
  inferVocabEntryType,
  mergeVocabEntry,
  normalizeVocabTerm,
  resolveVocabSourceLink,
} from './vocabFlowCore';
import type { EnLookupResponse, ViLookupResponse } from '../types';

test('normalizeVocabTerm normalizes case/whitespace/smart quotes without stemming phrases', () => {
  assert.equal(normalizeVocabTerm('  Look   After  '), 'look after');
  assert.equal(normalizeVocabTerm('It’s “worth” it'), "it's \"worth\" it");
  assert.notEqual(buildVocabEntryId('look'), buildVocabEntryId('look after'));
  assert.notEqual(buildVocabEntryId('look after'), buildVocabEntryId('look into'));
  assert.notEqual(buildVocabEntryId('look after'), buildVocabEntryId('look forward to'));
});

test('inferVocabEntryType preserves phrasal verbs, collocations, and expressions as whole units', () => {
  assert.equal(inferVocabEntryType('look after'), 'phrasal verb');
  assert.equal(inferVocabEntryType('make a decision'), 'collocation');
  assert.equal(inferVocabEntryType('resilience'), 'word');
  assert.equal(inferVocabEntryType('once in a blue moon'), 'expression');
});

test('mergeVocabEntry deduplicates repeated saves, upgrades richer metadata, appends unique sources, and preserves SM-2 state', () => {
  const t0 = 1_700_000_000_000;
  const { entry: created, action: a1 } = mergeVocabEntry(
    undefined,
    {
      term: 'Look After',
      meaningVi: 'chăm sóc',
      sourceRef: {
        kind: 'reading',
        sourceId: 's1',
        label: 'Truyện: Morning Walk',
        contextSnippet: 'She has to look after her younger brother.',
        route: '/stories?story=s1',
      },
    },
    t0
  );

  assert.equal(a1, 'created');
  assert.equal(created.id, 'vocab:look after');
  assert.equal(created.type, 'phrasal verb');
  assert.equal(created.learningStatus, 'new');
  assert.equal(created.sourceReferences.length, 1);

  // Simulate user reviewing this item and advancing SM-2 progress
  const reviewed = applyVocabSm2Review(created, 4, t0 + 1000);
  const reviewedTwice = applyVocabSm2Review(reviewed, 5, t0 + 86_400_000);
  assert.equal(reviewedTwice.reps, 2);
  assert.ok(reviewedTwice.interval >= 6);
  assert.equal(reviewedTwice.learningStatus, 'reviewing');

  // Re-save the same phrase from Shadowing with IPA & new example
  const { entry: merged, action: a2 } = mergeVocabEntry(
    reviewedTwice,
    {
      term: '  look   after ',
      pronunciation: '/lʊk ˈɑːftər/',
      exampleEn: 'Please look after my plants while I travel.',
      exampleVi: 'Làm ơn chăm sóc cây giúp tôi khi tôi đi du lịch.',
      notes: 'Đi kèm danh từ chỉ người hoặc vật.',
      sourceRef: {
        kind: 'shadowing',
        sourceId: 'sh-1',
        label: 'Shadowing: Daily Help',
        route: '/shadowing?script=sh-1',
      },
    },
    t0 + 200_000
  );

  assert.equal(a2, 'updated');
  assert.equal(merged.reps, reviewedTwice.reps);
  assert.equal(merged.interval, reviewedTwice.interval);
  assert.equal(merged.ease, reviewedTwice.ease);
  assert.equal(merged.nextReviewAt, reviewedTwice.nextReviewAt);
  assert.equal(merged.sourceReferences.length, 2);
  assert.equal(merged.notes, 'Đi kèm danh từ chỉ người hoặc vật.');
  assert.ok((merged.examples || []).length >= 2);

  // Saving the exact same source again reports duplicate without adding duplicate sourceReference
  const { entry: duped, action: a3 } = mergeVocabEntry(
    merged,
    {
      term: 'look after',
      sourceRef: {
        kind: 'shadowing',
        sourceId: 'sh-1',
        label: 'Shadowing: Daily Help',
        route: '/shadowing?script=sh-1',
      },
    },
    t0 + 300_000
  );
  assert.equal(a3, 'duplicate');
  assert.equal(duped.sourceReferences.length, 2);
});

test('applyVocabSm2Review transitions statuses accurately across SM-2 ratings', () => {
  const t0 = 1_700_000_000_000;
  const { entry } = mergeVocabEntry(undefined, { term: 'resilience', meaningVi: 'sự kiên cường' }, t0);
  assert.equal(entry.learningStatus, 'new');

  // Rating 0 ("Lại") resets reps to 0 and marks learning
  const missed = applyVocabSm2Review(entry, 0, t0 + 1000);
  assert.equal(missed.learningStatus, 'learning');
  assert.equal(missed.incorrectCount, 1);
  assert.equal(missed.reps, 0);

  // Consecutive good/easy grades transition to reviewing then mastered (reps >= 3 && interval >= 21)
  const r1 = applyVocabSm2Review(missed, 5, t0 + 2000);
  assert.equal(r1.learningStatus, 'reviewing');
  const r2 = applyVocabSm2Review(r1, 5, t0 + 3000);
  const r3 = applyVocabSm2Review(r2, 5, t0 + 4000);
  const r4 = applyVocabSm2Review(r3, 5, t0 + 5000);
  assert.ok(r4.reps >= 3 && r4.interval >= 21);
  assert.equal(r4.learningStatus, 'mastered');
  assert.equal(
    deriveLearningStatus({ reps: 3, lapses: 0, interval: 21, reviewCount: 3 }),
    'mastered'
  );
});

test('extractSaveInputFromDictionary extracts UK/US pronunciation, VI meaning, EN definition, and examples', () => {
  const enData: EnLookupResponse = {
    word: 'persistent',
    entries: [
      {
        partOfSpeech: 'adjective',
        pronunciations: {
          uk: { ipa: '/pəˈsɪs.tənt/', audio: 'https://example.com/uk.mp3' },
          us: { ipa: '/pərˈsɪs.tənt/', audio: 'https://example.com/us.mp3' },
        },
        senses: [
          {
            definition: 'Continuing firmly despite difficulty.',
            examples: [{ en: 'She was persistent in her studies.', vi: null }],
            synonyms: [],
            labels: [],
          },
        ],
      },
    ],
    sources: [],
  };

  const viData: ViLookupResponse = {
    word: 'persistent',
    senses: [
      {
        partOfSpeech: 'tính từ',
        meaningVi: 'kiên trì, bền bỉ',
        definitionVi: 'kiên trì, bền bỉ',
        definitionEn: 'Continuing firmly despite difficulty.',
        examples: [{ en: 'Persistent effort brings success.', vi: 'Nỗ lực bền bỉ mang lại thành công.' }],
      },
    ],
    sources: [],
  };

  const saveInput = extractSaveInputFromDictionary({
    word: 'persistent',
    enData,
    viData,
    sourceRef: { kind: 'dictionary', label: 'Tra từ: persistent', route: '/?q=persistent' },
  });

  assert.equal(saveInput.term, 'persistent');
  assert.equal(saveInput.meaningVi, 'kiên trì, bền bỉ');
  assert.equal(saveInput.ukPronunciation?.ipa, '/pəˈsɪs.tənt/');
  assert.equal(saveInput.usPronunciation?.audio, 'https://example.com/us.mp3');
  assert.equal(saveInput.partOfSpeech, 'tính từ');
  assert.ok((saveInput.examples || []).length >= 2);
});

test('filterAndSortVocabEntries, computeVocabDashboardStats, and buildReviewQueues work deterministically', () => {
  const now = 1_700_100_000_000;
  const { entry: e1 } = mergeVocabEntry(
    undefined,
    {
      term: 'break the ice',
      type: 'expression',
      meaningVi: 'phá vỡ sự ngượng ngùng',
      level: 'B1',
      isFavorite: true,
      sourceRef: { kind: 'idiom', label: 'Thành ngữ', route: '/idioms' },
    },
    now - 10_000
  );
  const { entry: e2 } = mergeVocabEntry(
    undefined,
    {
      term: 'take off',
      type: 'phrasal verb',
      meaningVi: 'cất cánh',
      level: 'A2',
      sourceRef: { kind: 'phrase', label: 'Phrases', route: '/phrases' },
    },
    now - 5_000
  );
  const e2Reviewed = applyVocabSm2Review(e2, 4, now - 4_000);

  const items = [e1, e2Reviewed];
  const filteredFavs = filterAndSortVocabEntries(items, { favoritesOnly: true }, now);
  assert.equal(filteredFavs.length, 1);
  assert.equal(filteredFavs[0].id, e1.id);

  const filteredDue = filterAndSortVocabEntries(items, { status: 'due' }, now);
  assert.equal(filteredDue.length, 1);
  assert.equal(filteredDue[0].id, e1.id);

  const stats = computeVocabDashboardStats(items, [], now);
  assert.equal(stats.total, 2);
  assert.equal(stats.dueCount, 1);
  assert.equal(stats.newCount, 1);
  assert.equal(stats.favoriteCount, 1);
  assert.equal(stats.recommendation.actionKind, 'review-due');

  const queues = buildReviewQueues(items, now);
  assert.equal(queues.due.length, 1);
  assert.equal(queues.newEntries.length, 1);
});

test('resolveVocabSourceLink validates static and dynamic IDs and avoids broken links', () => {
  const realPhrase = PHRASES_LIBRARY[0];
  const validPhrase = resolveVocabSourceLink({
    kind: 'phrase',
    sourceId: realPhrase.id,
    label: 'Phrases',
    route: `/phrases?q=${encodeURIComponent(realPhrase.phrase)}`,
    addedAt: 1,
  });
  assert.equal(validPhrase.valid, true);
  assert.equal(validPhrase.route, `/phrases?q=${encodeURIComponent(realPhrase.phrase)}`);

  const invalidStory = resolveVocabSourceLink({
    kind: 'reading',
    sourceId: 'deleted-ai-story-999',
    label: 'Truyện đã xóa',
    route: '/stories?story=deleted-ai-story-999',
    addedAt: 1,
  });
  assert.equal(invalidStory.valid, false);
  assert.equal(invalidStory.route, null);
  assert.ok(invalidStory.fallbackMessage);

  const dynamicAiStory = resolveVocabSourceLink(
    {
      kind: 'reading',
      sourceId: 'ai-story-1',
      label: 'Truyện AI',
      route: '/stories?story=ai-story-1',
      addedAt: 1,
    },
    { storyIds: new Set(['ai-story-1']) }
  );
  assert.equal(dynamicAiStory.valid, true);
});

test('buildUnifiedEntriesFromLegacy migrates cards, favorites, and listWords idempotently without losing SM-2 state', () => {
  const now = 1_700_200_000_000;
  const migrated = buildUnifiedEntriesFromLegacy(
    {
      vocabEntries: [],
      cards: [
        {
          cardKey: 'word:resilience',
          front: 'resilience',
          back: 'sự kiên cường',
          example: 'Resilience helps us recover. — Sự kiên cường giúp ta phục hồi.',
          source: 'Tra từ',
          ease: 2.6,
          interval: 12,
          reps: 3,
          lapses: 0,
          dueAt: now + 86_400_000,
        },
        {
          cardKey: 'irreg:go',
          front: 'go – went – gone',
          back: 'đi',
          source: 'Động từ bất quy tắc',
          ease: 2.5,
          interval: 0,
          reps: 0,
          lapses: 0,
          dueAt: now,
        },
      ],
      favorites: [
        {
          id: 'word:resilience',
          type: 'word',
          payload: { word: 'resilience', meaning: 'sự kiên cường' },
          addedAt: now - 1000,
        },
      ],
      lists: [{ id: 1, name: 'IELTS', createdAt: now - 2000 }],
      listWords: [
        {
          id: 10,
          listId: 1,
          word: 'resilience',
          meaningVi: 'sự kiên cường',
          notes: 'Band 8 word',
          addedAt: now - 500,
        },
      ],
    },
    now
  );

  assert.equal(migrated.length, 2);
  const resEntry = migrated.find((e) => e.id === 'vocab:resilience');
  assert.ok(resEntry);
  assert.equal(resEntry?.ease, 2.6);
  assert.equal(resEntry?.interval, 12);
  assert.equal(resEntry?.reps, 3);
  assert.equal(resEntry?.isFavorite, true);
  assert.equal(resEntry?.notes, 'Band 8 word');
  assert.ok((resEntry?.sourceReferences || []).length >= 2);

  // Re-running migration on already-migrated entries keeps count and state identical
  const migratedAgain = buildUnifiedEntriesFromLegacy(
    {
      vocabEntries: migrated,
      cards: [],
      favorites: [],
      lists: [],
      listWords: [],
    },
    now + 5000
  );
  assert.equal(migratedAgain.length, 2);
  assert.equal(migratedAgain[0].interval, migrated[0].interval);
});
