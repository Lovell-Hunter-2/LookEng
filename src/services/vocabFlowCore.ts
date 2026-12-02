import { ALL_IDIOMS, STATIC_PROVERBS, STATIC_QUOTES } from '../data/expressions';
import { GRAMMAR_TOPICS } from '../data/grammar';
import { PHRASES_LIBRARY } from '../data/phrases';
import { SHADOWING_SCRIPTS } from '../data/shadowing';
import { STATIC_STORIES } from '../data/stories';
import { IRREGULAR_VERBS } from '../data/vocab';
import { lookupLocalExpressionByTerm } from './smartDictionary';
import { computeStreak, reviewSm2, type Sm2Grade } from './sm2';
import type {
  DetectedExpressionMatch,
  EnLookupResponse,
  StoryLevel,
  ViLookupResponse,
  VocabEntry,
  VocabEntryType,
  VocabExamplePair,
  VocabLearningStatus,
  VocabPronunciation,
  VocabSourceKind,
  VocabSourceReference,
} from '../types';

export type VocabSourceRefInput = Omit<VocabSourceReference, 'addedAt'> & { addedAt?: number };

export interface SaveVocabInput {
  term: string;
  type?: VocabEntryType;
  meaningVi?: string;
  definitionEn?: string;
  pronunciation?: string;
  ukPronunciation?: VocabPronunciation;
  usPronunciation?: VocabPronunciation;
  partOfSpeech?: string;
  exampleEn?: string;
  exampleVi?: string;
  examples?: VocabExamplePair[];
  level?: StoryLevel;
  topic?: string;
  notes?: string;
  isFavorite?: boolean;
  sourceRef?: VocabSourceRefInput;
  legacyCardKey?: string;
}

export interface VocabFilterOptions {
  query?: string;
  type?: 'all' | VocabEntryType;
  level?: 'all' | StoryLevel;
  status?: 'all' | VocabLearningStatus | 'due';
  sourceKind?: 'all' | VocabSourceKind;
  favoritesOnly?: boolean;
  sort?:
    | 'createdAt-desc'
    | 'createdAt-asc'
    | 'alphabet-asc'
    | 'alphabet-desc'
    | 'nextReviewAt-asc';
}

export interface VocabDashboardStats {
  total: number;
  newCount: number;
  learningCount: number;
  reviewingCount: number;
  masteredCount: number;
  dueCount: number;
  favoriteCount: number;
  streak: number;
  recommendation: {
    actionKind: 'review-due' | 'study-new' | 'practice-quiz' | 'explore';
    title: string;
    description: string;
    ctaLabel: string;
  };
}

export interface LegacyVocabSnapshot {
  vocabEntries?: VocabEntry[];
  cards: Array<{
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
  }>;
  favorites: Array<{
    id: string;
    type: 'word' | 'quote' | 'story';
    payload: {
      word?: string;
      meaning?: string;
    };
    addedAt: number;
  }>;
  lists: Array<{
    id?: number;
    name: string;
    createdAt: number;
  }>;
  listWords: Array<{
    id?: number;
    listId: number;
    word: string;
    meaningVi: string;
    notes: string;
    addedAt: number;
  }>;
}

const VALID_LEVELS = new Set<StoryLevel>(['A2', 'A2+', 'B1', 'B2', 'C1']);

/**
 * Normalizes spacing, quotes, and casing while preserving multi-word expressions intact.
 * Never stems words so distinct forms/phrases (e.g. "look" vs "look after" vs "look into") stay distinct.
 */
export function normalizeVocabTerm(raw: string): string {
  return (raw || '')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function buildVocabEntryId(termOrNormalized: string): string {
  const norm = normalizeVocabTerm(termOrNormalized);
  return `vocab:${norm}`;
}

export function inferVocabEntryType(
  term: string,
  hintType?: VocabEntryType,
  localMatch?: DetectedExpressionMatch | null
): VocabEntryType {
  if (
    hintType === 'word' ||
    hintType === 'phrasal verb' ||
    hintType === 'collocation' ||
    hintType === 'expression'
  ) {
    return hintType;
  }

  const normalized = normalizeVocabTerm(term);
  const expr = localMatch ?? lookupLocalExpressionByTerm(normalized);
  if (expr) {
    if (expr.kind === 'phrasalVerb') return 'phrasal verb';
    if (expr.kind === 'collocation') return 'collocation';
    return 'expression';
  }

  const wordCount = normalized.split(' ').filter(Boolean).length;
  return wordCount > 1 ? 'expression' : 'word';
}

export function deriveLearningStatus(stats: {
  reps: number;
  lapses: number;
  interval: number;
  reviewCount: number;
}): VocabLearningStatus {
  if (stats.reviewCount === 0 && stats.reps === 0 && stats.lapses === 0) {
    return 'new';
  }
  if (stats.reps >= 3 && stats.interval >= 21) {
    return 'mastered';
  }
  if (stats.reps >= 1) {
    return 'reviewing';
  }
  return 'learning';
}

interface OfflineMetadataIndexEntry {
  term?: string;
  type?: VocabEntryType;
  meaningVi?: string;
  definitionEn?: string;
  pronunciation?: string;
  partOfSpeech?: string;
  exampleEn?: string;
  exampleVi?: string;
  level?: StoryLevel;
  topic?: string;
}

const OFFLINE_VOCAB_INDEX: Map<string, OfflineMetadataIndexEntry> = (() => {
  const map = new Map<string, OfflineMetadataIndexEntry>();

  const upsert = (key: string, data: OfflineMetadataIndexEntry) => {
    const existing = map.get(key) || {};
    map.set(key, {
      term: existing.term || data.term,
      type: existing.type || data.type,
      meaningVi: existing.meaningVi || data.meaningVi,
      definitionEn: existing.definitionEn || data.definitionEn,
      pronunciation: existing.pronunciation || data.pronunciation,
      partOfSpeech: existing.partOfSpeech || data.partOfSpeech,
      exampleEn: existing.exampleEn || data.exampleEn,
      exampleVi: existing.exampleVi || data.exampleVi,
      level: existing.level || data.level,
      topic: existing.topic || data.topic,
    });
  };

  for (const p of PHRASES_LIBRARY) {
    const k = normalizeVocabTerm(p.phrase);
    if (!k) continue;
    upsert(k, {
      term: p.phrase,
      type: p.type,
      meaningVi: p.meaningVi,
      definitionEn: p.definitionEn,
      pronunciation: p.ipa,
      partOfSpeech: p.partOfSpeech || p.type,
      exampleEn: p.exampleEn,
      exampleVi: p.exampleVi,
      level: p.level,
      topic: p.topic,
    });
  }

  for (const idiom of ALL_IDIOMS) {
    if (idiom.type !== 'en') continue;
    const k = normalizeVocabTerm(idiom.text);
    if (!k) continue;
    upsert(k, {
      term: idiom.text,
      type: 'expression',
      meaningVi: idiom.meaning,
      exampleEn: idiom.example.en,
      exampleVi: idiom.example.vi,
      topic: 'Idioms',
    });
  }

  for (const pv of STATIC_PROVERBS) {
    const k = normalizeVocabTerm(pv.en);
    if (!k) continue;
    upsert(k, {
      term: pv.en,
      type: 'expression',
      meaningVi: pv.vi,
      definitionEn: pv.meaning,
      exampleEn: pv.example.en,
      exampleVi: pv.example.vi,
      level: pv.level,
      topic: pv.category || 'Proverbs',
    });
  }

  for (const v of IRREGULAR_VERBS) {
    const k = normalizeVocabTerm(v.v1);
    if (!k) continue;
    upsert(k, {
      term: v.v1,
      type: 'word',
      meaningVi: v.meaningVi,
      pronunciation: v.ipa,
      partOfSpeech: `động từ (${v.v1} – ${v.v2} – ${v.v3})`,
      exampleEn: v.example?.en,
      exampleVi: v.example?.vi,
    });
  }

  for (const script of SHADOWING_SCRIPTS) {
    for (const kv of script.keyVocab || []) {
      const k = normalizeVocabTerm(kv.word);
      if (!k) continue;
      upsert(k, {
        term: kv.word,
        meaningVi: kv.vi,
        pronunciation: kv.ipa,
        partOfSpeech: kv.pos,
        level: script.level,
        topic: script.topic,
      });
    }
  }

  for (const q of STATIC_QUOTES) {
    for (const kv of q.vocab || []) {
      const k = normalizeVocabTerm(kv.word);
      if (!k) continue;
      upsert(k, {
        term: kv.word,
        meaningVi: kv.vi,
        pronunciation: kv.ipa,
        partOfSpeech: kv.pos,
        level: q.level,
        topic: q.category,
      });
    }
  }

  for (const st of STATIC_STORIES) {
    for (const kv of st.keyVocab || []) {
      const k = normalizeVocabTerm(kv.word);
      if (!k) continue;
      upsert(k, {
        term: kv.word,
        meaningVi: kv.vi,
        level: st.level,
        topic: st.topic || st.category,
      });
    }
  }

  return map;
})();

export function enrichVocabMetadataLocally(term: string): OfflineMetadataIndexEntry {
  const norm = normalizeVocabTerm(term);
  if (!norm) return {};
  const indexed = OFFLINE_VOCAB_INDEX.get(norm) || {};
  const expr = lookupLocalExpressionByTerm(norm);
  if (!expr) return indexed;

  const exprType: VocabEntryType =
    expr.kind === 'phrasalVerb'
      ? 'phrasal verb'
      : expr.kind === 'collocation'
        ? 'collocation'
        : 'expression';

  return {
    term: indexed.term || expr.term,
    type: indexed.type || exprType,
    meaningVi: indexed.meaningVi || expr.meaningVi,
    definitionEn: indexed.definitionEn || expr.meaningEn,
    pronunciation: indexed.pronunciation || expr.ipa,
    partOfSpeech: indexed.partOfSpeech || expr.partOfSpeech,
    exampleEn: indexed.exampleEn || expr.example?.en,
    exampleVi: indexed.exampleVi || expr.example?.vi,
    level: indexed.level || expr.level,
    topic: indexed.topic || expr.topic,
  };
}

function isGenericPlaceholderMeaning(meaning: string | undefined, term: string): boolean {
  const m = (meaning || '').trim().toLowerCase();
  const t = normalizeVocabTerm(term);
  if (!m) return true;
  if (m === t) return true;
  return (
    m === `từ vựng: ${t}` ||
    m === `từ tiếng anh: ${t}` ||
    m.startsWith('từ vựng:') ||
    m.startsWith('từ tiếng anh:')
  );
}

function pickRicherText(
  existingVal: string | undefined,
  incomingVal: string | undefined,
  term: string
): string | undefined {
  const cur = (existingVal || '').trim();
  const inc = (incomingVal || '').trim();
  if (!inc) return cur || undefined;
  if (!cur) return inc;
  if (isGenericPlaceholderMeaning(cur, term) && !isGenericPlaceholderMeaning(inc, term)) {
    return inc;
  }
  return cur;
}

function dedupeSourceReferences(
  existing: VocabSourceReference[],
  incoming: VocabSourceReference | undefined
): { list: VocabSourceReference[]; added: boolean } {
  const list = [...existing];
  if (!incoming || !incoming.label.trim()) {
    return { list, added: false };
  }

  const incomingKey = `${incoming.kind}|${incoming.sourceId || ''}|${incoming.label.trim().toLowerCase()}`;
  const existingIdx = list.findIndex(
    (ref) =>
      `${ref.kind}|${ref.sourceId || ''}|${ref.label.trim().toLowerCase()}` === incomingKey
  );

  if (existingIdx >= 0) {
    const prev = list[existingIdx];
    const shouldUpgrade =
      (!prev.contextSnippet && incoming.contextSnippet) || (!prev.route && incoming.route);
    if (shouldUpgrade) {
      list[existingIdx] = {
        ...prev,
        contextSnippet: prev.contextSnippet || incoming.contextSnippet,
        route: prev.route || incoming.route,
      };
      return { list, added: true };
    }
    return { list, added: false };
  }

  list.push(incoming);
  return { list, added: true };
}

function dedupeExamples(
  existing: VocabExamplePair[],
  incomingList: VocabExamplePair[]
): { list: VocabExamplePair[]; changed: boolean } {
  const list = [...existing];
  const seen = new Set(list.map((ex) => ex.en.trim().toLowerCase()));
  let changed = false;

  for (const item of incomingList) {
    const en = (item.en || '').trim();
    if (!en) continue;
    const key = en.toLowerCase();
    const idx = list.findIndex((x) => x.en.trim().toLowerCase() === key);
    if (idx >= 0) {
      if (!list[idx].vi && item.vi) {
        list[idx] = { ...list[idx], vi: item.vi.trim() };
        changed = true;
      }
      continue;
    }
    if (!seen.has(key) && list.length < 6) {
      seen.add(key);
      list.push({
        en,
        vi: item.vi?.trim() || undefined,
        source: item.source?.trim() || undefined,
      });
      changed = true;
    }
  }

  return { list, changed };
}

function mergePronunciation(
  existing: VocabPronunciation | undefined,
  incoming: VocabPronunciation | undefined
): VocabPronunciation | undefined {
  if (!existing && !incoming) return undefined;
  const ipa = existing?.ipa?.trim() || incoming?.ipa?.trim() || null;
  const audio = existing?.audio?.trim() || incoming?.audio?.trim() || null;
  if (!ipa && !audio) return undefined;
  return { ipa, audio };
}

/**
 * Creates or merges a unified VocabEntry while preserving SM-2 progress and deduplicating by normalizedTerm.
 */
export function mergeVocabEntry(
  existing: VocabEntry | undefined,
  input: SaveVocabInput,
  now = Date.now()
): { entry: VocabEntry; action: 'created' | 'updated' | 'duplicate' } {
  const rawTerm = (input.term || '').trim().replace(/\s+/g, ' ');
  const normalizedTerm = normalizeVocabTerm(rawTerm);
  if (!normalizedTerm) {
    throw new Error('Vocabulary term cannot be empty');
  }

  const localEnrich = enrichVocabMetadataLocally(normalizedTerm);
  const resolvedType = inferVocabEntryType(normalizedTerm, input.type ?? localEnrich.type);

  const sourceRef: VocabSourceReference | undefined = input.sourceRef
    ? {
        ...input.sourceRef,
        addedAt: input.sourceRef.addedAt ?? now,
      }
    : undefined;

  const incomingExamples: VocabExamplePair[] = [];
  if (input.exampleEn?.trim()) {
    incomingExamples.push({
      en: input.exampleEn.trim(),
      vi: input.exampleVi?.trim() || undefined,
      source: sourceRef?.label,
    });
  }
  if (Array.isArray(input.examples)) {
    for (const ex of input.examples) {
      if (ex?.en?.trim()) incomingExamples.push(ex);
    }
  }
  if (localEnrich.exampleEn?.trim()) {
    incomingExamples.push({
      en: localEnrich.exampleEn.trim(),
      vi: localEnrich.exampleVi?.trim() || undefined,
    });
  }

  const resolvedIpa =
    input.pronunciation?.trim() ||
    input.usPronunciation?.ipa?.trim() ||
    input.ukPronunciation?.ipa?.trim() ||
    localEnrich.pronunciation?.trim() ||
    undefined;

  const resolvedUk = mergePronunciation(input.ukPronunciation, resolvedIpa ? { ipa: resolvedIpa } : undefined);
  const resolvedUs = mergePronunciation(input.usPronunciation, resolvedIpa ? { ipa: resolvedIpa } : undefined);

  const resolvedLevel =
    input.level && VALID_LEVELS.has(input.level)
      ? input.level
      : localEnrich.level && VALID_LEVELS.has(localEnrich.level)
        ? localEnrich.level
        : undefined;

  if (!existing) {
    const { list: examples } = dedupeExamples([], incomingExamples);
    const primaryExample = examples[0];
    const meaningVi =
      pickRicherText('', input.meaningVi, normalizedTerm) ||
      localEnrich.meaningVi ||
      '';
    const definitionEn =
      input.definitionEn?.trim() || localEnrich.definitionEn?.trim() || undefined;
    const partOfSpeech =
      input.partOfSpeech?.trim() || localEnrich.partOfSpeech?.trim() || undefined;
    const topic = input.topic?.trim() || localEnrich.topic?.trim() || undefined;

    const entry: VocabEntry = {
      id: buildVocabEntryId(normalizedTerm),
      term: localEnrich.term || rawTerm,
      normalizedTerm,
      type: resolvedType,
      meaningVi,
      definitionEn,
      pronunciation: resolvedIpa,
      ukPronunciation: resolvedUk,
      usPronunciation: resolvedUs,
      partOfSpeech,
      exampleEn: primaryExample?.en || input.exampleEn?.trim() || localEnrich.exampleEn || undefined,
      exampleVi: primaryExample?.vi || input.exampleVi?.trim() || localEnrich.exampleVi || undefined,
      examples,
      level: resolvedLevel,
      topic,
      notes: input.notes?.trim() || undefined,
      isFavorite: Boolean(input.isFavorite),
      learningStatus: 'new',
      createdAt: now,
      updatedAt: now,
      nextReviewAt: now,
      reviewCount: 0,
      correctCount: 0,
      incorrectCount: 0,
      ease: 2.5,
      interval: 0,
      reps: 0,
      lapses: 0,
      sourceReferences: sourceRef ? [sourceRef] : [],
      legacyCardKey: input.legacyCardKey,
    };

    return { entry, action: 'created' };
  }

  // Merge non-destructively into existing entry while preserving SM-2 state
  const { list: mergedSources, added: sourceAdded } = dedupeSourceReferences(
    existing.sourceReferences || [],
    sourceRef
  );
  const { list: mergedExamples, changed: examplesChanged } = dedupeExamples(
    existing.examples ||
      (existing.exampleEn ? [{ en: existing.exampleEn, vi: existing.exampleVi }] : []),
    incomingExamples
  );

  const nextMeaningVi =
    pickRicherText(
      existing.meaningVi,
      input.meaningVi || localEnrich.meaningVi,
      normalizedTerm
    ) || '';
  const nextDefEn =
    existing.definitionEn?.trim() ||
    input.definitionEn?.trim() ||
    localEnrich.definitionEn?.trim() ||
    undefined;
  const nextPron = existing.pronunciation?.trim() || resolvedIpa;
  const nextUk = mergePronunciation(existing.ukPronunciation, resolvedUk);
  const nextUs = mergePronunciation(existing.usPronunciation, resolvedUs);
  const nextPos =
    existing.partOfSpeech?.trim() ||
    input.partOfSpeech?.trim() ||
    localEnrich.partOfSpeech?.trim() ||
    undefined;
  const nextLevel = existing.level || resolvedLevel;
  const nextTopic =
    existing.topic?.trim() || input.topic?.trim() || localEnrich.topic?.trim() || undefined;
  const nextNotes = existing.notes?.trim() || input.notes?.trim() || undefined;
  const nextFav =
    input.isFavorite !== undefined ? Boolean(input.isFavorite || existing.isFavorite) : existing.isFavorite;
  const nextPrimaryExEn =
    existing.exampleEn?.trim() || mergedExamples[0]?.en || undefined;
  const nextPrimaryExVi =
    existing.exampleVi?.trim() || mergedExamples[0]?.vi || undefined;

  const metadataChanged =
    sourceAdded ||
    examplesChanged ||
    nextMeaningVi !== (existing.meaningVi || '') ||
    nextDefEn !== existing.definitionEn ||
    nextPron !== existing.pronunciation ||
    nextPos !== existing.partOfSpeech ||
    nextLevel !== existing.level ||
    nextTopic !== existing.topic ||
    nextNotes !== existing.notes ||
    nextFav !== existing.isFavorite ||
    (!existing.legacyCardKey && Boolean(input.legacyCardKey));

  const merged: VocabEntry = {
    ...existing,
    type: existing.type || resolvedType,
    meaningVi: nextMeaningVi,
    definitionEn: nextDefEn,
    pronunciation: nextPron,
    ukPronunciation: nextUk,
    usPronunciation: nextUs,
    partOfSpeech: nextPos,
    exampleEn: nextPrimaryExEn,
    exampleVi: nextPrimaryExVi,
    examples: mergedExamples,
    level: nextLevel,
    topic: nextTopic,
    notes: nextNotes,
    isFavorite: nextFav,
    sourceReferences: mergedSources,
    legacyCardKey: existing.legacyCardKey || input.legacyCardKey,
    updatedAt: metadataChanged ? now : existing.updatedAt,
  };

  return {
    entry: merged,
    action: metadataChanged ? 'updated' : 'duplicate',
  };
}

export function extractSaveInputFromDictionary(params: {
  word: string;
  enData?: EnLookupResponse | null;
  viData?: ViLookupResponse | null;
  localMeaning?: string;
  localIpa?: string;
  localPos?: string;
  sourceRef?: VocabSourceRefInput;
}): SaveVocabInput {
  const { word, enData, viData, localMeaning, localIpa, localPos, sourceRef } = params;
  const firstEntry = enData?.entries?.[0];
  const uk = firstEntry?.pronunciations?.uk;
  const us = firstEntry?.pronunciations?.us;
  const firstViSense = viData?.senses?.[0];
  const firstEnSense = firstEntry?.senses?.[0];

  const meaningVi =
    (localMeaning || '').trim() ||
    firstViSense?.meaningVi ||
    firstViSense?.definitionVi ||
    '';

  const definitionEn =
    firstViSense?.definitionEn ||
    firstEnSense?.definition ||
    undefined;

  const partOfSpeech =
    (localPos || '').trim() ||
    firstViSense?.partOfSpeech ||
    firstEntry?.partOfSpeech ||
    undefined;

  const examples: VocabExamplePair[] = [];
  for (const s of viData?.senses?.slice(0, 2) || []) {
    for (const ex of s.examples?.slice(0, 1) || []) {
      if (ex.en) examples.push({ en: ex.en, vi: ex.vi || undefined });
    }
  }
  for (const e of enData?.entries?.slice(0, 2) || []) {
    for (const s of e.senses?.slice(0, 1) || []) {
      for (const ex of s.examples?.slice(0, 1) || []) {
        if (ex.en) examples.push({ en: ex.en, vi: ex.vi || undefined });
      }
    }
  }

  return {
    term: enData?.word || viData?.word || word,
    meaningVi,
    definitionEn,
    pronunciation: us?.ipa || uk?.ipa || localIpa || undefined,
    ukPronunciation: uk ? { ipa: uk.ipa, audio: uk.audio } : undefined,
    usPronunciation: us ? { ipa: us.ipa, audio: us.audio } : undefined,
    partOfSpeech,
    exampleEn: examples[0]?.en,
    exampleVi: examples[0]?.vi,
    examples,
    sourceRef,
  };
}

/**
 * Applies a single SM-2 review rating (0 | 3 | 4 | 5) to a unified VocabEntry.
 */
export function applyVocabSm2Review(
  entry: VocabEntry,
  grade: Sm2Grade,
  now = Date.now()
): VocabEntry {
  const sm2Next = reviewSm2(
    {
      ease: entry.ease,
      interval: entry.interval,
      reps: entry.reps,
      lapses: entry.lapses,
      dueAt: entry.nextReviewAt,
    },
    grade,
    now
  );

  const reviewCount = (entry.reviewCount || 0) + 1;
  const correctCount = (entry.correctCount || 0) + (grade >= 3 ? 1 : 0);
  const incorrectCount = (entry.incorrectCount || 0) + (grade < 3 ? 1 : 0);
  const learningStatus = deriveLearningStatus({
    reps: sm2Next.reps,
    lapses: sm2Next.lapses,
    interval: sm2Next.interval,
    reviewCount,
  });

  return {
    ...entry,
    ease: sm2Next.ease,
    interval: sm2Next.interval,
    reps: sm2Next.reps,
    lapses: sm2Next.lapses,
    nextReviewAt: sm2Next.dueAt,
    lastReviewedAt: now,
    updatedAt: now,
    reviewCount,
    correctCount,
    incorrectCount,
    learningStatus,
  };
}

export function filterAndSortVocabEntries(
  entries: VocabEntry[],
  options: VocabFilterOptions = {},
  now = Date.now()
): VocabEntry[] {
  const q = normalizeVocabTerm(options.query || '');
  const type = options.type ?? 'all';
  const level = options.level ?? 'all';
  const status = options.status ?? 'all';
  const sourceKind = options.sourceKind ?? 'all';
  const favoritesOnly = Boolean(options.favoritesOnly);
  const sort = options.sort ?? 'createdAt-desc';

  const filtered = entries.filter((entry) => {
    if (type !== 'all' && entry.type !== type) return false;
    if (level !== 'all' && entry.level !== level) return false;
    if (favoritesOnly && !entry.isFavorite) return false;

    if (status === 'due') {
      if (entry.nextReviewAt > now) return false;
    } else if (status !== 'all' && entry.learningStatus !== status) {
      return false;
    }

    if (sourceKind !== 'all') {
      const hasKind = (entry.sourceReferences || []).some((ref) => ref.kind === sourceKind);
      if (!hasKind) return false;
    }

    if (q) {
      const haystack = [
        entry.term,
        entry.normalizedTerm,
        entry.meaningVi,
        entry.definitionEn || '',
        entry.topic || '',
        entry.notes || '',
        ...(entry.sourceReferences || []).map((r) => r.label),
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    return true;
  });

  return filtered.sort((a, b) => {
    switch (sort) {
      case 'createdAt-asc':
        return a.createdAt - b.createdAt;
      case 'alphabet-asc':
        return a.normalizedTerm.localeCompare(b.normalizedTerm, 'en');
      case 'alphabet-desc':
        return b.normalizedTerm.localeCompare(a.normalizedTerm, 'en');
      case 'nextReviewAt-asc':
        return a.nextReviewAt - b.nextReviewAt || a.createdAt - b.createdAt;
      case 'createdAt-desc':
      default:
        return b.createdAt - a.createdAt;
    }
  });
}

export function computeVocabDashboardStats(
  entries: VocabEntry[],
  activeDays: string[],
  now = Date.now()
): VocabDashboardStats {
  let newCount = 0;
  let learningCount = 0;
  let reviewingCount = 0;
  let masteredCount = 0;
  let dueCount = 0;
  let favoriteCount = 0;

  for (const e of entries) {
    if (e.learningStatus === 'new') newCount += 1;
    else if (e.learningStatus === 'learning') learningCount += 1;
    else if (e.learningStatus === 'reviewing') reviewingCount += 1;
    else if (e.learningStatus === 'mastered') masteredCount += 1;

    if (e.nextReviewAt <= now) dueCount += 1;
    if (e.isFavorite) favoriteCount += 1;
  }

  const streak = computeStreak(activeDays);
  const total = entries.length;

  let recommendation: VocabDashboardStats['recommendation'];
  if (dueCount > 0) {
    recommendation = {
      actionKind: 'review-due',
      title: `Bạn có ${dueCount} từ đến hạn ôn hôm nay`,
      description:
        'Ôn tập đúng điểm rơi SM-2 ngay bây giờ để giữ trí nhớ dài hạn và duy trì chuỗi ngày học.',
      ctaLabel: `Ôn ${dueCount} từ ngay`,
    };
  } else if (newCount > 0) {
    const batch = Math.min(10, newCount);
    recommendation = {
      actionKind: 'study-new',
      title: `Sẵn sàng học ${batch} từ mới`,
      description: `Bạn đang có ${newCount} từ mới chưa ôn lần đầu trong kho từ vựng cá nhân.`,
      ctaLabel: `Học ${batch} từ mới`,
    };
  } else if (total >= 4) {
    recommendation = {
      actionKind: 'practice-quiz',
      title: 'Hôm nay đã hoàn thành hết thẻ đến hạn',
      description:
        'Bạn có thể làm bài Quiz trắc nghiệm nhanh hoặc tiếp tục đọc truyện, shadowing để tích lũy thêm từ.',
      ctaLabel: 'Làm Quiz ôn nhanh',
    };
  } else {
    recommendation = {
      actionKind: 'explore',
      title: 'Bắt đầu xây dựng kho từ vựng của riêng bạn',
      description:
        'Lưu từ ngay khi tra từ điển, đọc truyện song ngữ, luyện Shadowing, Danh ngôn hoặc Phrases & Collocations.',
      ctaLabel: 'Mở Tra từ',
    };
  }

  return {
    total,
    newCount,
    learningCount,
    reviewingCount,
    masteredCount,
    dueCount,
    favoriteCount,
    streak,
    recommendation,
  };
}

export function buildReviewQueues(entries: VocabEntry[], now = Date.now()) {
  const due = entries
    .filter((e) => e.nextReviewAt <= now)
    .sort((a, b) => {
      // Learning / lapsed items and older due items first
      const aPriority = a.learningStatus === 'learning' ? 0 : a.learningStatus === 'new' ? 1 : 2;
      const bPriority = b.learningStatus === 'learning' ? 0 : b.learningStatus === 'new' ? 1 : 2;
      return aPriority - bPriority || a.nextReviewAt - b.nextReviewAt;
    });

  const newEntries = entries
    .filter((e) => e.learningStatus === 'new')
    .sort((a, b) => a.createdAt - b.createdAt);

  const missedOrLearning = entries
    .filter((e) => e.learningStatus === 'learning' || e.incorrectCount > 0)
    .sort((a, b) => b.incorrectCount - a.incorrectCount || a.nextReviewAt - b.nextReviewAt);

  return { due, newEntries, missedOrLearning };
}

const STATIC_STORY_IDS = new Set(STATIC_STORIES.map((s) => s.id));
const STATIC_SHADOWING_IDS = new Set(SHADOWING_SCRIPTS.map((s) => s.id));
const STATIC_QUOTE_IDS = new Set(STATIC_QUOTES.map((q) => q.id));
const STATIC_PROVERB_IDS = new Set(STATIC_PROVERBS.map((p) => p.id));
const STATIC_PHRASE_IDS = new Set(PHRASES_LIBRARY.map((p) => p.id));
const STATIC_IDIOM_IDS = new Set(ALL_IDIOMS.map((i) => i.id));
const STATIC_GRAMMAR_TOPIC_IDS = new Set(GRAMMAR_TOPICS.map((t) => String(t.id)));

export function resolveVocabSourceLink(
  ref: VocabSourceReference,
  dynamicValidIds?: {
    storyIds?: ReadonlySet<string>;
    quoteIds?: ReadonlySet<string>;
  }
): { valid: boolean; route: string | null; fallbackMessage?: string } {
  const route = ref.route?.trim() || null;

  if (ref.kind === 'reading' && ref.sourceId) {
    const exists =
      STATIC_STORY_IDS.has(ref.sourceId) || Boolean(dynamicValidIds?.storyIds?.has(ref.sourceId));
    if (!exists) {
      return {
        valid: false,
        route: null,
        fallbackMessage: 'Bài đọc gốc không còn trên máy.',
      };
    }
    return {
      valid: true,
      route: route || `/stories?story=${encodeURIComponent(ref.sourceId)}`,
    };
  }

  if (ref.kind === 'shadowing' && ref.sourceId) {
    if (!STATIC_SHADOWING_IDS.has(ref.sourceId)) {
      return { valid: false, route: null, fallbackMessage: 'Bài Shadowing gốc không còn tồn tại.' };
    }
    return {
      valid: true,
      route: route || `/shadowing?script=${encodeURIComponent(ref.sourceId)}`,
    };
  }

  if (ref.kind === 'quote' && ref.sourceId) {
    const exists =
      STATIC_QUOTE_IDS.has(ref.sourceId) || Boolean(dynamicValidIds?.quoteIds?.has(ref.sourceId));
    if (!exists) {
      return { valid: false, route: null, fallbackMessage: 'Danh ngôn gốc không còn trên máy.' };
    }
    return {
      valid: true,
      route: route || '/quotes?tab=quotes',
    };
  }

  if (ref.kind === 'proverb' && ref.sourceId) {
    if (!STATIC_PROVERB_IDS.has(ref.sourceId)) {
      return { valid: false, route: null, fallbackMessage: 'Châm ngôn gốc không còn tồn tại.' };
    }
    return { valid: true, route: route || '/quotes?tab=proverbs' };
  }

  if (ref.kind === 'phrase' && ref.sourceId) {
    if (!STATIC_PHRASE_IDS.has(ref.sourceId)) {
      return { valid: false, route: null, fallbackMessage: 'Cụm từ gốc không còn tồn tại.' };
    }
    return { valid: true, route: route || '/phrases' };
  }

  if (ref.kind === 'idiom' && ref.sourceId) {
    if (!STATIC_IDIOM_IDS.has(ref.sourceId)) {
      return { valid: false, route: null, fallbackMessage: 'Thành ngữ gốc không còn tồn tại.' };
    }
    return { valid: true, route: route || '/idioms' };
  }

  if (ref.kind === 'grammar' && ref.sourceId) {
    const isTopic = STATIC_GRAMMAR_TOPIC_IDS.has(ref.sourceId) || ref.sourceId.startsWith('core-');
    if (!isTopic) {
      return { valid: false, route: null, fallbackMessage: 'Chủ đề ngữ pháp không còn tồn tại.' };
    }
    return {
      valid: true,
      route: route || `/grammar?topic=${encodeURIComponent(ref.sourceId)}`,
    };
  }

  if (route && route.startsWith('/')) {
    return { valid: true, route };
  }

  return { valid: false, route: null };
}

function inferLegacySourceRef(cardKey: string, source: string, now: number): VocabSourceRefInput {
  const s = (source || '').trim();
  const lower = s.toLowerCase();

  if (cardKey.startsWith('irreg:')) {
    const v1 = cardKey.slice('irreg:'.length);
    return {
      kind: 'irregular-verb',
      sourceId: v1,
      label: s || 'Động từ bất quy tắc',
      route: `/vocab?tab=irregular&q=${encodeURIComponent(v1)}`,
      addedAt: now,
    };
  }
  if (cardKey.startsWith('idiom:')) {
    const id = cardKey.slice('idiom:'.length);
    return {
      kind: 'idiom',
      sourceId: id,
      label: s || 'Thành ngữ tiếng Anh',
      route: `/idioms`,
      addedAt: now,
    };
  }
  if (cardKey.startsWith('grammar:')) {
    const parts = cardKey.split(':');
    const topicId = parts[1];
    return {
      kind: 'grammar',
      sourceId: topicId,
      label: s || 'Ngữ pháp',
      route: topicId ? `/grammar?topic=${encodeURIComponent(topicId)}` : '/grammar',
      addedAt: now,
    };
  }
  if (cardKey.startsWith('listword:')) {
    return {
      kind: 'list',
      label: s || 'Danh sách của tôi',
      route: '/vocab?tab=lists',
      addedAt: now,
    };
  }
  if (lower.includes('shadowing')) {
    return { kind: 'shadowing', label: s || 'Shadowing', route: '/shadowing', addedAt: now };
  }
  if (lower.includes('truyện')) {
    return { kind: 'reading', label: s || 'Truyện song ngữ', route: '/stories', addedAt: now };
  }
  if (lower.includes('phrases') || lower.includes('collocation')) {
    return { kind: 'phrase', label: s || 'Phrases & Collocations', route: '/phrases', addedAt: now };
  }
  if (lower.includes('danh ngôn')) {
    return { kind: 'quote', label: s || 'Danh ngôn', route: '/quotes', addedAt: now };
  }
  if (lower.includes('yêu thích')) {
    return { kind: 'favorite', label: s || 'Yêu thích', route: '/favorites', addedAt: now };
  }
  return {
    kind: 'dictionary',
    label: s || 'Tra từ',
    addedAt: now,
  };
}

/**
 * Pure, idempotent migration converting legacy cards, favorites, and listWords into unified VocabEntry records.
 * Preserves existing VocabEntry items and never resets SM-2 intervals, dueAt, ease, reps, or lapses.
 */
export function buildUnifiedEntriesFromLegacy(
  snapshot: LegacyVocabSnapshot,
  now = Date.now()
): VocabEntry[] {
  const map = new Map<string, VocabEntry>();
  for (const existing of snapshot.vocabEntries || []) {
    map.set(existing.id, existing);
  }

  const favWordSet = new Map<string, { meaning?: string; addedAt: number }>();
  for (const fav of snapshot.favorites) {
    if (fav.type !== 'word') continue;
    const rawWord = fav.payload.word || fav.id.replace(/^word:/, '');
    const norm = normalizeVocabTerm(rawWord);
    if (!norm) continue;
    favWordSet.set(norm, { meaning: fav.payload.meaning, addedAt: fav.addedAt });
  }

  // 1. Migrate legacy SM-2 cards first so their exact SRS state is preserved
  for (const card of snapshot.cards) {
    const rawTerm = card.cardKey.startsWith('irreg:')
      ? card.cardKey.slice('irreg:'.length)
      : card.front;
    const norm = normalizeVocabTerm(rawTerm);
    if (!norm) continue;
    const id = buildVocabEntryId(norm);
    const existing = map.get(id);
    const srcRef = inferLegacySourceRef(card.cardKey, card.source, now);

    // Split legacy "en — vi" example if formatted that way
    let exEn = card.example?.trim() || undefined;
    let exVi: string | undefined;
    if (exEn && exEn.includes(' — ')) {
      const splitIdx = exEn.lastIndexOf(' — ');
      exVi = exEn.slice(splitIdx + 3).trim() || undefined;
      exEn = exEn.slice(0, splitIdx).trim() || undefined;
    }

    const { entry: baseMerged } = mergeVocabEntry(
      existing,
      {
        term: rawTerm,
        type: card.cardKey.startsWith('grammar:') ? 'expression' : undefined,
        meaningVi: card.back,
        exampleEn: exEn,
        exampleVi: exVi,
        isFavorite: favWordSet.has(norm) ? true : undefined,
        sourceRef: srcRef,
        legacyCardKey: card.cardKey,
      },
      now
    );

    // Preserve legacy SM-2 state when migrating into a previously un-migrated entry
    if (!existing) {
      const reviewCount = Math.max(0, (card.reps || 0) + (card.lapses || 0));
      const learningStatus = deriveLearningStatus({
        reps: card.reps || 0,
        lapses: card.lapses || 0,
        interval: card.interval || 0,
        reviewCount,
      });
      map.set(id, {
        ...baseMerged,
        ease: card.ease || 2.5,
        interval: card.interval || 0,
        reps: card.reps || 0,
        lapses: card.lapses || 0,
        nextReviewAt: card.dueAt || now,
        reviewCount,
        correctCount: card.reps || 0,
        incorrectCount: card.lapses || 0,
        learningStatus,
        lastReviewedAt: reviewCount > 0 ? Math.min(now, card.dueAt || now) : undefined,
      });
    } else {
      map.set(id, baseMerged);
    }
  }

  // 2. Migrate word favorites not yet present
  for (const [norm, favInfo] of favWordSet.entries()) {
    const id = buildVocabEntryId(norm);
    const existing = map.get(id);
    const { entry } = mergeVocabEntry(
      existing,
      {
        term: norm,
        meaningVi: favInfo.meaning,
        isFavorite: true,
        sourceRef: {
          kind: 'favorite',
          label: 'Yêu thích',
          route: '/favorites',
          addedAt: favInfo.addedAt || now,
        },
      },
      favInfo.addedAt || now
    );
    if (!existing) {
      entry.createdAt = favInfo.addedAt || now;
    }
    map.set(id, entry);
  }

  // 3. Migrate listWords
  const listNameById = new Map<number, string>();
  for (const l of snapshot.lists) {
    if (l.id !== undefined) listNameById.set(l.id, l.name);
  }
  for (const lw of snapshot.listWords) {
    const norm = normalizeVocabTerm(lw.word);
    if (!norm) continue;
    const id = buildVocabEntryId(norm);
    const existing = map.get(id);
    const listName = listNameById.get(lw.listId) || 'Danh sách của tôi';
    const { entry } = mergeVocabEntry(
      existing,
      {
        term: lw.word,
        meaningVi: lw.meaningVi,
        notes: lw.notes,
        sourceRef: {
          kind: 'list',
          sourceId: String(lw.listId),
          label: `Danh sách: ${listName}`,
          route: '/vocab?tab=lists',
          addedAt: lw.addedAt || now,
        },
      },
      lw.addedAt || now
    );
    if (!existing) {
      entry.createdAt = lw.addedAt || now;
    }
    map.set(id, entry);
  }

  return Array.from(map.values());
}
