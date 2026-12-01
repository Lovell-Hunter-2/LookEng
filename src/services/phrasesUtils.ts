import { PHRASES_LIBRARY } from '../data/phrases';
import type { PhraseEntry, PhraseType, StoryLevel } from '../types';

export type PhraseStatusFilter = 'all' | 'saved' | 'learned' | 'unlearned';

export interface PhraseFilterOptions {
  query?: string;
  type?: 'all' | PhraseType;
  level?: 'all' | StoryLevel;
  topic?: string;
  status?: PhraseStatusFilter;
  savedPhraseKeys?: Set<string>;
  learnedIds?: Set<string>;
}

export interface PhraseProgressSummary {
  total: number;
  learned: number;
  saved: number;
  byType: Record<PhraseType, { total: number; learned: number }>;
}

export function normalizePhraseKey(text: string): string {
  return text
    .replace(/[’‘]/g, "'")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function formatPhraseTypeLabel(type: PhraseType): string {
  if (type === 'phrasal verb') return 'Phrasal Verb';
  if (type === 'collocation') return 'Collocation';
  return 'Expression';
}

export function formatPhraseTypeLabelVi(type: PhraseType): string {
  if (type === 'phrasal verb') return 'Cụm động từ';
  if (type === 'collocation') return 'Cụm từ cố định';
  return 'Cách diễn đạt';
}

export function getPhraseTopicList(entries: PhraseEntry[] = PHRASES_LIBRARY): string[] {
  return Array.from(new Set(entries.map((item) => item.topic).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b, 'vi')
  );
}

export function findPhraseEntryByTerm(
  term: string,
  entries: PhraseEntry[] = PHRASES_LIBRARY
): PhraseEntry | null {
  const key = normalizePhraseKey(term);
  if (!key) return null;
  for (const item of entries) {
    if (normalizePhraseKey(item.phrase) === key) {
      return item;
    }
  }
  return null;
}

export function filterPhrases(
  entries: PhraseEntry[],
  options: PhraseFilterOptions = {}
): PhraseEntry[] {
  const q = normalizePhraseKey(options.query || '');
  const typeFilter = options.type && options.type !== 'all' ? options.type : null;
  const levelFilter = options.level && options.level !== 'all' ? options.level : null;
  const topicFilter = options.topic && options.topic !== 'all' ? options.topic : null;
  const statusFilter = options.status || 'all';
  const savedKeys = options.savedPhraseKeys;
  const learnedIds = options.learnedIds;

  return entries.filter((entry) => {
    if (typeFilter && entry.type !== typeFilter) return false;
    if (levelFilter && entry.level !== levelFilter) return false;
    if (topicFilter && entry.topic !== topicFilter) return false;

    if (statusFilter === 'saved' && (!savedKeys || !savedKeys.has(normalizePhraseKey(entry.phrase)))) {
      return false;
    }
    if (statusFilter === 'learned' && (!learnedIds || !learnedIds.has(entry.id))) {
      return false;
    }
    if (statusFilter === 'unlearned' && learnedIds && learnedIds.has(entry.id)) {
      return false;
    }

    if (!q) return true;

    const haystacks = [
      entry.phrase,
      entry.meaningVi,
      entry.definitionEn,
      entry.exampleEn,
      entry.exampleVi,
      entry.topic,
      ...(entry.synonyms || []),
      ...(entry.patterns || []),
    ];

    return haystacks.some((h) => h.toLowerCase().includes(q));
  });
}

export function computePhraseLearningProgress(
  entries: PhraseEntry[],
  learnedIds: Set<string>,
  savedPhraseKeys: Set<string>
): PhraseProgressSummary {
  const byType: Record<PhraseType, { total: number; learned: number }> = {
    'phrasal verb': { total: 0, learned: 0 },
    collocation: { total: 0, learned: 0 },
    expression: { total: 0, learned: 0 },
  };

  let learned = 0;
  let saved = 0;

  for (const entry of entries) {
    byType[entry.type].total += 1;
    if (learnedIds.has(entry.id)) {
      learned += 1;
      byType[entry.type].learned += 1;
    }
    if (savedPhraseKeys.has(normalizePhraseKey(entry.phrase))) {
      saved += 1;
    }
  }

  return {
    total: entries.length,
    learned,
    saved,
    byType,
  };
}
