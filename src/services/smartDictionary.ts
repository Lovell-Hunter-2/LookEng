import { EN_IDIOMS, PHRASAL_VERBS, STATIC_QUOTES } from '../data/expressions';
import { PHRASES_LIBRARY } from '../data/phrases';
import { SHADOWING_SCRIPTS } from '../data/shadowing';
import { STATIC_STORIES } from '../data/stories';
import { IRREGULAR_VERBS } from '../data/vocab';
import {
  formatRegisterLabelVi,
  formatSeparabilityLabelVi,
  getEnglishCueCollocationPhrases,
  getEnglishCueIdioms,
  getEnglishCueLexicalEnrichment,
  getEnglishCuePhrasalVerbs,
  getEnglishCueTopicPhrases,
  getEnglishCueVerbFormArray,
  normalizeEnglishCueCefrLevel,
} from './englishcue/enrichment';
import type {
  DetectedExpressionMatch,
  DetectedExpressionSense,
  DictSource,
  DictTab,
  EnEntry,
  EnLookupResponse,
  EnSense,
  EnglishCueLexicalEnrichment,
  InputDetectionResult,
  PhraseEntry,
  SmartInputType,
  TranslationParagraph,
  ViExample,
  ViLookupResponse,
  ViSense,
} from '../types';

export interface SmartLookupCacheAdapter {
  get: (key: string) => Promise<{ data: EnLookupResponse | ViLookupResponse } | undefined>;
  put: (record: {
    key: string;
    word: string;
    lang: DictTab;
    data: EnLookupResponse | ViLookupResponse;
    cachedAt: number;
  }) => Promise<unknown>;
}

export interface DefinitionTranslationCacheAdapter {
  get: (key: string) => Promise<{ translatedText: string } | undefined>;
  put: (record: {
    key: string;
    sourceText: string;
    targetLang: 'vi';
    translatedText: string;
    cachedAt: number;
  }) => Promise<unknown>;
}

export type TranslateTextsFn = (
  text: string,
  direction: 'en-vi' | 'vi-en'
) => Promise<
  { ok: true; data: { paragraphs: TranslationParagraph[] } } | { ok: false; reason?: string }
>;

export interface SmartLookupResult {
  ok: boolean;
  inputType: SmartInputType;
  term: string;
  fromCache: boolean;
  fromLocalDataset: boolean;
  matchedExpression: DetectedExpressionMatch | null;
  enData: EnLookupResponse | null;
  viData: ViLookupResponse | null;
  lexicalEnrichment?: EnglishCueLexicalEnrichment | null;
  reason?: 'not_found' | 'offline' | 'unavailable';
  suggestions?: string[];
}

export interface WordByWordToken {
  source: string;
  target: string;
  kind: 'expression' | 'word' | 'punctuation' | 'unknown';
}

export interface WordByWordTranslationResult {
  paragraphs: TranslationParagraph[];
  tokensByParagraph: WordByWordToken[][];
  isWordByWord: true;
  notice: string;
}

export const WORD_BY_WORD_NOTICE =
  'Đây là bản dịch từng từ (word-by-word) dùng để tham khảo khi không thể dịch câu tự nhiên, không phải bản dịch ngữ cảnh tự nhiên.';

const FREE_DICT_SOURCE: DictSource = {
  name: 'Free Dictionary API',
  url: 'https://dictionaryapi.dev',
  license: 'CC BY-SA 3.0 / Wiktionary',
};

const LOCAL_DATASET_SOURCE: DictSource = {
  name: 'LookEng Offline Expressions',
  url: 'https://lookeng.local',
  license: 'LookEng Curated Dataset',
};

const ENGLISHCUE_DICT_SOURCE: DictSource = {
  name: 'EnglishCue Datasets',
  url: 'https://englishcue.app/datasets',
  license: 'CC BY 4.0',
};

const SENTENCE_STARTER_PRONOUNS = new Set([
  'i',
  'you',
  'we',
  'they',
  'he',
  'she',
  'it',
  'there',
  'here',
  'everyone',
  'everybody',
  'someone',
  'somebody',
  'anyone',
  'anybody',
  'nobody',
  'nothing',
  'everything',
]);

const SENTENCE_QUESTION_OR_AUX = new Set([
  'what',
  'where',
  'when',
  'why',
  'who',
  'whom',
  'whose',
  'which',
  'how',
  'do',
  'does',
  'did',
  'is',
  'are',
  'was',
  'were',
  'am',
  'can',
  'could',
  'will',
  'would',
  'shall',
  'should',
  'may',
  'might',
  'have',
  'has',
  'had',
  'please',
]);

const DETERMINER_STARTERS = new Set([
  'my',
  'your',
  'his',
  'her',
  'our',
  'their',
  'this',
  'that',
  'these',
  'those',
  'the',
  'a',
  'an',
  'some',
  'many',
  'most',
  'all',
  'each',
  'every',
  'no',
]);

const FINITE_OR_COPULA_VERBS = new Set([
  'am',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'have',
  'has',
  'had',
  'do',
  'does',
  'did',
  'can',
  'could',
  'will',
  'would',
  'shall',
  'should',
  'must',
  'may',
  'might',
  'need',
  'needs',
  'needed',
  'want',
  'wants',
  'wanted',
  'like',
  'likes',
  'liked',
  'love',
  'loves',
  'loved',
  'know',
  'knows',
  'knew',
  'think',
  'thinks',
  'thought',
  'feel',
  'feels',
  'felt',
  'seem',
  'seems',
  'seemed',
  'look',
  'looks',
  'looked',
  'give',
  'gives',
  'gave',
  'go',
  'goes',
  'went',
  'come',
  'comes',
  'came',
  'take',
  'takes',
  'took',
  'make',
  'makes',
  'made',
  'say',
  'says',
  'said',
  'tell',
  'tells',
  'told',
  'get',
  'gets',
  'got',
  'see',
  'sees',
  'saw',
  'learn',
  'learns',
  'learned',
  'study',
  'studies',
  'studied',
  'work',
  'works',
  'worked',
  'live',
  'lives',
  'lived',
  'speak',
  'speaks',
  'spoke',
  'read',
  'reads',
  'write',
  'writes',
  'wrote',
  'help',
  'helps',
  'helped',
  'stay',
  'stays',
  'stayed',
  'arrive',
  'arrives',
  'arrived',
  'start',
  'starts',
  'started',
  'finish',
  'finishes',
  'finished',
  'enjoy',
  'enjoys',
  'enjoyed',
  'try',
  'tries',
  'tried',
  'use',
  'uses',
  'used',
]);

const VIETNAMESE_DIACRITIC_RE = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;

const VIETNAMESE_SENTENCE_MARKERS = new Set([
  'tôi',
  'mình',
  'bạn',
  'chúng',
  'anh',
  'chị',
  'em',
  'họ',
  'nó',
  'đang',
  'đã',
  'sẽ',
  'không',
  'là',
  'thì',
  'mà',
  'vì',
  'nên',
  'nhưng',
  'của',
  'trong',
  'với',
  'cho',
  'hôm',
  'nay',
  'ngày',
]);

const VERB_INFLECTION_GROUPS: Record<string, string[]> = {
  achieve: ['achieve', 'achieves', 'achieved', 'achieving'],
  allocate: ['allocate', 'allocates', 'allocated', 'allocating'],
  apply: ['apply', 'applies', 'applied', 'applying'],
  bark: ['bark', 'barks', 'barked', 'barking'],
  bear: ['bear', 'bears', 'bore', 'borne', 'bearing'],
  beat: ['beat', 'beats', 'beaten', 'beating'],
  bite: ['bite', 'bites', 'bit', 'bitten', 'biting'],
  break: ['break', 'breaks', 'broke', 'broken', 'breaking'],
  bridge: ['bridge', 'bridges', 'bridged', 'bridging'],
  broaden: ['broaden', 'broadens', 'broadened', 'broadening'],
  burn: ['burn', 'burns', 'burned', 'burnt', 'burning'],
  call: ['call', 'calls', 'called', 'calling'],
  change: ['change', 'changes', 'changed', 'changing'],
  conduct: ['conduct', 'conducts', 'conducted', 'conducting'],
  cost: ['cost', 'costs', 'costing'],
  count: ['count', 'counts', 'counted', 'counting'],
  cross: ['cross', 'crosses', 'crossed', 'crossing'],
  cry: ['cry', 'cries', 'cried', 'crying'],
  cut: ['cut', 'cuts', 'cutting'],
  deepen: ['deepen', 'deepens', 'deepened', 'deepening'],
  do: ['do', 'does', 'did', 'done', 'doing'],
  draw: ['draw', 'draws', 'drew', 'drawn', 'drawing'],
  exert: ['exert', 'exerts', 'exerted', 'exerting'],
  express: ['express', 'expresses', 'expressed', 'expressing'],
  face: ['face', 'faces', 'faced', 'facing'],
  feel: ['feel', 'feels', 'felt', 'feeling'],
  find: ['find', 'finds', 'found', 'finding'],
  fly: ['fly', 'flies', 'flew', 'flown', 'flying'],
  foster: ['foster', 'fosters', 'fostered', 'fostering'],
  gain: ['gain', 'gains', 'gained', 'gaining'],
  get: ['get', 'gets', 'got', 'gotten', 'getting'],
  give: ['give', 'gives', 'gave', 'given', 'giving'],
  go: ['go', 'goes', 'went', 'gone', 'going'],
  hang: ['hang', 'hangs', 'hung', 'hanging'],
  have: ['have', 'has', 'had', 'having'],
  hit: ['hit', 'hits', 'hitting'],
  hold: ['hold', 'holds', 'held', 'holding'],
  keep: ['keep', 'keeps', 'kept', 'keeping'],
  kill: ['kill', 'kills', 'killed', 'killing'],
  launch: ['launch', 'launches', 'launched', 'launching'],
  let: ['let', 'lets', 'letting'],
  lose: ['lose', 'loses', 'lost', 'losing'],
  make: ['make', 'makes', 'made', 'making'],
  meet: ['meet', 'meets', 'met', 'meeting'],
  miss: ['miss', 'misses', 'missed', 'missing'],
  mitigate: ['mitigate', 'mitigates', 'mitigated', 'mitigating'],
  narrow: ['narrow', 'narrows', 'narrowed', 'narrowing'],
  overcome: ['overcome', 'overcomes', 'overcame', 'overcoming'],
  pay: ['pay', 'pays', 'paid', 'paying'],
  play: ['play', 'plays', 'played', 'playing'],
  pose: ['pose', 'poses', 'posed', 'posing'],
  pull: ['pull', 'pulls', 'pulled', 'pulling'],
  rain: ['rain', 'rains', 'rained', 'raining'],
  raise: ['raise', 'raises', 'raised', 'raising'],
  reach: ['reach', 'reaches', 'reached', 'reaching'],
  receive: ['receive', 'receives', 'received', 'receiving'],
  reduce: ['reduce', 'reduces', 'reduced', 'reducing'],
  resolve: ['resolve', 'resolves', 'resolved', 'resolving'],
  ring: ['ring', 'rings', 'rang', 'rung', 'ringing'],
  run: ['run', 'runs', 'ran', 'running'],
  save: ['save', 'saves', 'saved', 'saving'],
  see: ['see', 'sees', 'saw', 'seen', 'seeing'],
  set: ['set', 'sets', 'setting'],
  shed: ['shed', 'sheds', 'shedding'],
  sit: ['sit', 'sits', 'sat', 'sitting'],
  sleep: ['sleep', 'sleeps', 'slept', 'sleeping'],
  solve: ['solve', 'solves', 'solved', 'solving'],
  spark: ['spark', 'sparks', 'sparked', 'sparking'],
  spend: ['spend', 'spends', 'spent', 'spending'],
  spill: ['spill', 'spills', 'spilled', 'spilt', 'spilling'],
  strike: ['strike', 'strikes', 'struck', 'stricken', 'striking'],
  take: ['take', 'takes', 'took', 'taken', 'taking'],
  turn: ['turn', 'turns', 'turned', 'turning'],
  voice: ['voice', 'voices', 'voiced', 'voicing'],
  waste: ['waste', 'wastes', 'wasted', 'wasting'],
  weigh: ['weigh', 'weighs', 'weighed', 'weighing'],
  win: ['win', 'wins', 'won', 'winning'],
  wrap: ['wrap', 'wraps', 'wrapped', 'wrapping'],
  yield: ['yield', 'yields', 'yielded', 'yielding'],
};

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeLookupSpacing(raw: string): string {
  return raw
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function stripOuterQuotesAndPunctuation(raw: string): string {
  return raw
    .replace(/^["'“‘(\[]+/, '')
    .replace(/["'”’)\].!?,;:…]+$/, '')
    .trim();
}

function splitSentencesSmart(text: string): string[] {
  const protectedText = text
    .replace(/\b(Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e)\./gi, '$1__DOT__')
    .replace(/(\d)\.(\d)/g, '$1__DOT__$2');

  return protectedText
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.replace(/__DOT__/g, '.').trim())
    .filter(Boolean);
}

function buildPhrasalVerbPattern(text: string, verbForms?: string[], separable?: boolean): string {
  const parts = text.toLowerCase().split(/\s+/);
  const head = parts[0];
  const particles = parts.slice(1);
  const forms = Array.from(
    new Set([
      head,
      ...(verbForms || []),
      ...(VERB_INFLECTION_GROUPS[head] || []),
      `${head}s`,
      `${head}ed`,
      `${head}ing`,
    ])
  );
  const verbAlt = `(?:${forms.map(escapeRegex).join('|')})`;
  const particlesPattern = particles.map(escapeRegex).join('\\s+');

  if (separable && particles.length === 1) {
    return `${verbAlt}(?:\\s+[A-Za-z0-9'-]+){0,2}\\s+${particlesPattern}`;
  }
  return `${verbAlt}\\s+${particlesPattern}`;
}

function buildIdiomPattern(idiomText: string, verbForms?: string[]): string {
  const tokens = idiomText.toLowerCase().split(/\s+/);
  const patternParts = tokens.map((tok, idx) => {
    if (tok === "someone's" || tok === "one's") {
      return "(?:my|your|his|her|our|their|one's|someone's|[a-z]+'s)";
    }
    if (tok === 'someone') {
      return '(?:me|you|him|her|us|them|someone|somebody|anyone|everybody|everyone)';
    }
    if (tok === 'your') {
      return '(?:my|your|his|her|our|their)';
    }
    if (idx === 0) {
      const forms = Array.from(
        new Set([
          ...(verbForms || []),
          ...(VERB_INFLECTION_GROUPS[tok] || []),
        ])
      );
      if (forms.length > 0) {
        if (!forms.includes(tok)) forms.unshift(tok);
        return `(?:${forms.map(escapeRegex).join('|')})`;
      }
    }
    if (idx === 1 && tokens[0] === 'time' && tok === 'flies') {
      return '(?:flies|flew|flying|fly)';
    }
    return escapeRegex(tok);
  });
  return patternParts.join('\\s+');
}

function buildPhraseEntryRegexStrings(entry: PhraseEntry): {
  bodyPattern: string;
  canonicalForms: Set<string>;
} {
  const canonical = normalizeLookupSpacing(entry.phrase);
  const canonicalForms = new Set<string>([canonical]);

  if (entry.type === 'phrasal verb') {
    const particles = canonical.split(' ').slice(1).join(' ');
    for (const vf of entry.verbForms || []) {
      canonicalForms.add(`${vf.toLowerCase()} ${particles}`);
    }
    return {
      bodyPattern: buildPhrasalVerbPattern(entry.phrase, entry.verbForms, entry.separable),
      canonicalForms,
    };
  }

  const tokens = canonical.split(' ');
  const rest = tokens.slice(1).join(' ');
  const headForms = entry.verbForms || VERB_INFLECTION_GROUPS[tokens[0]] || [];
  for (const vf of headForms) {
    if (rest) canonicalForms.add(`${vf.toLowerCase()} ${rest}`);
  }

  return {
    bodyPattern: buildIdiomPattern(entry.phrase, entry.verbForms),
    canonicalForms,
  };
}

function mapPhraseTypeToKind(type: PhraseEntry['type']): DetectedExpressionMatch['kind'] {
  if (type === 'phrasal verb') return 'phrasalVerb';
  if (type === 'collocation') return 'collocation';
  return 'expression';
}

interface CompiledExpression {
  match: DetectedExpressionMatch;
  regex: RegExp;
  exactRegex: RegExp;
  canonicalForms: Set<string>;
}

function normalizeSenseKey(raw?: string): string {
  return (raw || '')
    .normalize('NFC')
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/[.;,!]+$/g, '');
}

function appendUniqueExpressionSenses(
  existing: CompiledExpression,
  incoming: DetectedExpressionSense[]
): void {
  const current = existing.match.senses ? [...existing.match.senses] : [];
  const seenEn = new Set(
    current.map((s) => normalizeSenseKey(s.meaningEn)).filter(Boolean)
  );
  const seenVi = new Set(
    current.map((s) => normalizeSenseKey(s.meaningVi)).filter(Boolean)
  );
  for (const s of incoming) {
    const enKey = normalizeSenseKey(s.meaningEn);
    const viKey = normalizeSenseKey(s.meaningVi);
    if (enKey && seenEn.has(enKey)) continue;
    if (!enKey && viKey && seenVi.has(viKey)) continue;
    if (enKey) seenEn.add(enKey);
    if (viKey) seenVi.add(viKey);
    current.push(s);
  }
  existing.match.senses = current;
  existing.match.sourceAttribution =
    existing.match.sourceAttribution === 'local' ? 'combined' : existing.match.sourceAttribution;
}

const COMPILED_EXPRESSIONS: CompiledExpression[] = (() => {
  const list: CompiledExpression[] = [];
  const byCanonical = new Map<string, CompiledExpression>();

  const registerItem = (canonical: string, item: CompiledExpression) => {
    byCanonical.set(canonical, item);
    list.push(item);
  };

  // 1. Curated 300 Phrases & Collocations Library (highest priority offline entries)
  for (const entry of PHRASES_LIBRARY) {
    const canonical = normalizeLookupSpacing(entry.phrase);
    if (!canonical || byCanonical.has(canonical)) continue;

    const { bodyPattern, canonicalForms } = buildPhraseEntryRegexStrings(entry);
    const firstSense: DetectedExpressionSense = {
      id: entry.id,
      level: entry.level,
      meaningVi: entry.meaningVi,
      meaningEn: entry.definitionEn,
      ipa: entry.ipa,
      synonyms: entry.synonyms,
      topic: entry.topic,
      partOfSpeech: entry.partOfSpeech,
      separable: entry.separable,
      transitivity: entry.transitivity,
      patterns: entry.patterns,
      example: {
        en: entry.exampleEn,
        vi: entry.exampleVi,
      },
      source: 'local',
    };
    registerItem(canonical, {
      match: {
        id: entry.id,
        kind: mapPhraseTypeToKind(entry.type),
        term: entry.phrase,
        matchedText: entry.phrase,
        meaningVi: entry.meaningVi,
        meaningEn: entry.definitionEn,
        ipa: entry.ipa,
        synonyms: entry.synonyms,
        level: entry.level,
        topic: entry.topic,
        partOfSpeech: entry.partOfSpeech,
        separable: entry.separable,
        transitivity: entry.transitivity,
        baseVerb: entry.type === 'phrasal verb' ? canonical.split(' ')[0] : undefined,
        patterns: entry.patterns,
        example: {
          en: entry.exampleEn,
          vi: entry.exampleVi,
        },
        senses: [firstSense],
        sourceAttribution: 'local',
      },
      regex: new RegExp(`\\b${bodyPattern}\\b`, 'gi'),
      exactRegex: new RegExp(`^${bodyPattern}$`, 'i'),
      canonicalForms,
    });
  }

  // 2. Existing Curated English Idioms
  for (const item of EN_IDIOMS) {
    const canonical = normalizeLookupSpacing(item.text);
    if (!canonical || byCanonical.has(canonical)) continue;

    const bodyPattern = buildIdiomPattern(item.text);
    const firstSense: DetectedExpressionSense = {
      id: item.id,
      meaningVi: item.meaning,
      literal: item.literal,
      example: item.example,
      source: 'local',
    };
    registerItem(canonical, {
      match: {
        id: item.id,
        kind: 'idiom',
        term: item.text,
        matchedText: item.text,
        meaningVi: item.meaning,
        literal: item.literal,
        example: item.example,
        senses: [firstSense],
        sourceAttribution: 'local',
      },
      regex: new RegExp(`\\b${bodyPattern}\\b`, 'gi'),
      exactRegex: new RegExp(`^${bodyPattern}$`, 'i'),
      canonicalForms: new Set([canonical]),
    });
  }

  // 3. Remaining Legacy Phrasal Verbs (if any not already in PHRASES_LIBRARY)
  for (const pv of PHRASAL_VERBS) {
    const canonical = normalizeLookupSpacing(pv.text);
    if (!canonical || byCanonical.has(canonical)) continue;

    const particles = canonical.split(' ').slice(1).join(' ');
    const forms = new Set([canonical]);
    for (const vf of pv.verbForms || []) {
      forms.add(`${vf.toLowerCase()} ${particles}`);
    }
    const bodyPattern = buildPhrasalVerbPattern(pv.text, pv.verbForms, pv.separable);
    const firstSense: DetectedExpressionSense = {
      id: pv.id,
      meaningVi: pv.meaningVi,
      meaningEn: pv.meaningEn,
      ipa: pv.ipa,
      synonyms: pv.synonyms,
      separable: pv.separable,
      example: pv.example,
      source: 'local',
    };
    registerItem(canonical, {
      match: {
        id: pv.id,
        kind: 'phrasalVerb',
        term: pv.text,
        matchedText: pv.text,
        meaningVi: pv.meaningVi,
        meaningEn: pv.meaningEn,
        ipa: pv.ipa,
        synonyms: pv.synonyms,
        separable: pv.separable,
        baseVerb: canonical.split(' ')[0],
        example: pv.example,
        senses: [firstSense],
        sourceAttribution: 'local',
      },
      regex: new RegExp(`\\b${bodyPattern}\\b`, 'gi'),
      exactRegex: new RegExp(`^${bodyPattern}$`, 'i'),
      canonicalForms: forms,
    });
  }

  // 4. EnglishCue Phrasal Verbs (multi-sense, preserves all senses & separability)
  for (const pv of getEnglishCuePhrasalVerbs()) {
    const canonical = normalizeLookupSpacing(pv.phrasalVerb);
    if (!canonical) continue;

    const ecSenses: DetectedExpressionSense[] = pv.senses.map((s) => ({
      id: s.id,
      level: normalizeEnglishCueCefrLevel(s.level),
      meaningVi: '',
      meaningEn: s.meaning,
      synonyms: s.synonyms,
      partOfSpeech: 'phrasal verb',
      separable: s.type === 'separable',
      transitivity: s.type === 'intransitive' ? 'intransitive' : 'transitive',
      separabilityLabel: s.type,
      example: s.example ? { en: s.example, vi: '' } : undefined,
      source: 'englishcue',
    }));

    const existing = byCanonical.get(canonical);
    if (existing) {
      appendUniqueExpressionSenses(existing, ecSenses);
      if (!existing.match.baseVerb) existing.match.baseVerb = pv.baseVerb;
      if (!existing.match.separabilityLabel && pv.senses[0]?.type) {
        existing.match.separabilityLabel = pv.senses[0].type;
      }
      if (!existing.match.level) existing.match.level = ecSenses[0]?.level;
      continue;
    }

    const verbForms = getEnglishCueVerbFormArray(pv.baseVerb);
    const particles = canonical.split(' ').slice(1).join(' ');
    const forms = new Set([canonical]);
    for (const vf of verbForms) {
      forms.add(`${vf} ${particles}`);
    }
    const anySeparable = pv.senses.some((s) => s.type === 'separable');
    const bodyPattern = buildPhrasalVerbPattern(pv.phrasalVerb, verbForms, anySeparable);
    const first = ecSenses[0];
    registerItem(canonical, {
      match: {
        id: first.id,
        kind: 'phrasalVerb',
        term: pv.phrasalVerb,
        matchedText: pv.phrasalVerb,
        meaningVi: '',
        meaningEn: first.meaningEn,
        synonyms: Array.from(new Set(pv.senses.flatMap((s) => s.synonyms))),
        level: first.level,
        partOfSpeech: 'phrasal verb',
        separable: anySeparable,
        transitivity: first.transitivity,
        separabilityLabel: first.separabilityLabel,
        baseVerb: pv.baseVerb,
        example: first.example,
        senses: ecSenses,
        sourceAttribution: 'englishcue',
      },
      regex: new RegExp(`\\b${bodyPattern}\\b`, 'gi'),
      exactRegex: new RegExp(`^${bodyPattern}$`, 'i'),
      canonicalForms: forms,
    });
  }

  // 5. EnglishCue Idioms (preserves register, topic, similar)
  for (const idm of getEnglishCueIdioms()) {
    const canonical = normalizeLookupSpacing(idm.idiom);
    if (!canonical) continue;

    const ecSenses: DetectedExpressionSense[] = idm.senses.map((s) => ({
      id: s.id,
      level: normalizeEnglishCueCefrLevel(s.level),
      meaningVi: '',
      meaningEn: s.meaning,
      register: s.register,
      topic: s.topic,
      similar: s.similar,
      example: s.example ? { en: s.example, vi: '' } : undefined,
      source: 'englishcue',
    }));

    const existing = byCanonical.get(canonical);
    if (existing) {
      appendUniqueExpressionSenses(existing, ecSenses);
      if (!existing.match.register) existing.match.register = ecSenses[0]?.register;
      if (!existing.match.similar?.length && ecSenses[0]?.similar?.length) {
        existing.match.similar = ecSenses[0].similar;
      }
      if (!existing.match.topic && ecSenses[0]?.topic) existing.match.topic = ecSenses[0].topic;
      if (!existing.match.level) existing.match.level = ecSenses[0]?.level;
      continue;
    }

    const bodyPattern = buildIdiomPattern(idm.idiom);
    const first = ecSenses[0];
    registerItem(canonical, {
      match: {
        id: first.id,
        kind: 'idiom',
        term: idm.idiom,
        matchedText: idm.idiom,
        meaningVi: '',
        meaningEn: first.meaningEn,
        level: first.level,
        topic: first.topic,
        register: first.register,
        similar: first.similar,
        example: first.example,
        senses: ecSenses,
        sourceAttribution: 'englishcue',
      },
      regex: new RegExp(`\\b${bodyPattern}\\b`, 'gi'),
      exactRegex: new RegExp(`^${bodyPattern}$`, 'i'),
      canonicalForms: new Set([canonical]),
    });
  }

  // 6. EnglishCue Collocation Phrases
  for (const col of getEnglishCueCollocationPhrases()) {
    const canonical = normalizeLookupSpacing(col.collocation);
    if (!canonical) continue;

    const ecSenses: DetectedExpressionSense[] = col.senses.map((s) => ({
      id: s.id,
      level: normalizeEnglishCueCefrLevel(s.level),
      meaningVi: '',
      meaningEn: s.meaning,
      group: s.group,
      partOfSpeech: col.kind,
      example: s.example ? { en: s.example, vi: '' } : undefined,
      source: 'englishcue',
    }));

    const existing = byCanonical.get(canonical);
    if (existing) {
      appendUniqueExpressionSenses(existing, ecSenses);
      if (!existing.match.baseVerb && col.headword) {
        existing.match.baseVerb = normalizeLookupSpacing(col.headword);
      }
      continue;
    }

    const headwordForms = getEnglishCueVerbFormArray(col.headword);
    const bodyPattern = buildIdiomPattern(col.collocation, headwordForms);
    const tokens = canonical.split(' ');
    const rest = tokens.slice(1).join(' ');
    const forms = new Set([canonical]);
    for (const hf of headwordForms) {
      if (rest) forms.add(`${hf} ${rest}`);
    }

    const first = ecSenses[0];
    registerItem(canonical, {
      match: {
        id: first.id,
        kind: 'collocation',
        term: col.collocation,
        matchedText: col.collocation,
        meaningVi: '',
        meaningEn: first.meaningEn,
        level: first.level,
        partOfSpeech: col.kind,
        example: first.example,
        senses: ecSenses,
        sourceAttribution: 'englishcue',
      },
      regex: new RegExp(`\\b${bodyPattern}\\b`, 'gi'),
      exactRegex: new RegExp(`^${bodyPattern}$`, 'i'),
      canonicalForms: forms,
    });
  }

  // 7. EnglishCue Topic Multi-Word Phrases & Expressions (kept strictly separated from single-word lists)
  for (const tp of getEnglishCueTopicPhrases()) {
    const canonical = normalizeLookupSpacing(tp.phrase);
    if (!canonical) continue;

    const posLower = (tp.partOfSpeech || '').toLowerCase();
    const mappedKind: DetectedExpressionMatch['kind'] =
      posLower === 'phrasal verb'
        ? 'phrasalVerb'
        : posLower === 'idiom'
        ? 'idiom'
        : posLower === 'expression' || posLower === 'phrase'
        ? 'expression'
        : 'phrase';

    const ecSenses: DetectedExpressionSense[] = tp.senses.map((s) => ({
      id: s.id,
      level: normalizeEnglishCueCefrLevel(s.level),
      meaningVi: '',
      meaningEn: s.meaning,
      topic: s.topic,
      partOfSpeech: s.partOfSpeech,
      example: s.example ? { en: s.example, vi: '' } : undefined,
      source: 'englishcue',
    }));

    const existing = byCanonical.get(canonical);
    if (existing) {
      appendUniqueExpressionSenses(existing, ecSenses);
      continue;
    }

    const baseVerb = mappedKind === 'phrasalVerb' ? canonical.split(' ')[0] : undefined;
    const verbForms = baseVerb ? getEnglishCueVerbFormArray(baseVerb) : [];
    const bodyPattern =
      mappedKind === 'phrasalVerb'
        ? buildPhrasalVerbPattern(tp.phrase, verbForms, false)
        : buildIdiomPattern(tp.phrase, verbForms);
    const first = ecSenses[0];
    registerItem(canonical, {
      match: {
        id: first.id,
        kind: mappedKind,
        term: tp.phrase,
        matchedText: tp.phrase,
        meaningVi: '',
        meaningEn: first.meaningEn,
        level: first.level,
        topic: first.topic,
        partOfSpeech: tp.partOfSpeech,
        baseVerb,
        example: first.example,
        senses: ecSenses,
        sourceAttribution: 'englishcue',
      },
      regex: new RegExp(`\\b${bodyPattern}\\b`, 'gi'),
      exactRegex: new RegExp(`^${bodyPattern}$`, 'i'),
      canonicalForms: new Set([canonical]),
    });
  }

  return list;
})();

/**
 * Finds curated English idioms, phrasal verbs, collocations, and useful expressions inside text.
 * Supports inflected and separable verb forms (e.g. "gave up" -> "give up", "made a decision" -> "make a decision").
 */
export function findExpressionsInText(text: string): DetectedExpressionMatch[] {
  const normalized = normalizeLookupSpacing(text);
  if (!normalized) return [];

  const found: Array<{ index: number; length: number; item: DetectedExpressionMatch }> = [];
  const seenKeys = new Set<string>();

  for (const compiled of COMPILED_EXPRESSIONS) {
    compiled.regex.lastIndex = 0;
    const hit = compiled.regex.exec(normalized);
    if (hit && !seenKeys.has(compiled.match.id)) {
      seenKeys.add(compiled.match.id);
      found.push({
        index: hit.index,
        length: hit[0].length,
        item: {
          ...compiled.match,
          matchedText: hit[0],
        },
      });
    }
  }

  found.sort((a, b) => a.index - b.index || b.length - a.length);
  return found.map((f) => f.item);
}

/**
 * Finds the longest matching local phrase/collocation/phrasal verb/idiom covering `offset` in original `text`.
 * Replaces curly apostrophes 1-to-1 so character offsets stay exact.
 */
export function findLocalExpressionSpanAtOffset(
  text: string,
  offset: number
): { match: DetectedExpressionMatch; start: number; end: number } | null {
  if (!text || offset < 0 || offset >= text.length) return null;
  const searchSource = text.replace(/[’‘]/g, "'");

  let best: { match: DetectedExpressionMatch; start: number; end: number } | null = null;

  for (const compiled of COMPILED_EXPRESSIONS) {
    compiled.regex.lastIndex = 0;
    let hit: RegExpExecArray | null;
    while ((hit = compiled.regex.exec(searchSource)) !== null) {
      const start = hit.index;
      const end = start + hit[0].length;
      if (offset >= start && offset < end) {
        const spanLen = end - start;
        const bestLen = best ? best.end - best.start : -1;
        if (spanLen > bestLen) {
          best = {
            match: {
              ...compiled.match,
              matchedText: text.slice(start, end),
            },
            start,
            end,
          };
        }
      }
      if (hit[0].length === 0) break;
    }
  }

  return best;
}

function findExactLocalExpression(rawNormalized: string): DetectedExpressionMatch | null {
  const cleaned = stripOuterQuotesAndPunctuation(rawNormalized);
  if (!cleaned) return null;

  for (const compiled of COMPILED_EXPRESSIONS) {
    if (compiled.canonicalForms.has(cleaned) || compiled.exactRegex.test(cleaned)) {
      return {
        ...compiled.match,
        matchedText: cleaned,
      };
    }
  }
  return null;
}

export function lookupLocalExpressionByTerm(term: string): DetectedExpressionMatch | null {
  return findExactLocalExpression(normalizeLookupSpacing(term));
}

function stripTokenPunctuation(token: string): string {
  return token.replace(/^[^a-zA-ZÀ-ỹ0-9'-]+|[^a-zA-ZÀ-ỹ0-9'-]+$/g, '').toLowerCase();
}

function looksLikeSentence(trimmed: string): boolean {
  const normalized = normalizeLookupSpacing(trimmed);
  const rawTokens = normalized.split(' ').filter(Boolean);
  const words = rawTokens.map(stripTokenPunctuation).filter(Boolean);

  if (words.length === 0) return false;

  // Single word without sentence-ending punctuation is a word, not a sentence
  if (words.length === 1) {
    return /[.!?…]$/.test(trimmed) && trimmed.length > 2 && !/^(dr|mr|ms|e\.g|i\.e)\.?$/i.test(trimmed);
  }

  // Terminal sentence punctuation on multi-word text (excluding exact idiom/phrasal already matched above)
  if (/[.!?…]$/.test(trimmed)) {
    return true;
  }

  // Internal clause punctuation (, ; :) between words
  if (/[,;:]\s+\S+/.test(trimmed)) {
    return true;
  }

  // Vietnamese sentence detection
  if (VIETNAMESE_DIACRITIC_RE.test(trimmed)) {
    if (words.length >= 4) return true;
    if (words.length >= 2 && words.some((w) => VIETNAMESE_SENTENCE_MARKERS.has(w))) {
      return true;
    }
  }

  const first = words[0];
  const second = words[1] || '';

  // Starts with subject pronoun ("I look after...", "She gave up...", "We study...")
  if (SENTENCE_STARTER_PRONOUNS.has(first) && words.length >= 2) {
    return true;
  }

  // Question or auxiliary starter with >= 3 words ("Can you help me", "What is your name")
  if (SENTENCE_QUESTION_OR_AUX.has(first) && words.length >= 3) {
    return true;
  }

  // Determiner/possessive + noun + verb ("My name is...", "The train arrives at...")
  if (DETERMINER_STARTERS.has(first) && words.length >= 3) {
    const hasFiniteVerb = words.slice(2).some((w) => FINITE_OR_COPULA_VERBS.has(w));
    if (hasFiniteVerb) return true;
  }

  // Multi-word input (>= 4 words) containing a finite/copula verb after subject
  if (words.length >= 4) {
    const hasSubjectVerb = words.slice(1).some((w) => FINITE_OR_COPULA_VERBS.has(w));
    if (hasSubjectVerb) return true;
    // Also detect contracted auxiliaries like "she's", "we're", "don't", "didn't", "won't"
    if (words.some((w) => /'(s|re|ve|ll|d|m|t)$/.test(w) || w === "n't")) {
      return true;
    }
    // Or 6+ words without matching an idiom -> almost certainly a sentence/clause
    if (words.length >= 6) {
      return true;
    }
  }

  // "Subject + verb" 2-3 words where second word is an explicit copula/past/modal ("Time flies", "Birds fly", "Tom arrived")
  if (
    words.length >= 2 &&
    words.length <= 3 &&
    ['am', 'is', 'are', 'was', 'were', 'will', 'can', 'did', 'has', 'have'].includes(second)
  ) {
    return true;
  }

  return false;
}

/**
 * Classifies user input into: word | phrase | idiom | phrasalVerb | sentence | paragraph.
 * Follows strict priority order: paragraph -> exact idiom/phrasalVerb -> sentence -> word/phrase.
 */
export function detectInputType(text: string): InputDetectionResult {
  const rawText = typeof text === 'string' ? text : '';
  const trimmedText = rawText.trim();

  if (!trimmedText) {
    return {
      inputType: 'word',
      rawText,
      trimmedText: '',
      normalizedTerm: '',
      matchedExpression: null,
      detectedExpressions: [],
    };
  }

  const lines = trimmedText
    .split(/\r?\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  const sentences = splitSentencesSmart(trimmedText);
  const detectedExpressions = findExpressionsInText(trimmedText);

  // 1. Paragraph: multiple non-empty lines or >= 2 distinct sentences
  if (lines.length >= 2 || sentences.length >= 2) {
    return {
      inputType: 'paragraph',
      rawText,
      trimmedText,
      normalizedTerm: normalizeLookupSpacing(trimmedText),
      matchedExpression: null,
      detectedExpressions,
    };
  }

  const normalizedTerm = stripOuterQuotesAndPunctuation(normalizeLookupSpacing(trimmedText));

  // 2. Standalone Idiom / Phrasal Verb (matched BEFORE sentence heuristics so 4-5 word idioms stay idioms)
  const exactExpr = findExactLocalExpression(normalizeLookupSpacing(trimmedText));
  if (exactExpr) {
    return {
      inputType: exactExpr.kind,
      rawText,
      trimmedText,
      normalizedTerm: exactExpr.term.toLowerCase(),
      matchedExpression: exactExpr,
      detectedExpressions: detectedExpressions.length > 0 ? detectedExpressions : [exactExpr],
    };
  }

  // 3. Sentence (detected by grammar, punctuation, clauses, pronouns, or Vietnamese markers)
  if (looksLikeSentence(trimmedText)) {
    return {
      inputType: 'sentence',
      rawText,
      trimmedText,
      normalizedTerm: normalizeLookupSpacing(trimmedText),
      matchedExpression: null,
      detectedExpressions,
    };
  }

  // 4. Single word vs ordinary multi-word phrase
  const tokenCount = normalizedTerm.split(/\s+/).filter(Boolean).length;
  const inputType: SmartInputType = tokenCount <= 1 ? 'word' : 'phrase';

  return {
    inputType,
    rawText,
    trimmedText,
    normalizedTerm,
    matchedExpression: null,
    detectedExpressions,
  };
}

function normalizeAudioUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
  return null;
}

/**
 * Fetches and safely parses https://api.dictionaryapi.dev/api/v2/entries/en/{encodedTerm}.
 * Handles 404, non-OK HTTP statuses, timeouts, network errors, and malformed payloads.
 */
export async function fetchFreeDictionaryEntry(
  term: string,
  options?: { fetchFn?: typeof fetch; timeoutMs?: number }
): Promise<
  | { ok: true; data: EnLookupResponse }
  | { ok: false; reason: 'not_found' | 'offline' | 'unavailable' }
> {
  const clean = normalizeLookupSpacing(term);
  if (!clean) return { ok: false, reason: 'not_found' };

  const fetchImpl = options?.fetchFn ?? (typeof fetch !== 'undefined' ? fetch : undefined);
  if (!fetchImpl) return { ok: false, reason: 'unavailable' };

  if (!options?.fetchFn && typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, reason: 'offline' };
  }

  const url = `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(clean)}`;
  const timeoutMs = options?.timeoutMs ?? 8000;

  try {
    const signal = typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
      ? AbortSignal.timeout(timeoutMs)
      : undefined;

    const res = await fetchImpl(url, {
      headers: { Accept: 'application/json' },
      signal,
    });

    if (res.status === 404) {
      return { ok: false, reason: 'not_found' };
    }
    if (!res.ok) {
      return { ok: false, reason: 'unavailable' };
    }

    let raw: unknown;
    try {
      raw = await res.json();
    } catch {
      return { ok: false, reason: 'unavailable' };
    }

    if (!Array.isArray(raw) || raw.length === 0) {
      return { ok: false, reason: 'not_found' };
    }

    let globalUkIpa: string | null = null;
    let globalUkAudio: string | null = null;
    let globalUsIpa: string | null = null;
    let globalUsAudio: string | null = null;

    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const itemObj = item as Record<string, unknown>;
      if (Array.isArray(itemObj.phonetics)) {
        for (const p of itemObj.phonetics) {
          if (!p || typeof p !== 'object') continue;
          const pObj = p as Record<string, unknown>;
          const audio = normalizeAudioUrl(pObj.audio);
          const text = typeof pObj.text === 'string' && pObj.text.trim() ? pObj.text.trim() : null;
          if (audio) {
            if (audio.includes('-uk') || audio.includes('/uk')) {
              if (!globalUkAudio) globalUkAudio = audio;
              if (text && !globalUkIpa) globalUkIpa = text;
            } else if (audio.includes('-us') || audio.includes('/us')) {
              if (!globalUsAudio) globalUsAudio = audio;
              if (text && !globalUsIpa) globalUsIpa = text;
            } else {
              if (!globalUsAudio) globalUsAudio = audio;
              if (!globalUkAudio) globalUkAudio = audio;
            }
          }
          if (text) {
            if (!globalUkIpa) globalUkIpa = text;
            if (!globalUsIpa) globalUsIpa = text;
          }
        }
      }
      if (typeof itemObj.phonetic === 'string' && itemObj.phonetic.trim()) {
        if (!globalUkIpa) globalUkIpa = itemObj.phonetic.trim();
        if (!globalUsIpa) globalUsIpa = itemObj.phonetic.trim();
      }
    }

    const entries: EnEntry[] = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const itemObj = item as Record<string, unknown>;
      if (!Array.isArray(itemObj.meanings)) continue;

      for (const meaning of itemObj.meanings) {
        if (!meaning || typeof meaning !== 'object') continue;
        const mObj = meaning as Record<string, unknown>;
        const partOfSpeech =
          typeof mObj.partOfSpeech === 'string' && mObj.partOfSpeech.trim()
            ? mObj.partOfSpeech.trim().toLowerCase()
            : 'other';

        const meaningSyns = Array.isArray(mObj.synonyms)
          ? mObj.synonyms.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, 8)
          : [];

        const senses: EnSense[] = [];
        if (Array.isArray(mObj.definitions)) {
          for (const def of mObj.definitions) {
            if (!def || typeof def !== 'object') continue;
            const dObj = def as Record<string, unknown>;
            if (typeof dObj.definition !== 'string' || !dObj.definition.trim()) continue;
            const examples =
              typeof dObj.example === 'string' && dObj.example.trim()
                ? [{ en: dObj.example.trim(), vi: null }]
                : [];
            const defSyns = Array.isArray(dObj.synonyms)
              ? dObj.synonyms.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
              : [];
            senses.push({
              definition: dObj.definition.trim(),
              examples,
              synonyms: Array.from(new Set([...defSyns, ...meaningSyns])).slice(0, 6),
              labels: [],
            });
          }
        }

        if (senses.length > 0) {
          entries.push({
            partOfSpeech,
            pronunciations: {
              uk: { ipa: globalUkIpa, audio: globalUkAudio },
              us: { ipa: globalUsIpa, audio: globalUsAudio },
            },
            senses,
          });
        }
      }
    }

    if (entries.length === 0) {
      return { ok: false, reason: 'not_found' };
    }

    return {
      ok: true,
      data: {
        word: clean,
        entries,
        sources: [FREE_DICT_SOURCE],
      },
    };
  } catch {
    if (!options?.fetchFn && typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { ok: false, reason: 'offline' };
    }
    return { ok: false, reason: 'unavailable' };
  }
}

function buildLocalExpressionResponses(expr: DetectedExpressionMatch): {
  enData: EnLookupResponse;
  viData: ViLookupResponse;
} {
  let posLabelEn = expr.partOfSpeech || 'idiom';
  let posLabelVi = 'Thành ngữ';

  if (expr.kind === 'phrasalVerb') {
    posLabelEn = expr.partOfSpeech || 'phrasal verb';
    posLabelVi =
      expr.separable === true
        ? 'Cụm động từ (Tách được)'
        : expr.separable === false
        ? 'Cụm động từ (Không tách)'
        : 'Cụm động từ';
  } else if (expr.kind === 'collocation') {
    posLabelEn = expr.partOfSpeech ? `collocation · ${expr.partOfSpeech}` : 'collocation';
    posLabelVi = 'Cụm từ cố định (Collocation)';
  } else if (expr.kind === 'expression') {
    posLabelEn = expr.partOfSpeech ? `expression · ${expr.partOfSpeech}` : 'useful expression';
    posLabelVi = 'Cách diễn đạt thông dụng';
  } else if (expr.kind === 'phrase') {
    posLabelEn = expr.partOfSpeech || 'phrase';
    posLabelVi = expr.partOfSpeech ? translateEnglishPartOfSpeech(expr.partOfSpeech) || 'Cụm từ' : 'Cụm từ';
  }

  const allSenses: DetectedExpressionSense[] =
    expr.senses && expr.senses.length > 0
      ? expr.senses
      : [
          {
            id: expr.id,
            level: expr.level,
            meaningVi: expr.meaningVi,
            meaningEn: expr.meaningEn,
            literal: expr.literal,
            ipa: expr.ipa,
            synonyms: expr.synonyms,
            topic: expr.topic,
            partOfSpeech: expr.partOfSpeech,
            separable: expr.separable,
            transitivity: expr.transitivity,
            separabilityLabel: expr.separabilityLabel,
            register: expr.register,
            similar: expr.similar,
            patterns: expr.patterns,
            example: expr.example,
            source: expr.sourceAttribution === 'englishcue' ? 'englishcue' : 'local',
          },
        ];

  const hasLocal = allSenses.some((s) => s.source !== 'englishcue');
  const hasEnglishCue =
    allSenses.some((s) => s.source === 'englishcue') ||
    expr.sourceAttribution === 'englishcue' ||
    expr.sourceAttribution === 'combined';

  const sources: DictSource[] = [];
  if (hasLocal) sources.push(LOCAL_DATASET_SOURCE);
  if (hasEnglishCue) sources.push(ENGLISHCUE_DICT_SOURCE);
  if (sources.length === 0) sources.push(LOCAL_DATASET_SOURCE);

  const enSenses: EnSense[] = [];
  const viSenses: ViSense[] = [];

  for (const s of allSenses) {
    const enDef = s.meaningEn || s.meaningVi;
    const senseLabels = [
      s.level ? `Trình độ ${s.level}` : null,
      s.separabilityLabel ? formatSeparabilityLabelVi(s.separabilityLabel) : null,
      s.register ? `Sắc thái: ${formatRegisterLabelVi(s.register)}` : null,
      s.group ? `Nhóm: ${s.group}` : null,
      s.topic || null,
      ...(s.patterns || []).map((p) => `Mẫu: ${p}`),
      s.literal ? `Nghĩa đen: ${s.literal}` : null,
    ].filter((item): item is string => Boolean(item));

    if (enDef) {
      enSenses.push({
        definition: enDef,
        examples: s.example ? [{ en: s.example.en, vi: s.example.vi || null }] : [],
        synonyms: s.synonyms || [],
        labels: senseLabels,
        ...(s.source === 'englishcue' && hasLocal ? { isSupplemental: true } : {}),
      });
    }

    const viMeaningText = s.literal
      ? `${s.meaningVi} (Nghĩa đen: "${s.literal}")`
      : s.meaningVi;

    const extraNote =
      s.patterns && s.patterns.length > 0
        ? `${s.meaningEn ? `${s.meaningEn} — ` : ''}Mẫu câu: ${s.patterns.join('; ')}`
        : s.meaningEn;

    let sensePosVi = posLabelVi;
    if (expr.kind === 'phrasalVerb' && s.separabilityLabel) {
      sensePosVi =
        s.separabilityLabel === 'separable'
          ? 'Cụm động từ (Tách được)'
          : s.separabilityLabel === 'inseparable'
          ? 'Cụm động từ (Không tách)'
          : 'Cụm động từ (Nội động từ)';
    }

    viSenses.push({
      partOfSpeech: sensePosVi,
      meaningVi: viMeaningText,
      definitionEn: extraNote,
      isPendingTranslation: !viMeaningText && Boolean(extraNote),
      examples: s.example ? [{ en: s.example.en, vi: s.example.vi || '' }] : [],
      ...(s.source === 'englishcue' && hasLocal ? { isSupplemental: true } : {}),
    });
  }

  const enData: EnLookupResponse = {
    word: expr.term,
    entries: [
      {
        partOfSpeech: posLabelEn,
        pronunciations: {
          uk: { ipa: expr.ipa || null, audio: null },
          us: { ipa: expr.ipa || null, audio: null },
        },
        senses: enSenses,
      },
    ],
    sources,
  };

  const viData: ViLookupResponse = {
    word: expr.term,
    senses: viSenses,
    sources,
  };

  return { enData, viData };
}

const EN_TO_VI_POS: Record<string, string> = {
  noun: 'Danh từ',
  'proper noun': 'Danh từ riêng',
  verb: 'Động từ',
  'phrasal verb': 'Cụm động từ',
  adjective: 'Tính từ',
  adverb: 'Trạng từ',
  pronoun: 'Đại từ',
  preposition: 'Giới từ',
  conjunction: 'Liên từ',
  interjection: 'Thán từ',
  exclamation: 'Thán từ',
  determiner: 'Hạn định từ',
  article: 'Mạo từ',
  numeral: 'Số từ',
  idiom: 'Thành ngữ',
  phrase: 'Cụm từ',
  abbreviation: 'Từ viết tắt',
  prefix: 'Tiền tố',
  suffix: 'Hậu tố',
};

export function translateEnglishPartOfSpeech(pos: string): string {
  const clean = (pos || '').trim().toLowerCase();
  if (!clean) return '';
  if (EN_TO_VI_POS[clean]) return EN_TO_VI_POS[clean];
  return pos.trim();
}

function getCanonicalPosKey(pos: string): string {
  const clean = (pos || '').trim().toLowerCase();
  if (!clean) return '';
  if (clean.includes('phrasal') || clean.includes('cụm động từ')) return 'phrasal verb';
  if (clean.includes('idiom') || clean.includes('thành ngữ')) return 'idiom';
  if (clean.includes('noun') || clean.includes('danh từ')) return 'noun';
  if (clean.includes('verb') || clean.includes('động từ')) return 'verb';
  if (clean.includes('adj') || clean.includes('tính từ')) return 'adjective';
  if (clean.includes('adv') || clean.includes('trạng từ')) return 'adverb';
  if (clean.includes('prep') || clean.includes('giới từ')) return 'preposition';
  if (clean.includes('conj') || clean.includes('liên từ')) return 'conjunction';
  if (clean.includes('pronoun') || clean.includes('đại từ')) return 'pronoun';
  if (clean.includes('interj') || clean.includes('exclam') || clean.includes('thán từ')) {
    return 'interjection';
  }
  return clean;
}

function normalizeDefinitionCacheKey(text: string, targetLang: 'vi' = 'vi'): string {
  const normalized = text.trim().replace(/\s+/g, ' ').toLowerCase();
  return `${targetLang}:${normalized}`;
}

function normalizeVietnameseForComparison(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/\(nghĩa đen:[^)]*\)/gi, ' ')
    .replace(/[.,;:!?()"'“”‘’—–\-\/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripLeadingVietnameseClassifiers(normalized: string): string {
  return normalized
    .replace(/^(?:(?:một|những|các|cái|con|chiếc|quả|trái|việc|sự|để|là)\s+)+/i, '')
    .trim();
}

/**
 * Checks whether two Vietnamese meanings express substantially the same meaning
 * so we never display duplicate Vietnamese lines in Anh-Việt mode.
 */
export function areVietnameseMeaningsEquivalent(viA: string, viB: string): boolean {
  const normA = normalizeVietnameseForComparison(viA);
  const normB = normalizeVietnameseForComparison(viB);
  if (!normA || !normB) return false;
  if (normA === normB) return true;

  const coreA = stripLeadingVietnameseClassifiers(normA);
  const coreB = stripLeadingVietnameseClassifiers(normB);
  if (coreA && coreA === coreB) return true;

  const wordsA = coreA.split(' ').filter(Boolean);
  const wordsB = coreB.split(' ').filter(Boolean);
  const minLen = Math.min(wordsA.length, wordsB.length);
  const maxLen = Math.max(wordsA.length, wordsB.length);

  // If one short gloss is just a subset of the other with nearly identical length
  if (maxLen <= 6 && minLen >= 2 && minLen / maxLen >= 0.75) {
    const setA = new Set(wordsA);
    const setB = new Set(wordsB);
    let overlap = 0;
    for (const w of setA) {
      if (setB.has(w)) overlap += 1;
    }
    if (overlap / Math.max(setA.size, setB.size) >= 0.85) {
      return true;
    }
  }

  return false;
}

function cleanTranslatedVietnameseLine(raw: string): string {
  const trimmed = raw
    .replace(/^["'“‘]+|["'”’]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!trimmed) return '';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

const fallbackMemoryDefCache = new Map<string, string>();

async function defaultTranslateTexts(
  text: string,
  direction: 'en-vi' | 'vi-en'
): Promise<
  { ok: true; data: { paragraphs: TranslationParagraph[] } } | { ok: false; reason?: string }
> {
  if (typeof fetch === 'undefined') {
    return { ok: false, reason: 'unavailable' };
  }
  try {
    const res = await fetch('/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, direction }),
    });
    if (!res.ok) return { ok: false, reason: 'unavailable' };
    const data = (await res.json()) as { paragraphs?: TranslationParagraph[] };
    if (Array.isArray(data?.paragraphs)) {
      return { ok: true, data: { paragraphs: data.paragraphs } };
    }
    return { ok: false, reason: 'unavailable' };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
}

/**
 * Translates English definition/example strings to Vietnamese using an existing translation service,
 * deduplicating requests and checking/populating the definition translation cache first.
 */
export async function translateEnglishTextsWithCache(
  texts: string[],
  options?: {
    cache?: DefinitionTranslationCacheAdapter;
    translateTextsFn?: TranslateTextsFn;
    isOnline?: boolean;
  }
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const uniqueByKey = new Map<string, string>();

  for (const raw of texts) {
    const clean = (raw || '').trim().replace(/\s+/g, ' ');
    if (!clean) continue;
    const key = normalizeDefinitionCacheKey(clean, 'vi');
    if (!uniqueByKey.has(key)) {
      uniqueByKey.set(key, clean);
    }
  }

  if (uniqueByKey.size === 0) return result;

  const missing: Array<{ key: string; sourceText: string }> = [];

  for (const [key, sourceText] of uniqueByKey.entries()) {
    if (options?.cache) {
      const cached = await options.cache.get(key);
      if (cached?.translatedText) {
        result.set(key, cached.translatedText);
        continue;
      }
    } else if (fallbackMemoryDefCache.has(key)) {
      result.set(key, fallbackMemoryDefCache.get(key)!);
      continue;
    }
    missing.push({ key, sourceText });
  }

  const isOnline =
    options?.isOnline !== undefined
      ? options.isOnline
      : typeof navigator === 'undefined' || navigator.onLine !== false;

  if (missing.length === 0 || !isOnline) {
    return result;
  }

  const translateFn = options?.translateTextsFn ?? defaultTranslateTexts;

  // Batch into <= 8 items and <= 1400 chars per request to respect /api/translate limits
  const batches: Array<Array<{ key: string; sourceText: string }>> = [];
  let currentBatch: Array<{ key: string; sourceText: string }> = [];
  let currentLen = 0;

  for (const item of missing) {
    const nextLen = currentLen + item.sourceText.length + (currentBatch.length > 0 ? 1 : 0);
    if (currentBatch.length >= 8 || (currentBatch.length > 0 && nextLen > 1400)) {
      batches.push(currentBatch);
      currentBatch = [item];
      currentLen = item.sourceText.length;
    } else {
      currentBatch.push(item);
      currentLen = nextLen;
    }
  }
  if (currentBatch.length > 0) {
    batches.push(currentBatch);
  }

  const saveTranslation = async (key: string, sourceText: string, translatedText: string) => {
    result.set(key, translatedText);
    if (options?.cache) {
      await options.cache.put({
        key,
        sourceText,
        targetLang: 'vi',
        translatedText,
        cachedAt: Date.now(),
      });
    } else {
      fallbackMemoryDefCache.set(key, translatedText);
    }
  };

  const batchConcurrency = Math.min(2, batches.length);
  let batchCursor = 0;
  const runBatchWorker = async () => {
    while (true) {
      const idx = batchCursor;
      batchCursor += 1;
      if (idx >= batches.length) break;
      const batch = batches[idx];
      const joined = batch.map((b) => b.sourceText).join('\n');
      const res = await translateFn(joined, 'en-vi');

      if (res.ok && Array.isArray(res.data.paragraphs) && res.data.paragraphs.length === batch.length) {
        for (let i = 0; i < batch.length; i += 1) {
          const cleaned = cleanTranslatedVietnameseLine(res.data.paragraphs[i]?.target || '');
          if (cleaned) {
            await saveTranslation(batch[i].key, batch[i].sourceText, cleaned);
          }
        }
        continue;
      }

      // Only retry individually if the upstream succeeded with a mismatched paragraph count
      if (res.ok && batch.length > 1) {
        for (const item of batch) {
          const singleRes = await translateFn(item.sourceText, 'en-vi');
          if (singleRes.ok && singleRes.data.paragraphs[0]?.target) {
            const cleaned = cleanTranslatedVietnameseLine(singleRes.data.paragraphs[0].target);
            if (cleaned) {
              await saveTranslation(item.key, item.sourceText, cleaned);
            }
          }
        }
      }
    }
  };

  if (batchConcurrency > 0) {
    await Promise.all(Array.from({ length: batchConcurrency }, () => runBatchWorker()));
  }

  return result;
}

function isPureSentenceExampleSense(sense: ViSense): boolean {
  if (sense.partOfSpeech.trim()) return false;
  if (sense.examples.length !== 1) return false;
  const ex = sense.examples[0];
  return Boolean(ex.en && ex.vi && sense.meaningVi.trim() === ex.vi.trim());
}

function mergeExamplesDeduplicated(
  primary: ViExample[],
  secondary: ViExample[],
  maxCount = 3
): ViExample[] {
  const merged: ViExample[] = [];
  const seen = new Set<string>();
  for (const ex of [...primary, ...secondary]) {
    const key = ex.en.trim().toLowerCase();
    if (!key && !ex.vi.trim()) continue;
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    merged.push(ex);
    if (merged.length >= maxCount) break;
  }
  return merged;
}

function deduplicateSources(sources: DictSource[]): DictSource[] {
  const seen = new Set<string>();
  const out: DictSource[] = [];
  for (const src of sources) {
    const k = src.name.trim().toLowerCase();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(src);
  }
  return out;
}

/**
 * Enhances a Vietnamese lookup result with English definitions from Dictionary API:
 * - Preserves existing Vietnamese meanings (from local dataset / Vi API)
 * - Translates each uncached English definition & example individually in exact API order & POS
 * - Prevents duplicate Vietnamese meanings
 * - Safely falls back to English definitions offline when uncached (no fake Vietnamese)
 */
export async function enhanceVietnameseLookupWithEnglishDefinitions(params: {
  word: string;
  viData: ViLookupResponse | null;
  enData: EnLookupResponse | null;
  definitionCache?: DefinitionTranslationCacheAdapter;
  translateTextsFn?: TranslateTextsFn;
  isOnline?: boolean;
}): Promise<ViLookupResponse | null> {
  const { word, viData, enData, definitionCache, translateTextsFn, isOnline } = params;

  const existingSenses = viData?.senses || [];
  const enEntries = enData?.entries || [];

  // Collect English definitions & examples that need translation
  const textsToTranslate: string[] = [];
  for (const sense of existingSenses) {
    if (sense.definitionEn && !sense.definitionVi) {
      textsToTranslate.push(sense.definitionEn);
    }
  }

  // Cap extra English definitions when rich Vietnamese senses already exist so UI stays responsive
  const existingLexicalViCount = existingSenses.filter(
    (s) => !isPureSentenceExampleSense(s) && Boolean(s.meaningVi.trim())
  ).length;
  const MAX_EN_SENSES = existingLexicalViCount >= 6 ? 8 : 24;
  let collectedCount = 0;
  for (const entry of enEntries) {
    for (const sense of entry.senses) {
      if (collectedCount >= MAX_EN_SENSES) break;
      collectedCount += 1;
      textsToTranslate.push(sense.definition);
      const firstEx = sense.examples?.[0];
      if (firstEx?.en && !firstEx.vi) {
        textsToTranslate.push(firstEx.en);
      }
    }
    if (collectedCount >= MAX_EN_SENSES) break;
  }

  const translations = await translateEnglishTextsWithCache(textsToTranslate, {
    cache: definitionCache,
    translateTextsFn,
    isOnline,
  });

  const getTranslation = (enText?: string): string | undefined => {
    if (!enText) return undefined;
    const key = normalizeDefinitionCacheKey(enText, 'vi');
    return translations.get(key);
  };

  // If no English entries exist, still enrich any existing definitionEn (e.g. local phrasal verb or pending offline entry)
  if (enEntries.length === 0) {
    if (!viData) return null;
    const updatedSenses = existingSenses.map((s) => {
      if (!s.definitionEn) return s;
      const hasExistingVi = Boolean(s.meaningVi.trim());
      const defVi = s.definitionVi || getTranslation(s.definitionEn);
      if (!hasExistingVi) {
        return {
          ...s,
          meaningVi: defVi || '',
          definitionVi: undefined,
          isPendingTranslation: !defVi,
        };
      }
      const isDup = defVi ? areVietnameseMeaningsEquivalent(s.meaningVi, defVi) : false;
      return {
        ...s,
        definitionVi: defVi && !isDup ? defVi : undefined,
        isPendingTranslation: false,
      };
    });
    return {
      ...viData,
      senses: updatedSenses,
    };
  }

  const lexicalViSenses: ViSense[] = [];
  const tracauSentenceSenses: ViSense[] = [];

  for (const s of existingSenses) {
    if (isPureSentenceExampleSense(s)) {
      tracauSentenceSenses.push(s);
    } else {
      lexicalViSenses.push(s);
    }
  }

  const usedViIndices = new Set<number>();
  const enhancedSenses: ViSense[] = [];
  let processedEnCount = 0;

  for (const entry of enEntries) {
    const posVi = translateEnglishPartOfSpeech(entry.partOfSpeech);
    const posKey = getCanonicalPosKey(entry.partOfSpeech);

    for (let sIdx = 0; sIdx < entry.senses.length; sIdx += 1) {
      if (processedEnCount >= MAX_EN_SENSES) break;
      processedEnCount += 1;

      const enSense = entry.senses[sIdx];
      const defVi = getTranslation(enSense.definition);
      const translatedExamples: ViExample[] = enSense.examples
        .slice(0, 2)
        .map((ex) => ({
          en: ex.en,
          vi: ex.vi || getTranslation(ex.en) || '',
        }))
        .filter((ex) => ex.en);

      // 1. Exact definitionEn match (re-hydrating an offline pending sense)
      let matchedViIdx = lexicalViSenses.findIndex(
        (vs, idx) =>
          !usedViIndices.has(idx) &&
          (getCanonicalPosKey(vs.partOfSpeech) === posKey || !vs.partOfSpeech.trim()) &&
          Boolean(vs.definitionEn) &&
          vs.definitionEn === enSense.definition
      );

      // 2. Semantic match between existing VI sense with same POS and translated EN definition
      if (matchedViIdx === -1 && defVi) {
        matchedViIdx = lexicalViSenses.findIndex(
          (vs, idx) =>
            !usedViIndices.has(idx) &&
            (getCanonicalPosKey(vs.partOfSpeech) === posKey || !vs.partOfSpeech.trim()) &&
            areVietnameseMeaningsEquivalent(vs.meaningVi, defVi)
        );
      }

      // 3. Otherwise, for the first definition of this POS, pair with first unused VI sense of same POS
      if (matchedViIdx === -1 && sIdx === 0) {
        matchedViIdx = lexicalViSenses.findIndex(
          (vs, idx) =>
            !usedViIndices.has(idx) &&
            getCanonicalPosKey(vs.partOfSpeech) === posKey
        );
      }

      if (matchedViIdx !== -1) {
        usedViIndices.add(matchedViIdx);
        const existing = lexicalViSenses[matchedViIdx];
        const hasExistingVi = Boolean(existing.meaningVi.trim());
        const existingDefVi = existing.definitionVi || defVi;
        const mergedSyns = Array.from(
          new Set([
            ...(existing.synonyms || []),
            ...(enSense.synonyms || []),
            ...(enSense.semanticRelations?.synonyms || []),
          ])
        ).slice(0, 10);
        const mergedAnts = Array.from(
          new Set([
            ...(existing.antonyms || []),
            ...(enSense.antonyms || []),
            ...(enSense.semanticRelations?.antonyms || []),
          ])
        ).slice(0, 10);
        const mergedRel = existing.semanticRelations || enSense.semanticRelations;
        const mergedLabels = Array.from(
          new Set([...(existing.labels || []), ...(enSense.labels || [])])
        );

        if (!hasExistingVi) {
          enhancedSenses.push({
            partOfSpeech: existing.partOfSpeech || posVi,
            meaningVi: existingDefVi || '',
            definitionEn: existing.definitionEn || enSense.definition,
            definitionVi: undefined,
            isPendingTranslation: !existingDefVi,
            examples: mergeExamplesDeduplicated(existing.examples, translatedExamples),
            ...(mergedSyns.length > 0 ? { synonyms: mergedSyns } : {}),
            ...(mergedAnts.length > 0 ? { antonyms: mergedAnts } : {}),
            ...(mergedRel ? { semanticRelations: mergedRel } : {}),
            ...(mergedLabels.length > 0 ? { labels: mergedLabels } : {}),
            ...(existing.isSupplemental ? { isSupplemental: true } : {}),
            ...(existing.provenance?.length ? { provenance: existing.provenance } : {}),
          });
        } else {
          const isDup = existingDefVi
            ? areVietnameseMeaningsEquivalent(existing.meaningVi, existingDefVi)
            : false;

          enhancedSenses.push({
            partOfSpeech: existing.partOfSpeech || posVi,
            meaningVi: existing.meaningVi,
            definitionEn: existing.definitionEn || enSense.definition,
            definitionVi: existingDefVi && !isDup ? existingDefVi : undefined,
            isPendingTranslation: false,
            examples: mergeExamplesDeduplicated(existing.examples, translatedExamples),
            ...(mergedSyns.length > 0 ? { synonyms: mergedSyns } : {}),
            ...(mergedAnts.length > 0 ? { antonyms: mergedAnts } : {}),
            ...(mergedRel ? { semanticRelations: mergedRel } : {}),
            ...(mergedLabels.length > 0 ? { labels: mergedLabels } : {}),
            ...(existing.isSupplemental ? { isSupplemental: true } : {}),
            ...(existing.provenance?.length ? { provenance: existing.provenance } : {}),
          });
        }
      } else {
        // Entry with English definition only (or additional API sense beyond short VI entry)
        const enSyns = Array.from(
          new Set([...(enSense.synonyms || []), ...(enSense.semanticRelations?.synonyms || [])])
        ).slice(0, 10);
        const enAnts = Array.from(
          new Set([...(enSense.antonyms || []), ...(enSense.semanticRelations?.antonyms || [])])
        ).slice(0, 10);
        enhancedSenses.push({
          partOfSpeech: posVi,
          meaningVi: defVi || '',
          definitionEn: enSense.definition,
          definitionVi: undefined,
          isPendingTranslation: !defVi,
          examples: translatedExamples,
          ...(enSyns.length > 0 ? { synonyms: enSyns } : {}),
          ...(enAnts.length > 0 ? { antonyms: enAnts } : {}),
          ...(enSense.semanticRelations ? { semanticRelations: enSense.semanticRelations } : {}),
          ...(enSense.labels?.length ? { labels: [...enSense.labels] } : {}),
          ...(enSense.isSupplemental ? { isSupplemental: true } : {}),
          ...(enSense.provenance?.length ? { provenance: enSense.provenance } : {}),
        });
      }
    }
    if (processedEnCount >= MAX_EN_SENSES) break;
  }

  // Preserve any remaining unused lexical Vietnamese senses from local/API data
  const remainingViSenses: ViSense[] = [];
  for (let i = 0; i < lexicalViSenses.length; i += 1) {
    if (usedViIndices.has(i)) continue;
    const vs = lexicalViSenses[i];
    if (vs.definitionEn && !vs.definitionVi) {
      const defVi = getTranslation(vs.definitionEn);
      if (!vs.meaningVi.trim()) {
        remainingViSenses.push({
          ...vs,
          meaningVi: defVi || '',
          definitionVi: undefined,
          isPendingTranslation: !defVi,
        });
      } else {
        const isDup = defVi ? areVietnameseMeaningsEquivalent(vs.meaningVi, defVi) : false;
        remainingViSenses.push({
          ...vs,
          definitionVi: defVi && !isDup ? defVi : undefined,
          isPendingTranslation: false,
        });
      }
    } else {
      remainingViSenses.push(vs);
    }
  }

  const finalSenses = [...remainingViSenses, ...enhancedSenses];

  // If Tra Câu returned example-sentence pairs, preserve them as examples on the first sense
  // (never as the word's meaning when real definitions exist!)
  if (finalSenses.length > 0 && tracauSentenceSenses.length > 0) {
    const tracauExamples = tracauSentenceSenses.flatMap((s) => s.examples);
    finalSenses[0] = {
      ...finalSenses[0],
      examples: mergeExamplesDeduplicated(finalSenses[0].examples, tracauExamples, 4),
    };
  } else if (finalSenses.length === 0 && tracauSentenceSenses.length > 0) {
    finalSenses.push(...tracauSentenceSenses);
  }

  if (finalSenses.length === 0) return null;

  const topRel = viData?.semanticRelations || enData?.semanticRelations;

  return {
    word: viData?.word || enData?.word || word,
    senses: finalSenses,
    sources: deduplicateSources([...(viData?.sources || []), ...(enData?.sources || [])]),
    ...(topRel ? { semanticRelations: topRel } : {}),
  };
}

/**
 * Resolves a word, phrase, idiom, or phrasal verb using:
 * 1) Local dataset (for idioms & phrasal verbs, offline-first)
 * 2) Cache adapter (IndexedDB `db.lookups` + `db.definitionTranslations`)
 * 3) Free Dictionary API / existing backend lookup endpoints + cached EN->VI definition translation
 */
export async function lookupSmartTerm(
  rawTerm: string,
  mode: DictTab,
  options?: {
    cache?: SmartLookupCacheAdapter;
    definitionCache?: DefinitionTranslationCacheAdapter;
    translateTextsFn?: TranslateTextsFn;
    fetchFn?: typeof fetch;
    lookupEnFn?: (word: string) => Promise<
      { ok: true; data: EnLookupResponse } | { ok: false; reason: string; suggestions?: string[] }
    >;
    lookupViFn?: (word: string) => Promise<
      { ok: true; data: ViLookupResponse } | { ok: false; reason: string; suggestions?: string[] }
    >;
    isOnlineFn?: () => boolean;
    localSuggestions?: string[];
  }
): Promise<SmartLookupResult> {
  const detection = detectInputType(rawTerm);
  const term = detection.normalizedTerm || normalizeLookupSpacing(rawTerm);
  const cacheKey = `${mode}:${term}`;
  const isOnline = options?.isOnlineFn
    ? options.isOnlineFn()
    : typeof navigator === 'undefined' || navigator.onLine !== false;

  const resolveOnlineEn = async (): Promise<
    { ok: true; data: EnLookupResponse } | { ok: false; reason: string; suggestions?: string[] }
  > => {
    if (options?.lookupEnFn) {
      const primary = await options.lookupEnFn(term);
      if (primary.ok) return primary;
      if (options?.fetchFn) {
        const direct = await fetchFreeDictionaryEntry(term, { fetchFn: options.fetchFn });
        if (direct.ok) return direct;
      }
      return primary;
    }
    return fetchFreeDictionaryEntry(term, { fetchFn: options?.fetchFn });
  };

  // 1. Local idiom / phrasal verb / collocation / expression dataset first (instant, works offline)
  if (detection.matchedExpression) {
    const localBuilt = buildLocalExpressionResponses(detection.matchedExpression);
    let enData: EnLookupResponse = localBuilt.enData;
    let viData: ViLookupResponse = localBuilt.viData;

    if (
      isOnline &&
      (detection.matchedExpression.kind === 'phrasalVerb' ||
        detection.matchedExpression.kind === 'idiom')
    ) {
      const remoteEn = await resolveOnlineEn();
      if (remoteEn.ok && remoteEn.data.entries.length > 0) {
        enData = {
          word: term,
          entries: [...enData.entries, ...remoteEn.data.entries],
          sources: deduplicateSources([LOCAL_DATASET_SOURCE, ...remoteEn.data.sources]),
        };
      }
    }

    if (mode === 'vi') {
      const enhanced = await enhanceVietnameseLookupWithEnglishDefinitions({
        word: term,
        viData,
        enData: enData.entries.length > 1 ? enData : null,
        definitionCache: options?.definitionCache,
        translateTextsFn: options?.translateTextsFn,
        isOnline,
      });
      if (enhanced) {
        viData = enhanced;
      }
    }

    if (options?.cache) {
      await options.cache.put({
        key: cacheKey,
        word: term,
        lang: mode,
        data: mode === 'en' ? enData : viData,
        cachedAt: Date.now(),
      });
    }

    const lexicalEnrichment = getEnglishCueLexicalEnrichment(term);
    return {
      ok: true,
      inputType: detection.inputType,
      term,
      fromCache: false,
      fromLocalDataset: true,
      matchedExpression: detection.matchedExpression,
      enData,
      viData: mode === 'vi' ? viData : null,
      ...(lexicalEnrichment ? { lexicalEnrichment } : {}),
    };
  }

  // 2. Check cache
  if (options?.cache) {
    const cached = await options.cache.get(cacheKey);
    const cachedEnForVi = mode === 'vi' ? await options.cache.get(`en:${term}`) : undefined;

    if (cached) {
      if (mode === 'en') {
        return {
          ok: true,
          inputType: detection.inputType,
          term,
          fromCache: true,
          fromLocalDataset: false,
          matchedExpression: null,
          enData: cached.data as EnLookupResponse,
          viData: null,
        };
      }

      let cachedViData = cached.data as ViLookupResponse;
      const hasPending = cachedViData.senses.some((s) => s.isPendingTranslation);

      // Re-hydrate pending definitions once back online
      if (hasPending && isOnline) {
        const enSource = (cachedEnForVi?.data as EnLookupResponse | undefined) ?? null;
        const hydrated = await enhanceVietnameseLookupWithEnglishDefinitions({
          word: term,
          viData: cachedViData,
          enData: enSource,
          definitionCache: options?.definitionCache,
          translateTextsFn: options?.translateTextsFn,
          isOnline: true,
        });
        if (hydrated) {
          cachedViData = hydrated;
          await options.cache.put({
            key: cacheKey,
            word: term,
            lang: 'vi',
            data: cachedViData,
            cachedAt: Date.now(),
          });
        }
      }

      return {
        ok: true,
        inputType: detection.inputType,
        term,
        fromCache: true,
        fromLocalDataset: false,
        matchedExpression: null,
        enData: (cachedEnForVi?.data as EnLookupResponse | undefined) ?? null,
        viData: cachedViData,
      };
    }

    // Offline fallback: if vi:term is uncached, check whether en:term IS already cached offline
    if (!isOnline && mode === 'vi' && cachedEnForVi?.data) {
      const enCached = cachedEnForVi.data as EnLookupResponse;
      const offlineBuilt = await enhanceVietnameseLookupWithEnglishDefinitions({
        word: term,
        viData: null,
        enData: enCached,
        definitionCache: options?.definitionCache,
        translateTextsFn: options?.translateTextsFn,
        isOnline: false,
      });
      if (offlineBuilt) {
        return {
          ok: true,
          inputType: detection.inputType,
          term,
          fromCache: true,
          fromLocalDataset: false,
          matchedExpression: null,
          enData: enCached,
          viData: offlineBuilt,
        };
      }
    }
  }

  // 3. Offline check before network calls
  if (!isOnline) {
    return {
      ok: false,
      inputType: detection.inputType,
      term,
      fromCache: false,
      fromLocalDataset: false,
      matchedExpression: null,
      enData: null,
      viData: null,
      reason: 'offline',
      suggestions: options?.localSuggestions || [],
    };
  }

  // 4. Online lookup
  if (mode === 'en') {
    const primaryRes = await resolveOnlineEn();

    if (primaryRes.ok) {
      if (options?.cache) {
        await options.cache.put({
          key: cacheKey,
          word: term,
          lang: 'en',
          data: primaryRes.data,
          cachedAt: Date.now(),
        });
      }
      return {
        ok: true,
        inputType: detection.inputType,
        term,
        fromCache: false,
        fromLocalDataset: false,
        matchedExpression: null,
        enData: primaryRes.data,
        viData: null,
      };
    }

    return {
      ok: false,
      inputType: detection.inputType,
      term,
      fromCache: false,
      fromLocalDataset: false,
      matchedExpression: null,
      enData: null,
      viData: null,
      reason:
        primaryRes.reason === 'not_found'
          ? 'not_found'
          : primaryRes.reason === 'offline'
          ? 'offline'
          : 'unavailable',
      suggestions:
        ('suggestions' in primaryRes ? primaryRes.suggestions : undefined) ||
        options?.localSuggestions ||
        [],
    };
  }

  // Mode: 'vi' — fetch Vietnamese API + English Dictionary API in parallel
  const cachedEnRecord = options?.cache ? await options.cache.get(`en:${term}`) : undefined;
  const [viRes, enRes] = await Promise.all([
    options?.lookupViFn
      ? options.lookupViFn(term)
      : Promise.resolve({ ok: false as const, reason: 'unavailable' as const }),
    cachedEnRecord?.data
      ? Promise.resolve({ ok: true as const, data: cachedEnRecord.data as EnLookupResponse })
      : resolveOnlineEn(),
  ]);

  const enData = enRes.ok ? enRes.data : null;
  if (enRes.ok && options?.cache && !cachedEnRecord) {
    await options.cache.put({
      key: `en:${term}`,
      word: term,
      lang: 'en',
      data: enRes.data,
      cachedAt: Date.now(),
    });
  }

  const baseViData = viRes.ok ? viRes.data : null;
  const enhancedViData = await enhanceVietnameseLookupWithEnglishDefinitions({
    word: term,
    viData: baseViData,
    enData,
    definitionCache: options?.definitionCache,
    translateTextsFn: options?.translateTextsFn,
    isOnline: true,
  });

  if (enhancedViData && enhancedViData.senses.length > 0) {
    if (options?.cache) {
      await options.cache.put({
        key: cacheKey,
        word: term,
        lang: 'vi',
        data: enhancedViData,
        cachedAt: Date.now(),
      });
    }
    return {
      ok: true,
      inputType: detection.inputType,
      term,
      fromCache: false,
      fromLocalDataset: false,
      matchedExpression: null,
      enData,
      viData: enhancedViData,
      ...(getEnglishCueLexicalEnrichment(term)
        ? { lexicalEnrichment: getEnglishCueLexicalEnrichment(term) }
        : {}),
    };
  }

  const viReason = !viRes.ok ? viRes.reason : 'not_found';
  const enReason = !enRes.ok ? enRes.reason : 'not_found';
  const finalReason =
    viReason === 'offline' || enReason === 'offline'
      ? 'offline'
      : viReason === 'not_found' || enReason === 'not_found'
      ? 'not_found'
      : 'unavailable';

  return {
    ok: false,
    inputType: detection.inputType,
    term,
    fromCache: false,
    fromLocalDataset: false,
    matchedExpression: null,
    enData: null,
    viData: null,
    reason: finalReason,
    suggestions:
      (!viRes.ok && 'suggestions' in viRes ? viRes.suggestions : undefined) ||
      (!enRes.ok && 'suggestions' in enRes ? enRes.suggestions : undefined) ||
      options?.localSuggestions ||
      [],
  };
}

// ============================================================================
// Offline Glossary + Word-by-Word Translation Fallback
// ============================================================================

const CORE_EN_VI_GLOSSARY: Record<string, string> = {
  i: 'tôi',
  me: 'tôi',
  my: 'của tôi',
  mine: 'của tôi',
  you: 'bạn',
  your: 'của bạn',
  we: 'chúng tôi',
  us: 'chúng tôi',
  our: 'của chúng tôi',
  they: 'họ',
  them: 'họ',
  their: 'của họ',
  he: 'anh ấy',
  him: 'anh ấy',
  his: 'của anh ấy',
  she: 'cô ấy',
  her: 'của cô ấy',
  it: 'nó',
  its: 'của nó',
  this: 'này',
  that: 'đó',
  these: 'những cái này',
  those: 'những cái đó',
  there: 'ở đó',
  here: 'ở đây',
  a: 'một',
  an: 'một',
  the: '(mạo từ)',
  and: 'và',
  or: 'hoặc',
  but: 'nhưng',
  because: 'bởi vì',
  so: 'vì vậy',
  if: 'nếu',
  when: 'khi',
  while: 'trong khi',
  although: 'mặc dù',
  in: 'trong',
  on: 'trên',
  at: 'tại',
  to: 'tới',
  for: 'cho',
  with: 'với',
  without: 'không có',
  from: 'từ',
  by: 'bởi',
  about: 'về',
  of: 'của',
  as: 'như',
  after: 'sau',
  before: 'trước',
  during: 'trong suốt',
  under: 'dưới',
  over: 'trên',
  between: 'giữa',
  into: 'vào trong',
  through: 'qua',
  am: 'là',
  is: 'là',
  are: 'là',
  was: 'đã là',
  were: 'đã là',
  be: 'là',
  been: 'đã từng',
  have: 'có',
  has: 'có',
  had: 'đã có',
  do: 'làm',
  does: 'làm',
  did: 'đã làm',
  not: 'không',
  can: 'có thể',
  could: 'có thể',
  will: 'sẽ',
  would: 'sẽ',
  should: 'nên',
  must: 'phải',
  may: 'có lẽ',
  might: 'có thể',
  hello: 'xin chào',
  hi: 'chào',
  name: 'tên',
  good: 'tốt',
  bad: 'tệ',
  new: 'mới',
  old: 'cũ',
  young: 'trẻ',
  younger: 'nhỏ tuổi hơn',
  older: 'lớn tuổi hơn',
  big: 'lớn',
  small: 'nhỏ',
  long: 'dài',
  short: 'ngắn',
  happy: 'vui',
  sad: 'buồn',
  easy: 'dễ',
  hard: 'khó',
  important: 'quan trọng',
  beautiful: 'đẹp',
  apple: 'quả táo',
  book: 'quyển sách',
  brother: 'anh/em trai',
  sister: 'chị/em gái',
  mother: 'mẹ',
  father: 'bố',
  parents: 'bố mẹ',
  family: 'gia đình',
  friend: 'bạn bè',
  teacher: 'giáo viên',
  student: 'học sinh',
  home: 'nhà',
  house: 'ngôi nhà',
  school: 'trường học',
  work: 'công việc',
  job: 'nghề nghiệp',
  day: 'ngày',
  today: 'hôm nay',
  yesterday: 'hôm qua',
  tomorrow: 'ngày mai',
  year: 'năm',
  last: 'trước',
  next: 'tiếp theo',
  time: 'thời gian',
  morning: 'buổi sáng',
  afternoon: 'buổi chiều',
  evening: 'buổi tối',
  night: 'ban đêm',
  week: 'tuần',
  month: 'tháng',
  english: 'tiếng Anh',
  vietnamese: 'tiếng Việt',
  language: 'ngôn ngữ',
  word: 'từ',
  sentence: 'câu',
  story: 'câu chuyện',
  music: 'âm nhạc',
  water: 'nước',
  coffee: 'cà phê',
  food: 'thức ăn',
  money: 'tiền',
  life: 'cuộc sống',
  people: 'mọi người',
  person: 'người',
  man: 'đàn ông',
  woman: 'phụ nữ',
  child: 'đứa trẻ',
  children: 'trẻ em',
  love: 'yêu',
  like: 'thích',
  want: 'muốn',
  need: 'cần',
  live: 'sống',
  learn: 'học',
  study: 'học tập',
  help: 'giúp đỡ',
  smoke: 'hút thuốc',
  smoking: 'việc hút thuốc',
  practice: 'luyện tập',
  listen: 'nghe',
  watch: 'xem',
  play: 'chơi',
  wait: 'chờ',
  walk: 'đi bộ',
  call: 'gọi',
  ask: 'hỏi',
  answer: 'trả lời',
  remember: 'nhớ',
  forget: 'quên',
  try: 'cố gắng',
  start: 'bắt đầu',
  stop: 'dừng lại',
  finish: 'hoàn thành',
  open: 'mở',
  close: 'đóng',
  turn: 'quay',
  look: 'nhìn',
  very: 'rất',
  always: 'luôn luôn',
  usually: 'thường',
  often: 'thường xuyên',
  sometimes: 'thỉnh thoảng',
  never: 'không bao giờ',
  every: 'mỗi',
  many: 'nhiều',
  much: 'nhiều',
  more: 'thêm',
  most: 'hầu hết',
  some: 'một vài',
  all: 'tất cả',
  now: 'bây giờ',
  then: 'sau đó',
  also: 'cũng',
  too: 'quá',
  only: 'chỉ',
  just: 'chỉ vừa',
  what: 'gì',
  where: 'ở đâu',
  how: 'như thế nào',
  why: 'tại sao',
  who: 'ai',
  which: 'cái nào',
  please: 'làm ơn',
  thank: 'cảm ơn',
  thanks: 'cảm ơn',
  yes: 'có',
  no: 'không',
  take: 'lấy',
  responsibility: 'trách nhiệm',
  decision: 'quyết định',
};

let cachedEnToViGlossary: Map<string, string> | null = null;
let cachedViToEnGlossary: Map<string, string> | null = null;

function cleanShortMeaning(raw: string): string {
  const firstPart = raw.split(/[;,(]/)[0]?.trim() || raw.trim();
  return firstPart;
}

function ensureOfflineGlossaries(): {
  enToVi: Map<string, string>;
  viToEn: Map<string, string>;
} {
  if (cachedEnToViGlossary && cachedViToEnGlossary) {
    return { enToVi: cachedEnToViGlossary, viToEn: cachedViToEnGlossary };
  }

  const enToVi = new Map<string, string>();
  const viToEn = new Map<string, string>();

  const registerPair = (en: string, vi: string, preferExisting = true) => {
    const cleanEn = normalizeLookupSpacing(en);
    const cleanVi = cleanShortMeaning(vi);
    if (!cleanEn || !cleanVi) return;
    if (!preferExisting || !enToVi.has(cleanEn)) {
      enToVi.set(cleanEn, cleanVi);
    }
    const normVi = cleanVi.toLowerCase();
    if (!viToEn.has(normVi)) {
      viToEn.set(normVi, cleanEn);
    }
  };

  for (const [en, vi] of Object.entries(CORE_EN_VI_GLOSSARY)) {
    registerPair(en, vi, false);
  }

  for (const v of IRREGULAR_VERBS) {
    registerPair(v.v1, v.meaningVi);
    for (const part of v.v2.split('/')) {
      registerPair(part.trim(), v.meaningVi);
    }
    for (const part of v.v3.split('/')) {
      registerPair(part.trim(), v.meaningVi);
    }
  }

  for (const pv of PHRASAL_VERBS) {
    registerPair(pv.text, pv.meaningVi, false);
  }

  for (const phraseItem of PHRASES_LIBRARY) {
    registerPair(phraseItem.phrase, phraseItem.meaningVi, false);
  }

  for (const idiom of EN_IDIOMS) {
    registerPair(idiom.text, idiom.meaning, false);
  }

  for (const q of STATIC_QUOTES) {
    for (const v of q.vocab || []) {
      registerPair(v.word, v.vi);
    }
  }

  for (const s of SHADOWING_SCRIPTS) {
    for (const v of s.keyVocab || []) {
      registerPair(v.word, v.vi);
    }
  }

  for (const st of STATIC_STORIES) {
    for (const v of st.keyVocab || []) {
      registerPair(v.word, v.vi);
    }
  }

  cachedEnToViGlossary = enToVi;
  cachedViToEnGlossary = viToEn;
  return { enToVi, viToEn };
}

function lookupOfflineWordMeaning(word: string, enToVi: Map<string, string>): string | null {
  const lower = word.toLowerCase();
  if (enToVi.has(lower)) return enToVi.get(lower)!;

  const candidates: string[] = [];
  if (lower.endsWith("'s") && lower.length > 3) candidates.push(lower.slice(0, -2));
  if (lower.endsWith('ies') && lower.length > 4) candidates.push(`${lower.slice(0, -3)}y`);
  if (lower.endsWith('es') && lower.length > 3) candidates.push(lower.slice(0, -2));
  if (lower.endsWith('s') && lower.length > 3) candidates.push(lower.slice(0, -1));
  if (lower.endsWith('ied') && lower.length > 4) candidates.push(`${lower.slice(0, -3)}y`);
  if (lower.endsWith('ed') && lower.length > 4) {
    candidates.push(lower.slice(0, -2), lower.slice(0, -1));
  }
  if (lower.endsWith('ing') && lower.length > 5) {
    candidates.push(lower.slice(0, -3), `${lower.slice(0, -3)}e`);
  }
  if (lower.endsWith('er') && lower.length > 4) {
    candidates.push(lower.slice(0, -2), lower.slice(0, -1));
  }

  for (const cand of candidates) {
    if (enToVi.has(cand)) return enToVi.get(cand)!;
  }
  return null;
}

/**
 * Word-by-word translation fallback used ONLY when natural translation is unavailable (offline or API failure).
 * Preserves punctuation, word order, and matches multi-word phrasal verbs / idioms where possible.
 */
export async function translateWordByWordFallback(
  text: string,
  direction: 'en-vi' | 'vi-en',
  options?: {
    onlineWordLookup?: (word: string) => Promise<string | null>;
  }
): Promise<WordByWordTranslationResult> {
  const { enToVi, viToEn } = ensureOfflineGlossaries();
  const rawParagraphs = text
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter(Boolean);

  const paragraphs: TranslationParagraph[] = [];
  const tokensByParagraph: WordByWordToken[][] = [];

  for (const para of rawParagraphs) {
    const rawParts = para.match(/[A-Za-zÀ-ỹ0-9'-]+|[^A-Za-zÀ-ỹ0-9'-]+/g) || [para];
    const tokenPairs: WordByWordToken[] = [];

    if (direction === 'en-vi') {
      // Precompute expression spans by character position on normalized/original text
      let i = 0;
      while (i < rawParts.length) {
        const part = rawParts[i];
        if (!/[A-Za-z0-9]/.test(part)) {
          tokenPairs.push({ source: part, target: part, kind: 'punctuation' });
          i += 1;
          continue;
        }

        // Try 2-3 word phrasal verb / expression window starting at current word
        let matchedSpanParts = 0;
        let matchedTarget: string | null = null;

        for (const wordCount of [4, 3, 2]) {
          const collectedWords: string[] = [];
          let endIdx = i;
          while (endIdx < rawParts.length && collectedWords.length < wordCount) {
            const p = rawParts[endIdx];
            if (/[A-Za-z0-9]/.test(p)) {
              collectedWords.push(p);
            } else if (!/^\s+$/.test(p)) {
              break;
            }
            endIdx += 1;
          }
          if (collectedWords.length === wordCount) {
            const candidateText = collectedWords.join(' ');
            const exprHit = findExactLocalExpression(normalizeLookupSpacing(candidateText));
            if (exprHit) {
              matchedSpanParts = endIdx - i;
              matchedTarget = cleanShortMeaning(exprHit.meaningVi);
              break;
            }
          }
        }

        if (matchedSpanParts > 0 && matchedTarget) {
          const sourceSpan = rawParts.slice(i, i + matchedSpanParts).join('');
          tokenPairs.push({ source: sourceSpan, target: matchedTarget, kind: 'expression' });
          i += matchedSpanParts;
          continue;
        }

        let meaning = lookupOfflineWordMeaning(part, enToVi);
        if (!meaning && options?.onlineWordLookup) {
          meaning = await options.onlineWordLookup(part.toLowerCase());
        }

        if (meaning) {
          tokenPairs.push({ source: part, target: meaning, kind: 'word' });
        } else {
          tokenPairs.push({ source: part, target: part, kind: 'unknown' });
        }
        i += 1;
      }
    } else {
      // vi-en word-by-word fallback
      for (const part of rawParts) {
        if (!/[A-Za-zÀ-ỹ0-9]/.test(part)) {
          tokenPairs.push({ source: part, target: part, kind: 'punctuation' });
          continue;
        }
        const hit = viToEn.get(part.toLowerCase());
        if (hit) {
          tokenPairs.push({ source: part, target: hit, kind: 'word' });
        } else {
          tokenPairs.push({ source: part, target: part, kind: 'unknown' });
        }
      }
    }

    const reconstructed = tokenPairs
      .map((t) => t.target)
      .join('')
      .replace(/\s+([,.;!?])/g, '$1')
      .trim();

    paragraphs.push({
      source: para,
      target: reconstructed || para,
    });
    tokensByParagraph.push(tokenPairs);
  }

  return {
    paragraphs,
    tokensByParagraph,
    isWordByWord: true,
    notice: WORD_BY_WORD_NOTICE,
  };
}
