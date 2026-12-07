import Dexie, { type Table } from 'dexie';
import type {
  AiProvider,
  DictTab,
  EnLookupResponse,
  FontSizeMode,
  GrammarContent,
  LearningActivityRecord,
  QuoteItem,
  QuoteVocabEntry,
  StoryItem,
  ThemeMode,
  TranslationParagraph,
  ViLookupResponse,
  VocabEntry,
} from '../types';

export interface LookupRecord {
  key: string; // "en:word" or "vi:word"
  word: string;
  lang: DictTab;
  data: EnLookupResponse | ViLookupResponse;
  cachedAt: number;
}

export interface DefinitionTranslationRecord {
  key: string; // "vi:<normalized_en_definition>"
  sourceText: string;
  targetLang: 'vi';
  translatedText: string;
  cachedAt: number;
}

export interface HistoryRecord {
  id?: number;
  word: string;
  lang: DictTab | 'translate';
  type?: 'lookup' | 'translate';
  translationId?: number;
  searchedAt: number;
}

export interface FavoriteRecord {
  id: string; // "word:{w}" or "quote:{id}" or "story:{id}"
  type: 'word' | 'quote' | 'story';
  payload: {
    word?: string;
    meaning?: string;
    quote?: QuoteItem;
    storyId?: string;
    title?: string;
    titleVi?: string;
    category?: string;
  };
  addedAt: number;
}

export interface ListRecord {
  id?: number;
  name: string;
  createdAt: number;
}

export interface ListWordRecord {
  id?: number;
  listId: number;
  word: string;
  meaningVi: string;
  notes: string;
  addedAt: number;
}

export interface CardRecord {
  id?: number;
  cardKey: string;
  front: string;
  back: string;
  example?: string;
  source: string;
  ease: number;
  interval: number;
  reps: number;
  lapses: number;
  dueAt: number;
}

export interface GrammarCacheRecord {
  topicId: string;
  content: GrammarContent;
  cachedAt: number;
}

export interface GrammarReadRecord {
  topicId: string;
  readAt: number;
}

export interface StoryCacheRecord {
  id: string;
  category: string;
  story: StoryItem;
  cachedAt: number;
}

export interface ProgressRecord {
  storyId: string;
  paragraphIndex: number;
  updatedAt: number;
}

export interface AppSettingsRecord {
  key: 'app';
  theme: ThemeMode;
  lastDictTab: DictTab;
  defaultDictTab: DictTab;
  fontSize: FontSizeMode;
  reduceMotion: boolean;
  aiOrder: AiProvider[];
}

export interface StatsRecord {
  day: string; // YYYY-MM-DD
  reviewed: number;
}

export interface TranslationRecord {
  id?: number;
  direction: 'en-vi' | 'vi-en';
  mode?: 'standard' | 'advanced';
  sourceText: string;
  paragraphs: TranslationParagraph[];
  isWordByWord?: boolean;
  fallbackNotice?: string;
  createdAt: number;
}

export interface FeedbackRecord {
  id?: number;
  content: string;
  email: string;
  createdAt: number;
}

export interface QuoteVocabCacheRecord {
  quoteId: string;
  vocab: QuoteVocabEntry[];
  cachedAt: number;
}

export interface AiQuoteRecord {
  id: string;
  quote: QuoteItem;
  createdAt: number;
}

export interface ModuleProgressRecord {
  key: string; // e.g., "grammar:1", "vocab:business:0", "verb:go", "shadowing:shadow-a2-1", "phrase:phr-pv-001"
  module: 'grammar' | 'vocab' | 'verb' | 'idiom' | 'quote' | 'story' | 'shadowing' | 'phrase';
  itemId: string;
  completed: boolean;
  score?: number;
  updatedAt: number;
}

export interface WrongExerciseRecord {
  id?: number;
  module: 'grammar' | 'vocab' | 'verb' | 'review';
  topicId: string;
  exerciseId: string;
  question: string;
  userAnswer: string;
  correctAnswer: string;
  explanation: string;
  createdAt: number;
}

export class TraTuDatabase extends Dexie {
  lookups!: Table<LookupRecord, string>;
  history!: Table<HistoryRecord, number>;
  favorites!: Table<FavoriteRecord, string>;
  lists!: Table<ListRecord, number>;
  listWords!: Table<ListWordRecord, number>;
  cards!: Table<CardRecord, number>;
  grammarCache!: Table<GrammarCacheRecord, string>;
  grammarRead!: Table<GrammarReadRecord, string>;
  storyCache!: Table<StoryCacheRecord, string>;
  progress!: Table<ProgressRecord, string>;
  settings!: Table<AppSettingsRecord, string>;
  stats!: Table<StatsRecord, string>;
  translations!: Table<TranslationRecord, number>;
  feedback!: Table<FeedbackRecord, number>;
  quoteVocabCache!: Table<QuoteVocabCacheRecord, string>;
  aiQuotes!: Table<AiQuoteRecord, string>;
  moduleProgress!: Table<ModuleProgressRecord, string>;
  wrongExercises!: Table<WrongExerciseRecord, number>;
  definitionTranslations!: Table<DefinitionTranslationRecord, string>;
  vocabEntries!: Table<VocabEntry, string>;
  learningActivities!: Table<LearningActivityRecord, string>;

  constructor() {
    super('TraTuDB');
    const v1Stores = {
      lookups: '&key, word, lang, cachedAt',
      history: '++id, word, lang, searchedAt',
      favorites: '&id, type, addedAt',
      lists: '++id, name, createdAt',
      listWords: '++id, listId, word, meaningVi, notes, addedAt',
      cards: '++id, &cardKey, front, back, source, ease, interval, reps, lapses, dueAt',
      grammarCache: '&topicId, cachedAt',
      grammarRead: '&topicId, readAt',
      storyCache: '&id, category, cachedAt',
      progress: '&storyId, paragraphIndex, updatedAt',
      settings: '&key',
      stats: '&day',
      translations: '++id, direction, createdAt',
      feedback: '++id, createdAt',
      quoteVocabCache: '&quoteId, cachedAt',
      aiQuotes: '&id, createdAt',
    };
    const v2Stores = {
      ...v1Stores,
      moduleProgress: '&key, module, itemId, completed, updatedAt',
      wrongExercises: '++id, module, topicId, exerciseId, createdAt',
    };
    const v3Stores = {
      ...v2Stores,
      definitionTranslations: '&key, targetLang, cachedAt',
    };
    const v4Stores = {
      ...v3Stores,
      vocabEntries:
        '&id, normalizedTerm, type, level, learningStatus, nextReviewAt, createdAt, lastReviewedAt, isFavorite',
    };
    this.version(1).stores(v1Stores);
    this.version(2).stores(v2Stores);
    this.version(3).stores(v3Stores);
    this.version(4).stores(v4Stores);
    this.version(5).stores({
      ...v4Stores,
      learningActivities: '&id, day, category, activityType, createdAt',
    });
  }
}

export const db = new TraTuDatabase();

export const DEFAULT_SETTINGS: AppSettingsRecord = {
  key: 'app',
  theme: 'light',
  lastDictTab: 'en',
  defaultDictTab: 'en',
  fontSize: 'M',
  reduceMotion: false,
  aiOrder: ['gemini', 'groq', 'openrouter'],
};

const VALID_AI_PROVIDERS: AiProvider[] = ['gemini', 'groq', 'openrouter'];

export async function ensureSettings(): Promise<AppSettingsRecord> {
  const existing = await db.settings.get('app');
  if (existing) {
    const filtered = (existing.aiOrder || []).filter((p): p is AiProvider =>
      VALID_AI_PROVIDERS.includes(p)
    );
    if (filtered.length !== existing.aiOrder.length || existing.theme !== 'light') {
      const normalized: AppSettingsRecord = {
        ...existing,
        theme: 'light',
        aiOrder: filtered.length > 0 ? filtered : DEFAULT_SETTINGS.aiOrder,
      };
      await db.settings.put(normalized);
      return normalized;
    }
    return existing;
  }
  await db.settings.put(DEFAULT_SETTINGS);
  return DEFAULT_SETTINGS;
}

export async function addCardIfNotExists(card: {
  cardKey: string;
  front: string;
  back: string;
  example?: string;
  source: string;
}): Promise<'added' | 'exists'> {
  const existing = await db.cards.where('cardKey').equals(card.cardKey).first();
  if (existing) return 'exists';
  await db.cards.add({
    cardKey: card.cardKey,
    front: card.front,
    back: card.back,
    example: card.example,
    source: card.source,
    ease: 2.5,
    interval: 0,
    reps: 0,
    lapses: 0,
    dueAt: Date.now(),
  });
  return 'added';
}

export async function saveWrongExercise(entry: Omit<WrongExerciseRecord, 'id' | 'createdAt'>): Promise<void> {
  const existing = await db.wrongExercises
    .where('exerciseId')
    .equals(entry.exerciseId)
    .first();
  if (existing && existing.id !== undefined) {
    await db.wrongExercises.update(existing.id, {
      ...entry,
      createdAt: Date.now(),
    });
  } else {
    await db.wrongExercises.add({
      ...entry,
      createdAt: Date.now(),
    });
  }
}

export async function clearWrongExercise(exerciseId: string): Promise<void> {
  await db.wrongExercises.where('exerciseId').equals(exerciseId).delete();
}

export async function markModuleItemLearned(
  module: ModuleProgressRecord['module'],
  itemId: string,
  completed = true,
  score?: number
): Promise<void> {
  await db.moduleProgress.put({
    key: `${module}:${itemId}`,
    module,
    itemId,
    completed,
    score,
    updatedAt: Date.now(),
  });
}

export async function exportAllDataJson(): Promise<string> {
  const payload = {
    version: 5,
    exportedAt: new Date().toISOString(),
    lookups: await db.lookups.toArray(),
    history: await db.history.toArray(),
    favorites: await db.favorites.toArray(),
    lists: await db.lists.toArray(),
    listWords: await db.listWords.toArray(),
    cards: await db.cards.toArray(),
    vocabEntries: await db.vocabEntries.toArray(),
    learningActivities: await db.learningActivities.toArray(),
    grammarCache: await db.grammarCache.toArray(),
    grammarRead: await db.grammarRead.toArray(),
    storyCache: await db.storyCache.toArray(),
    progress: await db.progress.toArray(),
    settings: await db.settings.toArray(),
    stats: await db.stats.toArray(),
    translations: await db.translations.toArray(),
    feedback: await db.feedback.toArray(),
    quoteVocabCache: await db.quoteVocabCache.toArray(),
    aiQuotes: await db.aiQuotes.toArray(),
    moduleProgress: await db.moduleProgress.toArray(),
    wrongExercises: await db.wrongExercises.toArray(),
    definitionTranslations: await db.definitionTranslations.toArray(),
  };
  return JSON.stringify(payload, null, 2);
}

export async function importAllDataJson(rawJson: string): Promise<{ importedCounts: Record<string, number> }> {
  const { parseAndValidateBackupJson } = await import('./exportImportSchema');
  const data = parseAndValidateBackupJson(rawJson);
  const importedCounts: Record<string, number> = {};

  await db.transaction(
    'rw',
    [
      db.lookups,
      db.history,
      db.favorites,
      db.lists,
      db.listWords,
      db.cards,
      db.vocabEntries,
      db.learningActivities,
      db.grammarCache,
      db.grammarRead,
      db.storyCache,
      db.progress,
      db.settings,
      db.stats,
      db.translations,
      db.feedback,
      db.quoteVocabCache,
      db.aiQuotes,
      db.moduleProgress,
      db.wrongExercises,
      db.definitionTranslations,
    ],
    async () => {
      if (Array.isArray(data.vocabEntries)) {
        await db.vocabEntries.bulkPut(data.vocabEntries as VocabEntry[]);
        importedCounts.vocabEntries = data.vocabEntries.length;
      }
      if (Array.isArray(data.learningActivities)) {
        await db.learningActivities.bulkPut(
          data.learningActivities as LearningActivityRecord[]
        );
        importedCounts.learningActivities = data.learningActivities.length;
      }
      if (Array.isArray(data.definitionTranslations)) {
        await db.definitionTranslations.bulkPut(
          data.definitionTranslations as unknown as DefinitionTranslationRecord[]
        );
      }
      if (Array.isArray(data.moduleProgress)) {
        await db.moduleProgress.bulkPut(data.moduleProgress as ModuleProgressRecord[]);
        importedCounts.moduleProgress = data.moduleProgress.length;
      }
      if (Array.isArray(data.wrongExercises)) {
        for (const w of data.wrongExercises as unknown as WrongExerciseRecord[]) {
          const exists = await db.wrongExercises.where('exerciseId').equals(w.exerciseId).first();
          if (!exists) {
            const { id: _ignored, ...rest } = w;
            await db.wrongExercises.add(rest);
          }
        }
      }
      if (Array.isArray(data.lookups)) {
        await db.lookups.bulkPut(data.lookups as unknown as LookupRecord[]);
      }
      if (Array.isArray(data.favorites)) {
        await db.favorites.bulkPut(data.favorites as unknown as FavoriteRecord[]);
        importedCounts.favorites = data.favorites.length;
      }
      if (Array.isArray(data.grammarCache)) {
        await db.grammarCache.bulkPut(data.grammarCache as unknown as GrammarCacheRecord[]);
      }
      if (Array.isArray(data.grammarRead)) {
        await db.grammarRead.bulkPut(data.grammarRead as GrammarReadRecord[]);
        importedCounts.grammarRead = data.grammarRead.length;
      }
      if (Array.isArray(data.storyCache)) {
        await db.storyCache.bulkPut(data.storyCache as unknown as StoryCacheRecord[]);
      }
      if (Array.isArray(data.progress)) {
        await db.progress.bulkPut(data.progress as ProgressRecord[]);
        importedCounts.progress = data.progress.length;
      }
      if (Array.isArray(data.settings)) {
        await db.settings.bulkPut(data.settings as AppSettingsRecord[]);
      }
      if (Array.isArray(data.stats)) {
        await db.stats.bulkPut(data.stats as StatsRecord[]);
      }
      if (Array.isArray(data.quoteVocabCache)) {
        await db.quoteVocabCache.bulkPut(data.quoteVocabCache as unknown as QuoteVocabCacheRecord[]);
      }
      if (Array.isArray(data.aiQuotes)) {
        await db.aiQuotes.bulkPut(data.aiQuotes as unknown as AiQuoteRecord[]);
      }

      if (Array.isArray(data.cards)) {
        for (const c of data.cards as unknown as CardRecord[]) {
          const exists = await db.cards.where('cardKey').equals(c.cardKey).first();
          if (!exists) {
            const { id: _ignored, ...rest } = c;
            await db.cards.add(rest);
          }
        }
      }

      if (Array.isArray(data.lists)) {
        const idMap = new Map<number, number>();
        for (const l of data.lists as ListRecord[]) {
          const existing = await db.lists.where('name').equals(l.name).first();
          if (existing && existing.id !== undefined && l.id !== undefined) {
            idMap.set(l.id, existing.id);
          } else {
            const { id: oldId, ...rest } = l;
            const newId = await db.lists.add(rest);
            if (oldId !== undefined) idMap.set(oldId, newId);
          }
        }
        importedCounts.lists = data.lists.length;
        if (Array.isArray(data.listWords)) {
          for (const lw of data.listWords as ListWordRecord[]) {
            const targetListId = idMap.get(lw.listId) ?? lw.listId;
            const existingWords = await db.listWords.where('listId').equals(targetListId).toArray();
            const duplicate = existingWords.some(
              (ew) => ew.word.trim().toLowerCase() === lw.word.trim().toLowerCase()
            );
            if (!duplicate) {
              const { id: _ignored, ...rest } = lw;
              await db.listWords.add({ ...rest, listId: targetListId });
            }
          }
        }
      }

      if (Array.isArray(data.history)) {
        const existingHistory = await db.history.toArray();
        const existingKeys = new Set(
          existingHistory.map(
            (h) => `${h.type || 'lookup'}:${h.lang}:${h.word.trim().toLowerCase()}:${h.searchedAt}`
          )
        );
        let addedHistory = 0;
        for (const h of data.history as HistoryRecord[]) {
          const key = `${h.type || 'lookup'}:${h.lang}:${h.word.trim().toLowerCase()}:${h.searchedAt}`;
          if (!existingKeys.has(key)) {
            existingKeys.add(key);
            const { id: _ignored, ...rest } = h;
            await db.history.add(rest);
            addedHistory += 1;
          }
        }
        importedCounts.history = addedHistory;
      }

      if (Array.isArray(data.translations)) {
        for (const t of data.translations as unknown as TranslationRecord[]) {
          const { id: _ignored, ...rest } = t;
          await db.translations.add(rest);
        }
      }

      if (Array.isArray(data.feedback)) {
        for (const f of data.feedback as unknown as FeedbackRecord[]) {
          const { id: _ignored, ...rest } = f;
          await db.feedback.add(rest);
        }
      }
    }
  );

  return { importedCounts };
}
