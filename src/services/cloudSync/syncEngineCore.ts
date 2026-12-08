import type {
  AiProvider,
  DictTab,
  FontSizeMode,
  LearningActivityCategory,
  LearningActivityRecord,
  LearningActivityType,
  ThemeMode,
  VocabEntry,
  VocabEntryType,
  VocabLearningStatus,
  VocabSourceReference,
} from '../../types';
import type {
  AppSettingsRecord,
  FavoriteRecord,
  GrammarReadRecord,
  HistoryRecord,
  ListRecord,
  ListWordRecord,
  ModuleProgressRecord,
  ProgressRecord,
  StatsRecord,
} from '../db';

export type SyncEntityType =
  | 'vocab'
  | 'favorite'
  | 'history'
  | 'progress'
  | 'learningDay'
  | 'list'
  | 'settings';

export interface CloudLearningActivityCompact {
  id: string;
  activityType: LearningActivityType;
  category: LearningActivityCategory;
  dedupKey: string;
  points: number;
  label?: string;
  createdAt: number;
}

export interface CloudListWordCompact {
  word: string;
  meaningVi: string;
  notes: string;
  addedAt: number;
}

export interface CloudVocabPayload {
  uid: string;
  docId: string;
  entryId: string;
  term: string;
  normalizedTerm: string;
  entryType: VocabEntryType;
  meaningVi: string;
  definitionEn?: string;
  pronunciation?: string;
  partOfSpeech?: string;
  exampleEn?: string;
  exampleVi?: string;
  level?: string;
  topic?: string;
  notes?: string;
  isFavorite: boolean;
  learningStatus: VocabLearningStatus;
  ease: number;
  interval: number;
  reps: number;
  lapses: number;
  reviewCount: number;
  correctCount: number;
  incorrectCount: number;
  nextReviewAt: number;
  lastReviewedAt?: number;
  sourceRefs?: Array<{
    kind: string;
    sourceId?: string;
    label: string;
    contextSnippet?: string;
    route?: string;
    addedAt: number;
  }>;
  clientCreatedAt: number;
  clientUpdatedAt: number;
  deleted: boolean;
  revision: number;
  mutationId: string;
}

export interface CloudFavoritePayload {
  uid: string;
  docId: string;
  favId: string;
  favType: 'word' | 'quote' | 'story';
  label: string;
  subLabel?: string;
  category?: string;
  addedAt: number;
  clientUpdatedAt: number;
  deleted: boolean;
  revision: number;
  mutationId: string;
}

export interface CloudHistoryPayload {
  uid: string;
  docId: string;
  word: string;
  lang: 'en' | 'vi' | 'translate';
  recordType: 'lookup' | 'translate';
  searchedAt: number;
  clientUpdatedAt: number;
  deleted: boolean;
  revision: number;
  mutationId: string;
}

export interface CloudProgressPayload {
  uid: string;
  docId: string;
  progressKey: string;
  kind: 'module' | 'grammar' | 'story';
  module: string;
  itemId: string;
  completed: boolean;
  score?: number;
  paragraphIndex?: number;
  clientUpdatedAt: number;
  deleted: boolean;
  revision: number;
  mutationId: string;
}

export interface CloudLearningDayPayload {
  uid: string;
  day: string;
  reviewed: number;
  points: number;
  actionCount: number;
  categoryPoints: Record<string, number>;
  activities: CloudLearningActivityCompact[];
  clientUpdatedAt: number;
  revision: number;
  mutationId: string;
}

export interface CloudCustomListPayload {
  uid: string;
  docId: string;
  name: string;
  words: CloudListWordCompact[];
  clientCreatedAt: number;
  clientUpdatedAt: number;
  deleted: boolean;
  revision: number;
  mutationId: string;
}

export interface CloudSettingsPayload {
  uid: string;
  theme: ThemeMode;
  lastDictTab: DictTab;
  defaultDictTab: DictTab;
  fontSize: FontSizeMode;
  reduceMotion: boolean;
  aiOrder: AiProvider[];
  revision: number;
  mutationId: string;
}

export function fnv1a64Hex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (c << 3) ^ i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const p1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const p2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${p1}${p2}`;
}

/**
 * Produces deterministic document IDs strictly matching Firestore rule `^[a-zA-Z0-9_-]+$` (1..128 chars).
 */
export function toSafeDocId(prefix: string, rawKey: string): string {
  const cleanPrefix = (prefix || 'doc').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 16) || 'doc';
  const slug = rawKey
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  const hash = fnv1a64Hex(rawKey);
  const combined = slug ? `${cleanPrefix}_${slug}_${hash}` : `${cleanPrefix}_${hash}`;
  return combined.slice(0, 128);
}

export function createMutationId(deviceId: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const cleanDevice = deviceId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'dev';
  return `${cleanDevice}_${Date.now()}_${rand}`.slice(0, 128);
}

export function isDuplicateMutation(recentMutationIds: string[], mutationId: string): boolean {
  return recentMutationIds.includes(mutationId);
}

export function appendRecentMutationId(
  recentMutationIds: string[],
  mutationId: string,
  max = 20
): string[] {
  const filtered = recentMutationIds.filter((id) => id !== mutationId);
  filtered.push(mutationId);
  if (filtered.length > max) {
    return filtered.slice(filtered.length - max);
  }
  return filtered;
}

export type ConflictWinner = 'local' | 'remote' | 'equal';

export function resolveLwwConflict(
  localUpdatedAt: number,
  localRevision: number,
  remoteUpdatedAt: number,
  remoteRevision: number
): ConflictWinner {
  if (localUpdatedAt !== remoteUpdatedAt) {
    return localUpdatedAt > remoteUpdatedAt ? 'local' : 'remote';
  }
  if (localRevision !== remoteRevision) {
    return localRevision > remoteRevision ? 'local' : 'remote';
  }
  return 'equal';
}

function clip(value: string | undefined, maxLen: number): string {
  if (!value) return '';
  return value.length > maxLen ? value.slice(0, maxLen) : value;
}

export function toCloudVocabPayload(
  uid: string,
  entry: VocabEntry,
  revision: number,
  mutationId: string,
  deleted = false
): CloudVocabPayload {
  const docId = toSafeDocId('v', entry.id);
  const payload: CloudVocabPayload = {
    uid,
    docId,
    entryId: clip(entry.id, 200),
    term: clip(entry.term || entry.normalizedTerm || 'word', 200),
    normalizedTerm: clip(entry.normalizedTerm || entry.term.toLowerCase(), 200),
    entryType: entry.type,
    meaningVi: clip(entry.meaningVi || '', 2000),
    isFavorite: Boolean(entry.isFavorite),
    learningStatus: entry.learningStatus,
    ease: Number.isFinite(entry.ease) ? entry.ease : 2.5,
    interval: Number.isFinite(entry.interval) ? entry.interval : 0,
    reps: Number.isFinite(entry.reps) ? entry.reps : 0,
    lapses: Number.isFinite(entry.lapses) ? entry.lapses : 0,
    reviewCount: Number.isFinite(entry.reviewCount) ? entry.reviewCount : 0,
    correctCount: Number.isFinite(entry.correctCount) ? entry.correctCount : 0,
    incorrectCount: Number.isFinite(entry.incorrectCount) ? entry.incorrectCount : 0,
    nextReviewAt: Number.isFinite(entry.nextReviewAt) ? entry.nextReviewAt : Date.now(),
    clientCreatedAt: Number.isFinite(entry.createdAt) ? entry.createdAt : Date.now(),
    clientUpdatedAt: Number.isFinite(entry.updatedAt) ? entry.updatedAt : Date.now(),
    deleted,
    revision,
    mutationId: clip(mutationId, 128),
  };

  if (entry.definitionEn) payload.definitionEn = clip(entry.definitionEn, 2000);
  if (entry.pronunciation) payload.pronunciation = clip(entry.pronunciation, 200);
  if (entry.partOfSpeech) payload.partOfSpeech = clip(entry.partOfSpeech, 120);
  if (entry.exampleEn) payload.exampleEn = clip(entry.exampleEn, 1000);
  if (entry.exampleVi) payload.exampleVi = clip(entry.exampleVi, 1000);
  if (entry.level) payload.level = clip(entry.level, 16);
  if (entry.topic) payload.topic = clip(entry.topic, 120);
  if (entry.notes) payload.notes = clip(entry.notes, 2000);
  if (typeof entry.lastReviewedAt === 'number' && Number.isFinite(entry.lastReviewedAt)) {
    payload.lastReviewedAt = entry.lastReviewedAt;
  }
  if (Array.isArray(entry.sourceReferences) && entry.sourceReferences.length > 0) {
    payload.sourceRefs = entry.sourceReferences.slice(0, 20).map((ref) => ({
      kind: clip(ref.kind, 32),
      ...(ref.sourceId ? { sourceId: clip(ref.sourceId, 120) } : {}),
      label: clip(ref.label, 160),
      ...(ref.contextSnippet ? { contextSnippet: clip(ref.contextSnippet, 240) } : {}),
      ...(ref.route ? { route: clip(ref.route, 120) } : {}),
      addedAt: Number.isFinite(ref.addedAt) ? ref.addedAt : Date.now(),
    }));
  }

  return payload;
}

export function fromCloudVocabPayload(remote: CloudVocabPayload): VocabEntry {
  const sourceReferences: VocabSourceReference[] = (remote.sourceRefs || []).map((r) => ({
    kind: (r.kind as VocabSourceReference['kind']) || 'manual',
    sourceId: r.sourceId,
    label: r.label,
    contextSnippet: r.contextSnippet,
    route: r.route,
    addedAt: r.addedAt,
  }));

  return {
    id: remote.entryId,
    term: remote.term,
    normalizedTerm: remote.normalizedTerm,
    type: remote.entryType,
    meaningVi: remote.meaningVi,
    definitionEn: remote.definitionEn,
    pronunciation: remote.pronunciation,
    partOfSpeech: remote.partOfSpeech,
    exampleEn: remote.exampleEn,
    exampleVi: remote.exampleVi,
    level: remote.level as VocabEntry['level'],
    topic: remote.topic,
    notes: remote.notes,
    isFavorite: remote.isFavorite,
    learningStatus: remote.learningStatus,
    createdAt: remote.clientCreatedAt,
    updatedAt: remote.clientUpdatedAt,
    lastReviewedAt: remote.lastReviewedAt,
    nextReviewAt: remote.nextReviewAt,
    reviewCount: remote.reviewCount,
    correctCount: remote.correctCount,
    incorrectCount: remote.incorrectCount,
    ease: remote.ease,
    interval: remote.interval,
    reps: remote.reps,
    lapses: remote.lapses,
    sourceReferences,
  };
}

export function mergeVocabSourceReferences(
  a: VocabSourceReference[] = [],
  b: VocabSourceReference[] = []
): VocabSourceReference[] {
  const map = new Map<string, VocabSourceReference>();
  for (const item of [...a, ...b]) {
    const key = `${item.kind}:${item.sourceId || item.label}`;
    const prev = map.get(key);
    if (!prev || item.addedAt < prev.addedAt) {
      map.set(key, item);
    }
  }
  return Array.from(map.values())
    .sort((x, y) => x.addedAt - y.addedAt)
    .slice(0, 20);
}

export function mergeVocabEntries(local: VocabEntry, remote: CloudVocabPayload): VocabEntry {
  const remoteEntry = fromCloudVocabPayload(remote);
  const localWins = local.updatedAt >= remoteEntry.updatedAt;
  const primary = localWins ? local : remoteEntry;
  const secondary = localWins ? remoteEntry : local;

  const higherProgress =
    local.reviewCount > remoteEntry.reviewCount ||
    (local.reviewCount === remoteEntry.reviewCount && local.reps > remoteEntry.reps)
      ? local
      : remoteEntry;

  return {
    ...secondary,
    ...primary,
    meaningVi: primary.meaningVi || secondary.meaningVi,
    definitionEn: primary.definitionEn || secondary.definitionEn,
    pronunciation: primary.pronunciation || secondary.pronunciation,
    partOfSpeech: primary.partOfSpeech || secondary.partOfSpeech,
    exampleEn: primary.exampleEn || secondary.exampleEn,
    exampleVi: primary.exampleVi || secondary.exampleVi,
    notes: primary.notes || secondary.notes,
    isFavorite: Boolean(primary.isFavorite || secondary.isFavorite),
    createdAt: Math.min(local.createdAt, remoteEntry.createdAt),
    updatedAt: Math.max(local.updatedAt, remoteEntry.updatedAt),
    reviewCount: Math.max(local.reviewCount, remoteEntry.reviewCount),
    correctCount: Math.max(local.correctCount, remoteEntry.correctCount),
    incorrectCount: Math.max(local.incorrectCount, remoteEntry.incorrectCount),
    ease: higherProgress.ease,
    interval: higherProgress.interval,
    reps: higherProgress.reps,
    lapses: Math.max(local.lapses, remoteEntry.lapses),
    learningStatus: primary.learningStatus === 'mastered' || secondary.learningStatus === 'mastered'
      ? 'mastered'
      : primary.learningStatus,
    nextReviewAt: higherProgress.nextReviewAt,
    lastReviewedAt: Math.max(local.lastReviewedAt || 0, remoteEntry.lastReviewedAt || 0) || undefined,
    sourceReferences: mergeVocabSourceReferences(local.sourceReferences, remoteEntry.sourceReferences),
  };
}

export function toCloudFavoritePayload(
  uid: string,
  fav: FavoriteRecord,
  revision: number,
  mutationId: string,
  deleted = false
): CloudFavoritePayload {
  const docId = toSafeDocId('f', fav.id);
  const label =
    fav.payload.word ||
    fav.payload.quote?.en ||
    fav.payload.title ||
    fav.id;
  const subLabel =
    fav.payload.meaning ||
    fav.payload.quote?.vi ||
    fav.payload.titleVi ||
    undefined;
  const category = fav.payload.category || fav.payload.quote?.author || undefined;

  const payload: CloudFavoritePayload = {
    uid,
    docId,
    favId: clip(fav.id, 200),
    favType: fav.type,
    label: clip(label, 500),
    addedAt: Number.isFinite(fav.addedAt) ? fav.addedAt : Date.now(),
    clientUpdatedAt: Number.isFinite(fav.addedAt) ? fav.addedAt : Date.now(),
    deleted,
    revision,
    mutationId: clip(mutationId, 128),
  };
  if (subLabel) payload.subLabel = clip(subLabel, 1000);
  if (category) payload.category = clip(category, 120);
  return payload;
}

export function fromCloudFavoritePayload(remote: CloudFavoritePayload): FavoriteRecord {
  if (remote.favType === 'quote') {
    return {
      id: remote.favId,
      type: 'quote',
      payload: {
        quote: {
          id: remote.favId.replace(/^quote:/, ''),
          en: remote.label,
          vi: remote.subLabel || '',
          author: remote.category || '',
          vocab: [],
        },
      },
      addedAt: remote.addedAt,
    };
  }
  if (remote.favType === 'story') {
    return {
      id: remote.favId,
      type: 'story',
      payload: {
        storyId: remote.favId.replace(/^story:/, ''),
        title: remote.label,
        titleVi: remote.subLabel,
        category: remote.category,
      },
      addedAt: remote.addedAt,
    };
  }
  return {
    id: remote.favId,
    type: 'word',
    payload: {
      word: remote.label,
      meaning: remote.subLabel,
    },
    addedAt: remote.addedAt,
  };
}

export function historyNaturalKey(h: Pick<HistoryRecord, 'word' | 'lang' | 'type' | 'searchedAt'>): string {
  const type = h.type || 'lookup';
  const normalizedWord = h.word.trim().toLowerCase();
  return `${type}:${h.lang}:${normalizedWord}:${h.searchedAt}`;
}

export function toCloudHistoryPayload(
  uid: string,
  h: HistoryRecord,
  revision: number,
  mutationId: string,
  deleted = false
): CloudHistoryPayload {
  const key = historyNaturalKey(h);
  const docId = toSafeDocId('h', key);
  return {
    uid,
    docId,
    word: clip((h.word || '').trim() || 'word', 300),
    lang: h.lang,
    recordType: h.type || 'lookup',
    searchedAt: h.searchedAt,
    clientUpdatedAt: h.searchedAt,
    deleted,
    revision,
    mutationId: clip(mutationId, 128),
  };
}

export function toCloudProgressPayload(
  uid: string,
  input:
    | { kind: 'module'; record: ModuleProgressRecord }
    | { kind: 'grammar'; record: GrammarReadRecord }
    | { kind: 'story'; record: ProgressRecord },
  revision: number,
  mutationId: string,
  deleted = false
): CloudProgressPayload {
  if (input.kind === 'module') {
    const progressKey = `module:${input.record.key}`;
    return {
      uid,
      docId: toSafeDocId('p', progressKey),
      progressKey: clip(progressKey, 200),
      kind: 'module',
      module: clip(input.record.module, 40),
      itemId: clip(input.record.itemId, 160),
      completed: Boolean(input.record.completed),
      ...(typeof input.record.score === 'number' ? { score: input.record.score } : {}),
      clientUpdatedAt: input.record.updatedAt,
      deleted,
      revision,
      mutationId: clip(mutationId, 128),
    };
  }
  if (input.kind === 'grammar') {
    const progressKey = `grammarRead:${input.record.topicId}`;
    return {
      uid,
      docId: toSafeDocId('p', progressKey),
      progressKey: clip(progressKey, 200),
      kind: 'grammar',
      module: 'grammarRead',
      itemId: clip(input.record.topicId, 160),
      completed: true,
      clientUpdatedAt: input.record.readAt,
      deleted,
      revision,
      mutationId: clip(mutationId, 128),
    };
  }
  const progressKey = `storyProgress:${input.record.storyId}`;
  return {
    uid,
    docId: toSafeDocId('p', progressKey),
    progressKey: clip(progressKey, 200),
    kind: 'story',
    module: 'storyProgress',
    itemId: clip(input.record.storyId, 160),
    completed: false,
    paragraphIndex: input.record.paragraphIndex,
    clientUpdatedAt: input.record.updatedAt,
    deleted,
    revision,
    mutationId: clip(mutationId, 128),
  };
}

export function buildCloudLearningDayPayload(
  uid: string,
  day: string,
  localActivities: LearningActivityRecord[],
  remoteActivities: CloudLearningActivityCompact[],
  localStat: StatsRecord | undefined,
  remoteReviewed: number,
  revision: number,
  mutationId: string
): CloudLearningDayPayload {
  const byId = new Map<string, CloudLearningActivityCompact>();
  for (const r of remoteActivities) {
    byId.set(r.id, r);
  }
  for (const l of localActivities) {
    byId.set(l.id, {
      id: clip(l.id, 180),
      activityType: l.activityType,
      category: l.category,
      dedupKey: clip(l.dedupKey, 120),
      points: l.points,
      ...(l.label ? { label: clip(l.label, 120) } : {}),
      createdAt: l.createdAt,
    });
  }

  const mergedActivities = Array.from(byId.values())
    .sort((a, b) => a.createdAt - b.createdAt)
    .slice(0, 250);

  const categoryPoints: Record<string, number> = {};
  let totalPoints = 0;
  for (const act of mergedActivities) {
    totalPoints += act.points;
    categoryPoints[act.category] = (categoryPoints[act.category] || 0) + act.points;
  }

  const reviewed = Math.max(localStat?.reviewed || 0, remoteReviewed || 0);

  return {
    uid,
    day,
    reviewed,
    points: totalPoints,
    actionCount: mergedActivities.length,
    categoryPoints,
    activities: mergedActivities,
    clientUpdatedAt: Date.now(),
    revision,
    mutationId: clip(mutationId, 128),
  };
}

export function toCloudCustomListPayload(
  uid: string,
  list: ListRecord,
  words: ListWordRecord[],
  revision: number,
  mutationId: string,
  deleted = false
): CloudCustomListPayload {
  const stableKey = `${list.name.trim().toLowerCase()}_${list.createdAt}`;
  const docId = toSafeDocId('l', stableKey);

  const dedup = new Map<string, CloudListWordCompact>();
  for (const w of words) {
    const key = w.word.trim().toLowerCase();
    if (!dedup.has(key)) {
      dedup.set(key, {
        word: clip(w.word, 160),
        meaningVi: clip(w.meaningVi || '', 500),
        notes: clip(w.notes || '', 500),
        addedAt: w.addedAt,
      });
    }
  }

  return {
    uid,
    docId,
    name: clip((list.name || '').trim() || 'Danh sách từ vựng', 120),
    words: Array.from(dedup.values()).slice(0, 500),
    clientCreatedAt: list.createdAt,
    clientUpdatedAt: Date.now(),
    deleted,
    revision,
    mutationId: clip(mutationId, 128),
  };
}

export function toCloudSettingsPayload(
  uid: string,
  settings: AppSettingsRecord,
  revision: number,
  mutationId: string
): CloudSettingsPayload {
  const validProviders = settings.aiOrder.filter(
    (p): p is AiProvider => p === 'gemini' || p === 'groq' || p === 'openrouter'
  );
  return {
    uid,
    theme: settings.theme || 'light',
    lastDictTab: settings.lastDictTab || 'en',
    defaultDictTab: settings.defaultDictTab || 'en',
    fontSize: settings.fontSize || 'M',
    reduceMotion: Boolean(settings.reduceMotion),
    aiOrder: validProviders.length > 0 ? validProviders.slice(0, 5) : ['gemini', 'groq', 'openrouter'],
    revision,
    mutationId: clip(mutationId, 128),
  };
}

export interface GuestSnapshotCounts {
  vocabCount: number;
  favoritesCount: number;
  historyCount: number;
  listsCount: number;
  learningActivitiesCount: number;
  progressCount: number;
  total: number;
}

export function summarizeGuestSnapshot(input: {
  vocab: VocabEntry[];
  favorites: FavoriteRecord[];
  history: HistoryRecord[];
  lists: ListRecord[];
  learningActivities: LearningActivityRecord[];
  progressCount: number;
}): GuestSnapshotCounts {
  const vocabCount = input.vocab.length;
  const favoritesCount = input.favorites.length;
  const historyCount = input.history.length;
  const listsCount = input.lists.length;
  const learningActivitiesCount = input.learningActivities.length;
  const total =
    vocabCount +
    favoritesCount +
    historyCount +
    listsCount +
    learningActivitiesCount +
    input.progressCount;
  return {
    vocabCount,
    favoritesCount,
    historyCount,
    listsCount,
    learningActivitiesCount,
    progressCount: input.progressCount,
    total,
  };
}
