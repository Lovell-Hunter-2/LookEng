export type DictTab = 'en' | 'vi';
export type ThemeMode = 'light' | 'dark' | 'system';
export type FontSizeMode = 'S' | 'M' | 'L';
export type AiProvider = 'gemini' | 'groq' | 'openrouter';

export interface DictSource {
  name: string;
  url: string;
  license: string;
}

export interface SenseSourceProvenance {
  sourceId: string;
  sourceRepo: string;
  sourceRecordId?: string;
  license: string;
  legalHoldStatus?: string;
  ownerPrivateUseOverride?: boolean;
  originalMeaning?: string;
  normalizedComparisonKey?: string;
}

export interface PronunciationInfo {
  ipa: string | null;
  audio: string | null;
}

export interface SemanticRelations {
  synonyms?: string[];
  antonyms?: string[];
  hypernyms?: string[];
  hyponyms?: string[];
  meronyms?: string[];
  holonyms?: string[];
  related?: string[];
}

export type TranslationStatus =
  | 'SOURCE_VERIFIED'
  | 'MODEL_TRANSLATED'
  | 'HUMAN_REVIEW_REQUIRED'
  | 'PENDING';

export interface DomainMetaSummary {
  domainId: string;
  domainLabelEn?: string;
  domainLabelVi?: string;
  subdomain?: string | null;
  subdomainLabelEn?: string | null;
  subdomainLabelVi?: string | null;
  entryKind?: string | null;
  licenseTier?: string | null;
  abbreviationFor?: string | null;
  sourceReliability?: string | null;
  notationOrFormula?: string | null;
}

export interface EnExample {
  en: string;
  vi: string | null;
}

export interface EnSense {
  definition: string;
  examples: EnExample[];
  synonyms: string[];
  antonyms?: string[];
  labels: string[];
  semanticRelations?: SemanticRelations;
  isSupplemental?: boolean;
  domainMeta?: DomainMetaSummary;
  translationStatus?: TranslationStatus;
  reviewReasons?: string[];
  provenance?: SenseSourceProvenance[];
}

export interface EnEntry {
  partOfSpeech: string;
  pronunciations: {
    uk: PronunciationInfo;
    us: PronunciationInfo;
  };
  senses: EnSense[];
}

export interface EnLookupResponse {
  word: string;
  entries: EnEntry[];
  sources: DictSource[];
  semanticRelations?: SemanticRelations;
}

export interface ViExample {
  en: string;
  vi: string;
}

export interface ViSense {
  partOfSpeech: string;
  meaningVi: string;
  definitionEn?: string;
  definitionVi?: string;
  isPendingTranslation?: boolean;
  examples: ViExample[];
  synonyms?: string[];
  antonyms?: string[];
  semanticRelations?: SemanticRelations;
  labels?: string[];
  isSupplemental?: boolean;
  domainMeta?: DomainMetaSummary;
  translationStatus?: TranslationStatus;
  reviewReasons?: string[];
  provenance?: SenseSourceProvenance[];
}

export interface ViLookupResponse {
  word: string;
  senses: ViSense[];
  sources: DictSource[];
  semanticRelations?: SemanticRelations;
}

export interface AiExplainWord {
  simple: string;
  vi: string;
  examples: Array<{ en: string; vi: string }>;
  provider?: string;
}

export interface AiMoreExamples {
  examples: Array<{ en: string; vi: string }>;
  provider?: string;
}

export type GrammarExerciseType = 'multiple-choice' | 'fill-blank' | 'sentence-order';

export interface GrammarExercise {
  id: string;
  type: GrammarExerciseType;
  question: string;
  options?: string[];
  tokens?: string[];
  answer: string;
  explanation: string;
}

export interface GrammarComparisonRow {
  aspect: string;
  left: string;
  right: string;
}

export interface GrammarComparisonTable {
  leftLabel: string;
  rightLabel: string;
  rows: GrammarComparisonRow[];
}

export interface GrammarSection {
  heading: string;
  body: string;
  formulas: string[];
  examples: Array<{ en: string; vi: string }>;
  commonMistakes: string[];
}

export interface GrammarContent {
  id?: string;
  titleEn?: string;
  titleVi?: string;
  category?: string;
  level?: string;
  summary: string;
  signals?: string[];
  sections: GrammarSection[];
  specialCases?: string[];
  comparisonTable?: GrammarComparisonTable;
  relatedTopics?: number[];
  exercises?: GrammarExercise[];
  provider?: string;
  isAi?: boolean;
}

export interface GrammarTopicMeta {
  id: number;
  title: string;
  category: string;
}

export interface SentencePatternMeta {
  order: number;
  id: string;
  title: string;
  topicIds?: number[];
  coreId?: string;
  route?: string;
}

export interface GrammarLibraryDataset {
  topics: GrammarTopicMeta[];
  sentencePatterns: SentencePatternMeta[];
}

export type StoryLevel = 'A2' | 'A2+' | 'B1' | 'B2' | 'C1';
export type StorySourceType = 'public-domain' | 'adaptation' | 'original';

export interface StoryParagraph {
  en: string;
  vi: string;
}

export interface StoryVocabItem {
  word: string;
  vi: string;
}

export interface StoryItem {
  id: string;
  category: StoryCategory;
  title: string;
  titleVi?: string;
  level?: StoryLevel;
  sourceType?: StorySourceType;
  genre?: string;
  topic?: string;
  author?: string;
  sourceNote?: string;
  summary?: string;
  keyVocab?: StoryVocabItem[];
  paragraphs: StoryParagraph[];
  isAi?: boolean;
  createdAt?: number;
}

export type StoryCategory =
  | 'Truyện ngắn'
  | 'Truyện cổ tích'
  | 'Truyện cười'
  | 'Truyện ngụ ngôn'
  | 'Bài luận mẫu'
  | 'Báo song ngữ'
  | 'Châm ngôn hay';

export type QuoteCategory =
  | 'Wisdom & Life'
  | 'Learning & Growth'
  | 'Courage & Resilience'
  | 'Friendship & Kindness'
  | 'Love & Relationships'
  | 'Time & Patience'
  | 'Creativity & Thinking'
  | 'Work & Success'
  | 'Happiness & Gratitude'
  | 'Nature & Simplicity';

export type QuoteType = 'direct' | 'proverb' | 'paraphrase' | 'adapted' | 'original';

export type QuoteAttributionStatus =
  | 'verified'
  | 'adapted'
  | 'paraphrase'
  | 'proverb'
  | 'unverified'
  | 'original';

export interface QuoteVocabEntry {
  word: string;
  ipa: string;
  pos: string;
  vi: string;
}

export interface QuoteItem {
  id: string;
  en: string;
  author: string;
  vi: string;
  vocab: QuoteVocabEntry[];
  category?: QuoteCategory;
  tags?: string[];
  level?: StoryLevel;
  source?: string;
  quoteType?: QuoteType;
  attributionStatus?: QuoteAttributionStatus;
  attributionNote?: string;
  explanationEn?: string;
  explanationVi?: string;
  usefulExpression?: string;
  isAi?: boolean;
}

export interface ProverbItem {
  id: string;
  en: string;
  vi: string;
  meaning: string;
  example: {
    en: string;
    vi: string;
  };
  category?: QuoteCategory;
  level?: StoryLevel;
}

export interface IdiomItem {
  id: string;
  text: string;
  meaning: string;
  literal?: string;
  example: {
    en: string;
    vi: string;
  };
  type: 'en' | 'vi';
}

export type IrregularVerbPattern =
  | 'all_same'
  | 'v2_v3_same'
  | 'v1_v3_same'
  | 'all_different'
  | 'variants';

export interface IrregularVerb {
  v1: string;
  v2: string;
  v3: string;
  ipa?: string;
  meaningVi: string;
  patternGroup?: IrregularVerbPattern;
  example?: {
    en: string;
    vi: string;
  };
}

export interface ReferenceExample {
  en: string;
  vi: string;
  focusWord?: string;
}

export interface ReferenceItem {
  id: string;
  order: number;
  title: string;
  subtitle?: string;
  explanation: string;
  patterns?: Array<{ rule: string; examples: string[] }>;
  examples: ReferenceExample[];
  linkToIrregular?: boolean;
}

export interface StressRuleItem {
  id: number;
  rule: string;
  examples: string[];
}

export interface SuffixPronunciationExample {
  word: string;
  ipa: string;
}

export interface SuffixPronunciationRule {
  sound: string;
  condition: string;
  examples: SuffixPronunciationExample[];
}

export interface IpaChartEntry {
  symbol: string;
  example: string;
  vi: string;
}

export interface PronunciationLibraryData {
  stressRules: StressRuleItem[];
  sEsRules: SuffixPronunciationRule[];
  edRules: SuffixPronunciationRule[];
  ipaChart: {
    vowels: IpaChartEntry[];
    consonants: IpaChartEntry[];
  };
}

export type KnowledgeModuleId =
  | 'grammar'
  | 'irregularVerbs'
  | 'partsOfSpeech'
  | 'pronunciation'
  | 'idioms'
  | 'proverbs'
  | 'quotes'
  | 'stories'
  | 'shadowing'
  | 'phrases';

export interface KnowledgeModuleSummary {
  id: KnowledgeModuleId;
  name: string;
  dataFiles: string[];
  totalItems: number;
  readyItems: number;
  status: 'complete' | 'partial' | 'missing';
}

export interface KnowledgeLibraryOverview {
  version: string;
  offlineReady: boolean;
  modules: KnowledgeModuleSummary[];
}

export interface TranslationParagraph {
  source: string;
  target: string;
}

export interface ServerHealth {
  ok: boolean;
  sources: {
    tracau: boolean;
    dictionaryapi: boolean;
    wiktionary: boolean;
    mymemory?: boolean;
  };
  ai: AiProvider[];
}

export interface ToastMessage {
  id: string;
  text: string;
  tone?: 'info' | 'success' | 'danger';
}

export interface LocalWordTranslation {
  word: string;
  meaningVi: string;
  ipa?: string;
  pos?: string;
  note?: string;
  fallbackWord?: string;
}

export interface PhrasalVerbItem {
  id: string;
  text: string;
  ipa?: string;
  meaningVi: string;
  meaningEn: string;
  separable?: boolean;
  synonyms?: string[];
  verbForms?: string[];
  example: {
    en: string;
    vi: string;
  };
}

export type PhraseType = 'phrasal verb' | 'collocation' | 'expression';

export interface PhraseEntry {
  id: string;
  phrase: string;
  type: PhraseType;
  level: StoryLevel;
  meaningVi: string;
  definitionEn: string;
  exampleEn: string;
  exampleVi: string;
  topic: string;
  source: string;
  partOfSpeech?: string;
  ipa?: string;
  separable?: boolean;
  transitivity?: 'transitive' | 'intransitive' | 'both';
  synonyms?: string[];
  patterns?: string[];
  verbForms?: string[];
}

export interface PhrasesLibraryStats {
  totalPhrases: number;
  byType: Record<PhraseType, number>;
  byLevel: Record<StoryLevel, number>;
  topics: string[];
}

export type SmartInputType =
  | 'word'
  | 'phrase'
  | 'idiom'
  | 'phrasalVerb'
  | 'collocation'
  | 'expression'
  | 'sentence'
  | 'paragraph';

export interface DetectedExpressionSense {
  id: string;
  level?: StoryLevel;
  meaningVi: string;
  meaningEn?: string;
  literal?: string;
  ipa?: string;
  synonyms?: string[];
  topic?: string;
  partOfSpeech?: string;
  separable?: boolean;
  transitivity?: 'transitive' | 'intransitive' | 'both';
  separabilityLabel?: 'separable' | 'inseparable' | 'intransitive';
  register?: string;
  group?: string;
  similar?: string[];
  patterns?: string[];
  example?: {
    en: string;
    vi: string;
  };
  source?: string;
}

export interface DetectedExpressionMatch {
  id: string;
  kind: 'idiom' | 'phrasalVerb' | 'collocation' | 'expression' | 'phrase';
  term: string;
  matchedText: string;
  meaningVi: string;
  meaningEn?: string;
  literal?: string;
  ipa?: string;
  synonyms?: string[];
  level?: StoryLevel;
  topic?: string;
  partOfSpeech?: string;
  separable?: boolean;
  transitivity?: 'transitive' | 'intransitive' | 'both';
  separabilityLabel?: 'separable' | 'inseparable' | 'intransitive';
  register?: string;
  similar?: string[];
  baseVerb?: string;
  patterns?: string[];
  example?: {
    en: string;
    vi: string;
  };
  senses?: DetectedExpressionSense[];
  sourceAttribution?: 'local' | 'englishcue' | 'combined';
}

export interface EnglishCueCollocationItem {
  id: string;
  collocation: string;
  level: string;
  meaning: string;
  example: string;
}

export interface EnglishCueCollocationGroup {
  group: string;
  items: EnglishCueCollocationItem[];
}

export interface EnglishCueHeadwordCollocations {
  headword: string;
  normalizedHeadword: string;
  kind: string;
  url: string;
  groups: EnglishCueCollocationGroup[];
}

export interface EnglishCueConfusedWordItem {
  id: string;
  word: string;
  normalizedWord: string;
  partOfSpeech: string;
  meaning: string;
  example: string;
}

export interface EnglishCueConfusedWordGroup {
  pair: string;
  level: string;
  tip: string;
  url: string;
  words: EnglishCueConfusedWordItem[];
}

export interface EnglishCueVerbFormsInfo {
  verb: string;
  thirdPerson: string;
  pastSimple: string;
  pastParticiple: string;
  ingForm: string;
  irregular: boolean;
  level: string;
  meaning: string;
  url: string;
}

export interface EnglishCueLexicalEnrichment {
  baseVerb?: string;
  separabilityTypes?: Array<'separable' | 'inseparable' | 'intransitive'>;
  registerLabels?: string[];
  similarExpressions?: string[];
  cefrLevel?: string;
  collocations?: EnglishCueHeadwordCollocations | null;
  confusedWordGroups?: EnglishCueConfusedWordGroup[];
  verbForms?: EnglishCueVerbFormsInfo | null;
  topicTags?: Array<{ topic: string; level: string }>;
}

export interface InputDetectionResult {
  inputType: SmartInputType;
  rawText: string;
  trimmedText: string;
  normalizedTerm: string;
  matchedExpression: DetectedExpressionMatch | null;
  detectedExpressions: DetectedExpressionMatch[];
}

export type VocabEntryType = 'word' | 'phrasal verb' | 'collocation' | 'expression';

export type VocabLearningStatus = 'new' | 'learning' | 'reviewing' | 'mastered';

export type VocabSourceKind =
  | 'dictionary'
  | 'reading'
  | 'shadowing'
  | 'quote'
  | 'phrase'
  | 'idiom'
  | 'proverb'
  | 'grammar'
  | 'irregular-verb'
  | 'manual'
  | 'favorite'
  | 'list';

export interface VocabSourceReference {
  kind: VocabSourceKind;
  sourceId?: string;
  label: string;
  contextSnippet?: string;
  route?: string;
  addedAt: number;
}

export interface VocabExamplePair {
  en: string;
  vi?: string;
  source?: string;
}

export interface VocabPronunciation {
  ipa?: string | null;
  audio?: string | null;
}

export interface VocabEntry {
  id: string;
  term: string;
  normalizedTerm: string;
  type: VocabEntryType;
  meaningVi: string;
  definitionEn?: string;
  pronunciation?: string;
  ukPronunciation?: VocabPronunciation;
  usPronunciation?: VocabPronunciation;
  partOfSpeech?: string;
  exampleEn?: string;
  exampleVi?: string;
  examples?: VocabExamplePair[];
  level?: StoryLevel;
  topic?: string;
  notes?: string;
  isFavorite?: boolean;
  learningStatus: VocabLearningStatus;
  createdAt: number;
  updatedAt: number;
  lastReviewedAt?: number;
  nextReviewAt: number;
  reviewCount: number;
  correctCount: number;
  incorrectCount: number;
  ease: number;
  interval: number;
  reps: number;
  lapses: number;
  sourceReferences: VocabSourceReference[];
  legacyCardKey?: string;
}

export type LearningActivityCategory =
  | 'vocab'
  | 'phrase_idiom'
  | 'shadowing'
  | 'reading'
  | 'quote_other';

export type LearningActivityType =
  | 'vocab_review'
  | 'vocab_new'
  | 'verb_learn'
  | 'phrase_learn'
  | 'idiom_learn'
  | 'shadowing_sentence'
  | 'shadowing_lesson'
  | 'reading_complete'
  | 'quote_learn'
  | 'grammar_learn';

export interface LearningActivityRecord {
  id: string; // `${day}::${activityType}::${dedupKey}`
  day: string; // Local calendar date YYYY-MM-DD
  activityType: LearningActivityType;
  category: LearningActivityCategory;
  dedupKey: string;
  points: number;
  label?: string;
  createdAt: number;
}

