import assert from 'node:assert/strict';
import test from 'node:test';
import {
  WORD_BY_WORD_NOTICE,
  areVietnameseMeaningsEquivalent,
  detectInputType,
  enhanceVietnameseLookupWithEnglishDefinitions,
  fetchFreeDictionaryEntry,
  findExpressionsInText,
  lookupSmartTerm,
  translateEnglishTextsWithCache,
  translateWordByWordFallback,
  type DefinitionTranslationCacheAdapter,
  type SmartLookupCacheAdapter,
  type TranslateTextsFn,
} from './smartDictionary';
import type { EnLookupResponse, ViLookupResponse } from '../types';

test('detectInputType classifies single words, phrasal verbs, idioms, phrases, sentences, and paragraphs accurately', () => {
  // Single word
  const wordRes = detectInputType('apple');
  assert.equal(wordRes.inputType, 'word');
  assert.equal(wordRes.normalizedTerm, 'apple');
  assert.equal(wordRes.matchedExpression, null);

  // Phrasal verbs
  const pv1 = detectInputType('look after');
  assert.equal(pv1.inputType, 'phrasalVerb');
  assert.equal(pv1.matchedExpression?.term, 'look after');

  const pv2 = detectInputType('Give Up');
  assert.equal(pv2.inputType, 'phrasalVerb');
  assert.equal(pv2.matchedExpression?.term, 'give up');

  // Idioms (including multi-word idioms that must NOT be misclassified as sentences)
  const idiom1 = detectInputType('break the ice');
  assert.equal(idiom1.inputType, 'idiom');
  assert.equal(idiom1.matchedExpression?.term, 'break the ice');

  const idiom2 = detectInputType('once in a blue moon');
  assert.equal(idiom2.inputType, 'idiom');
  assert.equal(idiom2.matchedExpression?.term, 'once in a blue moon');

  // Curated collocations classify as 'collocation', while unlisted ordinary phrases remain 'phrase'
  const col1 = detectInputType('take responsibility');
  assert.equal(col1.inputType, 'collocation');
  assert.equal(col1.matchedExpression?.term, 'take responsibility');

  const col2 = detectInputType('make a decision');
  assert.equal(col2.inputType, 'collocation');
  assert.equal(col2.matchedExpression?.term, 'make a decision');

  const phrase1 = detectInputType('blue wooden table');
  assert.equal(phrase1.inputType, 'phrase');
  assert.equal(phrase1.matchedExpression, null);

  // Sentences containing phrasal verbs (with trailing period)
  const sent1 = detectInputType('I look after my younger brother.');
  assert.equal(sent1.inputType, 'sentence');
  assert.equal(sent1.detectedExpressions.some((e) => e.term === 'look after'), true);

  const sent2 = detectInputType('She gave up smoking last year.');
  assert.equal(sent2.inputType, 'sentence');
  const gaveUpMatch = sent2.detectedExpressions.find((e) => e.term === 'give up');
  assert.ok(gaveUpMatch);
  assert.equal(gaveUpMatch?.matchedText, 'gave up');

  // Sentence WITHOUT trailing period
  const sentNoPeriod1 = detectInputType('My name is Minh and I study English every day');
  assert.equal(sentNoPeriod1.inputType, 'sentence');

  const sentNoPeriod2 = detectInputType('I look after my younger brother');
  assert.equal(sentNoPeriod2.inputType, 'sentence');

  const sentQuestionNoMark = detectInputType('Can you help me carry this box');
  assert.equal(sentQuestionNoMark.inputType, 'sentence');

  // Paragraphs (multi-sentence and multi-line)
  const paraMultiSentence = detectInputType(
    'I wake up early every morning. Then I study English for thirty minutes.'
  );
  assert.equal(paraMultiSentence.inputType, 'paragraph');

  const paraMultiLine = detectInputType('Line one about morning habits\nLine two about reading');
  assert.equal(paraMultiLine.inputType, 'paragraph');
});

test('findExpressionsInText detects inflected and separable phrasal verbs and idioms inside text', () => {
  const matches1 = findExpressionsInText(
    'After he broke the ice, she decided to give it up and carry on.'
  );
  const terms1 = matches1.map((m) => m.term);
  assert.ok(terms1.includes('break the ice'));
  assert.ok(terms1.includes('give up'));
  assert.ok(terms1.includes('carry on'));

  const matches2 = findExpressionsInText('Yesterday we ran out of coffee and called off the meeting.');
  const terms2 = matches2.map((m) => m.term);
  assert.ok(terms2.includes('run out of'));
  assert.ok(terms2.includes('call off'));

  const noMatches = findExpressionsInText('I like apples and bananas.');
  assert.equal(noMatches.length, 0);
});

test('fetchFreeDictionaryEntry parses 200 OK and handles 404, network errors, and malformed responses safely', async () => {
  // 200 OK
  const okFetch = (async () =>
    new Response(
      JSON.stringify([
        {
          word: 'apple',
          phonetics: [
            { text: '/ˈæp.əl/', audio: '//ssl.gstatic.com/dictionary/static/sounds/20200429/apple--_gb_1.mp3' },
            { text: '/ˈæp.əl/', audio: 'https://api.dictionaryapi.dev/media/pronunciations/en/apple-us.mp3' },
          ],
          meanings: [
            {
              partOfSpeech: 'noun',
              synonyms: ['pome'],
              definitions: [
                {
                  definition: 'A round fruit with firm white flesh and a green, red, or yellow skin.',
                  example: 'She ate a crisp apple after lunch.',
                  synonyms: ['malus'],
                },
              ],
            },
          ],
        },
      ]),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )) as unknown as typeof fetch;

  const okRes = await fetchFreeDictionaryEntry('apple', { fetchFn: okFetch });
  assert.equal(okRes.ok, true);
  if (okRes.ok) {
    assert.equal(okRes.data.word, 'apple');
    assert.equal(okRes.data.entries[0]?.partOfSpeech, 'noun');
    assert.equal(okRes.data.entries[0]?.pronunciations.us.ipa, '/ˈæp.əl/');
    assert.ok(okRes.data.entries[0]?.pronunciations.us.audio?.startsWith('https://'));
    assert.equal(
      okRes.data.entries[0]?.senses[0]?.examples[0]?.en,
      'She ate a crisp apple after lunch.'
    );
    assert.deepEqual(okRes.data.entries[0]?.senses[0]?.synonyms, ['malus', 'pome']);
  }

  // 404 Not Found
  const notFoundFetch = (async () =>
    new Response(JSON.stringify({ title: 'No Definitions Found' }), { status: 404 })) as unknown as typeof fetch;
  const nfRes = await fetchFreeDictionaryEntry('nonexistentxyz', { fetchFn: notFoundFetch });
  assert.equal(nfRes.ok, false);
  if (!nfRes.ok) assert.equal(nfRes.reason, 'not_found');

  // Network error
  const networkErrFetch = (async () => {
    throw new Error('ECONNREFUSED');
  }) as unknown as typeof fetch;
  const netRes = await fetchFreeDictionaryEntry('apple', { fetchFn: networkErrFetch });
  assert.equal(netRes.ok, false);
  if (!netRes.ok) assert.equal(netRes.reason, 'unavailable');

  // Malformed JSON / missing fields
  const malformedJsonFetch = (async () =>
    new Response('{not-valid-json', { status: 200 })) as unknown as typeof fetch;
  const malRes1 = await fetchFreeDictionaryEntry('apple', { fetchFn: malformedJsonFetch });
  assert.equal(malRes1.ok, false);

  const missingMeaningsFetch = (async () =>
    new Response(JSON.stringify([{ word: 'apple', meanings: [] }]), { status: 200 })) as unknown as typeof fetch;
  const malRes2 = await fetchFreeDictionaryEntry('apple', { fetchFn: missingMeaningsFetch });
  assert.equal(malRes2.ok, false);
  if (!malRes2.ok) assert.equal(malRes2.reason, 'not_found');
});

test('lookupSmartTerm resolves local idioms/phrasal verbs offline, caches results, and falls back safely', async () => {
  const memoryStore = new Map<string, { data: EnLookupResponse | ViLookupResponse }>();
  const cache: SmartLookupCacheAdapter = {
    async get(key) {
      return memoryStore.get(key);
    },
    async put(rec) {
      memoryStore.set(rec.key, { data: rec.data });
    },
  };

  // Phrasal verb works completely offline in both EN and VI modes
  const offlinePvVi = await lookupSmartTerm('look after', 'vi', {
    cache,
    isOnlineFn: () => false,
  });
  assert.equal(offlinePvVi.ok, true);
  assert.equal(offlinePvVi.inputType, 'phrasalVerb');
  assert.equal(offlinePvVi.fromLocalDataset, true);
  assert.ok(offlinePvVi.viData?.senses[0]?.meaningVi.includes('chăm sóc'));

  // Idiom works completely offline
  const offlineIdiomEn = await lookupSmartTerm('break the ice', 'en', {
    cache,
    isOnlineFn: () => false,
  });
  assert.equal(offlineIdiomEn.ok, true);
  assert.equal(offlineIdiomEn.inputType, 'idiom');
  assert.equal(offlineIdiomEn.fromLocalDataset, true);
  assert.ok(offlineIdiomEn.enData?.entries[0]?.senses[0]?.definition.length);

  // Regular word online -> hits mocked lookupEnFn and caches, then works offline from cache!
  let enCalls = 0;
  const sampleEn: EnLookupResponse = {
    word: 'apple',
    entries: [
      {
        partOfSpeech: 'noun',
        pronunciations: { uk: { ipa: '/ˈæp.əl/', audio: null }, us: { ipa: '/ˈæp.əl/', audio: null } },
        senses: [{ definition: 'A round sweet fruit.', examples: [], synonyms: [], labels: [] }],
      },
    ],
    sources: [{ name: 'Mock', url: 'https://example.com', license: 'CC' }],
  };

  const onlineWord = await lookupSmartTerm('apple', 'en', {
    cache,
    isOnlineFn: () => true,
    lookupEnFn: async () => {
      enCalls += 1;
      return { ok: true, data: sampleEn };
    },
  });
  assert.equal(onlineWord.ok, true);
  assert.equal(onlineWord.fromCache, false);
  assert.equal(enCalls, 1);

  const cachedOfflineWord = await lookupSmartTerm('apple', 'en', {
    cache,
    isOnlineFn: () => false,
  });
  assert.equal(cachedOfflineWord.ok, true);
  assert.equal(cachedOfflineWord.fromCache, true);
  assert.equal(cachedOfflineWord.enData?.entries[0]?.senses[0]?.definition, 'A round sweet fruit.');

  // Uncached word offline returns reason: 'offline'
  const uncachedOffline = await lookupSmartTerm('serendipity', 'vi', {
    cache,
    isOnlineFn: () => false,
    localSuggestions: ['serenity'],
  });
  assert.equal(uncachedOffline.ok, false);
  assert.equal(uncachedOffline.reason, 'offline');
  assert.deepEqual(uncachedOffline.suggestions, ['serenity']);
});

test('translateWordByWordFallback preserves punctuation/word order, matches phrasal verbs, and includes explicit notice', async () => {
  const res1 = await translateWordByWordFallback('I look after my younger brother.', 'en-vi');
  assert.equal(res1.isWordByWord, true);
  assert.equal(res1.notice, WORD_BY_WORD_NOTICE);
  assert.equal(res1.paragraphs.length, 1);
  assert.ok(res1.paragraphs[0].target.endsWith('.'));
  assert.ok(res1.paragraphs[0].target.includes('chăm sóc'));
  assert.ok(res1.paragraphs[0].target.includes('anh/em trai'));

  const exprToken = res1.tokensByParagraph[0].find((t) => t.kind === 'expression');
  assert.ok(exprToken);
  assert.equal(exprToken?.source.toLowerCase(), 'look after');

  const res2 = await translateWordByWordFallback('She gave up smoking last year!', 'en-vi');
  assert.ok(res2.paragraphs[0].target.endsWith('!'));
  assert.ok(res2.paragraphs[0].target.includes('từ bỏ'));
  assert.ok(res2.paragraphs[0].target.includes('việc hút thuốc'));
});

function createMemoryCaches() {
  const lookups = new Map<string, { data: EnLookupResponse | ViLookupResponse }>();
  const defs = new Map<string, { translatedText: string }>();

  const cache: SmartLookupCacheAdapter = {
    async get(key) {
      return lookups.get(key);
    },
    async put(rec) {
      lookups.set(rec.key, { data: rec.data });
    },
  };

  const definitionCache: DefinitionTranslationCacheAdapter = {
    async get(key) {
      return defs.get(key);
    },
    async put(rec) {
      defs.set(rec.key, { translatedText: rec.translatedText });
    },
  };

  return { cache, definitionCache };
}

function createMockTranslator(dict: Record<string, string>) {
  let calls = 0;
  const translateTextsFn: TranslateTextsFn = async (text) => {
    calls += 1;
    const lines = text.split('\n').map((line) => {
      const target = dict[line] || `VI(${line})`;
      return { source: line, target };
    });
    return { ok: true, data: { paragraphs: lines } };
  };
  return {
    translateTextsFn,
    getCalls: () => calls,
  };
}

test('areVietnameseMeaningsEquivalent detects duplicates and minor classifier/punctuation differences', () => {
  assert.equal(areVietnameseMeaningsEquivalent('Quả táo', 'một quả táo.'), true);
  assert.equal(areVietnameseMeaningsEquivalent('Từ bỏ', 'từ bỏ!'), true);
  assert.equal(
    areVietnameseMeaningsEquivalent(
      'Quả táo',
      'Một loại quả tròn có vỏ màu đỏ, xanh hoặc vàng và thịt trắng giòn'
    ),
    false
  );
});

test('enhanceVietnameseLookupWithEnglishDefinitions preserves short VI meaning, suppresses duplicates, separates POS, and translates examples separately', async () => {
  const { definitionCache } = createMemoryCaches();
  const translator = createMockTranslator({
    'A round fruit with crisp flesh and red or green skin.':
      'Một loại quả tròn có thịt giòn và vỏ màu đỏ hoặc xanh.',
    'She bit into a fresh apple.': 'Cô ấy cắn một miếng táo tươi.',
    'An apple.': 'Quả táo.',
    'To move swiftly on foot.': 'Di chuyển nhanh bằng đôi chân.',
    'He ran to catch the bus.': 'Anh ấy chạy để bắt xe buýt.',
    'An act of running.': 'Một lượt chạy bộ.',
  });

  // 1. Short VI meaning + distinct EN definition -> keeps meaningVi + adds definitionVi + definitionEn
  const appleVi: ViLookupResponse = {
    word: 'apple',
    senses: [{ partOfSpeech: 'Danh từ', meaningVi: 'Quả táo', examples: [] }],
    sources: [{ name: 'MockVI', url: 'https://example.com', license: 'CC' }],
  };
  const appleEn: EnLookupResponse = {
    word: 'apple',
    entries: [
      {
        partOfSpeech: 'noun',
        pronunciations: { uk: { ipa: null, audio: null }, us: { ipa: null, audio: null } },
        senses: [
          {
            definition: 'A round fruit with crisp flesh and red or green skin.',
            examples: [{ en: 'She bit into a fresh apple.', vi: null }],
            synonyms: [],
            labels: [],
          },
          {
            definition: 'An apple.',
            examples: [],
            synonyms: [],
            labels: [],
          },
        ],
      },
    ],
    sources: [{ name: 'Free Dictionary API', url: 'https://dictionaryapi.dev', license: 'CC' }],
  };

  const enhancedApple = await enhanceVietnameseLookupWithEnglishDefinitions({
    word: 'apple',
    viData: appleVi,
    enData: appleEn,
    definitionCache,
    translateTextsFn: translator.translateTextsFn,
    isOnline: true,
  });

  assert.ok(enhancedApple);
  assert.equal(enhancedApple.senses[0].meaningVi, 'Quả táo');
  assert.equal(
    enhancedApple.senses[0].definitionVi,
    'Một loại quả tròn có thịt giòn và vỏ màu đỏ hoặc xanh.'
  );
  assert.equal(
    enhancedApple.senses[0].definitionEn,
    'A round fruit with crisp flesh and red or green skin.'
  );
  assert.equal(enhancedApple.senses[0].examples[0]?.en, 'She bit into a fresh apple.');
  assert.equal(enhancedApple.senses[0].examples[0]?.vi, 'Cô ấy cắn một miếng táo tươi.');

  // Equivalent translation should NOT produce duplicate definitionVi if matched against same VI meaning
  const dupTestVi: ViLookupResponse = {
    word: 'apple',
    senses: [{ partOfSpeech: 'Danh từ', meaningVi: 'Quả táo', examples: [] }],
    sources: [],
  };
  const dupTestEn: EnLookupResponse = {
    word: 'apple',
    entries: [
      {
        partOfSpeech: 'noun',
        pronunciations: { uk: { ipa: null, audio: null }, us: { ipa: null, audio: null } },
        senses: [{ definition: 'An apple.', examples: [], synonyms: [], labels: [] }],
      },
    ],
    sources: [],
  };
  const deduped = await enhanceVietnameseLookupWithEnglishDefinitions({
    word: 'apple',
    viData: dupTestVi,
    enData: dupTestEn,
    definitionCache,
    translateTextsFn: translator.translateTextsFn,
    isOnline: true,
  });
  assert.equal(deduped?.senses[0]?.meaningVi, 'Quả táo');
  assert.equal(deduped?.senses[0]?.definitionVi, undefined);

  // 2. Multi-POS & Tra Câu sentence-only sense must NOT become meaningVi when real definitions exist
  const runVi: ViLookupResponse = {
    word: 'run',
    senses: [
      {
        partOfSpeech: '',
        meaningVi: 'Anh ấy chạy rất nhanh mỗi sáng.',
        examples: [{ en: 'He runs very fast every morning.', vi: 'Anh ấy chạy rất nhanh mỗi sáng.' }],
      },
    ],
    sources: [{ name: 'Tra Câu', url: 'https://tracau.vn', license: 'Public' }],
  };
  const runEn: EnLookupResponse = {
    word: 'run',
    entries: [
      {
        partOfSpeech: 'verb',
        pronunciations: { uk: { ipa: null, audio: null }, us: { ipa: null, audio: null } },
        senses: [
          {
            definition: 'To move swiftly on foot.',
            examples: [{ en: 'He ran to catch the bus.', vi: null }],
            synonyms: [],
            labels: [],
          },
        ],
      },
      {
        partOfSpeech: 'noun',
        pronunciations: { uk: { ipa: null, audio: null }, us: { ipa: null, audio: null } },
        senses: [{ definition: 'An act of running.', examples: [], synonyms: [], labels: [] }],
      },
    ],
    sources: [{ name: 'Free Dictionary API', url: 'https://dictionaryapi.dev', license: 'CC' }],
  };

  const enhancedRun = await enhanceVietnameseLookupWithEnglishDefinitions({
    word: 'run',
    viData: runVi,
    enData: runEn,
    definitionCache,
    translateTextsFn: translator.translateTextsFn,
    isOnline: true,
  });
  assert.ok(enhancedRun);
  assert.equal(enhancedRun.senses.length, 2);
  assert.equal(enhancedRun.senses[0].partOfSpeech, 'Động từ');
  assert.equal(enhancedRun.senses[0].meaningVi, 'Di chuyển nhanh bằng đôi chân.');
  assert.equal(enhancedRun.senses[0].examples.length, 2);
  assert.equal(enhancedRun.senses[0].examples[1]?.en, 'He runs very fast every morning.');
  assert.equal(enhancedRun.senses[1].partOfSpeech, 'Danh từ');
  assert.equal(enhancedRun.senses[1].meaningVi, 'Một lượt chạy bộ.');
});

test('lookupSmartTerm handles EN-only entries, phrasal verbs without VI entry, definition caching, and offline->online auto-hydration', async () => {
  const { cache, definitionCache } = createMemoryCaches();
  const translator = createMockTranslator({
    'The occurrence of finding pleasant things by chance.':
      'Sự tình cờ tìm thấy những điều tốt đẹp.',
    'Meeting her was pure serendipity.': 'Gặp được cô ấy hoàn toàn là sự tình cờ may mắn.',
    'To place something in its proper storage location.':
      'Đặt thứ gì đó gọn gàng vào đúng chỗ cất giữ.',
  });

  // 1. Word with NO VI entry, EN definitions only (online)
  const serendipityEn: EnLookupResponse = {
    word: 'serendipity',
    entries: [
      {
        partOfSpeech: 'noun',
        pronunciations: { uk: { ipa: '/ˌser.ənˈdɪp.ə.ti/', audio: null }, us: { ipa: null, audio: null } },
        senses: [
          {
            definition: 'The occurrence of finding pleasant things by chance.',
            examples: [{ en: 'Meeting her was pure serendipity.', vi: null }],
            synonyms: [],
            labels: [],
          },
        ],
      },
    ],
    sources: [{ name: 'Free Dictionary API', url: 'https://dictionaryapi.dev', license: 'CC' }],
  };

  const firstLookup = await lookupSmartTerm('serendipity', 'vi', {
    cache,
    definitionCache,
    translateTextsFn: translator.translateTextsFn,
    lookupViFn: async () => ({ ok: false, reason: 'not_found' }),
    lookupEnFn: async () => ({ ok: true, data: serendipityEn }),
    isOnlineFn: () => true,
  });

  assert.equal(firstLookup.ok, true);
  assert.equal(firstLookup.viData?.senses[0]?.partOfSpeech, 'Danh từ');
  assert.equal(
    firstLookup.viData?.senses[0]?.meaningVi,
    'Sự tình cờ tìm thấy những điều tốt đẹp.'
  );
  assert.equal(
    firstLookup.viData?.senses[0]?.examples[0]?.vi,
    'Gặp được cô ấy hoàn toàn là sự tình cờ may mắn.'
  );
  assert.equal(translator.getCalls(), 1);

  // 2. Definition cache hit: calling translateEnglishTextsWithCache for the same definition costs 0 network calls
  const cachedMap = await translateEnglishTextsWithCache(
    ['The occurrence of finding pleasant things by chance.'],
    { cache: definitionCache, translateTextsFn: translator.translateTextsFn, isOnline: true }
  );
  assert.equal(translator.getCalls(), 1);
  assert.equal(
    cachedMap.get('vi:the occurrence of finding pleasant things by chance.'),
    'Sự tình cờ tìm thấy những điều tốt đẹp.'
  );

  // 3. Phrasal verb not in local dataset, resolved from EN Dictionary API in Anh-Việt mode
  const callsBeforePv = translator.getCalls();
  const pvLookup = await lookupSmartTerm('stow away', 'vi', {
    cache,
    definitionCache,
    translateTextsFn: translator.translateTextsFn,
    lookupViFn: async () => ({ ok: false, reason: 'not_found' }),
    lookupEnFn: async () => ({
      ok: true,
      data: {
        word: 'stow away',
        entries: [
          {
            partOfSpeech: 'phrasal verb',
            pronunciations: { uk: { ipa: null, audio: null }, us: { ipa: null, audio: null } },
            senses: [
              {
                definition: 'To place something in its proper storage location.',
                examples: [],
                synonyms: [],
                labels: [],
              },
            ],
          },
        ],
        sources: [],
      },
    }),
    isOnlineFn: () => true,
  });
  assert.equal(pvLookup.ok, true);
  assert.equal(pvLookup.viData?.senses[0]?.partOfSpeech, 'Cụm động từ');
  assert.equal(
    pvLookup.viData?.senses[0]?.meaningVi,
    'Đặt thứ gì đó gọn gàng vào đúng chỗ cất giữ.'
  );
  assert.equal(translator.getCalls(), callsBeforePv + 1);

  // 4. Offline with cached EN entry & uncached definition -> shows English definition (isPendingTranslation: true), then hydrates once online
  const offlineEnOnly: EnLookupResponse = {
    word: 'ephemeral',
    entries: [
      {
        partOfSpeech: 'adjective',
        pronunciations: { uk: { ipa: null, audio: null }, us: { ipa: null, audio: null } },
        senses: [
          {
            definition: 'Lasting for a very short time.',
            examples: [],
            synonyms: [],
            labels: [],
          },
        ],
      },
    ],
    sources: [],
  };
  await cache.put({
    key: 'en:ephemeral',
    word: 'ephemeral',
    lang: 'en',
    data: offlineEnOnly,
    cachedAt: Date.now(),
  });

  const offlineFallback = await lookupSmartTerm('ephemeral', 'vi', {
    cache,
    definitionCache,
    translateTextsFn: translator.translateTextsFn,
    isOnlineFn: () => false,
  });
  assert.equal(offlineFallback.ok, true);
  assert.equal(offlineFallback.viData?.senses[0]?.meaningVi, '');
  assert.equal(
    offlineFallback.viData?.senses[0]?.definitionEn,
    'Lasting for a very short time.'
  );
  assert.equal(offlineFallback.viData?.senses[0]?.isPendingTranslation, true);

  // Persist pending result and verify online auto-hydration translates it
  await cache.put({
    key: 'vi:ephemeral',
    word: 'ephemeral',
    lang: 'vi',
    data: offlineFallback.viData!,
    cachedAt: Date.now(),
  });

  const hydratedTranslator = createMockTranslator({
    'Lasting for a very short time.': 'Tồn tại trong một khoảng thời gian rất ngắn.',
  });
  const hydratedOnline = await lookupSmartTerm('ephemeral', 'vi', {
    cache,
    definitionCache,
    translateTextsFn: hydratedTranslator.translateTextsFn,
    isOnlineFn: () => true,
  });
  assert.equal(hydratedOnline.ok, true);
  assert.equal(
    hydratedOnline.viData?.senses[0]?.meaningVi,
    'Tồn tại trong một khoảng thời gian rất ngắn.'
  );
  assert.equal(hydratedOnline.viData?.senses[0]?.isPendingTranslation, false);
});

