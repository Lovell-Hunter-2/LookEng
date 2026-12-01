export {
  GRAMMAR_CATEGORIES,
  GRAMMAR_LESSONS,
  GRAMMAR_TOPICS,
  SENTENCE_PATTERNS,
  getGrammarCoverageStats,
  getStaticGrammarLesson,
  hasStaticGrammarLesson,
  type GrammarTopicMeta,
  type SentencePatternMeta,
} from './grammar';

export {
  IRREGULAR_VERBS,
  PARTS_OF_SPEECH,
  PRONUNCIATION_DATA,
  getVocabLibraryStats,
} from './vocab';

export {
  ALL_IDIOMS,
  EN_IDIOMS,
  PHRASAL_VERBS,
  STATIC_PROVERBS,
  STATIC_QUOTES,
  VI_IDIOMS,
  getExpressionsLibraryStats,
} from './expressions';

export {
  STATIC_STORIES,
  STORY_BATCH_ROADMAP,
  STORY_CATEGORIES,
  STORY_LIBRARY_QUOTA,
  STORY_LIBRARY_TOTAL_TARGET,
  getStoriesByCategory,
  getStoriesCoverageReport,
  getStoriesLibraryStats,
} from './stories';

export {
  SHADOWING_CATEGORIES,
  SHADOWING_CATEGORY_VI_MAP,
  SHADOWING_SCRIPT_LEVELS,
  SHADOWING_SCRIPTS,
  SHADOWING_SENTENCES,
  SHADOWING_TOPICS,
  getShadowingLibraryStats,
  type ShadowingAccent,
  type ShadowingAudioAssets,
  type ShadowingCategory,
  type ShadowingKeyVocab,
  type ShadowingLevel,
  type ShadowingLibraryStats,
  type ShadowingScript,
  type ShadowingScriptLevel,
  type ShadowingSegment,
  type ShadowingSentence,
  type ShadowingTopic,
} from './shadowing';

export {
  COLLOCATION_PHRASES,
  EXPRESSION_PHRASES,
  PHRASAL_VERB_PHRASES,
  PHRASES_LIBRARY,
  PHRASE_LEVELS,
  PHRASE_TOPICS,
  PHRASE_TYPES,
  getPhrasesLibraryStats,
} from './phrases';

import type { KnowledgeLibraryOverview } from '../types';
import { getExpressionsLibraryStats } from './expressions';
import { getGrammarCoverageStats } from './grammar';
import { getPhrasesLibraryStats } from './phrases';
import { SHADOWING_SENTENCES, getShadowingLibraryStats } from './shadowing';
import { getStoriesLibraryStats } from './stories';
import { getVocabLibraryStats } from './vocab';

export function getKnowledgeLibraryOverview(): KnowledgeLibraryOverview {
  const grammar = getGrammarCoverageStats();
  const vocab = getVocabLibraryStats();
  const expr = getExpressionsLibraryStats();
  const phrases = getPhrasesLibraryStats();
  const stories = getStoriesLibraryStats();
  const shadowing = getShadowingLibraryStats();

  const pronunciationTotal =
    vocab.stressRulesTotal +
    vocab.sEsRulesTotal +
    vocab.edRulesTotal +
    vocab.ipaVowelsTotal +
    vocab.ipaConsonantsTotal;

  return {
    version: '1.0.0',
    offlineReady: true,
    modules: [
      {
        id: 'grammar',
        name: 'Ngữ pháp & Mẫu câu',
        dataFiles: [
          'src/data/grammar/topics.json',
          'src/data/grammar/core.json',
          'src/data/grammar/chunks/tenses.json',
          'src/data/grammar/chunks/parts-of-speech.json',
          'src/data/grammar/chunks/parts-of-speech-2.json',
          'src/data/grammar/chunks/verbs.json',
          'src/data/grammar/chunks/sentences.json',
          'src/data/grammar/chunks/structures-1.json',
          'src/data/grammar/chunks/structures-2.json',
          'src/data/grammar/chunks/structures-3.json',
          'src/data/grammar/chunks/structures-4.json',
        ],
        totalItems: grammar.totalTopics + grammar.patternSpecificReady,
        readyItems: grammar.readyTopics + grammar.patternSpecificReady,
        status: grammar.readyTopics >= grammar.totalTopics ? 'complete' : 'partial',
      },
      {
        id: 'irregularVerbs',
        name: 'Động từ bất quy tắc',
        dataFiles: ['src/data/irregularVerbs.json'],
        totalItems: vocab.irregularVerbsTotal,
        readyItems: vocab.irregularVerbsTotal,
        status: vocab.irregularVerbsTotal > 0 ? 'complete' : 'missing',
      },
      {
        id: 'partsOfSpeech',
        name: 'Từ loại & Tham khảo nhanh',
        dataFiles: ['src/data/partsOfSpeech.json'],
        totalItems: vocab.partsOfSpeechTotal,
        readyItems: vocab.partsOfSpeechTotal,
        status: vocab.partsOfSpeechTotal > 0 ? 'complete' : 'missing',
      },
      {
        id: 'pronunciation',
        name: 'Phát âm, Trọng âm & IPA',
        dataFiles: ['src/data/pronunciation.json'],
        totalItems: pronunciationTotal,
        readyItems: pronunciationTotal,
        status: pronunciationTotal > 0 ? 'complete' : 'missing',
      },
      {
        id: 'idioms',
        name: 'Thành ngữ & Tục ngữ',
        dataFiles: ['src/data/idioms.json'],
        totalItems: expr.idiomsTotal,
        readyItems: expr.idiomsTotal,
        status: expr.idiomsTotal > 0 ? 'complete' : 'missing',
      },
      {
        id: 'phrases',
        name: 'Phrasal Verbs, Collocations & Expressions',
        dataFiles: [
          'src/data/phrases/phrasalVerbs.json',
          'src/data/phrases/collocations.json',
          'src/data/phrases/expressions.json',
        ],
        totalItems: phrases.totalPhrases,
        readyItems: phrases.totalPhrases,
        status: phrases.totalPhrases >= 300 ? 'complete' : phrases.totalPhrases > 0 ? 'partial' : 'missing',
      },
      {
        id: 'proverbs',
        name: 'Châm ngôn hay',
        dataFiles: ['src/data/proverbs.json'],
        totalItems: expr.proverbsTotal,
        readyItems: expr.proverbsTotal,
        status: expr.proverbsTotal > 0 ? 'complete' : 'missing',
      },
      {
        id: 'quotes',
        name: 'Danh ngôn kèm từ vựng',
        dataFiles: ['src/data/quotes.json'],
        totalItems: expr.quotesTotal,
        readyItems: expr.quotesWithVocab,
        status: expr.quotesWithVocab === expr.quotesTotal ? 'complete' : 'partial',
      },
      {
        id: 'stories',
        name: 'Truyện & Bài đọc song ngữ',
        dataFiles: [
          'src/data/stories/stories.json',
          'src/data/stories/batch1-b1.json',
          'src/data/stories/batch2-b2.json',
          'src/data/stories/batch3-b1.json',
          'src/data/stories/batch4-b2.json',
        ],
        totalItems: stories.totalStories,
        readyItems: stories.totalStories,
        status: stories.totalStories > 0 ? 'complete' : 'missing',
      },
      {
        id: 'shadowing',
        name: 'Luyện nghe-nói Shadowing',
        dataFiles: [
          'src/data/shadowing.ts',
          'src/data/shadowing/a2.json',
          'src/data/shadowing/a2plus.json',
          'src/data/shadowing/b1.json',
          'src/data/shadowing/b2.json',
          'src/data/shadowing/c1.json',
        ],
        totalItems: SHADOWING_SENTENCES.length + shadowing.totalScripts,
        readyItems: SHADOWING_SENTENCES.length + shadowing.totalScripts,
        status: shadowing.totalScripts >= 45 ? 'complete' : 'partial',
      },
    ],
  };
}
