import type { ShadowingLevel, ShadowingSentence, ShadowingTopic } from '../data/shadowing';

export type ShadowingSpeed = 0.7 | 0.85 | 1;
export type ShadowingTopicFilter = 'Tất cả' | ShadowingTopic;
export type ShadowingLevelFilter = 'all' | ShadowingLevel;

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

export function isSpeechSynthesisSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    Boolean(window.speechSynthesis) &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  );
}
