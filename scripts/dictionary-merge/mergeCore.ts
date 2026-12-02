import { createHash } from 'node:crypto';

export type SourceRepoKey = 'koreader-en-vi' | 'thichhoc-dict' | 'skypediacode-en-vi';

export type CanonicalPos =
  | 'noun'
  | 'proper_noun'
  | 'verb'
  | 'phrasal_verb'
  | 'adjective'
  | 'adverb'
  | 'pronoun'
  | 'preposition'
  | 'conjunction'
  | 'interjection'
  | 'determiner'
  | 'numeral'
  | 'idiom'
  | 'phrase'
  | 'abbreviation'
  | 'prefix'
  | 'suffix'
  | 'affix'
  | 'particle'
  | 'article'
  | 'other';

export type SourceMethod = 'wiktionary' | 'llm' | 'physics_curated' | 'legacy_db' | 'other';
export type LlmConfidence = 'high' | 'medium' | 'low';
export type LegalHoldStatus = 'cc_by_sa_4_0_compatible' | 'unresolved_ovdp_gplv2_and_hnd_hold';

export type QualityFlagCode =
  | 'SKY-01_SYNTHETIC_TEMPLATE_EXAMPLE'
  | 'SKY-02_IPA_SYNTHETIC_G2P_UNKNOWN'
  | 'SKY-03_EMPTY_OR_CORRUPTED_MEANING'
  | 'SKY-04_COARSE_OR_ANOMALOUS_POS'
  | 'SKY-05_WIKI_DOMAIN_MARKUP_CLEANED'
  | 'SKY-06_UNBALANCED_BRACKETS'
  | 'SKY-07_NON_VIETNAMESE_OR_UNACCENTED'
  | 'SKY-08_UNRESOLVED_PROVENANCE_HOLD'
  | 'THI-01_UNALIGNED_GLOSS_EN'
  | 'THI-02_LLM_HIGH_CONFIDENCE'
  | 'THI-02_LLM_MEDIUM_CONFIDENCE'
  | 'THI-02_LLM_LOW_CONFIDENCE'
  | 'THI-03_ADV_INFLECTION_LEAK'
  | 'THI-04_SELF_ECHO_WITH_DEF'
  | 'THI-05_UNACCENTED_VIETNAMESE'
  | 'THI-06_ATTRIBUTION_META_RECORD'
  | 'KOR-01_CASE_COLLISION_PRESERVED'
  | 'KOR-02_SELF_ECHO_WITH_DEF'
  | 'KOR-03_BRAILLE_VARIANT_EXCLUDED'
  | 'KOR-04_ARCHAIC_OR_OVERGENERATED_VARIANT'
  | 'KOR-05_UNTAGGED_POS'
  | 'KOR-06_LOCAL_COMMIT_NOT_OFFICIAL_RELEASE'
  | 'MRG-01_IPA_DIALECT_OR_VARIANT_CONFLICT'
  | 'MRG-02_POS_PROMOTED_PROPER_NOUN'
  | 'MRG-03_ISOLATED_OUTLIER_MEANING'
  | 'MRG-04_CROSS_SOURCE_POS_DISAGREEMENT';

export interface ExtractedSourceRecord {
  id: string;
  headword: string;
  normalizedHeadword: string;
  partOfSpeech: string | null;
  level?: string | null;
  meaningVi: string;
  definitionEn: string | null;
  exampleEn: string | null;
  exampleVi: string | null;
  ipa: string | null;
  variants: string[];
  source: {
    repository: string;
    license: string;
  };
}

export interface RawThichHocEntry {
  id: string;
  lang?: string;
  headword: string;
  pos?: string;
  pron?: string | null;
  inflections?: string[];
  gloss_en?: string[];
  senses_vi?: string[];
  senses_en?: string[];
  freq_tier?: number | null;
  freq?: number | null;
  source?: string;
  extra?: {
    llm_confidence?: string;
    tag?: string;
    [key: string]: unknown;
  };
}

export interface ThichHocRejoinResult {
  matched: boolean;
  ambiguous: boolean;
  rawEntryId: string | null;
  senseIndex: number;
  sourceTag: string | null;
  sourceMethod: SourceMethod;
  llmConfidence: LlmConfidence | null;
  freqTier: number | null;
  freq: number | null;
  alignedDefinitionEn: string | null;
  unalignedDefinitionsEn: string[];
  alignmentStatus:
    | 'exact_senses_en'
    | 'single_vi_single_gloss'
    | 'unaligned_multi_gloss_or_multi_vi'
    | 'no_english_def'
    | 'meta_record'
    | 'unmatched';
}

export interface SkypediaPronunciationMeta {
  ipa: string;
  region: 'uk' | 'us' | 'general';
  rawRegion: string | null;
}

export interface CleanedSenseRecord {
  sourceRepo: SourceRepoKey;
  sourceRecordId: string;
  license: string;
  legalHoldStatus: LegalHoldStatus;
  recordType: 'lexical' | 'attribution_meta';
  headword: string;
  normalizedHeadword: string;
  partOfSpeech: CanonicalPos | null;
  originalPartOfSpeech: string | null;
  meaningVi: string;
  rawMeaningVi: string;
  definitionEn: string | null;
  unalignedDefinitionsEn: string[];
  exampleEn: string | null;
  exampleQualityTier: 'curated_physics' | 'natural_or_unverified' | 'synthetic_template' | null;
  isSyntheticExample: boolean;
  ipa: string | null;
  ipaRegion: 'uk' | 'us' | 'general' | null;
  rawIpaRegion: string | null;
  isSyntheticG2P: boolean | 'unknown';
  variants: string[];
  sourceMethod: SourceMethod;
  llmConfidence: LlmConfidence | null;
  freqTier: number | null;
  freq: number | null;
  isSelfEchoMeaning: boolean;
  flags: QualityFlagCode[];
}

export interface QuarantinedRecord {
  sourceRepo: SourceRepoKey;
  sourceRecordId: string;
  headword: string;
  normalizedHeadword: string;
  partOfSpeech: string | null;
  quarantineScope: 'record' | 'inflection';
  reasonCode: QualityFlagCode;
  detail: string;
  rawValue: string;
}

export interface CanonicalPronunciation {
  ipa: string;
  phonemicNormalized: string;
  region: 'uk' | 'us' | 'general';
  rawRegions: string[];
  sourceRepos: SourceRepoKey[];
  sourceRecordIds: string[];
  isSyntheticG2P: boolean | 'unknown';
}

export interface CanonicalExample {
  textEn: string;
  textVi: string | null;
  sourceRepo: SourceRepoKey;
  sourceRecordId: string;
  qualityTier: 'curated_physics' | 'natural_or_unverified' | 'synthetic_template';
  isSyntheticExample: boolean;
}

export interface CanonicalVietnameseGloss {
  text: string;
  rawText: string;
  sourceRepo: SourceRepoKey;
  sourceRecordId: string;
  trustTier: number;
  isPrimary: boolean;
  isSelfEchoMeaning: boolean;
}

export interface CanonicalEnglishDefinition {
  text: string;
  sourceRepo: SourceRepoKey;
  sourceRecordId: string;
  alignmentStatus: string;
}

export interface ConfidenceProvenanceItem {
  sourceRepo: SourceRepoKey;
  sourceRecordId: string;
  sourceMethod: SourceMethod;
  llmConfidence: LlmConfidence | null;
}

export interface CanonicalSourceRef {
  sourceRepo: SourceRepoKey;
  sourceRecordId: string;
  license: string;
  originalPartOfSpeech: string | null;
  legalHoldStatus: LegalHoldStatus;
  sourceMethod: SourceMethod;
  llmConfidence: LlmConfidence | null;
  flags: QualityFlagCode[];
}

export interface CanonicalSense {
  id: string;
  meaningVi: string;
  vietnameseMeanings: CanonicalVietnameseGloss[];
  definitionEn: string | null;
  englishDefinitions: CanonicalEnglishDefinition[];
  unalignedDefinitionsEn: string[];
  examples: CanonicalExample[];
  agreementCount: number;
  trustTier: number;
  confidenceProvenance: ConfidenceProvenanceItem[];
  sourceRefs: CanonicalSourceRef[];
  qualityFlags: QualityFlagCode[];
  isSelfEchoMeaning: boolean;
  isIsolatedOutlier: boolean;
}

export interface CanonicalEntry {
  id: string;
  recordType: 'lexical' | 'attribution_meta';
  originalId?: string;
  headword: string;
  normalizedHeadword: string;
  displayForms: string[];
  headwordAliases: string[];
  partOfSpeech: CanonicalPos | null;
  originalPartOfSpeech: string[];
  senses: CanonicalSense[];
  pronunciations: CanonicalPronunciation[];
  sourceRefs: CanonicalSourceRef[];
  qualityFlags: QualityFlagCode[];
  legalHoldStatuses: LegalHoldStatus[];
  containsUnresolvedProvenance: boolean;
  freqTier: number | null;
  freq: number | null;
  license: string;
}

export type InflectionQualityTier = 'canonical' | 'broad_lookup';
export type InflectionVariantType =
  | 'regular_or_irregular_inflection'
  | 'shared_inflection'
  | 'archaic_or_dialectal'
  | 'rule_overgenerated'
  | 'multiword_alias'
  | 'non_ascii_variant';

export interface CanonicalInflection {
  id: string;
  normalizedVariant: string;
  displayVariant: string;
  normalizedLemma: string;
  displayLemma: string;
  canonicalEntryId: string;
  partOfSpeech: CanonicalPos | null;
  sourceRepo: SourceRepoKey;
  sourceRecordIds: string[];
  qualityTier: InflectionQualityTier;
  variantType: InflectionVariantType;
  provenanceRule: string;
  qualityFlags: QualityFlagCode[];
  legalHoldStatus: LegalHoldStatus;
}

const VALID_CANONICAL_POS = new Set<string>([
  'noun',
  'proper_noun',
  'verb',
  'phrasal_verb',
  'adjective',
  'adverb',
  'pronoun',
  'preposition',
  'conjunction',
  'interjection',
  'determiner',
  'numeral',
  'idiom',
  'phrase',
  'abbreviation',
  'prefix',
  'suffix',
  'affix',
  'particle',
  'article',
  'other',
]);

const THICH_HOC_POS_MAP: Record<string, CanonicalPos> = {
  n: 'noun',
  noun: 'noun',
  v: 'verb',
  verb: 'verb',
  adj: 'adjective',
  adjective: 'adjective',
  adv: 'adverb',
  adverb: 'adverb',
};

const VI_DIACRITIC_RE =
  /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ]/;

export const BRAILLE_RE = /[\u2800-\u28FF]/;

// Exact documented synthetic template frames empirically observed in skypediacode-en-vi
const SYNTHETIC_EXAMPLE_TEMPLATES: readonly RegExp[] = [
  /^(?:She|He) saw the .+ yesterday\.$/i,
  /^The .+ played a key role\.$/i,
  /^They discussed the .+ today\.$/i,
  /^The .+ was useful in class\.$/i,
  /^The .+ was important at work\.$/i,
  /^He kept the .+ on the desk\.$/i,
  /^An? .+ helped the team\.$/i,
  /^The .+ appeared in the report\.$/i,
  /^They worked .+ all day\.$/i,
  /^She spoke .+ during the meeting\.$/i,
  /^I read the note .+\.$/i,
  /^She answered .+ and smiled\.$/i,
  /^Her answer seemed .+ to me\.$/i,
  /^The team finished .+ and left\.$/i,
  /^The .+ result helped everyone\.$/i,
  /^He moved .+ through the crowd\.$/i,
  /^His voice stayed .+ all night\.$/i,
  /^The room felt .+ after cleaning\.$/i,
  /^The plan looked .+ in practice\.$/i,
  /^He learned to .+ the tool\.$/i,
  /^The team had to .+ the system\.$/i,
  /^They .+ the data carefully\.$/i,
  /^The .+ option was chosen\.$/i,
  /^Please .+ the note for me\.$/i,
  /^He will .+ the files later\.$/i,
  /^She tried to .+ the issue(?:\s+quickly)?\.$/i,
  /^We can .+ the result quickly\.$/i,
  /^He kept the .+ in a drawer\.$/i,
  /^She saw the .+ near the door\.$/i,
  /^He left .+ after lunch\.$/i,
  /^The .+ was mentioned in the report\.$/i,
  /^People say .+ in old texts\.$/i,
  /^He used .+ in the letter\.$/i,
  /^The old form .+ appears in texts\.$/i,
  /^The word .+ was common long ago\.$/i,
  /^The phrase .+ still sounds natural\.$/i,
  /^He can .+ the file later\.$/i,
  /^They will .+ the report tomorrow\.$/i,
  /^The .+ sounded clear\.$/i,
  /^The word .+ is used in English\.$/i,
  /^The prefix .+ appears in many words\.$/i,
  /^The suffix .+ appears in many words\.$/i,
  /^The astronomer tracked .+ across the sky\.$/i,
  /^This .+ example shows how it works\.$/i,
];

// Genuine gradable flat or irregular adverbs whose -er/-est forms are valid English adverbial comparatives/superlatives.
// Used to filter LemmInflect POS-leak comparatives emitted on adverbs (e.g. ad->adder, aft->after, by->bier, fore->forest).
export const VALID_GRADABLE_ADVERB_LEMMAS = new Set<string>([
  'badly',
  'bright',
  'clean',
  'clear',
  'close',
  'dear',
  'deep',
  'direct',
  'early',
  'easy',
  'fain',
  'fair',
  'far',
  'fast',
  'fine',
  'firm',
  'flat',
  'fresh',
  'full',
  'hard',
  'heavy',
  'high',
  'jolly',
  'just',
  'late',
  'lief',
  'light',
  'little',
  'long',
  'loose',
  'loud',
  'low',
  'mellow',
  'mighty',
  'much',
  'near',
  'new',
  'nigh',
  'often',
  'plain',
  'quick',
  'quiet',
  'real',
  'right',
  'rough',
  'round',
  'scarce',
  'sharp',
  'sheer',
  'short',
  'slow',
  'small',
  'smart',
  'smooth',
  'soft',
  'soon',
  'sound',
  'square',
  'stark',
  'steady',
  'steep',
  'stiff',
  'still',
  'straight',
  'strong',
  'sure',
  'sweet',
  'thick',
  'thin',
  'tight',
  'warm',
  'well',
  'wide',
  'wild',
  'wrong',
]);

const KNOWN_SKYPEDIA_ANOMALOUS_POS: ReadonlyArray<{
  normalizedHeadword: string;
  partOfSpeech: string;
  meaningIncludes: string;
}> = [
  { normalizedHeadword: 'am', partOfSpeech: 'verb', meaningIncludes: 'buổi sáng' },
];

const CORRUPTED_SKYPEDIA_MARKUP_RE = /\[\[(?:oành|thộng)\[[^\]]+\]\]\]/i;
const SKYPEDIA_MARKUP_RE = /<[^>]+>|\[\[|\]\]|<=>|-->/;
const SKYPEDIA_EMPTY_CROSSREF_RE = /^(?:xem|như)\s*$/i;
const EN_PROSE_MEANING_RE =
  /^(?:by\s+public|we'd:|condominium|rent\s+tribunal|scratch\s+race|talky\s+play|bag\s+stacker|sand\s+stemming|hand\s+stowing)/i;

export function normalizeHeadwordKey(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(/[’‘]/g, "'")
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function normalizeCanonicalPos(rawPos: string | null | undefined): CanonicalPos | null {
  const key = (rawPos ?? '').trim().toLowerCase();
  if (!key) return null;
  if (THICH_HOC_POS_MAP[key]) return THICH_HOC_POS_MAP[key];
  if (VALID_CANONICAL_POS.has(key)) return key as CanonicalPos;
  return 'other';
}

export function normalizePhonemicIpa(ipa: string): string {
  return ipa.normalize('NFC').replace(/\./g, '').replace(/\s+/g, '').trim();
}

export function mapSkypediaRegionToCanonical(
  rawRegion: string | null | undefined
): 'uk' | 'us' | 'general' {
  const key = (rawRegion ?? '').trim().toLowerCase();
  if (key === 'bre' || key === 'uk' || key === 'received-pronunciation') return 'uk';
  if (key === 'name' || key === 'us' || key === 'general-american') return 'us';
  return 'general';
}

export function isSyntheticSkypediaExample(exampleEn: string | null | undefined): boolean {
  if (!exampleEn) return false;
  const trimmed = exampleEn.normalize('NFC').trim();
  if (!trimmed) return false;
  return SYNTHETIC_EXAMPLE_TEMPLATES.some((re) => re.test(trimmed));
}

export function hasUnbalancedBrackets(text: string): boolean {
  let parens = 0;
  let square = 0;
  for (const ch of text) {
    if (ch === '(') parens += 1;
    else if (ch === ')') parens -= 1;
    else if (ch === '[') square += 1;
    else if (ch === ']') square -= 1;
    if (parens < 0 || square < 0) return true;
  }
  return parens !== 0 || square !== 0;
}

export function isSelfEchoMeaning(meaningVi: string, headword: string): boolean {
  const normMeaning = meaningVi
    .normalize('NFC')
    .replace(/[’‘]/g, "'")
    .replace(/[.!?;:\s]+$/g, '')
    .trim()
    .toLowerCase();
  const normHead = normalizeHeadwordKey(headword);
  return normMeaning.length > 0 && normMeaning === normHead;
}

export function isValidAdverbComparativeVariant(lemma: string, variant: string): boolean {
  const lowVar = normalizeHeadwordKey(variant);
  if (!lowVar.endsWith('er') && !lowVar.endsWith('est')) {
    return true;
  }
  const lowLemma = normalizeHeadwordKey(lemma);
  return VALID_GRADABLE_ADVERB_LEMMAS.has(lowLemma);
}

export function cleanSkypediaDomainMarkup(rawMeaning: string): {
  cleaned: string;
  hadMarkup: boolean;
  isCorrupted: boolean;
} {
  const hadMarkup = SKYPEDIA_MARKUP_RE.test(rawMeaning) || /^[;,:\]]+/.test(rawMeaning.trim());
  if (CORRUPTED_SKYPEDIA_MARKUP_RE.test(rawMeaning)) {
    return { cleaned: rawMeaning.trim(), hadMarkup: true, isCorrupted: true };
  }

  let s = rawMeaning.normalize('NFC').trim();
  // Convert wiki domain tags like [[Mỹ><thgt]] or [[thgt><đùa|Thgt><đùa]] or <động> cleanly
  s = s.replace(/\[\[\s*\|?\s*\]\]/g, '');
  s = s.replace(/\[\[\s*([^|\]]*?)\s*(?:\|\s*[^\]]*)?\]\]/g, (_, left: string) => {
    const cleanLeft = left.replace(/<([^>]+)>/g, '$1').replace(/><+/g, ', ').trim();
    return cleanLeft ? `(${cleanLeft})` : '';
  });
  s = s.replace(/<([a-zA-ZÀ-ỹ\s]+)>/g, '($1)');
  s = s.replace(/^[;,:\]]+\s*/, '');
  s = s.replace(/\s+/g, ' ').trim();

  const strippedBare = s.replace(/[()[\].\s]+/g, '').trim();
  if (!strippedBare || (hadMarkup && SKYPEDIA_EMPTY_CROSSREF_RE.test(strippedBare))) {
    return { cleaned: s, hadMarkup, isCorrupted: true };
  }

  return { cleaned: s, hadMarkup, isCorrupted: false };
}

export function normalizeVietnameseForComparison(raw: string): string {
  return raw
    .normalize('NFC')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[“”"'`.,;!?:/\\()[\]{}–—-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripLeadingVietnameseClassifiers(normalized: string): string {
  return normalized
    .replace(/^(?:(?:một|những|các|cái|con|chiếc|quả|trái|việc|sự|để|là)\s+)+/i, '')
    .trim();
}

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

export function rejoinThichHocMetadata(
  extracted: ExtractedSourceRecord,
  rawById: ReadonlyMap<string, RawThichHocEntry>
): ThichHocRejoinResult {
  if (extracted.id === 'en:thichhoc:meta') {
    const rawMeta = rawById.get('en:thichhoc:meta');
    return {
      matched: Boolean(rawMeta),
      ambiguous: false,
      rawEntryId: rawMeta ? rawMeta.id : 'en:thichhoc:meta',
      senseIndex: 0,
      sourceTag: rawMeta?.source ?? 'thichhoc',
      sourceMethod: 'other',
      llmConfidence: null,
      freqTier: rawMeta?.freq_tier ?? null,
      freq: rawMeta?.freq ?? null,
      alignedDefinitionEn: null,
      unalignedDefinitionsEn: [],
      alignmentStatus: 'meta_record',
    };
  }

  let candidate = rawById.get(extracted.id);
  let senseIndex = 0;

  if (!candidate) {
    const m = extracted.id.match(/^(.*):(\d{2})$/);
    if (m) {
      const baseId = m[1];
      const ord = parseInt(m[2], 10);
      const found = rawById.get(baseId);
      if (found) {
        const rawNormHead = normalizeHeadwordKey(found.headword ?? '');
        const rawPos = normalizeCanonicalPos(found.pos ?? null);
        const extPos = normalizeCanonicalPos(extracted.partOfSpeech);
        if (rawNormHead === extracted.normalizedHeadword && rawPos === extPos) {
          candidate = found;
          senseIndex = Math.max(0, ord - 1);
        }
      }
    }
  } else {
    const rawNormHead = normalizeHeadwordKey(candidate.headword ?? '');
    const rawPos = normalizeCanonicalPos(candidate.pos ?? null);
    const extPos = normalizeCanonicalPos(extracted.partOfSpeech);
    if (rawNormHead !== extracted.normalizedHeadword || rawPos !== extPos) {
      candidate = undefined;
    }
  }

  if (!candidate) {
    return {
      matched: false,
      ambiguous: false,
      rawEntryId: null,
      senseIndex: 0,
      sourceTag: null,
      sourceMethod: 'other',
      llmConfidence: null,
      freqTier: null,
      freq: null,
      alignedDefinitionEn: extracted.definitionEn,
      unalignedDefinitionsEn: [],
      alignmentStatus: 'unmatched',
    };
  }

  const rawSourceTag = candidate.source ?? '';
  let sourceMethod: SourceMethod = 'other';
  if (rawSourceTag.includes('wiktionary')) sourceMethod = 'wiktionary';
  else if (rawSourceTag.includes('llm')) sourceMethod = 'llm';

  const rawConf = candidate.extra?.llm_confidence;
  const llmConfidence: LlmConfidence | null =
    rawConf === 'high' || rawConf === 'medium' || rawConf === 'low' ? rawConf : null;

  const sensesVi = (candidate.senses_vi ?? []).map((s) => s.trim()).filter(Boolean);
  const sensesEn = (candidate.senses_en ?? []).map((s) => s.trim()).filter(Boolean);
  const glossEn = (candidate.gloss_en ?? []).map((s) => s.trim()).filter(Boolean);

  // Locate exact matching sense index by meaningVi when ordinal differs due to extraction dedup
  let resolvedIdx = senseIndex;
  if (sensesVi[resolvedIdx] !== extracted.meaningVi) {
    const foundIdx = sensesVi.findIndex((s) => s === extracted.meaningVi);
    if (foundIdx >= 0) resolvedIdx = foundIdx;
  }

  let alignedDefinitionEn: string | null = null;
  let unalignedDefinitionsEn: string[] = [];
  let alignmentStatus: ThichHocRejoinResult['alignmentStatus'] = 'no_english_def';

  if (sensesEn.length > 0 && sensesEn.length === sensesVi.length && sensesEn[resolvedIdx]) {
    alignedDefinitionEn = sensesEn[resolvedIdx];
    alignmentStatus = 'exact_senses_en';
  } else if (sensesVi.length === 1 && glossEn.length === 1) {
    alignedDefinitionEn = glossEn[0];
    alignmentStatus = 'single_vi_single_gloss';
  } else if (glossEn.length > 0) {
    alignedDefinitionEn = null;
    unalignedDefinitionsEn = glossEn;
    alignmentStatus = 'unaligned_multi_gloss_or_multi_vi';
  }

  return {
    matched: true,
    ambiguous: false,
    rawEntryId: candidate.id,
    senseIndex: resolvedIdx,
    sourceTag: rawSourceTag || null,
    sourceMethod,
    llmConfidence,
    freqTier: typeof candidate.freq_tier === 'number' ? candidate.freq_tier : null,
    freq: typeof candidate.freq === 'number' ? candidate.freq : null,
    alignedDefinitionEn,
    unalignedDefinitionsEn,
    alignmentStatus,
  };
}

export function cleanExtractedRecord(
  record: ExtractedSourceRecord,
  options?: {
    thichhocRawById?: ReadonlyMap<string, RawThichHocEntry>;
    skypediaPronRegion?: SkypediaPronunciationMeta | null;
  }
): {
  cleaned: CleanedSenseRecord | null;
  quarantined: QuarantinedRecord[];
} {
  const repoRaw = record.source.repository;
  const sourceRepo: SourceRepoKey =
    repoRaw === 'koreader-dicts' || repoRaw === 'koreader-en-vi'
      ? 'koreader-en-vi'
      : repoRaw === 'thichhoc-dict'
        ? 'thichhoc-dict'
        : 'skypediacode-en-vi';

  const flags: QualityFlagCode[] = [];
  const quarantined: QuarantinedRecord[] = [];
  const normHead = normalizeHeadwordKey(record.normalizedHeadword || record.headword);
  const headword = record.headword.normalize('NFC').trim();

  // Attribution record preserved verbatim
  if (sourceRepo === 'thichhoc-dict' && record.id === 'en:thichhoc:meta') {
    const rejoin = options?.thichhocRawById
      ? rejoinThichHocMetadata(record, options.thichhocRawById)
      : null;
    flags.push('THI-06_ATTRIBUTION_META_RECORD');
    return {
      cleaned: {
        sourceRepo,
        sourceRecordId: record.id,
        license: record.source.license,
        legalHoldStatus: 'cc_by_sa_4_0_compatible',
        recordType: 'attribution_meta',
        headword,
        normalizedHeadword: normHead,
        partOfSpeech: null,
        originalPartOfSpeech: record.partOfSpeech,
        meaningVi: record.meaningVi.normalize('NFC').trim(),
        rawMeaningVi: record.meaningVi,
        definitionEn: record.definitionEn,
        unalignedDefinitionsEn: [],
        exampleEn: null,
        exampleQualityTier: null,
        isSyntheticExample: false,
        ipa: record.ipa,
        ipaRegion: null,
        rawIpaRegion: null,
        isSyntheticG2P: false,
        variants: [...record.variants],
        sourceMethod: 'other',
        llmConfidence: null,
        freqTier: rejoin?.freqTier ?? null,
        freq: rejoin?.freq ?? null,
        isSelfEchoMeaning: false,
        flags,
      },
      quarantined,
    };
  }

  let canonicalPos = normalizeCanonicalPos(record.partOfSpeech);
  let meaningVi = (record.meaningVi ?? '').normalize('NFC').trim();
  const rawMeaningVi = record.meaningVi ?? '';
  let definitionEn = record.definitionEn ? record.definitionEn.normalize('NFC').trim() : null;
  let unalignedDefinitionsEn: string[] = [];
  let sourceMethod: SourceMethod = 'other';
  let llmConfidence: LlmConfidence | null = null;
  let freqTier: number | null = null;
  let freq: number | null = null;
  let legalHoldStatus: LegalHoldStatus = 'cc_by_sa_4_0_compatible';
  let exampleEn = record.exampleEn ? record.exampleEn.normalize('NFC').trim() : null;
  let exampleQualityTier: CleanedSenseRecord['exampleQualityTier'] = null;
  let isSyntheticExample = false;
  let ipaRegion: CleanedSenseRecord['ipaRegion'] = record.ipa ? 'general' : null;
  let rawIpaRegion: string | null = null;
  let isSyntheticG2P: boolean | 'unknown' = false;

  if (sourceRepo === 'koreader-en-vi') {
    sourceMethod = 'wiktionary';
    flags.push('KOR-06_LOCAL_COMMIT_NOT_OFFICIAL_RELEASE');
    if (canonicalPos === null) {
      flags.push('KOR-05_UNTAGGED_POS');
    }
    if (record.ipa) {
      ipaRegion = 'general';
    }
  } else if (sourceRepo === 'thichhoc-dict') {
    if (options?.thichhocRawById) {
      const rejoin = rejoinThichHocMetadata(record, options.thichhocRawById);
      sourceMethod = rejoin.sourceMethod;
      llmConfidence = rejoin.llmConfidence;
      freqTier = rejoin.freqTier;
      freq = rejoin.freq;
      definitionEn = rejoin.alignedDefinitionEn;
      unalignedDefinitionsEn = rejoin.unalignedDefinitionsEn;
      if (rejoin.alignmentStatus === 'unaligned_multi_gloss_or_multi_vi') {
        flags.push('THI-01_UNALIGNED_GLOSS_EN');
      }
      if (llmConfidence === 'high') flags.push('THI-02_LLM_HIGH_CONFIDENCE');
      else if (llmConfidence === 'medium') flags.push('THI-02_LLM_MEDIUM_CONFIDENCE');
      else if (llmConfidence === 'low') flags.push('THI-02_LLM_LOW_CONFIDENCE');
    }
    if (record.ipa) {
      ipaRegion = 'us';
    }
    if (!VI_DIACRITIC_RE.test(meaningVi) && meaningVi.split(/\s+/).length >= 3) {
      flags.push('THI-05_UNACCENTED_VIETNAMESE');
    }
  } else if (sourceRepo === 'skypediacode-en-vi') {
    legalHoldStatus = 'unresolved_ovdp_gplv2_and_hnd_hold';
    flags.push('SKY-08_UNRESOLVED_PROVENANCE_HOLD');
    sourceMethod = definitionEn ? 'physics_curated' : 'legacy_db';

    const markupResult = cleanSkypediaDomainMarkup(meaningVi);
    if (markupResult.isCorrupted) {
      quarantined.push({
        sourceRepo,
        sourceRecordId: record.id,
        headword,
        normalizedHeadword: normHead,
        partOfSpeech: record.partOfSpeech,
        quarantineScope: 'record',
        reasonCode: 'SKY-03_EMPTY_OR_CORRUPTED_MEANING',
        detail: 'Corrupted wiki/OCR markup or empty cross-reference after markup stripping',
        rawValue: rawMeaningVi,
      });
      return { cleaned: null, quarantined };
    }
    if (markupResult.hadMarkup) {
      meaningVi = markupResult.cleaned;
      flags.push('SKY-05_WIKI_DOMAIN_MARKUP_CLEANED');
    }

    if (hasUnbalancedBrackets(meaningVi)) {
      flags.push('SKY-06_UNBALANCED_BRACKETS');
    }

    if (
      canonicalPos === 'other' ||
      KNOWN_SKYPEDIA_ANOMALOUS_POS.some(
        (k) =>
          k.normalizedHeadword === normHead &&
          k.partOfSpeech === record.partOfSpeech &&
          meaningVi.toLowerCase().includes(k.meaningIncludes)
      )
    ) {
      flags.push('SKY-04_COARSE_OR_ANOMALOUS_POS');
    }

    if (!VI_DIACRITIC_RE.test(meaningVi) && EN_PROSE_MEANING_RE.test(meaningVi)) {
      flags.push('SKY-07_NON_VIETNAMESE_OR_UNACCENTED');
    }

    if (exampleEn) {
      if (isSyntheticSkypediaExample(exampleEn)) {
        isSyntheticExample = true;
        exampleQualityTier = 'synthetic_template';
        flags.push('SKY-01_SYNTHETIC_TEMPLATE_EXAMPLE');
      } else if (definitionEn) {
        exampleQualityTier = 'curated_physics';
      } else {
        exampleQualityTier = 'natural_or_unverified';
      }
    }

    if (record.ipa) {
      isSyntheticG2P = 'unknown';
      flags.push('SKY-02_IPA_SYNTHETIC_G2P_UNKNOWN');
      if (options?.skypediaPronRegion) {
        ipaRegion = options.skypediaPronRegion.region;
        rawIpaRegion = options.skypediaPronRegion.rawRegion;
      } else {
        ipaRegion = 'general';
      }
    }
  }

  const selfEcho = isSelfEchoMeaning(meaningVi, headword);
  if (selfEcho) {
    if (!definitionEn && unalignedDefinitionsEn.length === 0) {
      quarantined.push({
        sourceRepo,
        sourceRecordId: record.id,
        headword,
        normalizedHeadword: normHead,
        partOfSpeech: record.partOfSpeech,
        quarantineScope: 'record',
        reasonCode:
          sourceRepo === 'koreader-en-vi'
            ? 'KOR-02_SELF_ECHO_WITH_DEF'
            : sourceRepo === 'thichhoc-dict'
              ? 'THI-04_SELF_ECHO_WITH_DEF'
              : 'SKY-03_EMPTY_OR_CORRUPTED_MEANING',
        detail: 'Self-echo meaningVi without English definition',
        rawValue: rawMeaningVi,
      });
      return { cleaned: null, quarantined };
    }
    if (sourceRepo === 'koreader-en-vi') flags.push('KOR-02_SELF_ECHO_WITH_DEF');
    else if (sourceRepo === 'thichhoc-dict') flags.push('THI-04_SELF_ECHO_WITH_DEF');
  }

  // Filter variants cleanly and log quarantined inflections (Braille / adverb -er/-est leaks)
  const cleanVariants: string[] = [];
  for (const variant of record.variants ?? []) {
    const vTrim = variant.normalize('NFC').replace(/\s+/g, ' ').trim();
    if (!vTrim) continue;
    if (BRAILLE_RE.test(vTrim)) {
      quarantined.push({
        sourceRepo,
        sourceRecordId: record.id,
        headword,
        normalizedHeadword: normHead,
        partOfSpeech: record.partOfSpeech,
        quarantineScope: 'inflection',
        reasonCode: 'KOR-03_BRAILLE_VARIANT_EXCLUDED',
        detail: 'Braille Unicode variant excluded from lookup inflections',
        rawValue: vTrim,
      });
      continue;
    }
    if (
      (sourceRepo === 'thichhoc-dict' || sourceRepo === 'koreader-en-vi') &&
      canonicalPos === 'adverb' &&
      !isValidAdverbComparativeVariant(normHead, vTrim)
    ) {
      quarantined.push({
        sourceRepo,
        sourceRecordId: record.id,
        headword,
        normalizedHeadword: normHead,
        partOfSpeech: record.partOfSpeech,
        quarantineScope: 'inflection',
        reasonCode: 'THI-03_ADV_INFLECTION_LEAK',
        detail: `Adverb comparative -er/-est leak excluded for non-gradable adverb "${normHead}"`,
        rawValue: vTrim,
      });
      continue;
    }
    cleanVariants.push(vTrim);
  }

  return {
    cleaned: {
      sourceRepo,
      sourceRecordId: record.id,
      license: record.source.license,
      legalHoldStatus,
      recordType: 'lexical',
      headword,
      normalizedHeadword: normHead,
      partOfSpeech: canonicalPos,
      originalPartOfSpeech: record.partOfSpeech,
      meaningVi,
      rawMeaningVi,
      definitionEn,
      unalignedDefinitionsEn,
      exampleEn,
      exampleQualityTier,
      isSyntheticExample,
      ipa: record.ipa ? record.ipa.normalize('NFC').trim() : null,
      ipaRegion,
      rawIpaRegion,
      isSyntheticG2P,
      variants: cleanVariants,
      sourceMethod,
      llmConfidence,
      freqTier,
      freq,
      isSelfEchoMeaning: selfEcho,
      flags,
    },
    quarantined,
  };
}

export function computeTrustTier(record: CleanedSenseRecord): number {
  if (record.isSelfEchoMeaning) return 6;
  if (record.flags.includes('SKY-07_NON_VIETNAMESE_OR_UNACCENTED')) return 6;
  if (record.sourceRepo === 'koreader-en-vi') return 1;
  if (record.sourceRepo === 'thichhoc-dict') {
    if (record.sourceMethod === 'wiktionary') return 1;
    if (record.llmConfidence === 'high') return 2;
    if (record.llmConfidence === 'medium') return 4;
    if (record.llmConfidence === 'low') return 5;
    return 3;
  }
  // skypediacode-en-vi
  if (record.sourceMethod === 'physics_curated') return 2;
  return 3;
}

export function deterministicSha1Id(prefix: string, anchor: string): string {
  const hex = createHash('sha1').update(anchor, 'utf8').digest('hex').slice(0, 16);
  return `${prefix}:${hex}`;
}

function hasUppercaseLetter(text: string): boolean {
  return text !== text.toLowerCase();
}

function resolveDisplayHeadwordBucket(
  recordsForNormHead: readonly CleanedSenseRecord[]
): Map<CleanedSenseRecord, { caseBucket: string; posResolved: CanonicalPos | null; promotedProper: boolean }> {
  const result = new Map<
    CleanedSenseRecord,
    { caseBucket: string; posResolved: CanonicalPos | null; promotedProper: boolean }
  >();

  // Detect distinct capitalized forms from human-cased sources (primarily koreader)
  const koreaderCapitalized = new Set<string>();
  const koreaderLowercase = new Set<string>();
  const koreaderProperOnlyHeadwords = new Set<string>();

  for (const r of recordsForNormHead) {
    if (r.sourceRepo === 'koreader-en-vi') {
      if (hasUppercaseLetter(r.headword)) {
        koreaderCapitalized.add(r.headword);
        if (r.partOfSpeech === 'proper_noun') {
          koreaderProperOnlyHeadwords.add(r.headword);
        }
      } else {
        koreaderLowercase.add(r.headword);
      }
    }
  }

  const hasWithinSourceCaseCollision =
    koreaderCapitalized.size > 0 && koreaderLowercase.size > 0;

  // If koreader has capitalized proper_noun(s) and NO lowercase entry, we can align thichhoc/skypedia noun->proper_noun
  // when their glosses refer to the same capitalized entity or share Vietnamese tokens.
  const singleProperDisplay =
    !hasWithinSourceCaseCollision && koreaderProperOnlyHeadwords.size === 1
      ? [...koreaderProperOnlyHeadwords][0]
      : null;

  for (const r of recordsForNormHead) {
    let caseBucket = r.normalizedHeadword;
    let posResolved = r.partOfSpeech;
    let promotedProper = false;

    if (r.partOfSpeech === 'proper_noun' || (r.sourceRepo === 'koreader-en-vi' && hasUppercaseLetter(r.headword))) {
      caseBucket = r.headword;
    } else if (singleProperDisplay && r.partOfSpeech === 'noun') {
      // Check if thichhoc/skypedia noun entry describes the same proper entity (e.g. Achilles)
      const properRefs = recordsForNormHead.filter(
        (x) => x.sourceRepo === 'koreader-en-vi' && x.headword === singleProperDisplay
      );
      const matchesProper =
        r.meaningVi.includes(singleProperDisplay) ||
        properRefs.some((p) => areVietnameseMeaningsEquivalent(p.meaningVi, r.meaningVi));
      if (matchesProper) {
        caseBucket = singleProperDisplay;
        posResolved = 'proper_noun';
        promotedProper = true;
      }
    } else if (!hasWithinSourceCaseCollision && koreaderCapitalized.size === 1) {
      // Cross-source case normalization (e.g., koreader AD adverb vs thichhoc ad adverb)
      const capForm = [...koreaderCapitalized][0];
      const samePos = recordsForNormHead.some(
        (x) =>
          x.sourceRepo === 'koreader-en-vi' &&
          x.headword === capForm &&
          x.partOfSpeech === r.partOfSpeech
      );
      if (samePos) {
        caseBucket = capForm;
      }
    }

    result.set(r, { caseBucket, posResolved, promotedProper });
  }

  return result;
}

export function mergeCanonicalEntries(
  cleanedRecords: readonly CleanedSenseRecord[]
): {
  entries: CanonicalEntry[];
  recordIdToEntryId: Map<string, string>;
} {
  const byNormHead = new Map<string, CleanedSenseRecord[]>();
  const metaRecords: CleanedSenseRecord[] = [];

  for (const rec of cleanedRecords) {
    if (rec.recordType === 'attribution_meta') {
      metaRecords.push(rec);
      continue;
    }
    const list = byNormHead.get(rec.normalizedHeadword);
    if (list) list.push(rec);
    else byNormHead.set(rec.normalizedHeadword, [rec]);
  }

  const entries: CanonicalEntry[] = [];
  const recordIdToEntryId = new Map<string, string>();
  const usedEntryIds = new Set<string>();
  const usedSenseIds = new Set<string>();

  for (const [normHead, groupRecords] of byNormHead.entries()) {
    const bucketMap = resolveDisplayHeadwordBucket(groupRecords);
    const hasCaseCollision = new Set([...bucketMap.values()].map((v) => v.caseBucket)).size > 1;

    // Group by (caseBucket, posResolved)
    const entryGroups = new Map<
      string,
      {
        caseBucket: string;
        pos: CanonicalPos | null;
        records: CleanedSenseRecord[];
        promotedProper: boolean;
      }
    >();

    for (const r of groupRecords) {
      const meta = bucketMap.get(r)!;
      const gKey = `${meta.caseBucket}\0${meta.posResolved ?? 'untagged'}`;
      const existing = entryGroups.get(gKey);
      if (existing) {
        existing.records.push(r);
        if (meta.promotedProper) existing.promotedProper = true;
      } else {
        entryGroups.set(gKey, {
          caseBucket: meta.caseBucket,
          pos: meta.posResolved,
          records: [r],
          promotedProper: meta.promotedProper,
        });
      }
    }

    for (const g of entryGroups.values()) {
      const displayFormsSet = new Set<string>();
      displayFormsSet.add(g.caseBucket);
      for (const r of g.records) displayFormsSet.add(r.headword);
      const displayForms = [...displayFormsSet].sort((a, b) => a.localeCompare(b));

      const baseAnchor = `${normHead}\0${g.caseBucket}\0${g.pos ?? 'untagged'}`;
      let entryId = deterministicSha1Id('le4a:entry', baseAnchor);
      if (usedEntryIds.has(entryId)) {
        let suffix = 2;
        while (usedEntryIds.has(`${entryId}:${suffix}`)) suffix += 1;
        entryId = `${entryId}:${suffix}`;
      }
      usedEntryIds.add(entryId);

      for (const r of g.records) {
        recordIdToEntryId.set(`${r.sourceRepo}::${r.sourceRecordId}`, entryId);
      }

      // Build candidate sense clusters within (caseBucket, pos)
      const senseClusters: Array<{ records: CleanedSenseRecord[] }> = [];
      const sortedRecords = [...g.records].sort((a, b) => {
        const tierDiff = computeTrustTier(a) - computeTrustTier(b);
        if (tierDiff !== 0) return tierDiff;
        const repoCmp = a.sourceRepo.localeCompare(b.sourceRepo);
        if (repoCmp !== 0) return repoCmp;
        return a.sourceRecordId.localeCompare(b.sourceRecordId);
      });

      for (const rec of sortedRecords) {
        const match = senseClusters.find((cluster) =>
          cluster.records.some((existing) => {
            if (existing.isSelfEchoMeaning !== rec.isSelfEchoMeaning) return false;
            return areVietnameseMeaningsEquivalent(existing.meaningVi, rec.meaningVi);
          })
        );
        if (match) {
          match.records.push(rec);
        } else {
          senseClusters.push({ records: [rec] });
        }
      }

      const maxAgreementInEntry = Math.max(
        1,
        ...senseClusters.map((c) => new Set(c.records.map((r) => r.sourceRepo)).size)
      );

      const senses: CanonicalSense[] = senseClusters.map((cluster) => {
        const ordered = [...cluster.records].sort((a, b) => {
          const tierDiff = computeTrustTier(a) - computeTrustTier(b);
          if (tierDiff !== 0) return tierDiff;
          return a.sourceRecordId.localeCompare(b.sourceRecordId);
        });

        const primary = ordered[0];
        const distinctRepos = new Set(ordered.map((r) => r.sourceRepo));
        const agreementCount = distinctRepos.size;
        const trustTier = Math.min(...ordered.map((r) => computeTrustTier(r)));

        const isIsolatedOutlier =
          agreementCount === 1 &&
          maxAgreementInEntry >= 2 &&
          primary.sourceRepo === 'skypediacode-en-vi' &&
          trustTier >= 3;

        const vietnameseMeanings: CanonicalVietnameseGloss[] = [];
        const seenVi = new Set<string>();
        for (const r of ordered) {
          const key = `${r.meaningVi}\0${r.sourceRepo}`;
          if (seenVi.has(key)) continue;
          seenVi.add(key);
          vietnameseMeanings.push({
            text: r.meaningVi,
            rawText: r.rawMeaningVi,
            sourceRepo: r.sourceRepo,
            sourceRecordId: r.sourceRecordId,
            trustTier: computeTrustTier(r),
            isPrimary: r === primary,
            isSelfEchoMeaning: r.isSelfEchoMeaning,
          });
        }

        const englishDefinitions: CanonicalEnglishDefinition[] = [];
        const seenDef = new Set<string>();
        // Rank koreader Wiktionary prose first, then thichhoc aligned, then skypedia physics
        const defRanked = [...ordered].sort((a, b) => {
          const rank = (repo: SourceRepoKey) =>
            repo === 'koreader-en-vi' ? 1 : repo === 'thichhoc-dict' ? 2 : 3;
          return rank(a.sourceRepo) - rank(b.sourceRepo);
        });
        for (const r of defRanked) {
          if (!r.definitionEn) continue;
          const normDef = r.definitionEn.toLowerCase();
          if (seenDef.has(normDef)) continue;
          seenDef.add(normDef);
          englishDefinitions.push({
            text: r.definitionEn,
            sourceRepo: r.sourceRepo,
            sourceRecordId: r.sourceRecordId,
            alignmentStatus:
              r.sourceRepo === 'koreader-en-vi'
                ? 'wiktionary_1_to_1'
                : r.sourceRepo === 'thichhoc-dict'
                  ? 'thichhoc_verified_aligned'
                  : 'skypedia_physics',
          });
        }

        const unalignedDefs = [...new Set(ordered.flatMap((r) => r.unalignedDefinitionsEn))];

        const examples: CanonicalExample[] = [];
        const seenEx = new Set<string>();
        const exRanked = [...ordered].sort((a, b) => {
          const tierScore = (t: CleanedSenseRecord['exampleQualityTier']) =>
            t === 'curated_physics' ? 1 : t === 'natural_or_unverified' ? 2 : 3;
          return tierScore(a.exampleQualityTier) - tierScore(b.exampleQualityTier);
        });
        for (const r of exRanked) {
          if (!r.exampleEn || !r.exampleQualityTier) continue;
          const key = r.exampleEn.toLowerCase();
          if (seenEx.has(key)) continue;
          seenEx.add(key);
          examples.push({
            textEn: r.exampleEn,
            textVi: null,
            sourceRepo: r.sourceRepo,
            sourceRecordId: r.sourceRecordId,
            qualityTier: r.exampleQualityTier,
            isSyntheticExample: r.isSyntheticExample,
          });
        }

        const confidenceProvenance: ConfidenceProvenanceItem[] = ordered.map((r) => ({
          sourceRepo: r.sourceRepo,
          sourceRecordId: r.sourceRecordId,
          sourceMethod: r.sourceMethod,
          llmConfidence: r.llmConfidence,
        }));

        const senseFlags = new Set<QualityFlagCode>();
        for (const r of ordered) {
          for (const f of r.flags) senseFlags.add(f);
        }
        if (isIsolatedOutlier) senseFlags.add('MRG-03_ISOLATED_OUTLIER_MEANING');
        if (g.promotedProper) senseFlags.add('MRG-02_POS_PROMOTED_PROPER_NOUN');

        const sourceRefs: CanonicalSourceRef[] = ordered.map((r) => ({
          sourceRepo: r.sourceRepo,
          sourceRecordId: r.sourceRecordId,
          license: r.license,
          originalPartOfSpeech: r.originalPartOfSpeech,
          legalHoldStatus: r.legalHoldStatus,
          sourceMethod: r.sourceMethod,
          llmConfidence: r.llmConfidence,
          flags: [...r.flags],
        }));

        const senseAnchor = `${entryId}\0${normalizeVietnameseForComparison(primary.meaningVi) || primary.meaningVi.toLowerCase()}`;
        let senseId = deterministicSha1Id('le4a:sense', senseAnchor);
        if (usedSenseIds.has(senseId)) {
          let sfx = 2;
          while (usedSenseIds.has(`${senseId}:${sfx}`)) sfx += 1;
          senseId = `${senseId}:${sfx}`;
        }
        usedSenseIds.add(senseId);

        return {
          id: senseId,
          meaningVi: primary.meaningVi,
          vietnameseMeanings,
          definitionEn: englishDefinitions[0]?.text ?? null,
          englishDefinitions,
          unalignedDefinitionsEn: unalignedDefs,
          examples,
          agreementCount,
          trustTier,
          confidenceProvenance,
          sourceRefs,
          qualityFlags: [...senseFlags].sort(),
          isSelfEchoMeaning: ordered.every((r) => r.isSelfEchoMeaning),
          isIsolatedOutlier,
        };
      });

      senses.sort((a, b) => {
        if (a.trustTier !== b.trustTier) return a.trustTier - b.trustTier;
        if (b.agreementCount !== a.agreementCount) return b.agreementCount - a.agreementCount;
        const mCmp = a.meaningVi.localeCompare(b.meaningVi);
        if (mCmp !== 0) return mCmp;
        return a.id.localeCompare(b.id);
      });

      // Pronunciations deduplication by phonemicNormalized, preferring syllabified koreader/thichhoc and specific dialect regions
      const pronMap = new Map<string, CanonicalPronunciation>();
      const pronRanked = [...g.records].sort((a, b) => {
        const score = (r: CleanedSenseRecord) =>
          r.sourceRepo === 'koreader-en-vi' ? 1 : r.sourceRepo === 'thichhoc-dict' ? 2 : 3;
        const diff = score(a) - score(b);
        if (diff !== 0) return diff;
        return a.sourceRecordId.localeCompare(b.sourceRecordId);
      });
      for (const r of pronRanked) {
        if (!r.ipa) continue;
        const phonemic = normalizePhonemicIpa(r.ipa);
        const region = r.ipaRegion ?? 'general';
        const existing = pronMap.get(phonemic);
        if (existing) {
          if (!existing.sourceRepos.includes(r.sourceRepo)) existing.sourceRepos.push(r.sourceRepo);
          if (!existing.sourceRecordIds.includes(r.sourceRecordId)) {
            existing.sourceRecordIds.push(r.sourceRecordId);
          }
          if (r.rawIpaRegion && !existing.rawRegions.includes(r.rawIpaRegion)) {
            existing.rawRegions.push(r.rawIpaRegion);
          }
          // Promote specific dialect region ('uk'|'us') over 'general'
          if (existing.region === 'general' && region !== 'general') {
            existing.region = region;
          }
          // Prefer syllabified IPA with dot if existing lacked dot
          if (!existing.ipa.includes('.') && r.ipa.includes('.')) {
            existing.ipa = r.ipa;
          }
          // Preserve verified human provenance if combined with verified source
          if (existing.isSyntheticG2P === 'unknown' && r.isSyntheticG2P === false) {
            existing.isSyntheticG2P = false;
          }
        } else {
          pronMap.set(phonemic, {
            ipa: r.ipa,
            phonemicNormalized: phonemic,
            region,
            rawRegions: r.rawIpaRegion ? [r.rawIpaRegion] : [],
            sourceRepos: [r.sourceRepo],
            sourceRecordIds: [r.sourceRecordId],
            isSyntheticG2P: r.isSyntheticG2P,
          });
        }
      }
      const pronunciations = [...pronMap.values()]
        .map((p) => ({
          ...p,
          rawRegions: [...p.rawRegions].sort(),
          sourceRepos: [...p.sourceRepos].sort(),
          sourceRecordIds: [...p.sourceRecordIds].sort(),
        }))
        .sort((a, b) => {
          const rCmp = a.region.localeCompare(b.region);
          if (rCmp !== 0) return rCmp;
          return a.phonemicNormalized.localeCompare(b.phonemicNormalized);
        });
      const distinctPhonemics = new Set(pronunciations.map((p) => p.phonemicNormalized));

      const entryFlags = new Set<QualityFlagCode>();
      for (const s of senses) for (const f of s.qualityFlags) entryFlags.add(f);
      if (distinctPhonemics.size > 1) entryFlags.add('MRG-01_IPA_DIALECT_OR_VARIANT_CONFLICT');
      if (hasCaseCollision) entryFlags.add('KOR-01_CASE_COLLISION_PRESERVED');

      const originalPosSet = new Set<string>();
      for (const r of g.records) {
        if (r.originalPartOfSpeech) originalPosSet.add(r.originalPartOfSpeech);
      }
      if (originalPosSet.size > 1) entryFlags.add('MRG-04_CROSS_SOURCE_POS_DISAGREEMENT');

      const legalHoldStatuses = [...new Set(g.records.map((r) => r.legalHoldStatus))].sort();
      const headwordAliases = [
        ...new Set(
          g.records
            .filter((r) => r.sourceRepo === 'skypediacode-en-vi')
            .flatMap((r) => r.variants)
        ),
      ].sort();

      const freqTiers = g.records.map((r) => r.freqTier).filter((v): v is number => v !== null);
      const freqs = g.records.map((r) => r.freq).filter((v): v is number => v !== null);

      entries.push({
        id: entryId,
        recordType: 'lexical',
        headword: g.caseBucket,
        normalizedHeadword: normHead,
        displayForms,
        headwordAliases,
        partOfSpeech: g.pos,
        originalPartOfSpeech: [...originalPosSet].sort(),
        senses,
        pronunciations,
        sourceRefs: [...g.records]
          .sort((a, b) => {
            const rCmp = a.sourceRepo.localeCompare(b.sourceRepo);
            if (rCmp !== 0) return rCmp;
            return a.sourceRecordId.localeCompare(b.sourceRecordId);
          })
          .map((r) => ({
            sourceRepo: r.sourceRepo,
            sourceRecordId: r.sourceRecordId,
            license: r.license,
            originalPartOfSpeech: r.originalPartOfSpeech,
            legalHoldStatus: r.legalHoldStatus,
            sourceMethod: r.sourceMethod,
            llmConfidence: r.llmConfidence,
            flags: [...r.flags],
          })),
        qualityFlags: [...entryFlags].sort(),
        legalHoldStatuses,
        containsUnresolvedProvenance: legalHoldStatuses.includes(
          'unresolved_ovdp_gplv2_and_hnd_hold'
        ),
        freqTier: freqTiers.length > 0 ? Math.min(...freqTiers) : null,
        freq: freqs.length > 0 ? Math.max(...freqs) : null,
        license: 'CC BY-SA 4.0',
      });
    }
  }

  for (const meta of metaRecords) {
    const metaId = 'le4a:meta:thichhoc';
    recordIdToEntryId.set(`${meta.sourceRepo}::${meta.sourceRecordId}`, metaId);
    const senseId = deterministicSha1Id('le4a:sense', `${metaId}\0meta`);
    entries.push({
      id: metaId,
      recordType: 'attribution_meta',
      originalId: meta.sourceRecordId,
      headword: meta.headword,
      normalizedHeadword: meta.normalizedHeadword,
      displayForms: [meta.headword],
      headwordAliases: [...meta.variants].sort(),
      partOfSpeech: null,
      originalPartOfSpeech: [],
      senses: [
        {
          id: senseId,
          meaningVi: meta.meaningVi,
          vietnameseMeanings: [
            {
              text: meta.meaningVi,
              rawText: meta.rawMeaningVi,
              sourceRepo: meta.sourceRepo,
              sourceRecordId: meta.sourceRecordId,
              trustTier: 1,
              isPrimary: true,
              isSelfEchoMeaning: false,
            },
          ],
          definitionEn: meta.definitionEn,
          englishDefinitions: meta.definitionEn
            ? [
                {
                  text: meta.definitionEn,
                  sourceRepo: meta.sourceRepo,
                  sourceRecordId: meta.sourceRecordId,
                  alignmentStatus: 'meta_record',
                },
              ]
            : [],
          unalignedDefinitionsEn: [],
          examples: [],
          agreementCount: 1,
          trustTier: 1,
          confidenceProvenance: [
            {
              sourceRepo: meta.sourceRepo,
              sourceRecordId: meta.sourceRecordId,
              sourceMethod: 'other',
              llmConfidence: null,
            },
          ],
          sourceRefs: [
            {
              sourceRepo: meta.sourceRepo,
              sourceRecordId: meta.sourceRecordId,
              license: meta.license,
              originalPartOfSpeech: null,
              legalHoldStatus: 'cc_by_sa_4_0_compatible',
              sourceMethod: 'other',
              llmConfidence: null,
              flags: [...meta.flags],
            },
          ],
          qualityFlags: [...meta.flags],
          isSelfEchoMeaning: false,
          isIsolatedOutlier: false,
        },
      ],
      pronunciations: [],
      sourceRefs: [
        {
          sourceRepo: meta.sourceRepo,
          sourceRecordId: meta.sourceRecordId,
          license: meta.license,
          originalPartOfSpeech: null,
          legalHoldStatus: 'cc_by_sa_4_0_compatible',
          sourceMethod: 'other',
          llmConfidence: null,
          flags: [...meta.flags],
        },
      ],
      qualityFlags: [...meta.flags],
      legalHoldStatuses: ['cc_by_sa_4_0_compatible'],
      containsUnresolvedProvenance: false,
      freqTier: meta.freqTier,
      freq: meta.freq,
      license: 'CC BY-SA 4.0',
    });
  }

  entries.sort((a, b) => {
    const hCmp = a.normalizedHeadword.localeCompare(b.normalizedHeadword);
    if (hCmp !== 0) return hCmp;
    const dCmp = a.headword.localeCompare(b.headword);
    if (dCmp !== 0) return dCmp;
    const pCmp = (a.partOfSpeech ?? '').localeCompare(b.partOfSpeech ?? '');
    if (pCmp !== 0) return pCmp;
    return a.id.localeCompare(b.id);
  });

  return { entries, recordIdToEntryId };
}

export function classifyKoreaderVariant(
  variant: string,
  lemma: string,
  thichhocVariantsForLemma: ReadonlySet<string>
): {
  qualityTier: InflectionQualityTier;
  variantType: InflectionVariantType;
  provenanceRule: string;
  flags: QualityFlagCode[];
} {
  const normVar = normalizeHeadwordKey(variant);
  const normLemma = normalizeHeadwordKey(lemma);

  if (thichhocVariantsForLemma.has(normVar)) {
    return {
      qualityTier: 'canonical',
      variantType: 'shared_inflection',
      provenanceRule: 'koreader_shared_with_thichhoc',
      flags: [],
    };
  }

  if (/[^\x00-\x7F]/.test(variant)) {
    return {
      qualityTier: 'broad_lookup',
      variantType: 'non_ascii_variant',
      provenanceRule: 'koreader_non_ascii_syn',
      flags: ['KOR-04_ARCHAIC_OR_OVERGENERATED_VARIANT'],
    };
  }

  if (!normLemma.includes(' ') && normVar.includes(' ')) {
    return {
      qualityTier: 'broad_lookup',
      variantType: 'multiword_alias',
      provenanceRule: 'koreader_multiword_syn_for_single_headword',
      flags: ['KOR-04_ARCHAIC_OR_OVERGENERATED_VARIANT'],
    };
  }

  if (variant.includes("'") || /(?:st|eth|d'ye|'d)$/i.test(normVar)) {
    return {
      qualityTier: 'broad_lookup',
      variantType: 'archaic_or_dialectal',
      provenanceRule: 'koreader_archaic_or_apostrophe_syn',
      flags: ['KOR-04_ARCHAIC_OR_OVERGENERATED_VARIANT'],
    };
  }

  return {
    qualityTier: 'broad_lookup',
    variantType: 'rule_overgenerated',
    provenanceRule: 'koreader_uncorroborated_syn_broad_lookup',
    flags: ['KOR-04_ARCHAIC_OR_OVERGENERATED_VARIANT'],
  };
}

export function buildCanonicalInflections(
  cleanedRecords: readonly CleanedSenseRecord[],
  recordIdToEntryId: ReadonlyMap<string, string>
): CanonicalInflection[] {
  // Collect thichhoc clean variants per normalizedHeadword for cross-source corroboration
  const thichhocVarIndex = new Map<string, Set<string>>();
  for (const r of cleanedRecords) {
    if (r.sourceRepo !== 'thichhoc-dict') continue;
    let set = thichhocVarIndex.get(r.normalizedHeadword);
    if (!set) {
      set = new Set<string>();
      thichhocVarIndex.set(r.normalizedHeadword, set);
    }
    for (const v of r.variants) set.add(normalizeHeadwordKey(v));
  }

  const grouped = new Map<string, CanonicalInflection>();

  for (const r of cleanedRecords) {
    // Skypediacode variants are strictly 91 original-case aliases preserved on entry.headwordAliases
    if (r.sourceRepo === 'skypediacode-en-vi') continue;
    if (r.recordType === 'attribution_meta') continue;

    const entryId = recordIdToEntryId.get(`${r.sourceRepo}::${r.sourceRecordId}`);
    if (!entryId) continue;

    const thichhocSet = thichhocVarIndex.get(r.normalizedHeadword) ?? new Set<string>();

    for (const v of r.variants) {
      const normVar = normalizeHeadwordKey(v);
      if (!normVar || normVar === r.normalizedHeadword) continue;

      let qualityTier: InflectionQualityTier = 'canonical';
      let variantType: InflectionVariantType = 'regular_or_irregular_inflection';
      let provenanceRule = 'thichhoc_lemminflect_or_wordnet';
      let flags: QualityFlagCode[] = [];

      if (r.sourceRepo === 'koreader-en-vi') {
        const cls = classifyKoreaderVariant(v, r.headword, thichhocSet);
        qualityTier = cls.qualityTier;
        variantType = cls.variantType;
        provenanceRule = cls.provenanceRule;
        flags = cls.flags;
      }

      const key = `${normVar}\0${entryId}\0${r.sourceRepo}`;
      const existing = grouped.get(key);
      if (existing) {
        if (!existing.sourceRecordIds.includes(r.sourceRecordId)) {
          existing.sourceRecordIds.push(r.sourceRecordId);
          existing.sourceRecordIds.sort();
        }
      } else {
        const id = deterministicSha1Id('le4a:infl', key);
        grouped.set(key, {
          id,
          normalizedVariant: normVar,
          displayVariant: v,
          normalizedLemma: r.normalizedHeadword,
          displayLemma: r.headword,
          canonicalEntryId: entryId,
          partOfSpeech: r.partOfSpeech,
          sourceRepo: r.sourceRepo,
          sourceRecordIds: [r.sourceRecordId],
          qualityTier,
          variantType,
          provenanceRule,
          qualityFlags: flags,
          legalHoldStatus: r.legalHoldStatus,
        });
      }
    }
  }

  return [...grouped.values()].sort((a, b) => {
    const vCmp = a.normalizedVariant.localeCompare(b.normalizedVariant);
    if (vCmp !== 0) return vCmp;
    const eCmp = a.canonicalEntryId.localeCompare(b.canonicalEntryId);
    if (eCmp !== 0) return eCmp;
    return a.sourceRepo.localeCompare(b.sourceRepo);
  });
}
