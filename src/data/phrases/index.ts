import type { PhraseEntry, PhrasesLibraryStats, PhraseType, StoryLevel } from '../../types';
import collocationsData from './collocations.json';
import expressionsData from './expressions.json';
import phrasalVerbsData from './phrasalVerbs.json';

export const PHRASAL_VERB_PHRASES = phrasalVerbsData as PhraseEntry[];
export const COLLOCATION_PHRASES = collocationsData as PhraseEntry[];
export const EXPRESSION_PHRASES = expressionsData as PhraseEntry[];

export const PHRASES_LIBRARY: PhraseEntry[] = [
  ...PHRASAL_VERB_PHRASES,
  ...COLLOCATION_PHRASES,
  ...EXPRESSION_PHRASES,
];

export const PHRASE_LEVELS: StoryLevel[] = ['A2', 'A2+', 'B1', 'B2', 'C1'];

export const PHRASE_TYPES: PhraseType[] = ['phrasal verb', 'collocation', 'expression'];

export const PHRASE_TOPICS: string[] = Array.from(
  new Set(PHRASES_LIBRARY.map((entry) => entry.topic).filter(Boolean))
).sort((a, b) => a.localeCompare(b, 'vi'));

export function getPhrasesLibraryStats(): PhrasesLibraryStats {
  const byType: Record<PhraseType, number> = {
    'phrasal verb': 0,
    collocation: 0,
    expression: 0,
  };
  const byLevel: Record<StoryLevel, number> = {
    A2: 0,
    'A2+': 0,
    B1: 0,
    B2: 0,
    C1: 0,
  };

  for (const entry of PHRASES_LIBRARY) {
    byType[entry.type] = (byType[entry.type] || 0) + 1;
    byLevel[entry.level] = (byLevel[entry.level] || 0) + 1;
  }

  return {
    totalPhrases: PHRASES_LIBRARY.length,
    byType,
    byLevel,
    topics: PHRASE_TOPICS,
  };
}
