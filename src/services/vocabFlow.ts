import { db } from './db';
import { recordLearningActivity } from './learningActivity';
import { getTodayDayKey, type Sm2Grade } from './sm2';
import {
  applyVocabSm2Review,
  buildUnifiedEntriesFromLegacy,
  buildVocabEntryId,
  extractSaveInputFromDictionary,
  mergeVocabEntry,
  normalizeVocabTerm,
  type SaveVocabInput,
} from './vocabFlowCore';
import type { EnLookupResponse, ViLookupResponse, VocabEntry } from '../types';

export * from './vocabFlowCore';

let migrationCompleted = false;
let migrationPromise: Promise<void> | null = null;

async function readLookupMetadata(normTerm: string): Promise<Partial<SaveVocabInput>> {
  if (!normTerm) return {};
  const [enRec, viRec] = await Promise.all([
    db.lookups.get(`en:${normTerm}`),
    db.lookups.get(`vi:${normTerm}`),
  ]);
  const enData = enRec?.data as EnLookupResponse | undefined;
  const viData = viRec?.data as ViLookupResponse | undefined;
  if (!enData && !viData) return {};

  const extracted = extractSaveInputFromDictionary({
    word: normTerm,
    enData,
    viData,
  });
  return {
    meaningVi: extracted.meaningVi,
    definitionEn: extracted.definitionEn,
    pronunciation: extracted.pronunciation,
    ukPronunciation: extracted.ukPronunciation,
    usPronunciation: extracted.usPronunciation,
    partOfSpeech: extracted.partOfSpeech,
    exampleEn: extracted.exampleEn,
    exampleVi: extracted.exampleVi,
    examples: extracted.examples,
  };
}

/**
 * Migrates legacy db.cards, db.favorites (word), and db.listWords into unified db.vocabEntries.
 * Idempotent and preserves existing SM-2 intervals, due dates, eases, reps, and lapses.
 */
export async function migrateLegacyVocabularyToUnified(force = false): Promise<void> {
  if (migrationCompleted && !force) return;
  if (migrationPromise && !force) return migrationPromise;

  const run = (async () => {
    const [existingVocab, cards, favorites, lists, listWords] = await Promise.all([
      db.vocabEntries.toArray(),
      db.cards.toArray(),
      db.favorites.toArray(),
      db.lists.toArray(),
      db.listWords.toArray(),
    ]);

    const unified = buildUnifiedEntriesFromLegacy({
      vocabEntries: existingVocab,
      cards,
      favorites,
      lists,
      listWords,
    });

    // Hydrate entries lacking meaning/IPA from already-cached dictionary lookups (offline)
    const hydrated: VocabEntry[] = await Promise.all(
      unified.map(async (entry) => {
        if (entry.meaningVi && entry.pronunciation && entry.ukPronunciation) {
          return entry;
        }
        const cached = await readLookupMetadata(entry.normalizedTerm);
        if (
          !cached.meaningVi &&
          !cached.pronunciation &&
          !cached.definitionEn &&
          !cached.exampleEn
        ) {
          return entry;
        }
        const { entry: enriched } = mergeVocabEntry(
          entry,
          {
            term: entry.term,
            ...cached,
          },
          entry.updatedAt
        );
        return enriched;
      })
    );

    if (hydrated.length > 0) {
      await db.vocabEntries.bulkPut(hydrated);
    }
    migrationCompleted = true;
  })();

  migrationPromise = run;
  try {
    await run;
  } finally {
    if (migrationPromise === run) {
      migrationPromise = null;
    }
  }
}

export async function getAllVocabEntries(): Promise<VocabEntry[]> {
  await migrateLegacyVocabularyToUnified();
  return db.vocabEntries.toArray();
}

export async function getVocabEntryByTerm(term: string): Promise<VocabEntry | undefined> {
  await migrateLegacyVocabularyToUnified();
  const id = buildVocabEntryId(term);
  return db.vocabEntries.get(id);
}

export async function isTermSavedInVocab(term: string): Promise<boolean> {
  const norm = normalizeVocabTerm(term);
  if (!norm) return false;
  await migrateLegacyVocabularyToUnified();
  const found = await db.vocabEntries.get(buildVocabEntryId(norm));
  return Boolean(found);
}

async function syncLegacyCardFromVocab(entry: VocabEntry): Promise<void> {
  const candidateKeys = Array.from(
    new Set(
      [entry.legacyCardKey, `word:${entry.normalizedTerm}`].filter(
        (k): k is string => Boolean(k && k.trim())
      )
    )
  );
  let matchedCard = null;
  for (const key of candidateKeys) {
    const found = await db.cards.where('cardKey').equals(key).first();
    if (found) {
      matchedCard = found;
      break;
    }
  }

  const cardKey = matchedCard?.cardKey || candidateKeys[0] || `word:${entry.normalizedTerm}`;
  const backText = entry.meaningVi || entry.definitionEn || `Từ vựng: ${entry.term}`;
  const exText = entry.exampleEn
    ? entry.exampleVi
      ? `${entry.exampleEn} — ${entry.exampleVi}`
      : entry.exampleEn
    : undefined;
  const sourceLabel = entry.sourceReferences?.[0]?.label || 'Kho từ vựng';

  if (!matchedCard) {
    await db.cards.add({
      cardKey,
      front: entry.term,
      back: backText,
      example: exText,
      source: sourceLabel,
      ease: entry.ease,
      interval: entry.interval,
      reps: entry.reps,
      lapses: entry.lapses,
      dueAt: entry.nextReviewAt,
    });
  } else if (matchedCard.id !== undefined) {
    await db.cards.update(matchedCard.id, {
      back: backText,
      example: exText || matchedCard.example,
      ease: entry.ease,
      interval: entry.interval,
      reps: entry.reps,
      lapses: entry.lapses,
      dueAt: entry.nextReviewAt,
    });
  }
}

/**
 * Saves or merges a vocabulary item into the unified store, deduplicating by normalizedTerm
 * and keeping legacy db.cards / db.favorites synchronized.
 */
export async function saveVocabularyEntry(
  input: SaveVocabInput,
  options?: { skipActivityLog?: boolean }
): Promise<{ entry: VocabEntry; action: 'created' | 'updated' | 'duplicate' }> {
  await migrateLegacyVocabularyToUnified();
  const norm = normalizeVocabTerm(input.term);
  if (!norm) {
    throw new Error('Từ vựng không hợp lệ');
  }

  const id = buildVocabEntryId(norm);
  const existing = await db.vocabEntries.get(id);

  // Enrich from local dictionary lookup cache if meaning or IPA is missing
  const needsLookupEnrich = !input.meaningVi || !input.pronunciation || !input.ukPronunciation;
  const cachedLookup = needsLookupEnrich ? await readLookupMetadata(norm) : {};

  const enrichedInput: SaveVocabInput = {
    ...cachedLookup,
    ...input,
    meaningVi: input.meaningVi?.trim() || cachedLookup.meaningVi,
    definitionEn: input.definitionEn?.trim() || cachedLookup.definitionEn,
    pronunciation: input.pronunciation?.trim() || cachedLookup.pronunciation,
    ukPronunciation: input.ukPronunciation || cachedLookup.ukPronunciation,
    usPronunciation: input.usPronunciation || cachedLookup.usPronunciation,
    partOfSpeech: input.partOfSpeech?.trim() || cachedLookup.partOfSpeech,
    exampleEn: input.exampleEn?.trim() || cachedLookup.exampleEn,
    exampleVi: input.exampleVi?.trim() || cachedLookup.exampleVi,
    examples: [...(input.examples || []), ...(cachedLookup.examples || [])],
  };

  const { entry, action } = mergeVocabEntry(existing, enrichedInput);
  await db.vocabEntries.put(entry);
  await syncLegacyCardFromVocab(entry);

  if (entry.isFavorite) {
    await db.favorites.put({
      id: `word:${entry.normalizedTerm}`,
      type: 'word',
      payload: {
        word: entry.term,
        meaning: entry.meaningVi || entry.definitionEn || '',
      },
      addedAt: entry.createdAt,
    });
  }

  if (action === 'created' && !options?.skipActivityLog) {
    void recordLearningActivity({
      activityType: 'vocab_new',
      dedupKey: entry.normalizedTerm,
      label: entry.term,
    });
  }

  return { entry, action };
}

export async function toggleVocabFavorite(
  termOrId: string,
  nextFavorite?: boolean,
  fallbackInput?: Omit<SaveVocabInput, 'term'>
): Promise<{ isFavorite: boolean; entry?: VocabEntry }> {
  await migrateLegacyVocabularyToUnified();
  const cleanTerm = termOrId.startsWith('vocab:')
    ? termOrId.slice('vocab:'.length)
    : termOrId.startsWith('word:')
      ? termOrId.slice('word:'.length)
      : termOrId;
  const norm = normalizeVocabTerm(cleanTerm);
  if (!norm) return { isFavorite: false };

  const id = buildVocabEntryId(norm);
  const existing = await db.vocabEntries.get(id);
  const targetFav = nextFavorite !== undefined ? nextFavorite : !(existing?.isFavorite);

  if (targetFav) {
    const { entry } = await saveVocabularyEntry({
      ...(fallbackInput || {}),
      term: existing?.term || cleanTerm,
      isFavorite: true,
      sourceRef:
        fallbackInput?.sourceRef ||
        (existing
          ? undefined
          : {
              kind: 'favorite',
              label: 'Yêu thích',
              route: '/favorites',
            }),
    });
    return { isFavorite: true, entry };
  }

  await db.favorites.delete(`word:${norm}`);
  if (existing) {
    const updated: VocabEntry = {
      ...existing,
      isFavorite: false,
      updatedAt: Date.now(),
    };
    await db.vocabEntries.put(updated);
    return { isFavorite: false, entry: updated };
  }

  return { isFavorite: false };
}

async function incrementTodayReviewStats(): Promise<void> {
  const day = getTodayDayKey();
  const existingStat = await db.stats.get(day);
  await db.stats.put({
    day,
    reviewed: (existingStat?.reviewed ?? 0) + 1,
  });
}

export async function gradeVocabEntry(
  id: string,
  grade: Sm2Grade
): Promise<VocabEntry | null> {
  await migrateLegacyVocabularyToUnified();
  const existing = await db.vocabEntries.get(id);
  if (!existing) return null;

  const updated = applyVocabSm2Review(existing, grade);
  await db.vocabEntries.put(updated);
  await syncLegacyCardFromVocab(updated);
  await incrementTodayReviewStats();
  void recordLearningActivity({
    activityType: 'vocab_review',
    dedupKey: updated.normalizedTerm,
    label: updated.term,
  });
  return updated;
}

export async function recordVocabQuizOutcome(
  id: string,
  isCorrect: boolean
): Promise<VocabEntry | null> {
  await migrateLegacyVocabularyToUnified();
  const existing = await db.vocabEntries.get(id);
  if (!existing) return null;

  const now = Date.now();
  const nextStatus =
    !isCorrect
      ? 'learning'
      : existing.learningStatus === 'new'
        ? 'learning'
        : existing.learningStatus;

  const updated: VocabEntry = {
    ...existing,
    reviewCount: (existing.reviewCount || 0) + 1,
    correctCount: (existing.correctCount || 0) + (isCorrect ? 1 : 0),
    incorrectCount: (existing.incorrectCount || 0) + (isCorrect ? 0 : 1),
    learningStatus: nextStatus,
    lastReviewedAt: now,
    updatedAt: now,
  };
  await db.vocabEntries.put(updated);
  await incrementTodayReviewStats();
  void recordLearningActivity({
    activityType: 'vocab_review',
    dedupKey: updated.normalizedTerm,
    label: updated.term,
  });
  return updated;
}

export async function updateVocabNotes(id: string, notes: string): Promise<VocabEntry | null> {
  await migrateLegacyVocabularyToUnified();
  const existing = await db.vocabEntries.get(id);
  if (!existing) return null;
  const updated: VocabEntry = {
    ...existing,
    notes: notes.trim() || undefined,
    updatedAt: Date.now(),
  };
  await db.vocabEntries.put(updated);
  return updated;
}

export async function deleteVocabEntry(id: string): Promise<void> {
  await migrateLegacyVocabularyToUnified();
  const existing = await db.vocabEntries.get(id);
  await db.vocabEntries.delete(id);
  if (existing) {
    const keys = Array.from(
      new Set([existing.legacyCardKey, `word:${existing.normalizedTerm}`].filter(Boolean))
    ) as string[];
    for (const key of keys) {
      await db.cards.where('cardKey').equals(key).delete();
    }
    await db.favorites.delete(`word:${existing.normalizedTerm}`);
  }
}

export function resetMigrationFlagForTesting(): void {
  migrationCompleted = false;
  migrationPromise = null;
}
