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
import type { LocalWordTranslation } from '../types';

export type ShadowingSpeed = 0.7 | 0.85 | 1;
export type ShadowingTopicFilter = 'Tất cả' | ShadowingTopic;
export type ShadowingLevelFilter = 'all' | ShadowingLevel;

export type ShadowingScriptLevelFilter = 'all' | ShadowingScriptLevel;
export type ShadowingScriptCategoryFilter = 'all' | ShadowingCategory;

export const SHADOWING_SPEEDS: ShadowingSpeed[] = [0.7, 0.85, 1];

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

export function filterShadowingScripts(
  scripts: ShadowingScript[],
  levelFilter: ShadowingScriptLevelFilter,
  categoryFilter: ShadowingScriptCategoryFilter,
  query: string
): ShadowingScript[] {
  const normalizedQuery = query.trim().toLowerCase();
  return scripts.filter((item) => {
    if (levelFilter !== 'all' && item.level !== levelFilter) return false;
    if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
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

export function selectVoiceForAccent<T extends MinimalSpeechVoice>(
  voices: T[],
  accent: ShadowingAccent
): T | null {
  if (!Array.isArray(voices) || voices.length === 0) return null;
  const targetLang = accent === 'uk' ? 'en-gb' : 'en-us';
  const altLang = accent === 'uk' ? 'en_gb' : 'en_us';
  const preferredHints =
    accent === 'uk'
      ? ['daniel', 'kate', 'serena', 'martha', 'arthur', 'oliver', 'libby', 'sonia', 'ryan', 'british', 'uk']
      : ['samantha', 'alex', 'allison', 'ava', 'jenny', 'aria', 'guy', 'matthew', 'american', 'us'];

  const exactMatches = voices.filter((v) => {
    const lang = v.lang.toLowerCase();
    return lang === targetLang || lang === altLang || lang.startsWith(`${targetLang}-`);
  });

  if (exactMatches.length > 0) {
    for (const hint of preferredHints) {
      const hinted = exactMatches.find((v) => v.name.toLowerCase().includes(hint));
      if (hinted) return hinted;
    }
    return exactMatches[0];
  }

  const englishFallback = voices.filter((v) => v.lang.toLowerCase().startsWith('en'));
  if (englishFallback.length > 0) {
    for (const hint of preferredHints) {
      const hinted = englishFallback.find((v) => v.name.toLowerCase().includes(hint));
      if (hinted) return hinted;
    }
    return englishFallback[0];
  }

  return null;
}

export function isSpeechSynthesisSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    Boolean(window.speechSynthesis) &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  );
}
