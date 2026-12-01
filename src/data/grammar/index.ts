import coreJson from './core.json';
import partsOfSpeechJson from './chunks/parts-of-speech.json';
import partsOfSpeechBatch2Json from './chunks/parts-of-speech-2.json';
import tensesJson from './chunks/tenses.json';
import verbsJson from './chunks/verbs.json';
import sentencesJson from './chunks/sentences.json';
import structuresBatch1Json from './chunks/structures-1.json';
import structuresBatch2Json from './chunks/structures-2.json';
import structuresBatch3Json from './chunks/structures-3.json';
import structuresBatch4Json from './chunks/structures-4.json';
import topicsJson from './topics.json';
import type {
  GrammarContent,
  GrammarLibraryDataset,
  GrammarTopicMeta,
  SentencePatternMeta,
} from '../../types';

export type { GrammarTopicMeta, SentencePatternMeta };

const TOPICS_DATASET = topicsJson as GrammarLibraryDataset;

export const GRAMMAR_TOPICS: GrammarTopicMeta[] = TOPICS_DATASET.topics;
export const SENTENCE_PATTERNS: SentencePatternMeta[] = TOPICS_DATASET.sentencePatterns;

export const GRAMMAR_CATEGORIES: string[] = [
  'Tất cả',
  ...Array.from(new Set(GRAMMAR_TOPICS.map((t) => t.category))),
];

const CORE_LESSONS = coreJson as Record<string, GrammarContent>;
const PARTS_OF_SPEECH_LESSONS = partsOfSpeechJson as Record<string, GrammarContent>;
const PARTS_OF_SPEECH_BATCH2_LESSONS = partsOfSpeechBatch2Json as Record<string, GrammarContent>;
const TENSE_LESSONS = tensesJson as Record<string, GrammarContent>;
const VERB_LESSONS = verbsJson as Record<string, GrammarContent>;
const SENTENCE_LESSONS = sentencesJson as Record<string, GrammarContent>;
const STRUCTURE_BATCH1_LESSONS = structuresBatch1Json as Record<string, GrammarContent>;
const STRUCTURE_BATCH2_LESSONS = structuresBatch2Json as Record<string, GrammarContent>;
const STRUCTURE_BATCH3_LESSONS = structuresBatch3Json as Record<string, GrammarContent>;
const STRUCTURE_BATCH4_LESSONS = structuresBatch4Json as Record<string, GrammarContent>;

/**
 * Registry of grammar lessons merged by topic/pattern key.
 * Modular chunks (e.g., chunks/tenses.json, chunks/parts-of-speech.json, chunks/parts-of-speech-2.json, chunks/verbs.json, chunks/sentences.json, chunks/structures-1.json, chunks/structures-2.json, chunks/structures-3.json, chunks/structures-4.json) override legacy summaries in core.json.
 * To add a new grammar chunk, import the JSON file and merge it here.
 */
export const GRAMMAR_LESSONS: Record<string, GrammarContent> = {
  ...CORE_LESSONS,
  ...PARTS_OF_SPEECH_LESSONS,
  ...PARTS_OF_SPEECH_BATCH2_LESSONS,
  ...VERB_LESSONS,
  ...SENTENCE_LESSONS,
  ...STRUCTURE_BATCH1_LESSONS,
  ...STRUCTURE_BATCH2_LESSONS,
  ...STRUCTURE_BATCH3_LESSONS,
  ...STRUCTURE_BATCH4_LESSONS,
  ...TENSE_LESSONS,
};

export function getStaticGrammarLesson(key: string): GrammarContent | null {
  const found = GRAMMAR_LESSONS[key];
  if (!found) return null;
  return { ...found, isAi: false };
}

export function hasStaticGrammarLesson(key: string): boolean {
  return Boolean(GRAMMAR_LESSONS[key]);
}

export function getGrammarCoverageStats() {
  const staticTopicIds = GRAMMAR_TOPICS.filter((t) => hasStaticGrammarLesson(String(t.id))).map(
    (t) => t.id
  );
  const byCategory: Record<string, { total: number; ready: number }> = {};
  for (const topic of GRAMMAR_TOPICS) {
    if (!byCategory[topic.category]) {
      byCategory[topic.category] = { total: 0, ready: 0 };
    }
    byCategory[topic.category].total += 1;
    if (hasStaticGrammarLesson(String(topic.id))) {
      byCategory[topic.category].ready += 1;
    }
  }
  return {
    totalTopics: GRAMMAR_TOPICS.length,
    readyTopics: staticTopicIds.length,
    patternSpecificReady: Object.keys(GRAMMAR_LESSONS).filter((k) => k.startsWith('pattern-')).length,
    sentencePatternsTotal: SENTENCE_PATTERNS.length,
    byCategory,
  };
}
