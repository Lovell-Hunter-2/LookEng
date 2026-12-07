import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  appendRecentMutationId,
  buildCloudLearningDayPayload,
  fromCloudVocabPayload,
  isDuplicateMutation,
  mergeVocabEntries,
  resolveLwwConflict,
  summarizeGuestSnapshot,
  toCloudSettingsPayload,
  toCloudVocabPayload,
  toSafeDocId,
} from './syncEngineCore';
import type { LearningActivityRecord, VocabEntry } from '../../types';

function makeVocab(partial: Partial<VocabEntry> = {}): VocabEntry {
  return {
    id: 'word:resilient',
    term: 'resilient',
    normalizedTerm: 'resilient',
    type: 'word',
    meaningVi: 'kiên cường',
    learningStatus: 'learning',
    createdAt: 1000,
    updatedAt: 2000,
    nextReviewAt: 5000,
    reviewCount: 2,
    correctCount: 2,
    incorrectCount: 0,
    ease: 2.5,
    interval: 3,
    reps: 2,
    lapses: 0,
    sourceReferences: [
      {
        kind: 'dictionary',
        label: 'Tra từ',
        addedAt: 1000,
      },
    ],
    ...partial,
  };
}

describe('Cloud Sync Engine Core', () => {
  it('generates Firestore-safe deterministic doc IDs matching ^[a-zA-Z0-9_-]+$', () => {
    const id1 = toSafeDocId('v', 'word:look after / up!');
    const id2 = toSafeDocId('v', 'word:look after / up!');
    const id3 = toSafeDocId('v', 'word:look after / down!');
    const unicodeId = toSafeDocId('h', 'lookup:en:tiếng việt @#$');

    assert.equal(id1, id2);
    assert.notEqual(id1, id3);
    assert.match(id1, /^[a-zA-Z0-9_-]{1,128}$/);
    assert.match(unicodeId, /^[a-zA-Z0-9_-]{1,128}$/);
  });

  it('tracks recent mutation IDs idempotently with strict max 20 bound', () => {
    let list: string[] = [];
    for (let i = 0; i < 25; i++) {
      list = appendRecentMutationId(list, `mut_${i}`, 20);
    }
    assert.equal(list.length, 20);
    assert.equal(isDuplicateMutation(list, 'mut_0'), false);
    assert.equal(isDuplicateMutation(list, 'mut_24'), true);
    list = appendRecentMutationId(list, 'mut_24', 20);
    assert.equal(list.filter((id) => id === 'mut_24').length, 1);
  });

  it('resolves LWW conflicts using clientUpdatedAt and revision tie-breaker', () => {
    assert.equal(resolveLwwConflict(2000, 1, 1500, 5), 'local');
    assert.equal(resolveLwwConflict(1500, 5, 2000, 1), 'remote');
    assert.equal(resolveLwwConflict(2000, 4, 2000, 2), 'local');
    assert.equal(resolveLwwConflict(2000, 2, 2000, 4), 'remote');
    assert.equal(resolveLwwConflict(2000, 3, 2000, 3), 'equal');
  });

  it('merges local and remote vocab entries preserving higher SM-2 progress and merged sourceRefs', () => {
    const local = makeVocab({
      updatedAt: 3000,
      reviewCount: 4,
      reps: 4,
      interval: 7,
      notes: 'local note',
      sourceReferences: [{ kind: 'dictionary', label: 'Dictionary', addedAt: 1000 }],
    });
    const remoteRaw = toCloudVocabPayload(
      'uid1',
      makeVocab({
        updatedAt: 2500,
        reviewCount: 2,
        reps: 2,
        isFavorite: true,
        sourceReferences: [{ kind: 'reading', sourceId: 's1', label: 'Story 1', addedAt: 1500 }],
      }),
      2,
      'mut_r'
    );

    const merged = mergeVocabEntries(local, remoteRaw);
    assert.equal(merged.notes, 'local note');
    assert.equal(merged.isFavorite, true);
    assert.equal(merged.reviewCount, 4);
    assert.equal(merged.interval, 7);
    assert.equal(merged.sourceReferences.length, 2);

    const roundTrip = fromCloudVocabPayload(remoteRaw);
    assert.equal(roundTrip.id, 'word:resilient');
  });

  it('deduplicates learning day activities across devices without dropping points', () => {
    const localActs: LearningActivityRecord[] = [
      {
        id: '2026-12-07::vocab_review::word:a',
        day: '2026-12-07',
        activityType: 'vocab_review',
        category: 'vocab',
        dedupKey: 'word:a',
        points: 3,
        createdAt: 100,
      },
      {
        id: '2026-12-07::grammar_learn::1',
        day: '2026-12-07',
        activityType: 'grammar_learn',
        category: 'quote_other',
        dedupKey: '1',
        points: 5,
        createdAt: 200,
      },
    ];
    const remoteActs = [
      {
        id: '2026-12-07::vocab_review::word:a',
        activityType: 'vocab_review' as const,
        category: 'vocab' as const,
        dedupKey: 'word:a',
        points: 3,
        createdAt: 100,
      },
      {
        id: '2026-12-07::reading_complete::story-1',
        activityType: 'reading_complete' as const,
        category: 'reading' as const,
        dedupKey: 'story-1',
        points: 10,
        createdAt: 300,
      },
    ];

    const payload = buildCloudLearningDayPayload(
      'uid1',
      '2026-12-07',
      localActs,
      remoteActs,
      { day: '2026-12-07', reviewed: 5 },
      7,
      3,
      'mut_day'
    );

    assert.equal(payload.actionCount, 3);
    assert.equal(payload.points, 18);
    assert.equal(payload.reviewed, 7);
    assert.equal(payload.categoryPoints.vocab, 3);
    assert.equal(payload.categoryPoints.reading, 10);
  });

  it('sanitizes settings payload and summarizes guest snapshot', () => {
    const settings = toCloudSettingsPayload(
      'uid1',
      {
        key: 'app',
        theme: 'light',
        lastDictTab: 'vi',
        defaultDictTab: 'en',
        fontSize: 'M',
        reduceMotion: true,
        aiOrder: ['gemini', 'groq', 'openrouter'],
      },
      1,
      'mut_s'
    );
    assert.equal(settings.aiOrder.length, 3);

    const summary = summarizeGuestSnapshot({
      vocab: [makeVocab()],
      favorites: [],
      history: [{ word: 'hello', lang: 'en', searchedAt: 10 }],
      lists: [],
      learningActivities: [],
      progressCount: 2,
    });
    assert.equal(summary.total, 4);
    assert.equal(summary.vocabCount, 1);
  });
});
