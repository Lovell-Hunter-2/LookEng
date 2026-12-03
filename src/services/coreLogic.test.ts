import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { extractJsonFromAiText } from '../../lib/ai.js';
import { normalizeWord, validateWord } from '../../lib/http.js';
import { extractVietnameseSenses } from '../../lib/tracau.js';
import {
  chunkTextForMyMemory,
  extractMyMemoryText,
  splitParagraphs,
} from '../../lib/translate.js';
import { parseWiktionaryWikitext } from '../../lib/wiktionary.js';
import { checkGrammarExerciseAnswer } from './grammarExercise.ts';
import {
  buildVerbMcQuiz,
  checkVerbFormAnswer,
  filterIrregularVerbs,
  getVerbStartingLetters,
} from './irregularVerbUtils.ts';
import {
  QUOTE_CATEGORIES,
  QUOTE_LEVELS,
  filterProverbs,
  filterQuotes,
  getDailyQuote,
  getQuoteLibraryStats,
} from './quotes.ts';
import { computeStreak, reviewSm2, type Sm2State } from './sm2.ts';
import { buildWordIndex, getSuggestions } from './wordIndex.ts';
import {
  ALL_IDIOMS,
  EN_IDIOMS,
  GRAMMAR_CATEGORIES,
  GRAMMAR_LESSONS,
  GRAMMAR_TOPICS,
  IRREGULAR_VERBS,
  PARTS_OF_SPEECH,
  PHRASES_LIBRARY,
  PRONUNCIATION_DATA,
  SENTENCE_PATTERNS,
  SHADOWING_CATEGORIES,
  SHADOWING_SCRIPT_LEVELS,
  SHADOWING_SCRIPTS,
  SHADOWING_SENTENCES,
  SHADOWING_TOPICS,
  STATIC_PROVERBS,
  STATIC_QUOTES,
  STATIC_STORIES,
  STORY_BATCH_ROADMAP,
  STORY_CATEGORIES,
  STORY_LIBRARY_QUOTA,
  STORY_LIBRARY_TOTAL_TARGET,
  VI_IDIOMS,
  getGrammarCoverageStats,
  getKnowledgeLibraryOverview,
  getShadowingLibraryStats,
  getStoriesCoverageReport,
} from '../data/index.ts';
import {
  SHADOWING_SPEEDS,
  buildShadowingVocabMap,
  classifySentenceLevel,
  computeScriptCompletion,
  computeShadowingProgress,
  countEnglishWords,
  countScriptWords,
  filterShadowingScripts,
  filterShadowingSentences,
  findPhrasesInScript,
  formatDurationLabel,
  getReviewStorageKey,
  getSegmentTextForAccent,
  inspectVoiceForAccent,
  isSpeechSynthesisSupported,
  resolveResumeSegmentIndex,
  selectVoiceForAccent,
} from './shadowingUtils.ts';
import {
  MISSING_VI_FALLBACK,
  canFlipStoryStep,
  canStartMouseDragFlip,
  countStoryEnglishWords,
  detectHorizontalSwipe,
  estimateReadingMinutes,
  filterStories,
  findPageForParagraph,
  getPageEnglishSpeechText,
  getStoryLevel,
  paginateStoryParagraphs,
  shouldActivateMouseDragFlip,
} from './storyUtils.ts';
import {
  buildLocalTranslationMap,
  computePopoverPosition,
  lookupLocalWordTranslation,
} from './storyPopoverUtils.ts';
import type { GrammarContent, IrregularVerb, StoryItem } from '../types/index.ts';

test('reviewSm2 schedules intervals and resets lapses cleanly', () => {
  const fresh: Sm2State = {
    ease: 2.5,
    interval: 0,
    reps: 0,
    lapses: 0,
    dueAt: 0,
  };

  const now = 1_700_000_000_000;
  const r1 = reviewSm2(fresh, 4, now);
  assert.equal(r1.reps, 1);
  assert.equal(r1.interval, 1);

  const r2 = reviewSm2(r1, 4, now);
  assert.equal(r2.reps, 2);
  assert.equal(r2.interval, 6);

  const failed = reviewSm2(r2, 0, now);
  assert.equal(failed.reps, 0);
  assert.equal(failed.interval, 1);
  assert.equal(failed.lapses, 1);
  assert.ok(failed.ease >= 1.3);
});

test('computeStreak counts consecutive days including yesterday fallback', () => {
  const today = new Date(2026, 10, 30); // 2026-11-30
  assert.equal(computeStreak(['2026-11-30', '2026-11-29', '2026-11-28'], today), 3);
  assert.equal(computeStreak(['2026-11-29', '2026-11-28'], today), 2);
  assert.equal(computeStreak(['2026-11-27'], today), 0);
});

test('wordIndex returns prefix matches before substring matches', () => {
  buildWordIndex(['about', 'apple', 'application', 'pineapple', 'apply']);
  const suggestions = getSuggestions('app', 5);
  assert.deepEqual(suggestions, ['apple', 'application', 'apply', 'pineapple']);
});

test('getDailyQuote selects deterministic quote per calendar date', () => {
  const sample = [
    { id: 'q1', en: 'One', author: 'A', vi: 'Một', vocab: [] },
    { id: 'q2', en: 'Two', author: 'B', vi: 'Hai', vocab: [] },
    { id: 'q3', en: 'Three', author: 'C', vi: 'Ba', vocab: [] },
  ];
  const d1 = new Date(2026, 4, 15);
  const d2 = new Date(2026, 4, 15);
  assert.equal(getDailyQuote(sample, d1)?.id, getDailyQuote(sample, d2)?.id);
});

test('http normalizeWord and validateWord handle valid and invalid queries', () => {
  assert.equal(normalizeWord('  Hello   World '), 'hello world');
  assert.equal(validateWord('hello-world'), true);
  assert.equal(validateWord("don't"), true);
  assert.equal(validateWord(''), false);
  assert.equal(validateWord('hello<script>'), false);
});

test('parseWiktionaryWikitext extracts English section senses only', () => {
  const sampleWikitext = `
== Tiếng Việt ==
=== Danh từ ===
# Một từ khác.

== Tiếng Anh ==
=== Danh từ ===
# [[sách|Quyển sách]], tập sách.
#: Read a book every day.
=== Động từ ===
# Đặt chỗ trước.

== Tiếng Pháp ==
=== Danh từ ===
# Không lấy phần này.
`;
  const senses = parseWiktionaryWikitext(sampleWikitext) as Array<{
    partOfSpeech: string;
    meaningVi: string;
    examples: Array<{ en: string; vi: string }>;
  }>;
  assert.equal(senses.length, 2);
  assert.equal(senses[0].partOfSpeech, 'Danh từ');
  assert.equal(senses[0].meaningVi, 'Quyển sách, tập sách.');
  assert.equal(senses[0].examples[0]?.en, 'Read a book every day.');
  assert.equal(senses[1].partOfSpeech, 'Động từ');

  const tmplWikitext = `
{{-eng-}}
{{-noun-}}
# [[sách|Sách]].
#: ''old '''book''''' — sách cũ
{{-fra-}}
{{-noun-}}
# Sổ cá ngựa.
`;
  const tmplSenses = parseWiktionaryWikitext(tmplWikitext) as Array<{
    partOfSpeech: string;
    meaningVi: string;
    examples: Array<{ en: string; vi: string }>;
  }>;
  assert.equal(tmplSenses.length, 1);
  assert.equal(tmplSenses[0].partOfSpeech, 'Danh từ');
  assert.equal(tmplSenses[0].meaningVi, 'Sách.');
  assert.equal(tmplSenses[0].examples[0]?.en, 'old book');
  assert.equal(tmplSenses[0].examples[0]?.vi, 'sách cũ');
});

test('extractVietnameseSenses extracts nested tracau sentence pairs', () => {
  const payload = {
    sentences: [
      {
        fields: {
          en: '<i>Hello</i> world!',
          vi: 'Xin chào thế giới!',
        },
      },
    ],
  };
  const senses = extractVietnameseSenses(payload) as Array<{
    partOfSpeech: string;
    meaningVi: string;
    examples: Array<{ en: string; vi: string }>;
  }>;
  assert.equal(senses.length, 1);
  assert.equal(senses[0].meaningVi, 'Xin chào thế giới!');
  assert.equal(senses[0].examples[0]?.en, 'Hello world!');
});

test('extractJsonFromAiText handles fenced JSON and embedded JSON', () => {
  const fenced = 'Here is the result:\n```json\n{"paragraphs":[{"source":"Hi","target":"Chào"}]}\n```';
  const parsed = extractJsonFromAiText(fenced) as { paragraphs: Array<{ source: string; target: string }> };
  assert.equal(parsed.paragraphs[0]?.target, 'Chào');
});

test('chunkTextForMyMemory splits long paragraphs cleanly under 450 chars', () => {
  const s1 = 'First sentence is short.';
  const s2 = 'Second sentence repeats words '.repeat(20).trim() + '.';
  const chunks = chunkTextForMyMemory(`${s1} ${s2}`, 120) as string[];
  assert.ok(chunks.length >= 2);
  for (const c of chunks) {
    assert.ok(c.length <= 120);
  }
});

test('extractMyMemoryText and splitParagraphs handle valid and error payloads', () => {
  assert.deepEqual(splitParagraphs('Line one\n\nLine two\nLine three'), [
    'Line one',
    'Line two',
    'Line three',
  ]);
  assert.equal(
    extractMyMemoryText({ responseStatus: 200, responseData: { translatedText: 'Xin chào' } }),
    'Xin chào'
  );
  assert.equal(extractMyMemoryText({ quotaFinished: true, responseData: { translatedText: 'x' } }), null);
  assert.equal(extractMyMemoryText({ responseStatus: 429, responseData: { translatedText: 'x' } }), null);
});

test('tenses grammar chunk covers all Thì topics with valid schemas and exercises', () => {
  const topicsRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/topics.json'), 'utf8')
  ) as { topics: Array<{ id: number; title: string; category: string }> };
  const tensesRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/tenses.json'), 'utf8')
  ) as Record<string, GrammarContent>;

  const tenseTopics = topicsRaw.topics.filter((t) => t.category === 'Thì');
  assert.equal(tenseTopics.length, 5);

  const seenExIds = new Set<string>();
  let totalExercises = 0;

  for (const topic of tenseTopics) {
    const lesson = tensesRaw[String(topic.id)];
    assert.ok(lesson, `Missing tense lesson for topic ${topic.id}`);
    assert.ok(lesson.titleEn && lesson.titleEn.length > 0);
    assert.equal(lesson.titleVi, topic.title);
    assert.ok(lesson.summary.length > 20);
    assert.ok(Array.isArray(lesson.signals) && lesson.signals.length >= 2);
    assert.ok(Array.isArray(lesson.sections) && lesson.sections.length >= 3);
    assert.ok(Array.isArray(lesson.specialCases) && lesson.specialCases.length >= 2);
    assert.ok(lesson.comparisonTable && lesson.comparisonTable.rows.length >= 3);
    assert.ok(Array.isArray(lesson.exercises) && lesson.exercises.length >= 5);

    for (const sec of lesson.sections) {
      assert.ok(sec.heading.length > 0);
      assert.ok(sec.body.length > 20);
      assert.ok(sec.formulas.length >= 1);
      assert.ok(sec.examples.length >= 2);
      for (const ex of sec.examples) {
        assert.ok(ex.en.length > 0 && ex.vi.length > 0);
      }
      assert.ok(sec.commonMistakes.length >= 1);
    }

    for (const ex of lesson.exercises) {
      totalExercises += 1;
      assert.ok(!seenExIds.has(ex.id), `Duplicate exercise id: ${ex.id}`);
      seenExIds.add(ex.id);
      assert.ok(ex.question.length > 0);
      assert.ok(ex.answer.length > 0);
      assert.ok(ex.explanation.length > 0);

      if (ex.type === 'multiple-choice') {
        assert.ok(Array.isArray(ex.options) && ex.options.length >= 3);
        assert.ok(ex.options.includes(ex.answer), `Answer not in options for ${ex.id}`);
      } else if (ex.type === 'sentence-order') {
        assert.ok(Array.isArray(ex.tokens) && ex.tokens.length >= 3);
        assert.equal(
          ex.tokens.join(' ').split(' ').sort().join('|'),
          ex.answer.split(' ').sort().join('|'),
          `Token mismatch in sentence-order ${ex.id}`
        );
      }
      assert.equal(checkGrammarExerciseAnswer(ex, ex.answer), true);
    }
  }

  assert.ok(tensesRaw['1'].sections.length >= 12);
  assert.ok(totalExercises >= 40);
});

test('parts-of-speech batch 1 covers 8 Từ loại topics with valid schemas, exercises, and zero overlap', () => {
  const topicsRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/topics.json'), 'utf8')
  ) as { topics: Array<{ id: number; title: string; category: string }> };
  const coreRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/core.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const tensesRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/tenses.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const posRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/parts-of-speech.json'), 'utf8')
  ) as Record<string, GrammarContent>;

  const batch1Ids = ['4', '9', '19', '20', '27', '30', '31', '68'];
  assert.deepEqual(Object.keys(posRaw).sort((a, b) => Number(a) - Number(b)), [
    '4',
    '9',
    '19',
    '20',
    '27',
    '30',
    '31',
    '68',
  ]);

  const seenExIds = new Set<string>();
  for (const lesson of Object.values(tensesRaw)) {
    for (const ex of lesson.exercises || []) {
      seenExIds.add(ex.id);
    }
  }
  for (const lesson of Object.values(coreRaw)) {
    for (const ex of lesson.exercises || []) {
      seenExIds.add(ex.id);
    }
  }

  let batchExercises = 0;
  for (const id of batch1Ids) {
    assert.equal(Object.hasOwn(tensesRaw, id), false, `Overlap with tenses.json for id ${id}`);
    assert.equal(Object.hasOwn(coreRaw, id), false, `Overlap with core.json for id ${id}`);

    const topicMeta = topicsRaw.topics.find((t) => String(t.id) === id);
    assert.ok(topicMeta, `Missing topic meta for id ${id}`);
    assert.equal(topicMeta.category, 'Từ loại');

    const lesson = posRaw[id];
    assert.equal(lesson.id, id);
    assert.equal(lesson.titleVi, topicMeta.title);
    assert.equal(lesson.category, 'Từ loại');
    assert.ok(lesson.titleEn && lesson.titleEn.length > 0);
    assert.ok(lesson.level && lesson.level.length > 0);
    assert.ok(lesson.summary.length > 40);
    assert.ok(Array.isArray(lesson.signals) && lesson.signals.length >= 3);
    assert.ok(Array.isArray(lesson.sections) && lesson.sections.length >= 3);
    assert.ok(Array.isArray(lesson.specialCases) && lesson.specialCases.length >= 2);
    assert.ok(lesson.comparisonTable && lesson.comparisonTable.rows.length >= 3);
    assert.ok(Array.isArray(lesson.exercises) && lesson.exercises.length >= 6);

    for (const sec of lesson.sections) {
      assert.ok(sec.heading.length > 0);
      assert.ok(sec.body.length > 30);
      assert.ok(sec.formulas.length >= 1);
      assert.ok(sec.examples.length >= 2);
      for (const ex of sec.examples) {
        assert.ok(ex.en.length > 0 && ex.vi.length > 0);
      }
      assert.ok(sec.commonMistakes.length >= 1);
    }

    for (const ex of lesson.exercises) {
      batchExercises += 1;
      assert.ok(!seenExIds.has(ex.id), `Duplicate exercise id: ${ex.id}`);
      seenExIds.add(ex.id);
      assert.ok(ex.question.length > 0);
      assert.ok(ex.answer.length > 0);
      assert.ok(ex.explanation.length > 0);

      if (ex.type === 'multiple-choice') {
        assert.ok(Array.isArray(ex.options) && ex.options.length >= 3);
        assert.ok(ex.options.includes(ex.answer), `Answer not in options for ${ex.id}`);
      } else if (ex.type === 'sentence-order') {
        assert.ok(Array.isArray(ex.tokens) && ex.tokens.length >= 3);
        assert.equal(
          ex.tokens.join(' ').split(' ').sort().join('|'),
          ex.answer.split(' ').sort().join('|'),
          `Token mismatch in sentence-order ${ex.id}`
        );
      }
      assert.equal(checkGrammarExerciseAnswer(ex, ex.answer), true, `Answer check failed for ${ex.id}`);
    }
  }

  assert.equal(batchExercises, 48);

  const stats = getGrammarCoverageStats();
  assert.equal(stats.totalTopics, 111);
  assert.equal(stats.readyTopics, 105);
  assert.equal(stats.byCategory['Từ loại'].total, 15);
  assert.equal(stats.byCategory['Từ loại'].ready, 15);
  assert.equal(stats.byCategory['Động từ'].total, 10);
  assert.equal(stats.byCategory['Động từ'].ready, 10);
  assert.equal(stats.byCategory['Câu'].total, 23);
  assert.equal(stats.byCategory['Câu'].ready, 23);
  assert.equal(stats.byCategory['Cấu trúc'].total, 52);
  assert.equal(stats.byCategory['Cấu trúc'].ready, 52);
});

test('parts-of-speech batch 2 completes all 15 Từ loại topics with valid schemas, exercises, and zero overlap', () => {
  const topicsRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/topics.json'), 'utf8')
  ) as { topics: Array<{ id: number; title: string; category: string }> };
  const coreRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/core.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const tensesRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/tenses.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const pos1Raw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/parts-of-speech.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const pos2Raw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/parts-of-speech-2.json'), 'utf8')
  ) as Record<string, GrammarContent>;

  const batch2Ids = ['74', '76', '83', '84', '86', '87', '94'];
  assert.deepEqual(
    Object.keys(pos2Raw).sort((a, b) => Number(a) - Number(b)),
    batch2Ids
  );

  const seenExIds = new Set<string>();
  for (const lesson of [
    ...Object.values(tensesRaw),
    ...Object.values(coreRaw),
    ...Object.values(pos1Raw),
  ]) {
    for (const ex of lesson.exercises || []) {
      seenExIds.add(ex.id);
    }
  }

  let batchExercises = 0;
  for (const id of batch2Ids) {
    assert.equal(Object.hasOwn(tensesRaw, id), false, `Overlap with tenses.json for id ${id}`);
    assert.equal(Object.hasOwn(coreRaw, id), false, `Overlap with core.json for id ${id}`);
    assert.equal(Object.hasOwn(pos1Raw, id), false, `Overlap with parts-of-speech.json for id ${id}`);

    const topicMeta = topicsRaw.topics.find((t) => String(t.id) === id);
    assert.ok(topicMeta, `Missing topic meta for id ${id}`);
    assert.equal(topicMeta.category, 'Từ loại');

    const lesson = pos2Raw[id];
    assert.equal(lesson.id, id);
    assert.equal(lesson.titleVi, topicMeta.title);
    assert.equal(lesson.category, 'Từ loại');
    assert.ok(lesson.titleEn && lesson.titleEn.length > 0);
    assert.ok(lesson.level && lesson.level.length > 0);
    assert.ok(lesson.summary.length > 40);
    assert.ok(Array.isArray(lesson.signals) && lesson.signals.length >= 3);
    assert.ok(Array.isArray(lesson.sections) && lesson.sections.length >= 3);
    assert.ok(Array.isArray(lesson.specialCases) && lesson.specialCases.length >= 3);
    assert.ok(lesson.comparisonTable && lesson.comparisonTable.rows.length >= 3);
    assert.ok(Array.isArray(lesson.exercises) && lesson.exercises.length === 6);

    for (const sec of lesson.sections) {
      assert.ok(sec.heading.length > 0);
      assert.ok(sec.body.length > 30);
      assert.ok(sec.formulas.length >= 1);
      assert.ok(sec.examples.length >= 2);
      for (const ex of sec.examples) {
        assert.ok(ex.en.length > 0 && ex.vi.length > 0);
      }
      assert.ok(sec.commonMistakes.length >= 1);
    }

    for (const ex of lesson.exercises) {
      batchExercises += 1;
      assert.ok(!seenExIds.has(ex.id), `Duplicate exercise id: ${ex.id}`);
      seenExIds.add(ex.id);
      assert.ok(ex.question.length > 0);
      assert.ok(ex.answer.length > 0);
      assert.ok(ex.explanation.length > 30);

      if (ex.type === 'multiple-choice') {
        assert.ok(Array.isArray(ex.options) && ex.options.length === 4);
        assert.ok(ex.options.includes(ex.answer), `Answer not in options for ${ex.id}`);
      } else if (ex.type === 'sentence-order') {
        assert.ok(Array.isArray(ex.tokens) && ex.tokens.length >= 3);
        assert.equal(
          ex.tokens.join(' ').split(' ').sort().join('|'),
          ex.answer.split(' ').sort().join('|'),
          `Token mismatch in sentence-order ${ex.id}`
        );
      }
      assert.equal(checkGrammarExerciseAnswer(ex, ex.answer), true, `Answer check failed for ${ex.id}`);
    }
  }

  assert.equal(batchExercises, 42);

  // Verify every single Từ loại topic (all 15) is now present in GRAMMAR_LESSONS
  const allPosTopics = topicsRaw.topics.filter((t) => t.category === 'Từ loại');
  assert.equal(allPosTopics.length, 15);
  for (const t of allPosTopics) {
    assert.ok(GRAMMAR_LESSONS[String(t.id)], `Missing Từ loại lesson ${t.id}`);
  }
});

test('verbs batch 3 completes all 10 Động từ topics with valid schemas, exercises, and zero overlap', () => {
  const topicsRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/topics.json'), 'utf8')
  ) as { topics: Array<{ id: number; title: string; category: string }> };
  const coreRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/core.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const tensesRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/tenses.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const pos1Raw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/parts-of-speech.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const pos2Raw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/parts-of-speech-2.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const verbsRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/verbs.json'), 'utf8')
  ) as Record<string, GrammarContent>;

  const batch3Ids = ['2', '13', '14', '93', '95', '97', '98', '104', '111'];
  assert.deepEqual(
    Object.keys(verbsRaw).sort((a, b) => Number(a) - Number(b)),
    batch3Ids
  );

  const seenExIds = new Set<string>();
  for (const lesson of [
    ...Object.values(tensesRaw),
    ...Object.values(coreRaw),
    ...Object.values(pos1Raw),
    ...Object.values(pos2Raw),
  ]) {
    for (const ex of lesson.exercises || []) {
      seenExIds.add(ex.id);
    }
  }

  let batchExercises = 0;
  for (const id of batch3Ids) {
    assert.equal(Object.hasOwn(tensesRaw, id), false, `Overlap with tenses.json for id ${id}`);
    assert.equal(Object.hasOwn(coreRaw, id), false, `Overlap with core.json for id ${id}`);
    assert.equal(Object.hasOwn(pos1Raw, id), false, `Overlap with parts-of-speech.json for id ${id}`);
    assert.equal(Object.hasOwn(pos2Raw, id), false, `Overlap with parts-of-speech-2.json for id ${id}`);

    const topicMeta = topicsRaw.topics.find((t) => String(t.id) === id);
    assert.ok(topicMeta, `Missing topic meta for id ${id}`);
    assert.equal(topicMeta.category, 'Động từ');

    const lesson = verbsRaw[id];
    assert.equal(lesson.id, id);
    assert.equal(lesson.titleVi, topicMeta.title);
    assert.equal(lesson.category, 'Động từ');
    assert.ok(lesson.titleEn && lesson.titleEn.length > 0);
    assert.ok(lesson.level && lesson.level.length > 0);
    assert.ok(lesson.summary.length > 40);
    assert.ok(Array.isArray(lesson.signals) && lesson.signals.length >= 3);
    assert.ok(Array.isArray(lesson.sections) && lesson.sections.length >= 3);
    assert.ok(Array.isArray(lesson.specialCases) && lesson.specialCases.length >= 3);
    assert.ok(lesson.comparisonTable && lesson.comparisonTable.rows.length >= 3);
    assert.ok(Array.isArray(lesson.exercises) && lesson.exercises.length === 6);

    const mcCount = lesson.exercises.filter((e) => e.type === 'multiple-choice').length;
    const fbCount = lesson.exercises.filter((e) => e.type === 'fill-blank').length;
    const soCount = lesson.exercises.filter((e) => e.type === 'sentence-order').length;
    assert.equal(mcCount, 3, `Expected 3 MC exercises in topic ${id}`);
    assert.equal(fbCount, 2, `Expected 2 fill-blank exercises in topic ${id}`);
    assert.equal(soCount, 1, `Expected 1 sentence-order exercise in topic ${id}`);

    for (const sec of lesson.sections) {
      assert.ok(sec.heading.length > 0);
      assert.ok(sec.body.length > 30);
      assert.ok(sec.formulas.length >= 1);
      assert.ok(sec.examples.length >= 2);
      for (const ex of sec.examples) {
        assert.ok(ex.en.length > 0 && ex.vi.length > 0);
      }
      assert.ok(sec.commonMistakes.length >= 1);
    }

    for (const ex of lesson.exercises) {
      batchExercises += 1;
      assert.ok(!seenExIds.has(ex.id), `Duplicate exercise id: ${ex.id}`);
      seenExIds.add(ex.id);
      assert.ok(ex.question.length > 0);
      assert.ok(ex.answer.length > 0);
      assert.ok(ex.explanation.length > 30);

      if (ex.type === 'multiple-choice') {
        assert.ok(Array.isArray(ex.options) && ex.options.length === 4);
        assert.ok(ex.options.includes(ex.answer), `Answer not in options for ${ex.id}`);
      } else if (ex.type === 'sentence-order') {
        assert.ok(Array.isArray(ex.tokens) && ex.tokens.length >= 3);
        assert.equal(
          ex.tokens.join(' ').split(' ').sort().join('|'),
          ex.answer.split(' ').sort().join('|'),
          `Token mismatch in sentence-order ${ex.id}`
        );
      }
      assert.equal(checkGrammarExerciseAnswer(ex, ex.answer), true, `Answer check failed for ${ex.id}`);
    }
  }

  assert.equal(batchExercises, 54);

  // Verify every single Động từ topic (all 10) is now present in GRAMMAR_LESSONS
  const allVerbTopics = topicsRaw.topics.filter((t) => t.category === 'Động từ');
  assert.equal(allVerbTopics.length, 10);
  for (const t of allVerbTopics) {
    assert.ok(GRAMMAR_LESSONS[String(t.id)], `Missing Động từ lesson ${t.id}`);
  }
});

test('sentences batch 4 completes all 23 Câu topics with valid schemas, exercises, and zero overlap', () => {
  const topicsRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/topics.json'), 'utf8')
  ) as { topics: Array<{ id: number; title: string; category: string }> };
  const coreRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/core.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const tensesRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/tenses.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const pos1Raw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/parts-of-speech.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const pos2Raw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/parts-of-speech-2.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const verbsRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/verbs.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const sentencesRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/sentences.json'), 'utf8')
  ) as Record<string, GrammarContent>;

  const batch4Ids = ['8', '12', '15', '16', '54', '55', '57', '58', '59', '66', '91', '100'];
  assert.deepEqual(
    Object.keys(sentencesRaw).sort((a, b) => Number(a) - Number(b)),
    batch4Ids
  );

  const seenExIds = new Set<string>();
  for (const lesson of [
    ...Object.values(tensesRaw),
    ...Object.values(coreRaw),
    ...Object.values(pos1Raw),
    ...Object.values(pos2Raw),
    ...Object.values(verbsRaw),
  ]) {
    for (const ex of lesson.exercises || []) {
      seenExIds.add(ex.id);
    }
  }

  let batchExercises = 0;
  for (const id of batch4Ids) {
    assert.equal(Object.hasOwn(tensesRaw, id), false, `Overlap with tenses.json for id ${id}`);
    assert.equal(Object.hasOwn(coreRaw, id), false, `Overlap with core.json for id ${id}`);
    assert.equal(Object.hasOwn(pos1Raw, id), false, `Overlap with parts-of-speech.json for id ${id}`);
    assert.equal(Object.hasOwn(pos2Raw, id), false, `Overlap with parts-of-speech-2.json for id ${id}`);
    assert.equal(Object.hasOwn(verbsRaw, id), false, `Overlap with verbs.json for id ${id}`);

    const topicMeta = topicsRaw.topics.find((t) => String(t.id) === id);
    assert.ok(topicMeta, `Missing topic meta for id ${id}`);
    assert.equal(topicMeta.category, 'Câu');

    const lesson = sentencesRaw[id];
    assert.equal(lesson.id, id);
    assert.equal(lesson.titleVi, topicMeta.title);
    assert.equal(lesson.category, 'Câu');
    assert.ok(lesson.titleEn && lesson.titleEn.length > 0);
    assert.ok(lesson.level && lesson.level.length > 0);
    assert.ok(lesson.summary.length > 40);
    assert.ok(Array.isArray(lesson.signals) && lesson.signals.length >= 3);
    assert.ok(Array.isArray(lesson.sections) && lesson.sections.length >= 3);
    assert.ok(Array.isArray(lesson.specialCases) && lesson.specialCases.length >= 3);
    assert.ok(lesson.comparisonTable && lesson.comparisonTable.rows.length >= 3);
    assert.ok(Array.isArray(lesson.exercises) && lesson.exercises.length === 6);

    const mcCount = lesson.exercises.filter((e) => e.type === 'multiple-choice').length;
    const fbCount = lesson.exercises.filter((e) => e.type === 'fill-blank').length;
    const soCount = lesson.exercises.filter((e) => e.type === 'sentence-order').length;
    assert.equal(mcCount, 3, `Expected 3 MC exercises in topic ${id}`);
    assert.equal(fbCount, 2, `Expected 2 fill-blank exercises in topic ${id}`);
    assert.equal(soCount, 1, `Expected 1 sentence-order exercise in topic ${id}`);

    for (const sec of lesson.sections) {
      assert.ok(sec.heading.length > 0);
      assert.ok(sec.body.length > 30);
      assert.ok(sec.formulas.length >= 1);
      assert.ok(sec.examples.length >= 2);
      for (const ex of sec.examples) {
        assert.ok(ex.en.length > 0 && ex.vi.length > 0);
      }
      assert.ok(sec.commonMistakes.length >= 1);
    }

    for (const ex of lesson.exercises) {
      batchExercises += 1;
      assert.ok(!seenExIds.has(ex.id), `Duplicate exercise id: ${ex.id}`);
      seenExIds.add(ex.id);
      assert.ok(ex.question.length > 0);
      assert.ok(ex.answer.length > 0);
      assert.ok(ex.explanation.length > 30);

      if (ex.type === 'multiple-choice') {
        assert.ok(Array.isArray(ex.options) && ex.options.length === 4);
        assert.ok(ex.options.includes(ex.answer), `Answer not in options for ${ex.id}`);
      } else if (ex.type === 'sentence-order') {
        assert.ok(Array.isArray(ex.tokens) && ex.tokens.length >= 3);
        assert.equal(
          ex.tokens.join(' ').split(' ').sort().join('|'),
          ex.answer.split(' ').sort().join('|'),
          `Token mismatch in sentence-order ${ex.id}`
        );
      }
      assert.equal(checkGrammarExerciseAnswer(ex, ex.answer), true, `Answer check failed for ${ex.id}`);
    }
  }

  assert.equal(batchExercises, 72);

  // Verify every single Câu topic (all 23) is now present in GRAMMAR_LESSONS
  const allSentenceTopics = topicsRaw.topics.filter((t) => t.category === 'Câu');
  assert.equal(allSentenceTopics.length, 23);
  for (const t of allSentenceTopics) {
    assert.ok(GRAMMAR_LESSONS[String(t.id)], `Missing Câu lesson ${t.id}`);
  }
});

test('structures batch 5 covers 10 foundational Cấu trúc topics with valid schemas, exercises, and zero overlap', () => {
  const topicsRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/topics.json'), 'utf8')
  ) as { topics: Array<{ id: number; title: string; category: string }> };
  const coreRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/core.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const tensesRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/tenses.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const pos1Raw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/parts-of-speech.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const pos2Raw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/parts-of-speech-2.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const verbsRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/verbs.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const sentencesRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/sentences.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const struct1Raw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/structures-1.json'), 'utf8')
  ) as Record<string, GrammarContent>;

  const batch5Ids = ['22', '23', '26', '28', '29', '33', '36', '43', '60', '63'];
  assert.deepEqual(
    Object.keys(struct1Raw).sort((a, b) => Number(a) - Number(b)),
    batch5Ids
  );

  const seenExIds = new Set<string>();
  for (const lesson of [
    ...Object.values(tensesRaw),
    ...Object.values(coreRaw),
    ...Object.values(pos1Raw),
    ...Object.values(pos2Raw),
    ...Object.values(verbsRaw),
    ...Object.values(sentencesRaw),
  ]) {
    for (const ex of lesson.exercises || []) {
      seenExIds.add(ex.id);
    }
  }

  let batchExercises = 0;
  for (const id of batch5Ids) {
    assert.equal(Object.hasOwn(tensesRaw, id), false, `Overlap with tenses.json for id ${id}`);
    assert.equal(Object.hasOwn(coreRaw, id), false, `Overlap with core.json for id ${id}`);
    assert.equal(Object.hasOwn(pos1Raw, id), false, `Overlap with parts-of-speech.json for id ${id}`);
    assert.equal(Object.hasOwn(pos2Raw, id), false, `Overlap with parts-of-speech-2.json for id ${id}`);
    assert.equal(Object.hasOwn(verbsRaw, id), false, `Overlap with verbs.json for id ${id}`);
    assert.equal(Object.hasOwn(sentencesRaw, id), false, `Overlap with sentences.json for id ${id}`);

    const topicMeta = topicsRaw.topics.find((t) => String(t.id) === id);
    assert.ok(topicMeta, `Missing topic meta for id ${id}`);
    assert.equal(topicMeta.category, 'Cấu trúc');

    const lesson = struct1Raw[id];
    assert.equal(lesson.id, id);
    assert.equal(lesson.titleVi, topicMeta.title);
    assert.equal(lesson.category, 'Cấu trúc');
    assert.ok(lesson.titleEn && lesson.titleEn.length > 0);
    assert.ok(lesson.level && lesson.level.length > 0);
    assert.ok(lesson.summary.length > 40);
    assert.ok(Array.isArray(lesson.signals) && lesson.signals.length >= 3);
    assert.ok(Array.isArray(lesson.sections) && lesson.sections.length >= 3);
    assert.ok(Array.isArray(lesson.specialCases) && lesson.specialCases.length >= 3);
    assert.ok(lesson.comparisonTable && lesson.comparisonTable.rows.length >= 3);
    assert.ok(Array.isArray(lesson.exercises) && lesson.exercises.length === 6);

    const mcCount = lesson.exercises.filter((e) => e.type === 'multiple-choice').length;
    const fbCount = lesson.exercises.filter((e) => e.type === 'fill-blank').length;
    const soCount = lesson.exercises.filter((e) => e.type === 'sentence-order').length;
    assert.equal(mcCount, 3, `Expected 3 MC exercises in topic ${id}`);
    assert.equal(fbCount, 2, `Expected 2 fill-blank exercises in topic ${id}`);
    assert.equal(soCount, 1, `Expected 1 sentence-order exercise in topic ${id}`);

    for (const sec of lesson.sections) {
      assert.ok(sec.heading.length > 0);
      assert.ok(sec.body.length > 30);
      assert.ok(sec.formulas.length >= 1);
      assert.ok(sec.examples.length >= 2);
      for (const ex of sec.examples) {
        assert.ok(ex.en.length > 0 && ex.vi.length > 0);
      }
      assert.ok(sec.commonMistakes.length >= 1);
    }

    for (const ex of lesson.exercises) {
      batchExercises += 1;
      assert.ok(!seenExIds.has(ex.id), `Duplicate exercise id: ${ex.id}`);
      seenExIds.add(ex.id);
      assert.ok(ex.question.length > 0);
      assert.ok(ex.answer.length > 0);
      assert.ok(ex.explanation.length > 30);

      if (ex.type === 'multiple-choice') {
        assert.ok(Array.isArray(ex.options) && ex.options.length === 4);
        assert.ok(ex.options.includes(ex.answer), `Answer not in options for ${ex.id}`);
      } else if (ex.type === 'sentence-order') {
        assert.ok(Array.isArray(ex.tokens) && ex.tokens.length >= 3);
        assert.equal(
          ex.tokens.join(' ').split(' ').sort().join('|'),
          ex.answer.split(' ').sort().join('|'),
          `Token mismatch in sentence-order ${ex.id}`
        );
      }
      assert.equal(checkGrammarExerciseAnswer(ex, ex.answer), true, `Answer check failed for ${ex.id}`);
    }
  }

  assert.equal(batchExercises, 60);

  for (const id of batch5Ids) {
    assert.ok(GRAMMAR_LESSONS[id], `Missing Cấu trúc lesson ${id} in GRAMMAR_LESSONS`);
  }
});

test('structures batch 6 covers 15 Cấu trúc topics with valid schemas, exercises, and zero overlap', () => {
  const topicsRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/topics.json'), 'utf8')
  ) as { topics: Array<{ id: number; title: string; category: string }> };
  const coreRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/core.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const tensesRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/tenses.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const pos1Raw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/parts-of-speech.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const pos2Raw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/parts-of-speech-2.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const verbsRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/verbs.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const sentencesRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/sentences.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const struct1Raw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/structures-1.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const struct2Raw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/structures-2.json'), 'utf8')
  ) as Record<string, GrammarContent>;

  const batch6Ids = ['32', '34', '38', '39', '40', '41', '45', '47', '50', '62', '64', '67', '85', '90', '96'];
  assert.deepEqual(
    Object.keys(struct2Raw).sort((a, b) => Number(a) - Number(b)),
    batch6Ids
  );

  const seenExIds = new Set<string>();
  for (const lesson of [
    ...Object.values(tensesRaw),
    ...Object.values(coreRaw),
    ...Object.values(pos1Raw),
    ...Object.values(pos2Raw),
    ...Object.values(verbsRaw),
    ...Object.values(sentencesRaw),
    ...Object.values(struct1Raw),
  ]) {
    for (const ex of lesson.exercises || []) {
      seenExIds.add(ex.id);
    }
  }

  let batchExercises = 0;
  for (const id of batch6Ids) {
    assert.equal(Object.hasOwn(tensesRaw, id), false, `Overlap with tenses.json for id ${id}`);
    assert.equal(Object.hasOwn(coreRaw, id), false, `Overlap with core.json for id ${id}`);
    assert.equal(Object.hasOwn(pos1Raw, id), false, `Overlap with parts-of-speech.json for id ${id}`);
    assert.equal(Object.hasOwn(pos2Raw, id), false, `Overlap with parts-of-speech-2.json for id ${id}`);
    assert.equal(Object.hasOwn(verbsRaw, id), false, `Overlap with verbs.json for id ${id}`);
    assert.equal(Object.hasOwn(sentencesRaw, id), false, `Overlap with sentences.json for id ${id}`);
    assert.equal(Object.hasOwn(struct1Raw, id), false, `Overlap with structures-1.json for id ${id}`);

    const topicMeta = topicsRaw.topics.find((t) => String(t.id) === id);
    assert.ok(topicMeta, `Missing topic meta for id ${id}`);
    assert.equal(topicMeta.category, 'Cấu trúc');

    const lesson = struct2Raw[id];
    assert.equal(lesson.id, id);
    assert.equal(lesson.titleVi, topicMeta.title);
    assert.equal(lesson.category, 'Cấu trúc');
    assert.ok(lesson.titleEn && lesson.titleEn.length > 0);
    assert.ok(lesson.level && lesson.level.length > 0);
    assert.ok(lesson.summary.length > 40);
    assert.ok(Array.isArray(lesson.signals) && lesson.signals.length >= 3);
    assert.ok(Array.isArray(lesson.sections) && lesson.sections.length >= 3);
    assert.ok(Array.isArray(lesson.specialCases) && lesson.specialCases.length >= 3);
    assert.ok(lesson.comparisonTable && lesson.comparisonTable.rows.length >= 3);
    assert.ok(Array.isArray(lesson.exercises) && lesson.exercises.length === 6);

    const mcCount = lesson.exercises.filter((e) => e.type === 'multiple-choice').length;
    const fbCount = lesson.exercises.filter((e) => e.type === 'fill-blank').length;
    const soCount = lesson.exercises.filter((e) => e.type === 'sentence-order').length;
    assert.equal(mcCount, 3, `Expected 3 MC exercises in topic ${id}`);
    assert.equal(fbCount, 2, `Expected 2 fill-blank exercises in topic ${id}`);
    assert.equal(soCount, 1, `Expected 1 sentence-order exercise in topic ${id}`);

    for (const sec of lesson.sections) {
      assert.ok(sec.heading.length > 0);
      assert.ok(sec.body.length > 30);
      assert.ok(sec.formulas.length >= 1);
      assert.ok(sec.examples.length >= 2);
      for (const ex of sec.examples) {
        assert.ok(ex.en.length > 0 && ex.vi.length > 0);
      }
      assert.ok(sec.commonMistakes.length >= 1);
    }

    for (const ex of lesson.exercises) {
      batchExercises += 1;
      assert.ok(!seenExIds.has(ex.id), `Duplicate exercise id: ${ex.id}`);
      seenExIds.add(ex.id);
      assert.ok(ex.question.length > 0);
      assert.ok(ex.answer.length > 0);
      assert.ok(ex.explanation.length > 30);

      if (ex.type === 'multiple-choice') {
        assert.ok(Array.isArray(ex.options) && ex.options.length === 4);
        assert.ok(ex.options.includes(ex.answer), `Answer not in options for ${ex.id}`);
      } else if (ex.type === 'sentence-order') {
        assert.ok(Array.isArray(ex.tokens) && ex.tokens.length >= 3);
        assert.equal(
          ex.tokens.join(' ').split(' ').sort().join('|'),
          ex.answer.split(' ').sort().join('|'),
          `Token mismatch in sentence-order ${ex.id}`
        );
      }
      assert.equal(checkGrammarExerciseAnswer(ex, ex.answer), true, `Answer check failed for ${ex.id}`);
    }
  }

  assert.equal(batchExercises, 90);

  for (const id of batch6Ids) {
    assert.ok(GRAMMAR_LESSONS[id], `Missing Cấu trúc lesson ${id} in GRAMMAR_LESSONS`);
  }
});

test('structures batch 7 covers 14 single Cấu trúc topics with valid schemas, exercises, and zero overlap', () => {
  const topicsRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/topics.json'), 'utf8')
  ) as { topics: Array<{ id: number; title: string; category: string }> };
  const coreRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/core.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const tensesRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/tenses.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const pos1Raw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/parts-of-speech.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const pos2Raw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/parts-of-speech-2.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const verbsRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/verbs.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const sentencesRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/sentences.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const struct1Raw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/structures-1.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const struct2Raw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/structures-2.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const struct3Raw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/structures-3.json'), 'utf8')
  ) as Record<string, GrammarContent>;

  const batch7Ids = ['18', '24', '25', '35', '37', '42', '44', '46', '48', '49', '51', '53', '61', '65'];
  assert.deepEqual(
    Object.keys(struct3Raw).sort((a, b) => Number(a) - Number(b)),
    batch7Ids
  );

  const seenExIds = new Set<string>();
  for (const lesson of [
    ...Object.values(tensesRaw),
    ...Object.values(coreRaw),
    ...Object.values(pos1Raw),
    ...Object.values(pos2Raw),
    ...Object.values(verbsRaw),
    ...Object.values(sentencesRaw),
    ...Object.values(struct1Raw),
    ...Object.values(struct2Raw),
  ]) {
    for (const ex of lesson.exercises || []) {
      seenExIds.add(ex.id);
    }
  }

  let batchExercises = 0;
  for (const id of batch7Ids) {
    assert.equal(Object.hasOwn(tensesRaw, id), false, `Overlap with tenses.json for id ${id}`);
    assert.equal(Object.hasOwn(coreRaw, id), false, `Overlap with core.json for id ${id}`);
    assert.equal(Object.hasOwn(pos1Raw, id), false, `Overlap with parts-of-speech.json for id ${id}`);
    assert.equal(Object.hasOwn(pos2Raw, id), false, `Overlap with parts-of-speech-2.json for id ${id}`);
    assert.equal(Object.hasOwn(verbsRaw, id), false, `Overlap with verbs.json for id ${id}`);
    assert.equal(Object.hasOwn(sentencesRaw, id), false, `Overlap with sentences.json for id ${id}`);
    assert.equal(Object.hasOwn(struct1Raw, id), false, `Overlap with structures-1.json for id ${id}`);
    assert.equal(Object.hasOwn(struct2Raw, id), false, `Overlap with structures-2.json for id ${id}`);

    const topicMeta = topicsRaw.topics.find((t) => String(t.id) === id);
    assert.ok(topicMeta, `Missing topic meta for id ${id}`);
    assert.equal(topicMeta.category, 'Cấu trúc');

    const lesson = struct3Raw[id];
    assert.equal(lesson.id, id);
    assert.equal(lesson.titleVi, topicMeta.title);
    assert.equal(lesson.category, 'Cấu trúc');
    assert.ok(lesson.titleEn && lesson.titleEn.length > 0);
    assert.ok(lesson.level && lesson.level.length > 0);
    assert.ok(lesson.summary.length > 40);
    assert.ok(Array.isArray(lesson.signals) && lesson.signals.length >= 3);
    assert.ok(Array.isArray(lesson.sections) && lesson.sections.length >= 3);
    assert.ok(Array.isArray(lesson.specialCases) && lesson.specialCases.length >= 3);
    assert.ok(lesson.comparisonTable && lesson.comparisonTable.rows.length >= 3);
    assert.ok(Array.isArray(lesson.exercises) && lesson.exercises.length === 6);

    const mcCount = lesson.exercises.filter((e) => e.type === 'multiple-choice').length;
    const fbCount = lesson.exercises.filter((e) => e.type === 'fill-blank').length;
    const soCount = lesson.exercises.filter((e) => e.type === 'sentence-order').length;
    assert.equal(mcCount, 3, `Expected 3 MC exercises in topic ${id}`);
    assert.equal(fbCount, 2, `Expected 2 fill-blank exercises in topic ${id}`);
    assert.equal(soCount, 1, `Expected 1 sentence-order exercise in topic ${id}`);

    for (const sec of lesson.sections) {
      assert.ok(sec.heading.length > 0);
      assert.ok(sec.body.length > 30);
      assert.ok(sec.formulas.length >= 1);
      assert.ok(sec.examples.length >= 2);
      for (const ex of sec.examples) {
        assert.ok(ex.en.length > 0 && ex.vi.length > 0);
      }
      assert.ok(sec.commonMistakes.length >= 1);
    }

    for (const ex of lesson.exercises) {
      batchExercises += 1;
      assert.ok(!seenExIds.has(ex.id), `Duplicate exercise id: ${ex.id}`);
      seenExIds.add(ex.id);
      assert.ok(ex.question.length > 0);
      assert.ok(ex.answer.length > 0);
      assert.ok(ex.explanation.length > 30);

      if (ex.type === 'multiple-choice') {
        assert.ok(Array.isArray(ex.options) && ex.options.length === 4);
        assert.ok(ex.options.includes(ex.answer), `Answer not in options for ${ex.id}`);
      } else if (ex.type === 'sentence-order') {
        assert.ok(Array.isArray(ex.tokens) && ex.tokens.length >= 3);
        assert.equal(
          ex.tokens.join(' ').split(' ').sort().join('|'),
          ex.answer.split(' ').sort().join('|'),
          `Token mismatch in sentence-order ${ex.id}`
        );
      }
      assert.equal(checkGrammarExerciseAnswer(ex, ex.answer), true, `Answer check failed for ${ex.id}`);
    }
  }

  assert.equal(batchExercises, 84);

  for (const id of batch7Ids) {
    assert.ok(GRAMMAR_LESSONS[id], `Missing Cấu trúc lesson ${id} in GRAMMAR_LESSONS`);
  }
});

test('structures batch 8 completes all 52 Cấu trúc topics with valid schemas, exercises, and zero overlap', () => {
  const topicsRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/topics.json'), 'utf8')
  ) as { topics: Array<{ id: number; title: string; category: string }> };
  const coreRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/core.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const tensesRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/tenses.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const pos1Raw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/parts-of-speech.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const pos2Raw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/parts-of-speech-2.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const verbsRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/verbs.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const sentencesRaw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/sentences.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const struct1Raw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/structures-1.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const struct2Raw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/structures-2.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const struct3Raw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/structures-3.json'), 'utf8')
  ) as Record<string, GrammarContent>;
  const struct4Raw = JSON.parse(
    fs.readFileSync(path.resolve('src/data/grammar/chunks/structures-4.json'), 'utf8')
  ) as Record<string, GrammarContent>;

  const batch8Ids = ['75', '77', '78', '79', '80', '81', '82', '89', '107', '108', '109'];
  assert.deepEqual(
    Object.keys(struct4Raw).sort((a, b) => Number(a) - Number(b)),
    batch8Ids
  );

  const seenExIds = new Set<string>();
  for (const lesson of [
    ...Object.values(tensesRaw),
    ...Object.values(coreRaw),
    ...Object.values(pos1Raw),
    ...Object.values(pos2Raw),
    ...Object.values(verbsRaw),
    ...Object.values(sentencesRaw),
    ...Object.values(struct1Raw),
    ...Object.values(struct2Raw),
    ...Object.values(struct3Raw),
  ]) {
    for (const ex of lesson.exercises || []) {
      seenExIds.add(ex.id);
    }
  }

  let batchExercises = 0;
  for (const id of batch8Ids) {
    assert.equal(Object.hasOwn(tensesRaw, id), false, `Overlap with tenses.json for id ${id}`);
    assert.equal(Object.hasOwn(coreRaw, id), false, `Overlap with core.json for id ${id}`);
    assert.equal(Object.hasOwn(pos1Raw, id), false, `Overlap with parts-of-speech.json for id ${id}`);
    assert.equal(Object.hasOwn(pos2Raw, id), false, `Overlap with parts-of-speech-2.json for id ${id}`);
    assert.equal(Object.hasOwn(verbsRaw, id), false, `Overlap with verbs.json for id ${id}`);
    assert.equal(Object.hasOwn(sentencesRaw, id), false, `Overlap with sentences.json for id ${id}`);
    assert.equal(Object.hasOwn(struct1Raw, id), false, `Overlap with structures-1.json for id ${id}`);
    assert.equal(Object.hasOwn(struct2Raw, id), false, `Overlap with structures-2.json for id ${id}`);
    assert.equal(Object.hasOwn(struct3Raw, id), false, `Overlap with structures-3.json for id ${id}`);

    const topicMeta = topicsRaw.topics.find((t) => String(t.id) === id);
    assert.ok(topicMeta, `Missing topic meta for id ${id}`);
    assert.equal(topicMeta.category, 'Cấu trúc');

    const lesson = struct4Raw[id];
    assert.equal(lesson.id, id);
    assert.equal(lesson.titleVi, topicMeta.title);
    assert.equal(lesson.category, 'Cấu trúc');
    assert.ok(lesson.titleEn && lesson.titleEn.length > 0);
    assert.ok(lesson.level && lesson.level.length > 0);
    assert.ok(lesson.summary.length > 40);
    assert.ok(Array.isArray(lesson.signals) && lesson.signals.length >= 3);
    assert.ok(Array.isArray(lesson.sections) && lesson.sections.length >= 3);
    assert.ok(Array.isArray(lesson.specialCases) && lesson.specialCases.length >= 3);
    assert.ok(lesson.comparisonTable && lesson.comparisonTable.rows.length >= 3);
    assert.ok(Array.isArray(lesson.exercises) && lesson.exercises.length === 6);

    const mcCount = lesson.exercises.filter((e) => e.type === 'multiple-choice').length;
    const fbCount = lesson.exercises.filter((e) => e.type === 'fill-blank').length;
    const soCount = lesson.exercises.filter((e) => e.type === 'sentence-order').length;
    assert.equal(mcCount, 3, `Expected 3 MC exercises in topic ${id}`);
    assert.equal(fbCount, 2, `Expected 2 fill-blank exercises in topic ${id}`);
    assert.equal(soCount, 1, `Expected 1 sentence-order exercise in topic ${id}`);

    for (const sec of lesson.sections) {
      assert.ok(sec.heading.length > 0);
      assert.ok(sec.body.length > 30);
      assert.ok(sec.formulas.length >= 1);
      assert.ok(sec.examples.length >= 2);
      for (const ex of sec.examples) {
        assert.ok(ex.en.length > 0 && ex.vi.length > 0);
      }
      assert.ok(sec.commonMistakes.length >= 1);
    }

    for (const ex of lesson.exercises) {
      batchExercises += 1;
      assert.ok(!seenExIds.has(ex.id), `Duplicate exercise id: ${ex.id}`);
      seenExIds.add(ex.id);
      assert.ok(ex.question.length > 0);
      assert.ok(ex.answer.length > 0);
      assert.ok(ex.explanation.length > 30);

      if (ex.type === 'multiple-choice') {
        assert.ok(Array.isArray(ex.options) && ex.options.length === 4);
        assert.ok(ex.options.includes(ex.answer), `Answer not in options for ${ex.id}`);
      } else if (ex.type === 'sentence-order') {
        assert.ok(Array.isArray(ex.tokens) && ex.tokens.length >= 3);
        assert.equal(
          ex.tokens.join(' ').split(' ').sort().join('|'),
          ex.answer.split(' ').sort().join('|'),
          `Token mismatch in sentence-order ${ex.id}`
        );
      }
      assert.equal(checkGrammarExerciseAnswer(ex, ex.answer), true, `Answer check failed for ${ex.id}`);
    }
  }

  assert.equal(batchExercises, 66);

  // Verify every single Cấu trúc topic (all 52) is now present in GRAMMAR_LESSONS
  const allStructureTopics = topicsRaw.topics.filter((t) => t.category === 'Cấu trúc');
  assert.equal(allStructureTopics.length, 52);
  for (const t of allStructureTopics) {
    assert.ok(GRAMMAR_LESSONS[String(t.id)], `Missing Cấu trúc lesson ${t.id}`);
  }
});

test('checkGrammarExerciseAnswer handles contractions and case normalization', () => {
  assert.equal(
    checkGrammarExerciseAnswer(
      {
        id: 't1',
        type: 'fill-blank',
        question: 'Test',
        answer: 'does not drink',
        explanation: 'Test',
      },
      "  DOESN'T   drink "
    ),
    true
  );
  assert.equal(
    checkGrammarExerciseAnswer(
      {
        id: 't2',
        type: 'fill-blank',
        question: 'Test',
        answer: 'have not seen',
        explanation: 'Test',
      },
      "haven't seen"
    ),
    true
  );
});

test('irregularVerbs.json contains 360 unique, valid, pattern-accurate irregular verbs', () => {
  const verbs = JSON.parse(
    fs.readFileSync(path.resolve('src/data/irregularVerbs.json'), 'utf8')
  ) as IrregularVerb[];

  assert.equal(verbs.length, 360);

  const seen = new Set<string>();
  const derivePattern = (v: IrregularVerb) => {
    if (v.v1 === 'be') return 'all_different';
    if ([v.v1, v.v2, v.v3].some((s) => s.includes('/'))) return 'variants';
    if (v.v1 === v.v2 && v.v2 === v.v3) return 'all_same';
    if (v.v2 === v.v3 && v.v1 !== v.v2) return 'v2_v3_same';
    if (v.v1 === v.v3 && v.v1 !== v.v2) return 'v1_v3_same';
    return 'all_different';
  };

  for (const v of verbs) {
    const key = v.v1.toLowerCase().trim();
    assert.ok(key.length > 0);
    assert.ok(!seen.has(key), `Duplicate irregular verb: ${v.v1}`);
    seen.add(key);

    assert.ok(v.v2.trim().length > 0, `Missing v2 for ${v.v1}`);
    assert.ok(v.v3.trim().length > 0, `Missing v3 for ${v.v1}`);
    assert.ok(v.meaningVi.trim().length > 0, `Missing meaningVi for ${v.v1}`);
    assert.ok(v.ipa && v.ipa.startsWith('/') && v.ipa.endsWith('/'), `Invalid IPA for ${v.v1}`);
    assert.ok(v.example?.en && v.example.en.trim().length > 0, `Missing example.en for ${v.v1}`);
    assert.ok(v.example?.vi && v.example.vi.trim().length > 0, `Missing example.vi for ${v.v1}`);
    assert.equal(v.patternGroup, derivePattern(v), `Pattern mismatch for ${v.v1}`);
  }
});

test('irregularVerbUtils filters, checks dual-form answers, and builds 4-option MC quizzes', () => {
  const verbs = JSON.parse(
    fs.readFileSync(path.resolve('src/data/irregularVerbs.json'), 'utf8')
  ) as IrregularVerb[];

  const letters = getVerbStartingLetters(verbs);
  assert.ok(letters.includes('A') && letters.includes('W'));

  const favs = new Set(['go', 'write']);
  const byFav = filterIrregularVerbs(verbs, { onlyFavorites: true, favoriteSet: favs, sortAsc: false });
  assert.deepEqual(
    byFav.map((v) => v.v1),
    ['write', 'go']
  );

  const byQuery = filterIrregularVerbs(verbs, { query: 'brought' });
  assert.ok(byQuery.some((v) => v.v1 === 'bring'));

  const byPattern = filterIrregularVerbs(verbs, { pattern: 'v1_v3_same' });
  assert.ok(byPattern.length >= 5);
  assert.ok(byPattern.every((v) => v.patternGroup === 'v1_v3_same'));

  assert.equal(checkVerbFormAnswer('burnt / burned', '  BURNT '), true);
  assert.equal(checkVerbFormAnswer('burnt / burned', 'burned'), true);
  assert.equal(checkVerbFormAnswer('was / were', 'were'), true);
  assert.equal(checkVerbFormAnswer('went', 'go'), false);

  const quiz = buildVerbMcQuiz(byPattern, verbs, 5);
  assert.equal(quiz.length, 5);
  for (const q of quiz) {
    assert.equal(q.options.length, 4);
    assert.equal(new Set(q.options).size, 4);
    assert.ok(q.options.includes(q.correct));
  }
});

test('unified knowledge library exports normalized schemas for all modules offline', () => {
  const overview = getKnowledgeLibraryOverview();
  assert.equal(overview.offlineReady, true);
  assert.equal(overview.modules.length, 10);

  assert.equal(GRAMMAR_TOPICS.length, 111);
  assert.equal(SENTENCE_PATTERNS.length, 15);
  assert.ok(GRAMMAR_CATEGORIES.includes('Tất cả'));
  assert.ok(GRAMMAR_CATEGORIES.includes('Thì'));

  for (const [key, lesson] of Object.entries(GRAMMAR_LESSONS)) {
    assert.ok(lesson.id && lesson.id.length > 0, `Missing normalized id for grammar ${key}`);
    assert.ok(lesson.titleVi && lesson.titleVi.length > 0, `Missing titleVi for grammar ${key}`);
    assert.ok(lesson.category && lesson.category.length > 0, `Missing category for grammar ${key}`);
    assert.ok(lesson.summary.length > 10, `Missing summary for grammar ${key}`);
    assert.ok(Array.isArray(lesson.sections) && lesson.sections.length >= 3, `Too few sections for grammar ${key}`);
  }

  assert.equal(IRREGULAR_VERBS.length, 360);
  assert.equal(PARTS_OF_SPEECH.length, 10);
  assert.equal(PRONUNCIATION_DATA.stressRules.length, 11);
  assert.equal(PRONUNCIATION_DATA.sEsRules.length, 3);
  assert.equal(PRONUNCIATION_DATA.edRules.length, 3);
  assert.equal(PRONUNCIATION_DATA.ipaChart.vowels.length, 17);
  assert.equal(PRONUNCIATION_DATA.ipaChart.consonants.length, 17);

  assert.equal(ALL_IDIOMS.length, 100);
  assert.equal(EN_IDIOMS.length, 50);
  assert.equal(VI_IDIOMS.length, 50);
  assert.equal(STATIC_PROVERBS.length, 30);
  assert.equal(STATIC_QUOTES.length, 120);
  assert.ok(STATIC_QUOTES.every((q) => Array.isArray(q.vocab) && q.vocab.length > 0));
  assert.equal(STORY_CATEGORIES.length, 7);
  assert.equal(STATIC_STORIES.length, 134);
});

test('shadowing dataset and utilities validate topics, word-count levels, filtering, and progress', () => {
  assert.deepEqual(SHADOWING_TOPICS, [
    'Đời sống hàng ngày',
    'Công việc',
    'Học tập',
    'Vui chơi',
  ]);
  assert.ok(SHADOWING_SENTENCES.length >= 20);

  const seenIds = new Set<string>();
  for (const s of SHADOWING_SENTENCES) {
    assert.ok(!seenIds.has(s.id), `Duplicate shadowing id: ${s.id}`);
    seenIds.add(s.id);
    assert.ok(s.en.trim().length > 0 && s.vi.trim().length > 0);
    const words = countEnglishWords(s.en);
    if (s.level === 'short') {
      assert.ok(words > 0 && words < 10, `Expected <10 words for short sentence ${s.id}, got ${words}`);
    } else {
      assert.ok(words >= 10 && words <= 15, `Expected 10-15 words for medium sentence ${s.id}, got ${words}`);
    }
    assert.equal(classifySentenceLevel(s.en), s.level);
  }

  for (const topic of SHADOWING_TOPICS) {
    const shortList = filterShadowingSentences(SHADOWING_SENTENCES, topic, 'short');
    const medList = filterShadowingSentences(SHADOWING_SENTENCES, topic, 'medium');
    assert.ok(shortList.length >= 2, `Expected >=2 short sentences for ${topic}`);
    assert.ok(medList.length >= 2, `Expected >=2 medium sentences for ${topic}`);
  }

  const workShort = filterShadowingSentences(SHADOWING_SENTENCES, 'Công việc', 'short');
  const practiced = new Set([workShort[0].id]);
  const progress = computeShadowingProgress(workShort, practiced);
  assert.equal(progress.practicedCount, 1);
  assert.equal(progress.totalCount, workShort.length);
  assert.equal(progress.percent, Math.round((1 / workShort.length) * 100));

  assert.equal(isSpeechSynthesisSupported(), false);
});

test('offline bilingual stories dataset has 134 valid stories, completes A2-C1 quota, and validates Batch 1-9 including Batch 9 (10 C1, 2 B1, 2 B2)', () => {
  assert.equal(STATIC_STORIES.length, 134);
  const seenIds = new Set<string>();
  const seenTitles = new Set<string>();
  const validLevels = new Set(['A2', 'A2+', 'B1', 'B2', 'C1']);

  for (const story of STATIC_STORIES) {
    assert.ok(story.id.trim().length > 0);
    assert.ok(!seenIds.has(story.id), `Duplicate story id: ${story.id}`);
    seenIds.add(story.id);

    const normalizedTitle = story.title.trim().toLowerCase();
    assert.ok(!seenTitles.has(normalizedTitle), `Duplicate story title: ${story.title}`);
    seenTitles.add(normalizedTitle);

    assert.ok(STORY_CATEGORIES.includes(story.category), `Invalid category for ${story.id}`);
    assert.ok(story.title.trim().length > 0, `Missing title for ${story.id}`);
    assert.ok((story.titleVi || '').trim().length > 0, `Missing titleVi for ${story.id}`);
    assert.ok(story.level && validLevels.has(story.level), `Invalid level for ${story.id}`);
    assert.ok(story.paragraphs.length >= 4, `Too few paragraphs for ${story.id}`);

    for (const para of story.paragraphs) {
      assert.ok(para.en.trim().length > 0, `Empty EN paragraph in ${story.id}`);
      assert.ok(para.vi.trim().length > 0, `Empty VI paragraph in ${story.id}`);
    }
  }

  const batch1B1Ids = [
    'story-b1-classic-1',
    'story-b1-classic-2',
    'story-b1-classic-3',
    'story-b1-fairy-1',
    'story-b1-fable-1',
    'story-b1-mystery-1',
    'story-b1-mystery-2',
    'story-b1-history-1',
    'story-b1-psych-1',
    'story-b1-social-1',
    'story-b1-adventure-1',
    'story-b1-essay-1',
  ];
  assert.equal(batch1B1Ids.length, 12);

  for (const id of batch1B1Ids) {
    const found = STATIC_STORIES.find((s) => s.id === id);
    assert.ok(found, `Missing Batch 1 B1 story ${id}`);
    assert.equal(found.level, 'B1', `Expected B1 level for ${id}`);
    assert.ok(
      found.sourceType === 'adaptation' || found.sourceType === 'original',
      `Missing valid sourceType for ${id}`
    );
    assert.ok((found.genre || '').trim().length > 0, `Missing genre for ${id}`);
    assert.ok(
      found.paragraphs.length >= 8 && found.paragraphs.length <= 10,
      `Expected 8-10 paragraphs for B1 story ${id}, got ${found.paragraphs.length}`
    );
  }

  const batch2B2Ids = [
    'story-b2-classic-1',
    'story-b2-classic-2',
    'story-b2-classic-3',
    'story-b2-classic-4',
    'story-b2-mystery-1',
    'story-b2-mystery-2',
    'story-b2-psych-1',
    'story-b2-history-1',
    'story-b2-social-1',
    'story-b2-adventure-1',
    'story-b2-speculative-1',
    'story-b2-essay-1',
  ];
  assert.equal(batch2B2Ids.length, 12);

  for (const id of batch2B2Ids) {
    const found = STATIC_STORIES.find((s) => s.id === id);
    assert.ok(found, `Missing Batch 2 B2 story ${id}`);
    assert.equal(found.level, 'B2', `Expected B2 level for ${id}`);
    assert.ok(
      found.sourceType === 'adaptation' || found.sourceType === 'original',
      `Missing valid sourceType for ${id}`
    );
    assert.ok((found.genre || '').trim().length > 0, `Missing genre for ${id}`);
    assert.ok((found.topic || '').trim().length > 0, `Missing topic for ${id}`);
    assert.ok((found.sourceNote || '').trim().length > 0, `Missing sourceNote for ${id}`);
    assert.ok(
      Array.isArray(found.keyVocab) && found.keyVocab.length >= 6,
      `Expected >= 6 keyVocab entries for B2 story ${id}`
    );
    const wordCount = countStoryEnglishWords(found.paragraphs);
    assert.ok(
      wordCount >= 1000 && wordCount <= 1700,
      `Expected 1000-1700 EN words for B2 story ${id}, got ${wordCount}`
    );
  }

  const batch3B1Ids = [
    'story-b1-lit-1',
    'story-b1-lit-2',
    'story-b1-lit-3',
    'story-b1-work-1',
    'story-b1-family-1',
    'story-b1-history-2',
    'story-b1-culture-1',
    'story-b1-adv-1',
    'story-b1-adv-2',
    'story-b1-mys-1',
    'story-b1-mys-2',
    'story-b1-essay-2',
  ];
  assert.equal(batch3B1Ids.length, 12);

  for (const id of batch3B1Ids) {
    const found = STATIC_STORIES.find((s) => s.id === id);
    assert.ok(found, `Missing Batch 3 B1 story ${id}`);
    assert.equal(found.level, 'B1', `Expected B1 level for ${id}`);
    assert.ok(
      found.sourceType === 'adaptation' || found.sourceType === 'original',
      `Missing valid sourceType for ${id}`
    );
    assert.ok((found.genre || '').trim().length > 0, `Missing genre for ${id}`);
    assert.ok((found.topic || '').trim().length > 0, `Missing topic for ${id}`);
    assert.ok((found.sourceNote || '').trim().length > 0, `Missing sourceNote for ${id}`);
    assert.ok(
      Array.isArray(found.keyVocab) && found.keyVocab.length === 6,
      `Expected 6 keyVocab entries for Batch 3 B1 story ${id}`
    );
    const wordCount = countStoryEnglishWords(found.paragraphs);
    assert.ok(
      wordCount >= 700 && wordCount <= 1200,
      `Expected 700-1200 EN words for Batch 3 B1 story ${id}, got ${wordCount}`
    );
  }

  const batch4B2Ids = [
    'story-b2-classic-5',
    'story-b2-classic-6',
    'story-b2-classic-7',
    'story-b2-psych-2',
    'story-b2-lit-1',
    'story-b2-social-2',
    'story-b2-history-2',
    'story-b2-mystery-3',
    'story-b2-mystery-4',
    'story-b2-adv-2',
    'story-b2-speculative-2',
    'story-b2-essay-2',
  ];
  assert.equal(batch4B2Ids.length, 12);

  for (const id of batch4B2Ids) {
    const found = STATIC_STORIES.find((s) => s.id === id);
    assert.ok(found, `Missing Batch 4 B2 story ${id}`);
    assert.equal(found.level, 'B2', `Expected B2 level for ${id}`);
    assert.ok(
      found.sourceType === 'adaptation' || found.sourceType === 'original',
      `Missing valid sourceType for ${id}`
    );
    assert.ok((found.genre || '').trim().length > 0, `Missing genre for ${id}`);
    assert.ok((found.topic || '').trim().length > 0, `Missing topic for ${id}`);
    assert.ok((found.sourceNote || '').trim().length > 0, `Missing sourceNote for ${id}`);
    assert.ok(
      Array.isArray(found.keyVocab) && found.keyVocab.length === 6,
      `Expected 6 keyVocab entries for Batch 4 B2 story ${id}`
    );
    const wordCount = countStoryEnglishWords(found.paragraphs);
    assert.ok(
      wordCount >= 1000 && wordCount <= 1700,
      `Expected 1000-1700 EN words for Batch 4 B2 story ${id}, got ${wordCount}`
    );
  }

  const batch5A2Ids = [
    'story-a2-daily-1',
    'story-a2-friend-1',
    'story-a2-family-1',
    'story-a2-study-1',
    'story-a2-work-1',
    'story-a2-travel-1',
    'story-a2-kindness-1',
    'story-a2-growth-1',
  ];
  assert.equal(batch5A2Ids.length, 8);

  for (const id of batch5A2Ids) {
    const found = STATIC_STORIES.find((s) => s.id === id);
    assert.ok(found, `Missing Batch 5 A2 story ${id}`);
    assert.equal(found.level, 'A2', `Expected A2 level for ${id}`);
    assert.ok(
      found.sourceType === 'adaptation' || found.sourceType === 'original',
      `Missing valid sourceType for ${id}`
    );
    assert.ok((found.genre || '').trim().length > 0, `Missing genre for ${id}`);
    assert.ok((found.topic || '').trim().length > 0, `Missing topic for ${id}`);
    assert.ok((found.sourceNote || '').trim().length > 0, `Missing sourceNote for ${id}`);
    assert.ok((found.summary || '').trim().length > 0, `Missing summary for ${id}`);
    assert.ok(
      Array.isArray(found.keyVocab) && found.keyVocab.length === 6,
      `Expected 6 keyVocab entries for Batch 5 A2 story ${id}`
    );
    const wordCount = countStoryEnglishWords(found.paragraphs);
    assert.ok(
      wordCount >= 350 && wordCount <= 650,
      `Expected 350-650 EN words for Batch 5 A2 story ${id}, got ${wordCount}`
    );
  }

  const batch6B2Ids = [
    'story-b2-classic-8',
    'story-b2-classic-9',
    'story-b2-classic-10',
    'story-b2-ethics-1',
    'story-b2-social-3',
    'story-b2-history-3',
    'story-b2-mystery-5',
    'story-b2-env-1',
    'story-b2-adv-3',
    'story-b2-scifi-1',
    'story-b2-psych-3',
    'story-b2-essay-3',
  ];
  assert.equal(batch6B2Ids.length, 12);

  for (const id of batch6B2Ids) {
    const found = STATIC_STORIES.find((s) => s.id === id);
    assert.ok(found, `Missing Batch 6 B2 story ${id}`);
    assert.equal(found.level, 'B2', `Expected B2 level for ${id}`);
    assert.ok(
      found.sourceType === 'adaptation' || found.sourceType === 'original',
      `Missing valid sourceType for ${id}`
    );
    assert.ok((found.genre || '').trim().length > 0, `Missing genre for ${id}`);
    assert.ok((found.topic || '').trim().length > 0, `Missing topic for ${id}`);
    assert.ok((found.sourceNote || '').trim().length > 0, `Missing sourceNote for ${id}`);
    assert.ok((found.summary || '').trim().length > 0, `Missing summary for ${id}`);
    assert.ok(
      Array.isArray(found.keyVocab) && found.keyVocab.length === 6,
      `Expected 6 keyVocab entries for Batch 6 B2 story ${id}`
    );
    assert.ok(
      found.paragraphs.every((p) => p.en.trim().length > 0 && p.vi.trim().length > 0),
      `Expected aligned non-empty EN/VI paragraphs for ${id}`
    );
    const wordCount = countStoryEnglishWords(found.paragraphs);
    assert.ok(
      wordCount >= 1000 && wordCount <= 1700,
      `Expected 1000-1700 EN words for Batch 6 B2 story ${id}, got ${wordCount}`
    );
  }

  const batch7B1Ids = [
    'story-b1-friend-1',
    'story-b1-work-2',
    'story-b1-family-2',
    'story-b1-kind-1',
    'story-b1-travel-1',
    'story-b1-problem-1',
    'story-b1-growth-1',
    'story-b1-mys-3',
  ];
  assert.equal(batch7B1Ids.length, 8);

  for (const id of batch7B1Ids) {
    const found = STATIC_STORIES.find((s) => s.id === id);
    assert.ok(found, `Missing Batch 7 B1 story ${id}`);
    assert.equal(found.level, 'B1', `Expected B1 level for ${id}`);
    assert.ok(
      found.sourceType === 'adaptation' || found.sourceType === 'original',
      `Missing valid sourceType for ${id}`
    );
    assert.ok((found.genre || '').trim().length > 0, `Missing genre for ${id}`);
    assert.ok((found.topic || '').trim().length > 0, `Missing topic for ${id}`);
    assert.ok((found.sourceNote || '').trim().length > 0, `Missing sourceNote for ${id}`);
    assert.ok((found.summary || '').trim().length > 0, `Missing summary for ${id}`);
    assert.ok(
      Array.isArray(found.keyVocab) && found.keyVocab.length === 6,
      `Expected 6 keyVocab entries for Batch 7 B1 story ${id}`
    );
    assert.ok(
      found.paragraphs.every((p) => p.en.trim().length > 0 && p.vi.trim().length > 0),
      `Expected aligned non-empty EN/VI paragraphs for ${id}`
    );
    const wordCount = countStoryEnglishWords(found.paragraphs);
    assert.ok(
      wordCount >= 700 && wordCount <= 1200,
      `Expected 700-1200 EN words for Batch 7 B1 story ${id}, got ${wordCount}`
    );
  }

  const batch8C1Ids = [
    'story-c1-lit-1',
    'story-c1-psych-1',
    'story-c1-ethics-1',
    'story-c1-history-1',
    'story-c1-mystery-1',
    'story-c1-scifi-1',
    'story-c1-social-1',
    'story-c1-tech-1',
    'story-c1-culture-1',
    'story-c1-essay-1',
  ];
  assert.equal(batch8C1Ids.length, 10);

  for (const id of batch8C1Ids) {
    const found = STATIC_STORIES.find((s) => s.id === id);
    assert.ok(found, `Missing Batch 8 C1 story ${id}`);
    assert.equal(found.level, 'C1', `Expected C1 level for ${id}`);
    assert.ok(
      found.sourceType === 'adaptation' || found.sourceType === 'original',
      `Missing valid sourceType for ${id}`
    );
    assert.ok((found.genre || '').trim().length > 0, `Missing genre for ${id}`);
    assert.ok((found.topic || '').trim().length > 0, `Missing topic for ${id}`);
    assert.ok((found.sourceNote || '').trim().length > 0, `Missing sourceNote for ${id}`);
    assert.ok((found.summary || '').trim().length > 0, `Missing summary for ${id}`);
    assert.ok(
      Array.isArray(found.keyVocab) && found.keyVocab.length === 6,
      `Expected 6 keyVocab entries for Batch 8 C1 story ${id}`
    );
    assert.ok(
      found.paragraphs.every((p) => p.en.trim().length > 0 && p.vi.trim().length > 0),
      `Expected aligned non-empty EN/VI paragraphs for ${id}`
    );
    const wordCount = countStoryEnglishWords(found.paragraphs);
    assert.ok(
      wordCount >= 1600 && wordCount <= 2300,
      `Expected 1600-2300 EN words for Batch 8 C1 story ${id}, got ${wordCount}`
    );
  }

  const batch8A2PlusIds = [
    'story-a2p-friend-1',
    'story-a2p-work-1',
    'story-a2p-family-1',
    'story-a2p-travel-1',
    'story-a2p-problem-1',
    'story-a2p-kind-1',
    'story-a2p-mys-1',
  ];
  assert.equal(batch8A2PlusIds.length, 7);

  for (const id of batch8A2PlusIds) {
    const found = STATIC_STORIES.find((s) => s.id === id);
    assert.ok(found, `Missing Batch 8 A2+ story ${id}`);
    assert.equal(found.level, 'A2+', `Expected A2+ level for ${id}`);
    assert.equal(found.sourceType, 'original', `Expected original sourceType for ${id}`);
    assert.ok((found.genre || '').trim().length > 0, `Missing genre for ${id}`);
    assert.ok((found.topic || '').trim().length > 0, `Missing topic for ${id}`);
    assert.ok((found.sourceNote || '').trim().length > 0, `Missing sourceNote for ${id}`);
    assert.ok((found.summary || '').trim().length > 0, `Missing summary for ${id}`);
    assert.ok(
      Array.isArray(found.keyVocab) && found.keyVocab.length === 6,
      `Expected 6 keyVocab entries for Batch 8 A2+ story ${id}`
    );
    assert.ok(
      found.paragraphs.every((p) => p.en.trim().length > 0 && p.vi.trim().length > 0),
      `Expected aligned non-empty EN/VI paragraphs for ${id}`
    );
    const wordCount = countStoryEnglishWords(found.paragraphs);
    assert.ok(
      wordCount >= 600 && wordCount <= 900,
      `Expected 600-900 EN words for Batch 8 A2+ story ${id}, got ${wordCount}`
    );
  }

  const batch8A2Ids = ['story-a2-neighbor-1', 'story-a2-hobby-1'];
  assert.equal(batch8A2Ids.length, 2);

  for (const id of batch8A2Ids) {
    const found = STATIC_STORIES.find((s) => s.id === id);
    assert.ok(found, `Missing Batch 8 A2 story ${id}`);
    assert.equal(found.level, 'A2', `Expected A2 level for ${id}`);
    assert.equal(found.sourceType, 'original', `Expected original sourceType for ${id}`);
    assert.ok((found.genre || '').trim().length > 0, `Missing genre for ${id}`);
    assert.ok((found.topic || '').trim().length > 0, `Missing topic for ${id}`);
    assert.ok((found.sourceNote || '').trim().length > 0, `Missing sourceNote for ${id}`);
    assert.ok((found.summary || '').trim().length > 0, `Missing summary for ${id}`);
    assert.ok(
      Array.isArray(found.keyVocab) && found.keyVocab.length === 6,
      `Expected 6 keyVocab entries for Batch 8 A2 story ${id}`
    );
    assert.ok(
      found.paragraphs.every((p) => p.en.trim().length > 0 && p.vi.trim().length > 0),
      `Expected aligned non-empty EN/VI paragraphs for ${id}`
    );
    const wordCount = countStoryEnglishWords(found.paragraphs);
    assert.ok(
      wordCount >= 350 && wordCount <= 650,
      `Expected 350-650 EN words for Batch 8 A2 story ${id}, got ${wordCount}`
    );
  }

  const batch8B1 = STATIC_STORIES.find((s) => s.id === 'story-b1-comm-1');
  assert.ok(batch8B1, 'Missing Batch 8 B1 story story-b1-comm-1');
  assert.equal(batch8B1.level, 'B1');
  assert.equal(batch8B1.sourceType, 'original');
  assert.ok((batch8B1.genre || '').trim().length > 0);
  assert.ok((batch8B1.topic || '').trim().length > 0);
  assert.ok((batch8B1.sourceNote || '').trim().length > 0);
  assert.ok((batch8B1.summary || '').trim().length > 0);
  assert.ok(Array.isArray(batch8B1.keyVocab) && batch8B1.keyVocab.length === 6);
  assert.ok(batch8B1.paragraphs.every((p) => p.en.trim().length > 0 && p.vi.trim().length > 0));
  const batch8B1Words = countStoryEnglishWords(batch8B1.paragraphs);
  assert.ok(
    batch8B1Words >= 700 && batch8B1Words <= 1200,
    `Expected 700-1200 EN words for Batch 8 B1 story, got ${batch8B1Words}`
  );

  const batch9C1Ids = [
    'story-c1-lit-2',
    'story-c1-econ-1',
    'story-c1-env-1',
    'story-c1-med-1',
    'story-c1-hist-2',
    'story-c1-forensic-1',
    'story-c1-urban-1',
    'story-c1-essay-2',
    'story-c1-craft-1',
    'story-c1-music-1',
  ];
  assert.equal(batch9C1Ids.length, 10);

  for (const id of batch9C1Ids) {
    const found = STATIC_STORIES.find((s) => s.id === id);
    assert.ok(found, `Missing Batch 9 C1 story ${id}`);
    assert.equal(found.level, 'C1', `Expected C1 level for ${id}`);
    assert.ok(
      found.sourceType === 'adaptation' || found.sourceType === 'original',
      `Missing valid sourceType for ${id}`
    );
    assert.ok((found.genre || '').trim().length > 0, `Missing genre for ${id}`);
    assert.ok((found.topic || '').trim().length > 0, `Missing topic for ${id}`);
    assert.ok((found.sourceNote || '').trim().length > 0, `Missing sourceNote for ${id}`);
    assert.ok((found.summary || '').trim().length > 0, `Missing summary for ${id}`);
    assert.ok(
      Array.isArray(found.keyVocab) && found.keyVocab.length === 6,
      `Expected 6 keyVocab entries for Batch 9 C1 story ${id}`
    );
    assert.ok(
      found.paragraphs.every((p) => p.en.trim().length > 0 && p.vi.trim().length > 0),
      `Expected aligned non-empty EN/VI paragraphs for ${id}`
    );
    const wordCount = countStoryEnglishWords(found.paragraphs);
    assert.ok(
      wordCount >= 1600 && wordCount <= 2300,
      `Expected 1600-2300 EN words for Batch 9 C1 story ${id}, got ${wordCount}`
    );
  }

  const batch9B1Ids = ['story-b1-work-3', 'story-b1-essay-3'];
  assert.equal(batch9B1Ids.length, 2);

  for (const id of batch9B1Ids) {
    const found = STATIC_STORIES.find((s) => s.id === id);
    assert.ok(found, `Missing Batch 9 B1 story ${id}`);
    assert.equal(found.level, 'B1', `Expected B1 level for ${id}`);
    assert.equal(found.sourceType, 'original', `Expected original sourceType for ${id}`);
    assert.ok((found.genre || '').trim().length > 0, `Missing genre for ${id}`);
    assert.ok((found.topic || '').trim().length > 0, `Missing topic for ${id}`);
    assert.ok((found.sourceNote || '').trim().length > 0, `Missing sourceNote for ${id}`);
    assert.ok((found.summary || '').trim().length > 0, `Missing summary for ${id}`);
    assert.ok(
      Array.isArray(found.keyVocab) && found.keyVocab.length === 6,
      `Expected 6 keyVocab entries for Batch 9 B1 story ${id}`
    );
    assert.ok(
      found.paragraphs.every((p) => p.en.trim().length > 0 && p.vi.trim().length > 0),
      `Expected aligned non-empty EN/VI paragraphs for ${id}`
    );
    const wordCount = countStoryEnglishWords(found.paragraphs);
    assert.ok(
      wordCount >= 700 && wordCount <= 1200,
      `Expected 700-1200 EN words for Batch 9 B1 story ${id}, got ${wordCount}`
    );
  }

  const batch9B2Ids = ['story-b2-civic-1', 'story-b2-psych-4'];
  assert.equal(batch9B2Ids.length, 2);

  for (const id of batch9B2Ids) {
    const found = STATIC_STORIES.find((s) => s.id === id);
    assert.ok(found, `Missing Batch 9 B2 story ${id}`);
    assert.equal(found.level, 'B2', `Expected B2 level for ${id}`);
    assert.equal(found.sourceType, 'original', `Expected original sourceType for ${id}`);
    assert.ok((found.genre || '').trim().length > 0, `Missing genre for ${id}`);
    assert.ok((found.topic || '').trim().length > 0, `Missing topic for ${id}`);
    assert.ok((found.sourceNote || '').trim().length > 0, `Missing sourceNote for ${id}`);
    assert.ok((found.summary || '').trim().length > 0, `Missing summary for ${id}`);
    assert.ok(
      Array.isArray(found.keyVocab) && found.keyVocab.length === 6,
      `Expected 6 keyVocab entries for Batch 9 B2 story ${id}`
    );
    assert.ok(
      found.paragraphs.every((p) => p.en.trim().length > 0 && p.vi.trim().length > 0),
      `Expected aligned non-empty EN/VI paragraphs for ${id}`
    );
    const wordCount = countStoryEnglishWords(found.paragraphs);
    assert.ok(
      wordCount >= 1000 && wordCount <= 1700,
      `Expected 1000-1700 EN words for Batch 9 B2 story ${id}, got ${wordCount}`
    );
  }

  // Verify no duplicate EN or VI titles across entire story library
  const seenEnTitles = new Set<string>();
  const seenViTitles = new Set<string>();
  for (const story of STATIC_STORIES) {
    const enKey = story.title.trim().toLowerCase();
    assert.ok(!seenEnTitles.has(enKey), `Duplicate EN title: ${story.title}`);
    seenEnTitles.add(enKey);
    const viKey = (story.titleVi || '').trim().toLowerCase();
    if (viKey) {
      assert.ok(!seenViTitles.has(viKey), `Duplicate VI title: ${story.titleVi}`);
      seenViTitles.add(viKey);
    }
  }

  // Verify A2-C1 target quota & real current counts
  assert.equal(STORY_LIBRARY_TOTAL_TARGET, 134);
  assert.equal(STORY_LIBRARY_QUOTA.A2.target, 18);
  assert.equal(STORY_LIBRARY_QUOTA['A2+'].target, 18);
  assert.equal(STORY_LIBRARY_QUOTA['A2+'].isOfficialCefr, false);
  assert.equal(STORY_LIBRARY_QUOTA.B1.target, 40);
  assert.equal(STORY_LIBRARY_QUOTA.B2.target, 38);
  assert.equal(STORY_LIBRARY_QUOTA.C1.target, 20);
  assert.ok(STORY_BATCH_ROADMAP[0]?.status === 'completed');
  assert.equal(
    STORY_BATCH_ROADMAP.find((b) => b.batchId === 'batch-2-b1')?.status,
    'completed'
  );
  assert.equal(
    STORY_BATCH_ROADMAP.find((b) => b.batchId === 'batch-4-b2')?.status,
    'completed'
  );
  assert.equal(
    STORY_BATCH_ROADMAP.find((b) => b.batchId === 'batch-5-b2')?.status,
    'completed'
  );
  assert.equal(
    STORY_BATCH_ROADMAP.find((b) => b.batchId === 'batch-5-a2')?.status,
    'completed'
  );
  assert.equal(
    STORY_BATCH_ROADMAP.find((b) => b.batchId === 'batch-6-b2')?.status,
    'completed'
  );
  assert.equal(
    STORY_BATCH_ROADMAP.find((b) => b.batchId === 'batch-7-b1')?.status,
    'completed'
  );
  assert.equal(
    STORY_BATCH_ROADMAP.find((b) => b.batchId === 'batch-8-b1')?.status,
    'completed'
  );
  assert.equal(
    STORY_BATCH_ROADMAP.find((b) => b.batchId === 'batch-7-a2')?.status,
    'completed'
  );
  assert.equal(
    STORY_BATCH_ROADMAP.find((b) => b.batchId === 'batch-8-c1')?.status,
    'completed'
  );
  assert.equal(
    STORY_BATCH_ROADMAP.find((b) => b.batchId === 'batch-3-b1')?.status,
    'completed'
  );
  assert.equal(
    STORY_BATCH_ROADMAP.find((b) => b.batchId === 'batch-6b-b2')?.status,
    'completed'
  );
  assert.equal(
    STORY_BATCH_ROADMAP.find((b) => b.batchId === 'batch-9-c1')?.status,
    'completed'
  );
  assert.ok(STORY_BATCH_ROADMAP.every((b) => b.status === 'completed'));

  const report = getStoriesCoverageReport(STATIC_STORIES);
  assert.equal(report.totalStories, 134);
  assert.equal(report.totalTarget, 134);
  assert.equal(report.totalMissingToTarget, 0);
  assert.equal(report.duplicateIds.length, 0);
  assert.equal(report.byLevel.A2.current, 18);
  assert.equal(report.byLevel.A2.missingToTarget, 0);
  assert.equal(report.byLevel['A2+'].current, 18);
  assert.equal(report.byLevel['A2+'].missingToTarget, 0);
  assert.equal(report.byLevel.B1.current, 40);
  assert.equal(report.byLevel.B1.missingToTarget, 0);
  assert.equal(report.byLevel.B2.current, 38);
  assert.equal(report.byLevel.B2.missingToTarget, 0);
  assert.equal(report.byLevel.C1.current, 20);
  assert.equal(report.byLevel.C1.missingToTarget, 0);
  assert.equal(report.bySourceType['public-domain'], 2);
  assert.equal(report.bySourceType.adaptation, 22);
  assert.equal(report.bySourceType.original, 110);
});

test('storyUtils pagination, progress lookup, reading metrics, filtering, and missing-VI fallback work reliably', () => {
  const sample = STATIC_STORIES.find((s) => s.id === 'story-short-3')!;
  const pagesBothSm = paginateStoryParagraphs(sample.paragraphs, 'both', 'sm');
  const pagesBothLg = paginateStoryParagraphs(sample.paragraphs, 'both', 'lg');
  const pagesEnMd = paginateStoryParagraphs(sample.paragraphs, 'en', 'md');

  assert.ok(pagesBothLg.length >= pagesBothSm.length);
  assert.ok(pagesEnMd.length >= 1);

  // Every paragraph index appears contiguously and exactly once without splitting
  const covered = pagesBothSm.flatMap((p) => p.items.map((it) => it.paragraphIndex));
  assert.deepEqual(
    covered,
    sample.paragraphs.map((_, idx) => idx)
  );

  // Re-paginating preserves paragraph position
  const targetPara = 3;
  const pageIdx = findPageForParagraph(pagesBothLg, targetPara);
  const pageData = pagesBothLg[pageIdx];
  assert.ok(
    targetPara >= pageData.startParagraphIndex && targetPara <= pageData.endParagraphIndex
  );

  // Graceful fallback when VI is missing
  const incompleteStory: StoryItem = {
    id: 'test-missing-vi',
    title: 'Sample Incomplete Story',
    category: 'Truyện ngắn',
    paragraphs: [
      { en: 'First English paragraph with enough words for reading time.', vi: '' },
      { en: 'Second English paragraph has a proper translation.', vi: 'Đoạn thứ hai có bản dịch.' },
    ],
  };
  const fallbackPages = paginateStoryParagraphs(incompleteStory.paragraphs, 'both', 'md');
  assert.equal(fallbackPages[0].items[0].missingVi, true);
  assert.equal(fallbackPages[0].items[0].vi, MISSING_VI_FALLBACK);
  assert.equal(fallbackPages[0].items[1].missingVi, false);
  assert.ok(getPageEnglishSpeechText(fallbackPages[0]).includes('First English paragraph'));
  assert.ok(countStoryEnglishWords(incompleteStory.paragraphs) >= 15);
  assert.ok(estimateReadingMinutes(incompleteStory.paragraphs) >= 2);
  assert.equal(getStoryLevel(incompleteStory), 'A2');

  // Search, level & favorites filtering
  const filteredB1 = filterStories(STATIC_STORIES, {
    category: 'Bài luận mẫu',
    level: 'B1',
  });
  assert.ok(filteredB1.length >= 2 && filteredB1.every((s) => getStoryLevel(s) === 'B1'));

  const filteredQuery = filterStories(STATIC_STORIES, {
    category: 'Truyện ngắn',
    query: 'thợ đồng hồ',
  });
  assert.ok(filteredQuery.some((s) => s.id === 'story-short-4'));

  const filteredB2Short = filterStories(STATIC_STORIES, {
    category: 'Truyện ngắn',
    level: 'B2',
  });
  assert.ok(filteredB2Short.length >= 8 && filteredB2Short.every((s) => getStoryLevel(s) === 'B2'));
  const totalB2AcrossCategories = STORY_CATEGORIES.reduce(
    (sum, category) => sum + filterStories(STATIC_STORIES, { category, level: 'B2' }).length,
    0
  );
  assert.equal(totalB2AcrossCategories, 38);
  const totalC1AcrossCategories = STORY_CATEGORIES.reduce(
    (sum, category) => sum + filterStories(STATIC_STORIES, { category, level: 'C1' }).length,
    0
  );
  assert.equal(totalC1AcrossCategories, 20);
  const totalA2PlusAcrossCategories = STORY_CATEGORIES.reduce(
    (sum, category) => sum + filterStories(STATIC_STORIES, { category, level: 'A2+' }).length,
    0
  );
  assert.equal(totalA2PlusAcrossCategories, 18);
  const totalA2AcrossCategories = STORY_CATEGORIES.reduce(
    (sum, category) => sum + filterStories(STATIC_STORIES, { category, level: 'A2' }).length,
    0
  );
  assert.equal(totalA2AcrossCategories, 18);
  const totalB1AcrossCategories = STORY_CATEGORIES.reduce(
    (sum, category) => sum + filterStories(STATIC_STORIES, { category, level: 'B1' }).length,
    0
  );
  assert.equal(totalB1AcrossCategories, 40);

  const filteredFavs = filterStories(STATIC_STORIES, {
    category: 'Báo song ngữ',
    onlyFavorites: true,
    favoriteIds: new Set(['story-info-1']),
  });
  assert.deepEqual(
    filteredFavs.map((s) => s.id),
    ['story-info-1']
  );
});

test('computePopoverPosition keeps floating Story Reader popover inside viewport and flips cleanly near edges', () => {
  // Desktop middle word -> prefers top placement
  const midPos = computePopoverPosition({
    anchorRect: { top: 480, bottom: 502, left: 620, right: 690, width: 70, height: 22 },
    popoverWidth: 360,
    popoverHeight: 260,
    viewportWidth: 1440,
    viewportHeight: 900,
    isMobile: false,
  });
  assert.equal(midPos.placement, 'top');
  assert.ok(midPos.top >= 12 && midPos.top + 260 <= 480);
  assert.ok(midPos.left >= 12 && midPos.left + 360 <= 1428);

  // Word near top edge -> flips below anchor
  const topEdgePos = computePopoverPosition({
    anchorRect: { top: 24, bottom: 46, left: 420, right: 490, width: 70, height: 22 },
    popoverWidth: 360,
    popoverHeight: 260,
    viewportWidth: 1440,
    viewportHeight: 900,
    isMobile: false,
  });
  assert.equal(topEdgePos.placement, 'bottom');
  assert.ok(topEdgePos.top >= 46);

  // Word near right edge -> clamps horizontally within viewport
  const rightEdgePos = computePopoverPosition({
    anchorRect: { top: 420, bottom: 442, left: 1365, right: 1425, width: 60, height: 22 },
    popoverWidth: 360,
    popoverHeight: 260,
    viewportWidth: 1440,
    viewportHeight: 900,
    isMobile: false,
  });
  assert.ok(rightEdgePos.left + 360 <= 1440 - 12);
  assert.ok(rightEdgePos.arrowLeft >= 18 && rightEdgePos.arrowLeft <= 360 - 18);

  // Mobile bottom area -> reserves mobile bottom nav (76px)
  const mobilePos = computePopoverPosition({
    anchorRect: { top: 720, bottom: 742, left: 160, right: 230, width: 70, height: 22 },
    popoverWidth: 358,
    popoverHeight: 260,
    viewportWidth: 390,
    viewportHeight: 844,
    isMobile: true,
    mobileBottomReserve: 76,
  });
  assert.equal(mobilePos.placement, 'top');
  assert.ok(mobilePos.top + Math.min(260, mobilePos.maxHeight) <= 844 - 76);
  assert.ok(mobilePos.left >= 10 && mobilePos.left + 358 <= 380);
});

test('detectHorizontalSwipe classifies deliberate touch swipes and StoryBookFlip disables mouse/hover auto-flip', () => {
  // Deliberate swipe left -> next page
  assert.equal(
    detectHorizontalSwipe({ startX: 280, startY: 320, endX: 160, endY: 330, durationMs: 220 }),
    'next'
  );
  // Deliberate swipe right -> prev page
  assert.equal(
    detectHorizontalSwipe({ startX: 100, startY: 320, endX: 220, endY: 310, durationMs: 240 }),
    'prev'
  );
  // Vertical scroll ignored
  assert.equal(
    detectHorizontalSwipe({ startX: 200, startY: 400, endX: 140, endY: 220, durationMs: 200 }),
    null
  );
  // Short tap ignored
  assert.equal(
    detectHorizontalSwipe({ startX: 200, startY: 300, endX: 185, endY: 302, durationMs: 80 }),
    null
  );
  // Slow drag ignored
  assert.equal(
    detectHorizontalSwipe({ startX: 300, startY: 300, endX: 150, endY: 300, durationMs: 900 }),
    null
  );

  // Guard against accidental re-enabling of StPageFlip hover/mouse auto-flip while verifying deliberate click-and-drag
  const flipSrc = fs.readFileSync(path.resolve('src/components/StoryBookFlip.tsx'), 'utf8');
  assert.ok(flipSrc.includes('useMouseEvents: false'));
  assert.ok(flipSrc.includes('showPageCorners: false'));
  assert.ok(flipSrc.includes('canStartMouseDragFlip'));
  assert.ok(flipSrc.includes('shouldActivateMouseDragFlip'));

  // Mouse drag-to-flip eligibility rules
  assert.equal(
    canStartMouseDragFlip({
      button: 0,
      popoverOpen: false,
      isInteractiveTarget: false,
      isInsideTextParagraph: false,
      clientX: 400,
      stageLeft: 100,
      stageWidth: 900,
    }),
    true
  );
  // Right-click, open popover, or clicking interactive button/word never drags
  assert.equal(
    canStartMouseDragFlip({
      button: 2,
      popoverOpen: false,
      isInteractiveTarget: false,
      isInsideTextParagraph: false,
      clientX: 400,
      stageLeft: 100,
      stageWidth: 900,
    }),
    false
  );
  assert.equal(
    canStartMouseDragFlip({
      button: 0,
      popoverOpen: true,
      isInteractiveTarget: false,
      isInsideTextParagraph: false,
      clientX: 950,
      stageLeft: 100,
      stageWidth: 900,
    }),
    false
  );
  assert.equal(
    canStartMouseDragFlip({
      button: 0,
      popoverOpen: false,
      isInteractiveTarget: true,
      isInsideTextParagraph: false,
      clientX: 950,
      stageLeft: 100,
      stageWidth: 900,
    }),
    false
  );
  // Inside inner paragraph -> preserve native text selection; near outer edge -> allow edge grip drag
  assert.equal(
    canStartMouseDragFlip({
      button: 0,
      popoverOpen: false,
      isInteractiveTarget: false,
      isInsideTextParagraph: true,
      clientX: 450,
      stageLeft: 100,
      stageWidth: 900,
    }),
    false
  );
  assert.equal(
    canStartMouseDragFlip({
      button: 0,
      popoverOpen: false,
      isInteractiveTarget: false,
      isInsideTextParagraph: true,
      clientX: 970,
      stageLeft: 100,
      stageWidth: 900,
    }),
    true
  );

  // Drag activation threshold ignores clicks/micro-jiggles & vertical drags
  assert.equal(
    shouldActivateMouseDragFlip({ startX: 800, startY: 300, currentX: 795, currentY: 301 }),
    false
  );
  assert.equal(
    shouldActivateMouseDragFlip({ startX: 800, startY: 300, currentX: 785, currentY: 340 }),
    false
  );
  assert.equal(
    shouldActivateMouseDragFlip({ startX: 800, startY: 300, currentX: 780, currentY: 303 }),
    true
  );

  // Story page turn bounds across single-page and spread-mode readers (including odd-page ending back slot)
  assert.equal(canFlipStoryStep('prev', 0, 4, false), false);
  assert.equal(canFlipStoryStep('next', 0, 4, false), true);
  assert.equal(canFlipStoryStep('next', 3, 4, false), false);
  assert.equal(canFlipStoryStep('prev', 3, 4, false), true);

  // Spread mode with 4 pages (spreads: [0,1] and [2,3]) -> cur=2 is the final spread
  assert.equal(canFlipStoryStep('prev', 0, 4, true), false);
  assert.equal(canFlipStoryStep('next', 0, 4, true), true);
  assert.equal(canFlipStoryStep('next', 2, 4, true), false);
  assert.equal(canFlipStoryStep('prev', 2, 4, true), true);

  // Spread mode with 5 content pages + 1 ending back page = 6 slots ([0,1], [2,3], [4,5]) -> cur=4 is final spread
  assert.equal(canFlipStoryStep('next', 2, 6, true), true);
  assert.equal(canFlipStoryStep('next', 4, 6, true), false);
  assert.equal(canFlipStoryStep('prev', 4, 6, true), true);
  assert.equal(canFlipStoryStep('next', 0, 0, true), false);
});

test('buildLocalTranslationMap and lookupLocalWordTranslation resolve exact, inflected, and multi-word local entries offline', () => {
  const map = buildLocalTranslationMap([
    { word: 'patience', meaningVi: 'sự kiên nhẫn', ipa: '/ˈpeɪ.ʃəns/', pos: 'n' },
    { word: 'walk', meaningVi: 'đi bộ', pos: 'v' },
    { word: 'carry on', meaningVi: 'tiếp tục kiên trì', pos: 'phr.v' },
  ]);

  assert.equal(lookupLocalWordTranslation(map, 'Patience')?.meaningVi, 'sự kiên nhẫn');
  assert.equal(lookupLocalWordTranslation(map, 'walked')?.meaningVi, 'đi bộ');
  assert.equal(lookupLocalWordTranslation(map, 'walking')?.meaningVi, 'đi bộ');
  assert.equal(lookupLocalWordTranslation(map, 'carry')?.meaningVi, 'tiếp tục kiên trì');
  assert.equal(lookupLocalWordTranslation(map, 'carry')?.note, 'carry on');
  assert.equal(lookupLocalWordTranslation(map, 'unknownword'), null);
});

test('expanded Shadowing library validates 90 scripts (A2 17, A2+ 18, B1 21, B2 19, C1 15), preserves all 45 originals, 5 categories, unique IDs/titles, and realistic word counts', () => {
  assert.equal(SHADOWING_SCRIPTS.length, 90);
  assert.equal(SHADOWING_SENTENCES.length, 24);
  assert.deepEqual(SHADOWING_SCRIPT_LEVELS, ['A2', 'A2+', 'B1', 'B2', 'C1']);
  assert.deepEqual(SHADOWING_CATEGORIES, [
    'Everyday English',
    'Work & Study',
    'Travel & Situations',
    'Stories & Narration',
    'Opinions & Speaking',
  ]);

  const stats = getShadowingLibraryStats();
  assert.equal(stats.totalScripts, 90);
  assert.equal(stats.byLevel.A2, 17);
  assert.equal(stats.byLevel['A2+'], 18);
  assert.equal(stats.byLevel.B1, 21);
  assert.equal(stats.byLevel.B2, 19);
  assert.equal(stats.byLevel.C1, 15);
  assert.equal(stats.staticAudioCount.uk, 0);
  assert.equal(stats.staticAudioCount.us, 0);

  // Confirm all 45 original IDs are preserved untouched
  const scriptIdSet = new Set(SHADOWING_SCRIPTS.map((s) => s.id));
  for (const prefix of ['a2', 'a2p', 'b1', 'b2', 'c1']) {
    for (let i = 1; i <= 9; i += 1) {
      assert.ok(scriptIdSet.has(`shadow-${prefix}-${i}`), `Missing preserved script shadow-${prefix}-${i}`);
    }
  }

  for (const cat of SHADOWING_CATEGORIES) {
    assert.ok(stats.byCategory[cat] >= 15, `Expected >=15 scripts in category ${cat}, got ${stats.byCategory[cat]}`);
  }

  const seenIds = new Set<string>(SHADOWING_SENTENCES.map((s) => s.id));
  const seenSegIds = new Set<string>();
  const seenTitles = new Set<string>();
  const minWordsByLevel: Record<string, number> = {
    A2: 65,
    'A2+': 100,
    B1: 135,
    B2: 230,
    C1: 335,
  };

  for (const script of SHADOWING_SCRIPTS) {
    assert.ok(!seenIds.has(script.id), `Duplicate shadowing id: ${script.id}`);
    seenIds.add(script.id);

    const normalizedTitle = script.title.trim().toLowerCase();
    assert.ok(!seenTitles.has(normalizedTitle), `Duplicate script title: ${script.title}`);
    seenTitles.add(normalizedTitle);

    assert.ok(SHADOWING_SCRIPT_LEVELS.includes(script.level));
    assert.ok(SHADOWING_CATEGORIES.includes(script.category));
    assert.ok(script.title.trim().length > 0 && script.titleVi.trim().length > 0);
    assert.ok(script.summary.trim().length > 10 && script.purpose.trim().length > 10);
    assert.ok(script.durationSec > 0 && script.durationLabel.trim().length > 0);
    assert.equal(script.audio.uk, null);
    assert.equal(script.audio.us, null);
    assert.ok(script.segments.length >= 6, `Too few segments in ${script.id}`);
    assert.ok(script.keyVocab.length >= 4, `Too few keyVocab items in ${script.id}`);

    for (const seg of script.segments) {
      assert.ok(seg.id.trim().length > 0);
      assert.ok(!seenSegIds.has(seg.id), `Duplicate segment id: ${seg.id}`);
      seenSegIds.add(seg.id);
      assert.ok(seg.en.trim().length > 0, `Empty EN segment in ${script.id}`);
      assert.ok(seg.vi.trim().length > 0, `Empty VI segment in ${script.id}`);
    }

    const words = countScriptWords(script, 'us');
    assert.ok(
      words >= minWordsByLevel[script.level],
      `Expected >=${minWordsByLevel[script.level]} words in ${script.id} (${script.level}), got ${words}`
    );
  }
});

test('shadowing script helpers resolve UK/US variants, voice inspection/fallback, filtering, phrase matching, speed, and completion progress', () => {
  const sample = SHADOWING_SCRIPTS.find((s) => s.id === 'shadow-a2-1')!;
  const ukSeg = sample.segments.find((s) => Boolean(s.enUk))!;
  assert.notEqual(ukSeg.enUk, ukSeg.en);
  assert.equal(getSegmentTextForAccent(ukSeg, 'us'), ukSeg.en);
  assert.equal(getSegmentTextForAccent(ukSeg, 'uk'), ukSeg.enUk);

  const voices = [
    { name: 'Google US English', lang: 'en-US' },
    { name: 'Daniel', lang: 'en-GB' },
    { name: 'French Voice', lang: 'fr-FR' },
  ];
  assert.equal(selectVoiceForAccent(voices, 'uk')?.name, 'Daniel');
  assert.equal(selectVoiceForAccent(voices, 'us')?.name, 'Google US English');

  const exactUk = inspectVoiceForAccent(voices, 'uk');
  assert.equal(exactUk.quality, 'exact');
  assert.equal(exactUk.targetLang, 'en-GB');
  assert.equal(exactUk.voice?.name, 'Daniel');

  const fallbackUk = inspectVoiceForAccent([{ name: 'Google US English', lang: 'en-US' }], 'uk');
  assert.equal(fallbackUk.quality, 'generic-english');
  assert.equal(fallbackUk.voice?.name, 'Google US English');

  const noEnVoice = inspectVoiceForAccent([{ name: 'French Voice', lang: 'fr-FR' }], 'us');
  assert.equal(noEnVoice.quality, 'none');
  assert.equal(noEnVoice.voice, null);

  const b2Work = filterShadowingScripts(SHADOWING_SCRIPTS, 'B2', 'Work & Study', '');
  assert.ok(b2Work.length >= 4);
  assert.ok(b2Work.every((s) => s.level === 'B2' && s.category === 'Work & Study'));

  const completedSet = new Set(['shadow-a2-1', 'shadow-b2-1']);
  const completedFiltered = filterShadowingScripts(SHADOWING_SCRIPTS, 'all', 'all', '', {
    completedIds: completedSet,
    statusFilter: 'completed',
  });
  assert.deepEqual(
    completedFiltered.map((s) => s.id).sort(),
    ['shadow-a2-1', 'shadow-b2-1']
  );

  const todoFiltered = filterShadowingScripts(SHADOWING_SCRIPTS, 'all', 'all', '', {
    completedIds: completedSet,
    statusFilter: 'todo',
  });
  assert.equal(todoFiltered.length, 88);

  const searchRes = filterShadowingScripts(SHADOWING_SCRIPTS, 'all', 'all', 'Architectural Memory');
  assert.equal(searchRes.length, 1);
  assert.equal(searchRes[0].id, 'shadow-c1-9');

  const completion = computeScriptCompletion(SHADOWING_SCRIPTS, completedSet);
  assert.equal(completion.completedCount, 2);
  assert.equal(completion.totalCount, 90);
  assert.equal(completion.percent, 2);

  assert.deepEqual(SHADOWING_SPEEDS, [0.7, 0.85, 1, 1.15]);
  assert.equal(resolveResumeSegmentIndex(-2, 8), 0);
  assert.equal(resolveResumeSegmentIndex(3, 8), 3);
  assert.equal(resolveResumeSegmentIndex(15, 8), 7);
  assert.equal(getReviewStorageKey('shadow-b1-10'), 'lookeng:shadowing-review:shadow-b1-10');

  assert.equal(formatDurationLabel(42), '~42 giây');
  assert.equal(formatDurationLabel(60), '~1 phút');
  assert.equal(formatDurationLabel(136), '~2 phút 16 giây');

  const vocabMap = buildShadowingVocabMap(sample.keyVocab);
  assert.equal(vocabMap['medium']?.meaningVi, 'cỡ vừa');

  // PHRASES_LIBRARY matching inside scripts works offline with deduplicated entries
  const matchedPhrasesAcrossSample = SHADOWING_SCRIPTS.slice(0, 20).flatMap((script) =>
    findPhrasesInScript(script, PHRASES_LIBRARY, 'us')
  );
  assert.ok(matchedPhrasesAcrossSample.length > 0, 'Expected curated PHRASES_LIBRARY expressions in shadowing scripts');
  const scriptWithPhrases = SHADOWING_SCRIPTS.find((s) => s.id === 'shadow-a2p-11')!;
  const matchedA2p11 = findPhrasesInScript(scriptWithPhrases, PHRASES_LIBRARY, 'us');
  assert.ok(new Set(matchedA2p11.map((m) => m.entry.id)).size === matchedA2p11.length);
});

test('quote and proverb libraries pass audit: 120 unique quotes, 30 proverbs, 10 standardized categories, verified attributions, and zero stopword vocab', () => {
  assert.equal(STATIC_QUOTES.length, 120);
  assert.equal(STATIC_PROVERBS.length, 30);
  assert.equal(QUOTE_CATEGORIES.length, 10);

  const normalizeText = (text: string) =>
    text
      .toLowerCase()
      .replace(/['’"“”—–.,:;!?]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

  const bannedStopwords = new Set([
    'the',
    'is',
    'of',
    'to',
    'for',
    'all',
    'what',
    'but',
    'there',
    'its',
    'no',
  ]);
  const validQuoteTypes = new Set(['direct', 'proverb', 'paraphrase', 'adapted', 'original']);
  const validAttributionStatuses = new Set([
    'verified',
    'adapted',
    'paraphrase',
    'proverb',
    'unverified',
    'original',
  ]);

  const seenIds = new Set<string>();
  const seenEn = new Set<string>();
  const seenVi = new Set<string>();

  for (let i = 1; i <= 120; i += 1) {
    assert.ok(
      STATIC_QUOTES.some((q) => q.id === `q-${i}`),
      `Missing expected quote ID q-${i}`
    );
  }
  for (let i = 1; i <= 30; i += 1) {
    assert.ok(
      STATIC_PROVERBS.some((p) => p.id === `pv-${i}`),
      `Missing expected proverb ID pv-${i}`
    );
  }

  for (const q of STATIC_QUOTES) {
    assert.ok(!seenIds.has(q.id), `Duplicate quote id: ${q.id}`);
    seenIds.add(q.id);

    const enKey = normalizeText(q.en);
    const viKey = normalizeText(q.vi);
    assert.ok(enKey.length > 0 && viKey.length > 0, `Empty EN/VI on ${q.id}`);
    assert.ok(!seenEn.has(enKey), `Duplicate EN quote text on ${q.id}: ${q.en}`);
    assert.ok(!seenVi.has(viKey), `Duplicate VI quote text on ${q.id}: ${q.vi}`);
    seenEn.add(enKey);
    seenVi.add(viKey);

    assert.ok(q.author.trim().length > 0, `Missing author on ${q.id}`);
    assert.ok(q.category && QUOTE_CATEGORIES.includes(q.category), `Invalid category on ${q.id}`);
    assert.ok(q.level && QUOTE_LEVELS.includes(q.level), `Invalid level on ${q.id}`);
    assert.ok((q.source || '').trim().length > 0, `Missing source on ${q.id}`);
    assert.ok(q.quoteType && validQuoteTypes.has(q.quoteType), `Invalid quoteType on ${q.id}`);
    assert.ok(
      q.attributionStatus && validAttributionStatuses.has(q.attributionStatus),
      `Invalid attributionStatus on ${q.id}`
    );
    assert.ok((q.explanationVi || '').trim().length > 0, `Missing explanationVi on ${q.id}`);
    assert.ok(Array.isArray(q.vocab) && q.vocab.length >= 2, `Insufficient vocab on ${q.id}`);

    for (const v of q.vocab) {
      assert.ok(v.word.trim().length > 0 && v.vi.trim().length > 0 && v.ipa.trim().length > 0);
      assert.ok(
        !bannedStopwords.has(v.word.trim().toLowerCase()),
        `Low-value stopword '${v.word}' found in vocab of ${q.id}`
      );
    }
  }

  for (const pv of STATIC_PROVERBS) {
    assert.ok(!seenIds.has(pv.id), `Duplicate proverb id: ${pv.id}`);
    seenIds.add(pv.id);

    const enKey = normalizeText(pv.en);
    assert.ok(!seenEn.has(enKey), `Proverb overlaps with quote: ${pv.en}`);
    seenEn.add(enKey);

    assert.ok(pv.category && QUOTE_CATEGORIES.includes(pv.category), `Invalid category on ${pv.id}`);
    assert.ok(pv.level && QUOTE_LEVELS.includes(pv.level), `Invalid level on ${pv.id}`);
  }

  // Spot-check attribution fixes from audit
  assert.equal(STATIC_QUOTES.find((q) => q.id === 'q-17')?.author, 'Muriel Strode');
  assert.match(STATIC_QUOTES.find((q) => q.id === 'q-32')?.author || '', /Ian Maclaren/);
  assert.equal(STATIC_QUOTES.find((q) => q.id === 'q-35')?.author, 'Richard Steele');
  assert.equal(STATIC_QUOTES.find((q) => q.id === 'q-5')?.attributionStatus, 'unverified');

  const stats = getQuoteLibraryStats(STATIC_QUOTES, STATIC_PROVERBS);
  assert.equal(stats.totalQuotes, 120);
  assert.equal(stats.totalProverbs, 30);
  assert.equal(stats.totalCombined, 150);
  for (const cat of QUOTE_CATEGORIES) {
    assert.ok(stats.byCategory[cat] >= 10, `Expected >=10 quotes in category ${cat}, got ${stats.byCategory[cat]}`);
  }
});

test('quote filters and hardened getDailyQuote ignore malformed items and support category/level/favorites filtering', () => {
  const mixed = [
    { id: 'bad-1', en: '   ', author: 'A', vi: 'B', vocab: [] },
    { id: 'bad-ai', en: 'AI Quote', author: 'AI', vi: 'AI', vocab: [], isAi: true },
    ...STATIC_QUOTES.slice(0, 5),
  ];
  const daily = getDailyQuote(mixed, new Date(2026, 11, 2));
  assert.ok(daily);
  assert.ok(daily?.id.startsWith('q-'));

  const loveQuotes = filterQuotes(STATIC_QUOTES, { category: 'Love & Relationships' });
  assert.ok(loveQuotes.length >= 10);
  assert.ok(loveQuotes.every((q) => q.category === 'Love & Relationships'));

  const murielHits = filterQuotes(STATIC_QUOTES, { query: 'Muriel Strode' });
  assert.equal(murielHits.length, 1);
  assert.equal(murielHits[0]?.id, 'q-17');

  const favFiltered = filterQuotes(STATIC_QUOTES, {
    favoritesOnly: true,
    favoriteIds: new Set(['q-61', 'q-116']),
  });
  assert.deepEqual(
    favFiltered.map((q) => q.id),
    ['q-61', 'q-116']
  );

  const timeProverbs = filterProverbs(STATIC_PROVERBS, { category: 'Time & Patience' });
  assert.ok(timeProverbs.length >= 4);
  assert.ok(timeProverbs.every((p) => p.category === 'Time & Patience'));
});
