import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALL_IDIOMS,
  COLLOCATION_PHRASES,
  EN_IDIOMS,
  EXPRESSION_PHRASES,
  PHRASAL_VERB_PHRASES,
  PHRASES_LIBRARY,
  PHRASE_LEVELS,
  STATIC_PROVERBS,
  getKnowledgeLibraryOverview,
  getPhrasesLibraryStats,
} from '../data';
import {
  computePhraseLearningProgress,
  filterPhrases,
  findPhraseEntryByTerm,
  normalizePhraseKey,
} from './phrasesUtils';
import {
  detectInputType,
  findExpressionsInText,
  findLocalExpressionSpanAtOffset,
  lookupLocalExpressionByTerm,
  lookupSmartTerm,
} from './smartDictionary';
import { getSuggestions } from './wordIndex';

test('Phrases library has exactly 300 unique offline entries (100 PV, 100 Collocations, 100 Expressions) with zero overlap with Idioms/Proverbs', () => {
  assert.equal(PHRASAL_VERB_PHRASES.length, 100);
  assert.equal(COLLOCATION_PHRASES.length, 100);
  assert.equal(EXPRESSION_PHRASES.length, 100);
  assert.equal(PHRASES_LIBRARY.length, 300);

  const stats = getPhrasesLibraryStats();
  assert.equal(stats.totalPhrases, 300);
  assert.equal(stats.byType['phrasal verb'], 100);
  assert.equal(stats.byType.collocation, 100);
  assert.equal(stats.byType.expression, 100);
  assert.ok(stats.topics.length >= 6);

  const overview = getKnowledgeLibraryOverview();
  const phrasesMod = overview.modules.find((m) => m.id === 'phrases');
  assert.ok(phrasesMod);
  assert.equal(phrasesMod?.totalItems, 300);
  assert.equal(phrasesMod?.readyItems, 300);
  assert.equal(phrasesMod?.status, 'complete');

  const ids = new Set<string>();
  const phraseKeys = new Set<string>();
  const examples = new Set<string>();
  const validLevels = new Set(PHRASE_LEVELS);

  for (const entry of PHRASES_LIBRARY) {
    assert.ok(entry.id.trim().length > 0);
    assert.equal(ids.has(entry.id), false, `Duplicate ID: ${entry.id}`);
    ids.add(entry.id);

    const key = normalizePhraseKey(entry.phrase);
    assert.ok(key.length > 0);
    assert.equal(phraseKeys.has(key), false, `Duplicate phrase: ${key}`);
    phraseKeys.add(key);

    assert.ok(validLevels.has(entry.level), `Invalid level ${entry.level} on ${entry.id}`);
    assert.ok(entry.meaningVi.trim().length > 0, `Empty meaningVi on ${entry.id}`);
    assert.ok(entry.definitionEn.trim().length > 0, `Empty definitionEn on ${entry.id}`);
    assert.ok(entry.exampleEn.trim().length > 0, `Empty exampleEn on ${entry.id}`);
    assert.ok(entry.exampleVi.trim().length > 0, `Empty exampleVi on ${entry.id}`);
    assert.ok(entry.topic.trim().length > 0, `Empty topic on ${entry.id}`);
    assert.ok(entry.source.trim().length > 0, `Empty source on ${entry.id}`);

    const exKey = entry.exampleEn.trim().toLowerCase();
    assert.equal(examples.has(exKey), false, `Duplicate exampleEn on ${entry.id}`);
    examples.add(exKey);
  }

  // Ensure existing Idioms (50 EN + 50 VI) and Proverbs (30) remain untouched and non-overlapping
  assert.equal(EN_IDIOMS.length, 50);
  assert.equal(ALL_IDIOMS.length, 100);
  assert.equal(STATIC_PROVERBS.length, 30);

  for (const idiom of EN_IDIOMS) {
    assert.equal(
      phraseKeys.has(normalizePhraseKey(idiom.text)),
      false,
      `Overlap with EN idiom: ${idiom.text}`
    );
  }
  for (const proverb of STATIC_PROVERBS) {
    assert.equal(
      phraseKeys.has(normalizePhraseKey(proverb.en)),
      false,
      `Overlap with Proverb: ${proverb.en}`
    );
  }
});

test('filterPhrases and computePhraseLearningProgress filter by search query, type, level, topic, saved, and learned status', () => {
  const pvB1 = filterPhrases(PHRASES_LIBRARY, { type: 'phrasal verb', level: 'B1' });
  assert.ok(pvB1.length > 0);
  assert.ok(pvB1.every((e) => e.type === 'phrasal verb' && e.level === 'B1'));

  const searchHit = filterPhrases(PHRASES_LIBRARY, { query: 'deadline' });
  assert.ok(searchHit.some((e) => e.phrase === 'meet a deadline'));

  const viSearchHit = filterPhrases(PHRASES_LIBRARY, { query: 'chịu trách nhiệm' });
  assert.ok(viSearchHit.some((e) => e.phrase === 'take responsibility'));

  const learnedIds = new Set(['phr-pv-001', 'phr-col-001']);
  const savedKeys = new Set(['make a decision']);

  const onlySaved = filterPhrases(PHRASES_LIBRARY, {
    status: 'saved',
    savedPhraseKeys: savedKeys,
    learnedIds,
  });
  assert.equal(onlySaved.length, 1);
  assert.equal(onlySaved[0]?.phrase, 'make a decision');

  const onlyLearned = filterPhrases(PHRASES_LIBRARY, {
    status: 'learned',
    savedPhraseKeys: savedKeys,
    learnedIds,
  });
  assert.equal(onlyLearned.length, 2);

  const summary = computePhraseLearningProgress(PHRASES_LIBRARY, learnedIds, savedKeys);
  assert.equal(summary.total, 300);
  assert.equal(summary.learned, 2);
  assert.equal(summary.saved, 1);
  assert.equal(summary.byType['phrasal verb'].learned, 1);
  assert.equal(summary.byType.collocation.learned, 1);
  assert.equal(summary.byType.expression.learned, 0);

  assert.equal(findPhraseEntryByTerm('  Reach An Agreement ')?.id, 'phr-col-004');
});

test('Smart Input Detection, offline lookupSmartTerm, and autocomplete support phrasal verbs, collocations, and expressions', async () => {
  const colDetect = detectInputType('reach an agreement');
  assert.equal(colDetect.inputType, 'collocation');
  assert.equal(colDetect.matchedExpression?.term, 'reach an agreement');

  const inflectedCol = detectInputType('made a decision');
  assert.equal(inflectedCol.inputType, 'collocation');
  assert.equal(inflectedCol.matchedExpression?.term, 'make a decision');

  const exprDetect = detectInputType('on the other hand');
  assert.equal(exprDetect.inputType, 'expression');
  assert.equal(exprDetect.matchedExpression?.term, 'on the other hand');

  const sentenceWithCol = detectInputType('We need to meet a deadline before Friday.');
  assert.equal(sentenceWithCol.inputType, 'sentence');
  assert.ok(sentenceWithCol.detectedExpressions.some((e) => e.term === 'meet a deadline'));

  const inText = findExpressionsInText(
    'Although we were deeply concerned, we managed to figure out a solution and reach an agreement.'
  );
  const terms = inText.map((m) => m.term);
  assert.ok(terms.includes('deeply concerned'));
  assert.ok(terms.includes('figure out'));
  assert.ok(terms.includes('reach an agreement'));

  // Offline Dictionary lookup for collocation & expression
  const offlineCol = await lookupSmartTerm('make a decision', 'vi', {
    isOnlineFn: () => false,
  });
  assert.equal(offlineCol.ok, true);
  assert.equal(offlineCol.inputType, 'collocation');
  assert.equal(offlineCol.fromLocalDataset, true);
  assert.ok(offlineCol.viData?.senses[0]?.meaningVi.includes('quyết định'));
  assert.ok(offlineCol.enData?.entries[0]?.senses[0]?.definition.length);

  const offlineExpr = await lookupSmartTerm('by the way', 'vi', {
    isOnlineFn: () => false,
  });
  assert.equal(offlineExpr.ok, true);
  assert.equal(offlineExpr.inputType, 'expression');
  assert.equal(offlineExpr.fromLocalDataset, true);
  assert.ok(offlineExpr.viData?.senses[0]?.meaningVi.includes('nhân tiện'));

  // Autocomplete suggestions include multi-word phrases & phrasal verbs offline
  const sug1 = getSuggestions('make a d', 5, { includePhrases: true });
  assert.ok(sug1.includes('make a decision'));

  const sug2 = getSuggestions('carry o', 5, { includePhrases: true });
  assert.ok(sug2.includes('carry out'));
});

test('findLocalExpressionSpanAtOffset detects multi-word phrase spans when clicking a constituent word in sentences', () => {
  const sample = 'Before we make a decision, let us carry out one final check.';
  const decisionOffset = sample.indexOf('decision');
  const decisionSpan = findLocalExpressionSpanAtOffset(sample, decisionOffset);
  assert.ok(decisionSpan);
  assert.equal(decisionSpan?.match.term, 'make a decision');
  assert.equal(decisionSpan?.match.matchedText, 'make a decision');

  const outOffset = sample.indexOf('out');
  const carryOutSpan = findLocalExpressionSpanAtOffset(sample, outOffset);
  assert.ok(carryOutSpan);
  assert.equal(carryOutSpan?.match.term, 'carry out');

  const finalOffset = sample.indexOf('final');
  const nonPhraseSpan = findLocalExpressionSpanAtOffset(sample, finalOffset);
  assert.equal(nonPhraseSpan, null);

  assert.equal(lookupLocalExpressionByTerm('meet a deadline')?.kind, 'collocation');
});
