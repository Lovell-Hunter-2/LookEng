import type {
  ShadowingAccent,
  ShadowingCategory,
  ShadowingKeyVocab,
  ShadowingLevel,
  ShadowingScript,
  ShadowingScriptLevel,
  ShadowingSegment,
  ShadowingSentence,
  ShadowingTopic,
} from '../data/shadowing';
import type { LocalWordTranslation, PhraseEntry } from '../types';

export type ShadowingSpeed = 0.7 | 0.85 | 1 | 1.15;
export type ShadowingTopicFilter = 'Tất cả' | ShadowingTopic;
export type ShadowingLevelFilter = 'all' | ShadowingLevel;

export type ShadowingScriptLevelFilter = 'all' | ShadowingScriptLevel;
export type ShadowingScriptCategoryFilter = 'all' | ShadowingCategory;
export type ShadowingScriptStatusFilter = 'all' | 'todo' | 'completed';
export type ShadowingLearningMode = 'listen' | 'read' | 'shadow' | 'review';

export const SHADOWING_SPEEDS: ShadowingSpeed[] = [0.7, 0.85, 1, 1.15];

export function countEnglishWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function classifySentenceLevel(text: string): ShadowingLevel {
  return countEnglishWords(text) < 10 ? 'short' : 'medium';
}

export function filterShadowingSentences(
  sentences: ShadowingSentence[],
  topic: ShadowingTopicFilter,
  level: ShadowingLevelFilter
): ShadowingSentence[] {
  return sentences.filter((item) => {
    if (topic !== 'Tất cả' && item.topic !== topic) return false;
    if (level !== 'all' && item.level !== level) return false;
    return true;
  });
}

export function computeShadowingProgress(
  sentences: ShadowingSentence[],
  practicedIds: ReadonlySet<string>
): { practicedCount: number; totalCount: number; percent: number } {
  const totalCount = sentences.length;
  if (totalCount === 0) {
    return { practicedCount: 0, totalCount: 0, percent: 0 };
  }
  let practicedCount = 0;
  for (const s of sentences) {
    if (practicedIds.has(s.id)) practicedCount += 1;
  }
  const percent = Math.round((practicedCount / totalCount) * 100);
  return { practicedCount, totalCount, percent };
}

export function getSegmentTextForAccent(
  segment: ShadowingSegment,
  accent: ShadowingAccent
): string {
  if (accent === 'uk' && segment.enUk && segment.enUk.trim().length > 0) {
    return segment.enUk;
  }
  return segment.en;
}

export function getScriptFullText(
  script: ShadowingScript,
  accent: ShadowingAccent = 'us'
): string {
  return script.segments.map((seg) => getSegmentTextForAccent(seg, accent)).join(' ');
}

export function countScriptWords(
  script: ShadowingScript,
  accent: ShadowingAccent = 'us'
): number {
  return countEnglishWords(getScriptFullText(script, accent));
}

export function formatDurationLabel(durationSec: number): string {
  const rounded = Math.max(1, Math.round(durationSec));
  if (rounded < 60) {
    return `~${rounded} giây`;
  }
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  if (secs === 0) {
    return `~${mins} phút`;
  }
  return `~${mins} phút ${String(secs).padStart(2, '0')} giây`;
}

export interface FilterShadowingScriptsOptions {
  completedIds?: ReadonlySet<string>;
  statusFilter?: ShadowingScriptStatusFilter;
}

export function filterShadowingScripts(
  scripts: ShadowingScript[],
  levelFilter: ShadowingScriptLevelFilter,
  categoryFilter: ShadowingScriptCategoryFilter,
  query: string,
  options?: FilterShadowingScriptsOptions
): ShadowingScript[] {
  const normalizedQuery = query.trim().toLowerCase();
  const statusFilter = options?.statusFilter ?? 'all';
  const completedIds = options?.completedIds;

  return scripts.filter((item) => {
    if (levelFilter !== 'all' && item.level !== levelFilter) return false;
    if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;

    if (statusFilter !== 'all' && completedIds) {
      const done = completedIds.has(item.id);
      if (statusFilter === 'completed' && !done) return false;
      if (statusFilter === 'todo' && done) return false;
    }

    if (!normalizedQuery) return true;
    const haystack = [
      item.title,
      item.titleVi,
      item.topic,
      item.summary,
      item.category,
      item.level,
      ...item.keyVocab.map((v) => `${v.word} ${v.vi}`),
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(normalizedQuery);
  });
}

export function computeScriptCompletion(
  scripts: ShadowingScript[],
  completedIds: ReadonlySet<string>
): { completedCount: number; totalCount: number; percent: number } {
  const totalCount = scripts.length;
  if (totalCount === 0) {
    return { completedCount: 0, totalCount: 0, percent: 0 };
  }
  let completedCount = 0;
  for (const script of scripts) {
    if (completedIds.has(script.id)) completedCount += 1;
  }
  const percent = Math.round((completedCount / totalCount) * 100);
  return { completedCount, totalCount, percent };
}

export function buildShadowingVocabMap(
  keyVocab: ShadowingKeyVocab[]
): Record<string, LocalWordTranslation> {
  const map: Record<string, LocalWordTranslation> = {};
  for (const item of keyVocab) {
    const normalized = item.word.trim().toLowerCase();
    if (!normalized) continue;
    map[normalized] = {
      word: item.word,
      meaningVi: item.vi,
      ipa: item.ipa,
      pos: item.pos,
    };
  }
  return map;
}

export interface MinimalSpeechVoice {
  name: string;
  lang: string;
  localService?: boolean;
}

export type VoiceMatchQuality = 'exact' | 'generic-english' | 'none';

export interface VoiceAccentInspection<T extends MinimalSpeechVoice> {
  voice: T | null;
  quality: VoiceMatchQuality;
  targetLang: 'en-GB' | 'en-US';
  requestedLabel: string;
}

function getPreferredHintsForAccent(accent: ShadowingAccent): string[] {
  return accent === 'uk'
    ? ['daniel', 'kate', 'serena', 'martha', 'arthur', 'oliver', 'libby', 'sonia', 'ryan', 'british', 'uk']
    : ['samantha', 'alex', 'allison', 'ava', 'jenny', 'aria', 'guy', 'matthew', 'american', 'us'];
}

export function inspectVoiceForAccent<T extends MinimalSpeechVoice>(
  voices: T[],
  accent: ShadowingAccent
): VoiceAccentInspection<T> {
  const targetLang = accent === 'uk' ? 'en-GB' : 'en-US';
  const requestedLabel = accent === 'uk' ? 'Anh - Anh (UK)' : 'Anh - Mỹ (US)';

  if (!Array.isArray(voices) || voices.length === 0) {
    return {
      voice: null,
      quality: 'none',
      targetLang,
      requestedLabel,
    };
  }

  const normalizedTarget = targetLang.toLowerCase();
  const altLang = normalizedTarget.replace('-', '_');
  const preferredHints = getPreferredHintsForAccent(accent);

  const exactMatches = voices.filter((v) => {
    const lang = v.lang.toLowerCase();
    return lang === normalizedTarget || lang === altLang || lang.startsWith(`${normalizedTarget}-`);
  });

  if (exactMatches.length > 0) {
    for (const hint of preferredHints) {
      const hinted = exactMatches.find((v) => v.name.toLowerCase().includes(hint));
      if (hinted) {
        return {
          voice: hinted,
          quality: 'exact',
          targetLang,
          requestedLabel,
        };
      }
    }
    return {
      voice: exactMatches[0],
      quality: 'exact',
      targetLang,
      requestedLabel,
    };
  }

  const englishFallback = voices.filter((v) => v.lang.toLowerCase().startsWith('en'));
  if (englishFallback.length > 0) {
    for (const hint of preferredHints) {
      const hinted = englishFallback.find((v) => v.name.toLowerCase().includes(hint));
      if (hinted) {
        return {
          voice: hinted,
          quality: 'generic-english',
          targetLang,
          requestedLabel,
        };
      }
    }
    return {
      voice: englishFallback[0],
      quality: 'generic-english',
      targetLang,
      requestedLabel,
    };
  }

  return {
    voice: null,
    quality: 'none',
    targetLang,
    requestedLabel,
  };
}

export function selectVoiceForAccent<T extends MinimalSpeechVoice>(
  voices: T[],
  accent: ShadowingAccent
): T | null {
  return inspectVoiceForAccent(voices, accent).voice;
}

export interface ShadowingMatchedPhrase {
  entry: PhraseEntry;
  segmentIndex: number;
  matchedText: string;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function findPhrasesInScript(
  script: ShadowingScript,
  phrases: PhraseEntry[],
  accent: ShadowingAccent = 'us'
): ShadowingMatchedPhrase[] {
  if (!phrases || phrases.length === 0 || script.segments.length === 0) return [];

  const segmentTexts = script.segments.map((seg) => getSegmentTextForAccent(seg, accent));
  const combinedLower = segmentTexts.join('\n').toLowerCase();
  const matches: ShadowingMatchedPhrase[] = [];
  const seenIds = new Set<string>();

  for (const entry of phrases) {
    if (!entry.phrase || seenIds.has(entry.id)) continue;
    const candidates = [entry.phrase, ...(entry.verbForms ?? [])]
      .map((c) => c.trim())
      .filter((c) => c.length >= 4 && /\s/.test(c));

    let found: { segmentIndex: number; matchedText: string } | null = null;
    for (const candidate of candidates) {
      if (!combinedLower.includes(candidate.toLowerCase())) continue;
      const pattern = new RegExp(`\\b${escapeRegex(candidate)}\\b`, 'i');
      for (let i = 0; i < segmentTexts.length; i += 1) {
        const hit = segmentTexts[i].match(pattern);
        if (hit) {
          found = { segmentIndex: i, matchedText: hit[0] };
          break;
        }
      }
      if (found) break;
    }

    if (found) {
      seenIds.add(entry.id);
      matches.push({
        entry,
        segmentIndex: found.segmentIndex,
        matchedText: found.matchedText,
      });
    }
  }

  return matches.sort((a, b) => a.segmentIndex - b.segmentIndex);
}

export function resolveResumeSegmentIndex(currentIndex: number, totalSegments: number): number {
  if (totalSegments <= 0) return 0;
  if (currentIndex < 0) return 0;
  if (currentIndex >= totalSegments) return totalSegments - 1;
  return currentIndex;
}

export function getReviewStorageKey(scriptId: string): string {
  return `lookeng:shadowing-review:${scriptId}`;
}

export function isSpeechSynthesisSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    Boolean(window.speechSynthesis) &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  );
}
