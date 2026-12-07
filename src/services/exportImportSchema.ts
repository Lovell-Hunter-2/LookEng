import { z } from 'zod';

const vocabSourceRefSchema = z.object({
  kind: z.string().min(1).max(40),
  sourceId: z.string().max(200).optional(),
  label: z.string().max(200),
  contextSnippet: z.string().max(500).optional(),
  route: z.string().max(200).optional(),
  addedAt: z.number().finite(),
});

const vocabEntrySchema = z.object({
  id: z.string().min(1).max(200),
  term: z.string().min(1).max(200),
  normalizedTerm: z.string().min(1).max(200),
  type: z.enum(['word', 'phrasal verb', 'collocation', 'expression']),
  meaningVi: z.string().max(2000),
  definitionEn: z.string().max(2000).optional(),
  pronunciation: z.string().max(200).optional(),
  partOfSpeech: z.string().max(120).optional(),
  exampleEn: z.string().max(1000).optional(),
  exampleVi: z.string().max(1000).optional(),
  level: z.string().max(16).optional(),
  topic: z.string().max(120).optional(),
  notes: z.string().max(2000).optional(),
  isFavorite: z.boolean().optional(),
  learningStatus: z.enum(['new', 'learning', 'reviewing', 'mastered']),
  createdAt: z.number().finite(),
  updatedAt: z.number().finite(),
  lastReviewedAt: z.number().finite().optional(),
  nextReviewAt: z.number().finite(),
  reviewCount: z.number().finite().min(0),
  correctCount: z.number().finite().min(0),
  incorrectCount: z.number().finite().min(0),
  ease: z.number().finite(),
  interval: z.number().finite(),
  reps: z.number().finite(),
  lapses: z.number().finite(),
  sourceReferences: z.array(vocabSourceRefSchema).max(50).optional().default([]),
});

const historySchema = z.object({
  id: z.number().optional(),
  word: z.string().min(1).max(300),
  lang: z.enum(['en', 'vi', 'translate']),
  type: z.enum(['lookup', 'translate']).optional(),
  translationId: z.number().optional(),
  searchedAt: z.number().finite(),
});

const favoriteSchema = z.object({
  id: z.string().min(1).max(200),
  type: z.enum(['word', 'quote', 'story']),
  payload: z.record(z.string(), z.unknown()),
  addedAt: z.number().finite(),
});

const listSchema = z.object({
  id: z.number().optional(),
  name: z.string().min(1).max(120),
  createdAt: z.number().finite(),
});

const listWordSchema = z.object({
  id: z.number().optional(),
  listId: z.number().finite(),
  word: z.string().min(1).max(200),
  meaningVi: z.string().max(1000).default(''),
  notes: z.string().max(1000).default(''),
  addedAt: z.number().finite(),
});

const settingsSchema = z.object({
  key: z.literal('app'),
  theme: z.enum(['light', 'dark', 'system']).default('light'),
  lastDictTab: z.enum(['en', 'vi']).default('en'),
  defaultDictTab: z.enum(['en', 'vi']).default('en'),
  fontSize: z.enum(['S', 'M', 'L']).default('M'),
  reduceMotion: z.boolean().default(false),
  aiOrder: z.array(z.enum(['gemini', 'groq', 'openrouter'])).min(1).max(5),
});

const moduleProgressSchema = z.object({
  key: z.string().min(1).max(200),
  module: z.enum(['grammar', 'vocab', 'verb', 'idiom', 'quote', 'story', 'shadowing', 'phrase']),
  itemId: z.string().min(1).max(160),
  completed: z.boolean(),
  score: z.number().optional(),
  updatedAt: z.number().finite(),
});

const learningActivitySchema = z.object({
  id: z.string().min(1).max(250),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  activityType: z.string().min(1).max(60),
  category: z.enum(['vocab', 'phrase_idiom', 'shadowing', 'reading', 'quote_other']),
  dedupKey: z.string().min(1).max(160),
  points: z.number().finite().min(0),
  label: z.string().max(160).optional(),
  createdAt: z.number().finite(),
});

export const LookEngBackupSchema = z.object({
  version: z.number().int().min(1).max(10),
  exportedAt: z.string().optional(),
  vocabEntries: z.array(vocabEntrySchema).max(25000).optional(),
  learningActivities: z.array(learningActivitySchema).max(50000).optional(),
  favorites: z.array(favoriteSchema).max(10000).optional(),
  history: z.array(historySchema).max(25000).optional(),
  lists: z.array(listSchema).max(1000).optional(),
  listWords: z.array(listWordSchema).max(25000).optional(),
  cards: z.array(z.record(z.string(), z.unknown())).max(25000).optional(),
  grammarRead: z.array(z.object({ topicId: z.string().min(1).max(120), readAt: z.number().finite() })).max(1000).optional(),
  progress: z.array(z.object({ storyId: z.string().min(1).max(160), paragraphIndex: z.number().int().min(0), updatedAt: z.number().finite() })).max(5000).optional(),
  stats: z.array(z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), reviewed: z.number().int().min(0) })).max(5000).optional(),
  settings: z.array(settingsSchema).max(5).optional(),
  moduleProgress: z.array(moduleProgressSchema).max(10000).optional(),
  lookups: z.array(z.record(z.string(), z.unknown())).max(10000).optional(),
  grammarCache: z.array(z.record(z.string(), z.unknown())).max(1000).optional(),
  storyCache: z.array(z.record(z.string(), z.unknown())).max(2000).optional(),
  quoteVocabCache: z.array(z.record(z.string(), z.unknown())).max(2000).optional(),
  aiQuotes: z.array(z.record(z.string(), z.unknown())).max(2000).optional(),
  translations: z.array(z.record(z.string(), z.unknown())).max(5000).optional(),
  feedback: z.array(z.record(z.string(), z.unknown())).max(2000).optional(),
  wrongExercises: z.array(z.record(z.string(), z.unknown())).max(5000).optional(),
  definitionTranslations: z.array(z.record(z.string(), z.unknown())).max(10000).optional(),
});

export type ValidatedLookEngBackup = z.infer<typeof LookEngBackupSchema>;

export function parseAndValidateBackupJson(rawJson: string): ValidatedLookEngBackup {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Tệp không phải định dạng JSON hợp lệ.');
  }
  const result = LookEngBackupSchema.safeParse(parsed);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    const path = firstIssue?.path?.join('.') || 'root';
    throw new Error(`Dữ liệu sao lưu không hợp lệ tại "${path}": ${firstIssue?.message || 'sai cấu trúc'}`);
  }
  return result.data;
}
