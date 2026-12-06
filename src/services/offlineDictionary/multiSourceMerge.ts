import type {
  DictSource,
  EnEntry,
  EnExample,
  EnLookupResponse,
  EnSense,
  SemanticRelations,
  SenseSourceProvenance,
  ViExample,
  ViLookupResponse,
  ViSense,
} from '../../types';
import { isPlaceholderMeaningVi } from './broadLookupSafety';
import type {
  OfflineCanonicalEntry,
  OfflineCanonicalSense,
  OfflinePronunciation,
  OfflineSemanticRelations,
  OfflineSourceRef,
  OfflineSourceRepoKey,
  OfflineVietnameseGloss,
} from './types';

export type SourceEligibilityStatus =
  | 'eligible_production'
  | 'hold_unresolved_license'
  | 'excluded_prohibited_hold';

export interface SourceEligibilityRecord {
  sourceId: string;
  repository: string;
  datasetVersion: string;
  declaredLicense: string;
  status: SourceEligibilityStatus;
  blockingReasons: string[];
  attributionRequired: boolean;
  shareAlikeRequired: boolean;
}

const DOMAIN_ELIGIBLE_SOURCE_SPECS: ReadonlyArray<{
  sourceId: string;
  repository: string;
  declaredLicense: string;
  datasetVersion?: string;
  shareAlikeRequired?: boolean;
}> = [
  { sourceId: 'cftc-glossary', repository: 'cftc.gov/Glossary', declaredLicense: 'US Government Public Domain' },
  { sourceId: 'cncf-glossary', repository: 'glossary.cncf.io', declaredLicense: 'CC BY 4.0' },
  { sourceId: 'cncf-glossary-vi', repository: 'glossary.cncf.io/vi', declaredLicense: 'CC BY 4.0' },
  { sourceId: 'codata-casrai-rdm', repository: 'github.com/CODATA/casrai-rdm', declaredLicense: 'CC BY 4.0 / CC0 1.0' },
  { sourceId: 'eurovoc-econ-biz-fin', repository: 'eurovoc.europa.eu', declaredLicense: 'CC BY 4.0' },
  { sourceId: 'eurovoc-media-academic', repository: 'eurovoc.europa.eu', declaredLicense: 'CC BY 4.0' },
  { sourceId: 'eurovoc-mkt-law', repository: 'eurovoc.europa.eu', declaredLicense: 'CC BY 4.0' },
  { sourceId: 'google-ml-glossary', repository: 'developers.google.com/machine-learning/glossary', declaredLicense: 'CC BY 4.0' },
  { sourceId: 'iupac-goldbook-skos', repository: 'goldbook.iupac.org', declaredLicense: 'CC BY-SA 4.0', shareAlikeRequired: true },
  { sourceId: 'kaikki-en-academic', repository: 'kaikki.org/dictionary/English', declaredLicense: 'CC BY-SA 4.0', shareAlikeRequired: true },
  { sourceId: 'kaikki-en-business-econ', repository: 'kaikki.org/dictionary/English', declaredLicense: 'CC BY-SA 4.0', shareAlikeRequired: true },
  { sourceId: 'kaikki-en-finance-banking', repository: 'kaikki.org/dictionary/English', declaredLicense: 'CC BY-SA 4.0', shareAlikeRequired: true },
  { sourceId: 'kaikki-en-journalism-media', repository: 'kaikki.org/dictionary/English', declaredLicense: 'CC BY-SA 4.0', shareAlikeRequired: true },
  { sourceId: 'kaikki-en-law', repository: 'kaikki.org/dictionary/English', declaredLicense: 'CC BY-SA 4.0', shareAlikeRequired: true },
  { sourceId: 'kaikki-en-linguistics', repository: 'kaikki.org/dictionary/English', declaredLicense: 'CC BY-SA 4.0', shareAlikeRequired: true },
  { sourceId: 'kaikki-en-literature', repository: 'kaikki.org/dictionary/English', declaredLicense: 'CC BY-SA 4.0', shareAlikeRequired: true },
  { sourceId: 'kaikki-en-marketing-ecom', repository: 'kaikki.org/dictionary/English', declaredLicense: 'CC BY-SA 4.0', shareAlikeRequired: true },
  { sourceId: 'kaikki-en-science-edu', repository: 'kaikki.org/dictionary/English', declaredLicense: 'CC BY-SA 4.0', shareAlikeRequired: true },
  { sourceId: 'kaikki-en-tech-it', repository: 'kaikki.org/dictionary/English', declaredLicense: 'CC BY-SA 4.0', shareAlikeRequired: true },
  { sourceId: 'kaikki-vi-wiktionary', repository: 'kaikki.org/dictionary/Vietnamese', declaredLicense: 'CC BY-SA 4.0', shareAlikeRequired: true },
  { sourceId: 'kubernetes-glossary-vi', repository: 'kubernetes.io/vi/docs/reference/glossary', declaredLicense: 'CC BY 4.0' },
  { sourceId: 'lookeng-6d4-context-llm', repository: 'lookeng.local/domain-bilingual-6d4', declaredLicense: 'CC BY-SA 4.0', shareAlikeRequired: true },
  { sourceId: 'mdn-web-docs-glossary', repository: 'developer.mozilla.org/en-US/docs/Glossary', declaredLicense: 'CC BY-SA 2.5', shareAlikeRequired: true },
  { sourceId: 'nist-csrc-glossary', repository: 'csrc.nist.gov/glossary', declaredLicense: 'Public Domain (U.S. Government / NIST)' },
  { sourceId: 'oewn-2025-domain-filtered', repository: 'en-word.net', declaredLicense: 'CC BY 4.0' },
  { sourceId: 'oewn-2025-journalism-media', repository: 'en-word.net', declaredLicense: 'CC BY 4.0' },
  { sourceId: 'oewn-2025-linguistics', repository: 'en-word.net', declaredLicense: 'CC BY 4.0' },
  { sourceId: 'oewn-2025-literary-terms', repository: 'en-word.net', declaredLicense: 'CC BY 4.0' },
  { sourceId: 'oewn-2025-literary-vocab', repository: 'en-word.net', declaredLicense: 'CC BY 4.0' },
  { sourceId: 'oewn-academic-awl-filtered', repository: 'en-word.net', declaredLicense: 'CC BY 4.0' },
  { sourceId: 'schema-org-marketing', repository: 'schema.org', declaredLicense: 'CC BY-SA 3.0', shareAlikeRequired: true },
  { sourceId: 'schema-org-media', repository: 'schema.org', declaredLicense: 'CC BY-SA 3.0', shareAlikeRequired: true },
  { sourceId: 'sec-investor-glossary', repository: 'investor.gov/glossary', declaredLicense: 'US Government Public Domain' },
  { sourceId: 'uscourts-glossary', repository: 'uscourts.gov/glossary', declaredLicense: 'US Government Public Domain' },
  { sourceId: 'wikipedia-wikidata-en-vi', repository: 'wikidata.org / wikipedia.org', declaredLicense: 'CC0 1.0 / CC BY-SA 4.0' },
  { sourceId: 'wiktionary-wikipedia-business', repository: 'en.wiktionary.org / en.wikipedia.org', declaredLicense: 'CC BY-SA 4.0', shareAlikeRequired: true },
  { sourceId: 'wiktionary-wikipedia-ling-lit', repository: 'en.wiktionary.org / en.wikipedia.org', declaredLicense: 'CC BY-SA 4.0', shareAlikeRequired: true },
  { sourceId: 'wiktionary-wikipedia-marketing', repository: 'en.wiktionary.org / en.wikipedia.org', declaredLicense: 'CC BY-SA 4.0', shareAlikeRequired: true },
  { sourceId: 'wiktionary-wikipedia-media-acad', repository: 'en.wiktionary.org / en.wikipedia.org', declaredLicense: 'CC BY-SA 4.0', shareAlikeRequired: true },
];

const EXCLUDED_PROHIBITED_SOURCE_SPECS: ReadonlyArray<{
  sourceId: string;
  repository: string;
  declaredLicense: string;
  reason: string;
}> = [
  {
    sourceId: 'microsoft',
    repository: 'github.com/microsoft/Localization',
    declaredLicense: 'CONDITIONAL (Excluded)',
    reason: 'Phase 6D.2/6D.3 CONDITIONAL source excluded from Core integration.',
  },
  {
    sourceId: 'microsoft-terminology',
    repository: 'github.com/microsoft/Localization',
    declaredLicense: 'CONDITIONAL (Excluded)',
    reason: 'Phase 6D.2/6D.3 CONDITIONAL source excluded from Core integration.',
  },
  {
    sourceId: 'microsoft-terminology-pilot-ref',
    repository: 'github.com/microsoft/Localization',
    declaredLicense: 'CONDITIONAL (Excluded)',
    reason: 'Phase 6D.2/6D.3 CONDITIONAL source excluded from Core integration.',
  },
  {
    sourceId: 'sil-glossary',
    repository: 'glossary.sil.org',
    declaredLicense: 'All Rights Reserved (HOLD)',
    reason: 'Phase 6D.3 HOLD source prohibited from Core integration.',
  },
  {
    sourceId: 'silva-rhetoricae',
    repository: 'rhetoric.byu.edu',
    declaredLicense: 'All Rights Reserved (HOLD)',
    reason: 'Phase 6D.3 HOLD source prohibited from Core integration.',
  },
  {
    sourceId: 'news-manual',
    repository: 'thenewsmanual.net',
    declaredLicense: 'Copyright / HOLD',
    reason: 'Phase 6D.3 HOLD source prohibited from Core integration.',
  },
  {
    sourceId: 'wipo-pearl',
    repository: 'wipo.int/wipopearl',
    declaredLicense: 'CONDITIONAL (Excluded)',
    reason: 'Phase 6D.3 CONDITIONAL source prohibited from Core integration.',
  },
  {
    sourceId: 'fasb-ifrs-taxonomy',
    repository: 'fasb.org / ifrs.org',
    declaredLicense: 'HOLD (Proprietary Copyright)',
    reason: 'Phase 6D.3 HOLD source prohibited from Core integration.',
  },
  {
    sourceId: 'oecd-glossary',
    repository: 'stats.oecd.org/glossary',
    declaredLicense: 'CONDITIONAL_UNAVAILABLE (Excluded)',
    reason: 'Phase 6D.3 CONDITIONAL source excluded from Core integration.',
  },
];

export const SOURCE_ELIGIBILITY_REGISTRY: Record<string, SourceEligibilityRecord> = {
  'thichhoc-dict': {
    sourceId: 'thichhoc-dict',
    repository: 'thichhoc-org/thichhoc-dict',
    datasetVersion: 'v0.9.0 (4d6e92e8bcf8e3e762410c2b0a9f98fea8e62e5b)',
    declaredLicense: 'CC BY-SA 4.0',
    status: 'eligible_production',
    blockingReasons: [],
    attributionRequired: true,
    shareAlikeRequired: true,
  },
  'koreader-en-vi': {
    sourceId: 'koreader-en-vi',
    repository: 'DanielGregorini/koreader-dicts',
    datasetVersion: 'commit 9548d7e8e49414592e408b8575e3226f81d7cf77',
    declaredLicense: 'CC BY-SA 4.0',
    status: 'eligible_production',
    blockingReasons: [],
    attributionRequired: true,
    shareAlikeRequired: true,
  },
  'skypediacode-en-vi': {
    sourceId: 'skypediacode-en-vi',
    repository: 'skypediacode/english-vietnamese-dictionary',
    datasetVersion: 'commit 1b702312fa422f0bf85a805c0e0cbc7dc2122237',
    declaredLicense: 'CC-BY-SA-4.0',
    status: 'hold_unresolved_license',
    blockingReasons: [
      'OVDP (GPLv2) used to validate/correct 15,000+ English headwords and merged into CC BY-SA 4.0 MinhQND base without verified copyleft clearance.',
      'Ho Ngoc Duc Vietnamese Dictionary Project cited without an explicit SPDX license identifier.',
      'Missing per-row provenance separating human Wiktionary IPA from synthetic g2p_en backfills.',
    ],
    attributionRequired: true,
    shareAlikeRequired: true,
  },
  englishcue: {
    sourceId: 'englishcue',
    repository: 'englishcue.app/datasets',
    datasetVersion: 'phase6a-2026-cc-by-4.0',
    declaredLicense: 'CC BY 4.0',
    status: 'eligible_production',
    blockingReasons: [],
    attributionRequired: true,
    shareAlikeRequired: false,
  },
  'open-english-wordnet': {
    sourceId: 'open-english-wordnet',
    repository: 'globalwordnet/english-wordnet',
    datasetVersion: '2025+',
    declaredLicense: 'CC BY 4.0',
    status: 'eligible_production',
    blockingReasons: [],
    attributionRequired: true,
    shareAlikeRequired: false,
  },
  slanglane: {
    sourceId: 'slanglane',
    repository: 'slanglane.com',
    datasetVersion: 'daily-2026-12-03',
    declaredLicense: 'CC BY 4.0',
    status: 'eligible_production',
    blockingReasons: [],
    attributionRequired: true,
    shareAlikeRequired: false,
  },
  'leipzig-glossing-rules': {
    sourceId: 'leipzig-glossing-rules',
    repository: 'eva.mpg.de/lingua/resources/glossing-rules',
    datasetVersion: 'phase6d3-2026',
    declaredLicense: 'Open Academic Standard (Max Planck EVA · Unverified Redistribution)',
    status: 'hold_unresolved_license',
    blockingReasons: [
      'Raw document at eva.mpg.de/lingua/resources/glossing-rules contains no explicit Creative Commons, SPDX, or public redistribution grant.',
    ],
    attributionRequired: true,
    shareAlikeRequired: false,
  },
  ...Object.fromEntries(
    DOMAIN_ELIGIBLE_SOURCE_SPECS.map((spec) => [
      spec.sourceId,
      {
        sourceId: spec.sourceId,
        repository: spec.repository,
        datasetVersion: spec.datasetVersion ?? 'phase6d4-2026',
        declaredLicense: spec.declaredLicense,
        status: 'eligible_production' as const,
        blockingReasons: [],
        attributionRequired: true,
        shareAlikeRequired: Boolean(spec.shareAlikeRequired),
      },
    ])
  ),
  ...Object.fromEntries(
    EXCLUDED_PROHIBITED_SOURCE_SPECS.map((spec) => [
      spec.sourceId,
      {
        sourceId: spec.sourceId,
        repository: spec.repository,
        datasetVersion: 'excluded',
        declaredLicense: spec.declaredLicense,
        status: 'excluded_prohibited_hold' as const,
        blockingReasons: [spec.reason],
        attributionRequired: true,
        shareAlikeRequired: false,
      },
    ])
  ),
};

export const PRIVATE_USE_PROMOTION_POLICY = {
  authorizedByOwner: true,
  heldSource: 'skypediacode-en-vi',
  upstreamHoldStatus: 'hold_unresolved_license',
  scope: 'private_personal_use_only' as const,
  publicRedistributionApproved: false as const,
};

export interface MultiSourceMergeStats {
  primaryCount: number;
  secondaryCount: number;
  addedCount: number;
  deduplicatedCount: number;
  preservedConflictCount: number;
  rejectedByLicenseGateCount: number;
  totalOutputCount: number;
}

export interface MultiSourceLookupMergeResult<T> {
  data: T;
  stats: MultiSourceMergeStats;
}

const VI_TO_CANONICAL_POS: Record<string, string> = {
  'danh từ': 'noun',
  'danh từ riêng': 'proper_noun',
  'động từ': 'verb',
  'cụm động từ': 'phrasal_verb',
  'tính từ': 'adjective',
  'trạng từ': 'adverb',
  'đại từ': 'pronoun',
  'giới từ': 'preposition',
  'liên từ': 'conjunction',
  'thán từ': 'interjection',
  'từ hạn định': 'determiner',
  'mạo từ': 'article',
  'số từ': 'numeral',
  'thành ngữ': 'idiom',
  'cụm từ': 'phrase',
  'viết tắt': 'abbreviation',
  'tiền tố': 'prefix',
  'hậu tố': 'suffix',
  'phụ tố': 'affix',
  'tiểu từ': 'particle',
  'khác': 'other',
};

const EN_POS_ALIASES: Record<string, string> = {
  n: 'noun',
  noun: 'noun',
  'proper noun': 'proper_noun',
  proper_noun: 'proper_noun',
  v: 'verb',
  verb: 'verb',
  'phrasal verb': 'phrasal_verb',
  phrasal_verb: 'phrasal_verb',
  adj: 'adjective',
  adjective: 'adjective',
  adv: 'adverb',
  adverb: 'adverb',
  pron: 'pronoun',
  pronoun: 'pronoun',
  prep: 'preposition',
  preposition: 'preposition',
  conj: 'conjunction',
  conjunction: 'conjunction',
  interj: 'interjection',
  interjection: 'interjection',
  det: 'determiner',
  determiner: 'determiner',
  art: 'article',
  article: 'article',
  num: 'numeral',
  numeral: 'numeral',
  idiom: 'idiom',
  phrase: 'phrase',
  abbrev: 'abbreviation',
  abbreviation: 'abbreviation',
  prefix: 'prefix',
  suffix: 'suffix',
  affix: 'affix',
  particle: 'particle',
  other: 'other',
};

const EMPTY_POS_MARKERS = new Set(['', 'null', 'undefined', 'unknown', 'none', 'n/a']);

export function normalizeCanonicalPosKey(rawPos?: string | null): string {
  if (typeof rawPos !== 'string') return '__missing__';
  const cleaned = rawPos
    .normalize('NFC')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (EMPTY_POS_MARKERS.has(cleaned)) return '__missing__';
  return VI_TO_CANONICAL_POS[cleaned] ?? EN_POS_ALIASES[cleaned] ?? cleaned.replace(/\s+/g, '_');
}

/**
 * Conservative text normalization for exact duplicate detection across sources:
 * - NFC Unicode normalization
 * - Straightens curly quotes/apostrophes
 * - Collapses whitespace and lowercases
 * - Strips only benign trailing punctuation (`.`, `;`, `,`, `!`)
 * Never strips semantic modifiers or merges distinct words/synonyms.
 */
export function normalizeMeaningComparisonKey(rawText: string | null | undefined): string {
  if (typeof rawText !== 'string') return '';
  let text = rawText
    .normalize('NFC')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  text = text.replace(/[.;,!]+$/g, '').trim();
  return text;
}

export function buildSenseComparisonKey(
  partOfSpeech: string | null | undefined,
  meaningText: string | null | undefined
): string {
  const posKey = normalizeCanonicalPosKey(partOfSpeech);
  const meaningKey = normalizeMeaningComparisonKey(meaningText);
  if (!meaningKey) return '';
  return `${posKey}::${meaningKey}`;
}

export function isSourceEligibleForMode(
  sourceIdOrRepo: string,
  mode: 'production' | 'staging',
  options?: {
    allowUnverifiedSourcesInStaging?: boolean;
    allowPrivateUsePromotedSources?: boolean;
  }
): boolean {
  const lowered = sourceIdOrRepo.trim().toLowerCase();
  const record = SOURCE_ELIGIBILITY_REGISTRY[sourceIdOrRepo] ?? SOURCE_ELIGIBILITY_REGISTRY[lowered];
  if (!record) {
    if (
      lowered.includes('microsoft') ||
      lowered.includes('sil-glossary') ||
      lowered.includes('silva-rhetoricae') ||
      lowered.includes('news-manual') ||
      lowered.includes('wipo-pearl') ||
      lowered.includes('fasb-ifrs') ||
      lowered.includes('oecd-glossary')
    ) {
      return false;
    }
    // Unknown external/online sources (e.g. online APIs, local curated expressions) pass unless explicitly on hold
    return true;
  }
  if (record.status === 'eligible_production') {
    return true;
  }
  if (record.status === 'excluded_prohibited_hold') {
    return false;
  }
  if (mode === 'production' && options?.allowPrivateUsePromotedSources) {
    return true;
  }
  return mode === 'staging' && Boolean(options?.allowUnverifiedSourcesInStaging);
}

function deduplicateProvenance(
  items: ReadonlyArray<SenseSourceProvenance> | undefined
): SenseSourceProvenance[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const out: SenseSourceProvenance[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (!item || !item.sourceRepo) continue;
    const key = [
      item.sourceId || item.sourceRepo,
      item.sourceRepo,
      item.sourceRecordId || '',
      item.normalizedComparisonKey || '',
    ].join('::');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...item });
  }
  return out;
}

function deduplicateSources(sources: ReadonlyArray<DictSource>): DictSource[] {
  const out: DictSource[] = [];
  const seen = new Set<string>();
  for (const src of sources) {
    if (!src || !src.name) continue;
    const key = `${src.name.trim().toLowerCase()}::${(src.url || '').trim().toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(src);
  }
  return out;
}

function mergeViExamples(
  primary: ReadonlyArray<ViExample> | undefined,
  secondary: ReadonlyArray<ViExample> | undefined,
  limit = 4
): ViExample[] {
  const out: ViExample[] = [];
  const seen = new Set<string>();
  for (const ex of [...(primary || []), ...(secondary || [])]) {
    if (!ex) continue;
    const en = (ex.en || '').replace(/\s+/g, ' ').trim();
    const vi = (ex.vi || '').replace(/\s+/g, ' ').trim();
    if (!en && !vi) continue;
    const key = `${en.toLowerCase()}::${vi.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ en, vi });
    if (out.length >= limit) break;
  }
  return out;
}

function mergeEnExamples(
  primary: ReadonlyArray<EnExample> | undefined,
  secondary: ReadonlyArray<EnExample> | undefined,
  limit = 4
): EnExample[] {
  const out: EnExample[] = [];
  const seen = new Set<string>();
  for (const ex of [...(primary || []), ...(secondary || [])]) {
    if (!ex) continue;
    const en = (ex.en || '').replace(/\s+/g, ' ').trim();
    const vi = ex.vi ? ex.vi.replace(/\s+/g, ' ').trim() : null;
    if (!en && !vi) continue;
    const key = `${en.toLowerCase()}::${(vi || '').toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ en, vi });
    if (out.length >= limit) break;
  }
  return out;
}

function mergeUniqueStrings(
  a: ReadonlyArray<string> | undefined,
  b: ReadonlyArray<string> | undefined,
  limit = 10
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of [...(a || []), ...(b || [])]) {
    const cleaned = (item || '').trim();
    if (!cleaned) continue;
    const lower = cleaned.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(cleaned);
    if (out.length >= limit) break;
  }
  return out;
}

const SEMANTIC_RELATION_KEYS: ReadonlyArray<keyof SemanticRelations> = [
  'synonyms',
  'antonyms',
  'hypernyms',
  'hyponyms',
  'meronyms',
  'holonyms',
  'related',
];

export function mergeSemanticRelations(
  a?: SemanticRelations | OfflineSemanticRelations | null,
  b?: SemanticRelations | OfflineSemanticRelations | null,
  limit = 16
): SemanticRelations | undefined {
  if (!a && !b) return undefined;
  const out: SemanticRelations = {};
  let hasAny = false;
  for (const key of SEMANTIC_RELATION_KEYS) {
    const merged = mergeUniqueStrings(a?.[key], b?.[key], limit);
    if (merged.length > 0) {
      out[key] = merged;
      hasAny = true;
    }
  }
  return hasAny ? out : undefined;
}

export function aggregateResponseSemanticRelations(
  items: ReadonlyArray<SemanticRelations | OfflineSemanticRelations | undefined | null>,
  limit = 20
): SemanticRelations | undefined {
  let acc: SemanticRelations | undefined;
  for (const item of items) {
    if (!item) continue;
    acc = mergeSemanticRelations(acc, item, limit);
  }
  return acc;
}

function buildDefaultProvenanceFromSources(
  sources: ReadonlyArray<DictSource>,
  originalMeaning: string,
  comparisonKey: string,
  fallbackId: string
): SenseSourceProvenance[] {
  if (sources.length === 0) {
    return [
      {
        sourceId: fallbackId,
        sourceRepo: fallbackId,
        license: 'CC BY-SA 4.0',
        originalMeaning,
        normalizedComparisonKey: comparisonKey,
      },
    ];
  }
  return sources.map((src, idx) => ({
    sourceId: `${fallbackId}:${idx}`,
    sourceRepo: src.name,
    license: src.license,
    originalMeaning,
    normalizedComparisonKey: comparisonKey,
  }));
}

function filterSensesByEligibility<T extends { provenance?: SenseSourceProvenance[] }>(
  senses: ReadonlyArray<T>,
  mode: 'production' | 'staging',
  allowUnverifiedSourcesInStaging: boolean,
  allowPrivateUsePromotedSources = false
): { eligible: T[]; rejectedCount: number } {
  const eligible: T[] = [];
  let rejectedCount = 0;

  for (const sense of senses) {
    const prov = sense.provenance || [];
    if (
      prov.length > 0 &&
      prov.some((p) => {
        const hasPrivateOverride = Boolean(p.ownerPrivateUseOverride) && allowPrivateUsePromotedSources;
        const allowPrivateForItem = allowPrivateUsePromotedSources || Boolean(p.ownerPrivateUseOverride);
        const repoOk = isSourceEligibleForMode(p.sourceRepo, mode, {
          allowUnverifiedSourcesInStaging,
          allowPrivateUsePromotedSources: allowPrivateForItem || hasPrivateOverride,
        });
        const idOk = isSourceEligibleForMode(p.sourceId, mode, {
          allowUnverifiedSourcesInStaging,
          allowPrivateUsePromotedSources: allowPrivateForItem || hasPrivateOverride,
        });
        return !repoOk || !idOk;
      })
    ) {
      rejectedCount += 1;
      continue;
    }
    eligible.push(sense);
  }

  return { eligible, rejectedCount };
}

/**
 * Merges secondary/local EN–VI senses into a primary (e.g. online API) lookup response.
 * - Preserves primary senses in their exact original order without overwriting.
 * - Conservative exact-normalized deduplication within matching canonical POS.
 * - Preserves near-synonyms (e.g. "mưa lớn" vs "mưa to"), distinct polysemy, and cross-POS senses.
 * - Preserves source provenance & attribution across all merged senses.
 */
export function mergeViLookupWithLocalData(
  primaryVi: ViLookupResponse,
  secondaryVi: ViLookupResponse | null | undefined,
  options?: {
    mode?: 'production' | 'staging';
    allowUnverifiedSourcesInStaging?: boolean;
    allowPrivateUsePromotedSources?: boolean;
  }
): MultiSourceLookupMergeResult<ViLookupResponse> {
  const mode = options?.mode ?? 'production';
  const allowStaging = Boolean(options?.allowUnverifiedSourcesInStaging);
  const allowPrivateUse = Boolean(options?.allowPrivateUsePromotedSources);

  if (!secondaryVi || secondaryVi.senses.length === 0) {
    return {
      data: primaryVi,
      stats: {
        primaryCount: primaryVi.senses.length,
        secondaryCount: 0,
        addedCount: 0,
        deduplicatedCount: 0,
        preservedConflictCount: 0,
        rejectedByLicenseGateCount: 0,
        totalOutputCount: primaryVi.senses.length,
      },
    };
  }

  const { eligible: eligibleSecondary, rejectedCount } = filterSensesByEligibility(
    secondaryVi.senses,
    mode,
    allowStaging,
    allowPrivateUse
  );

  const mergedSenses: ViSense[] = [];
  const exactIndexByKey = new Map<string, number>();
  const seenPosKeys = new Set<string>();
  const primaryCountByPos = new Map<string, number>();

  for (let i = 0; i < primaryVi.senses.length; i += 1) {
    const raw = primaryVi.senses[i];
    const cleanMeaning = (raw.meaningVi || '').trim();
    const cleanDefEn = (raw.definitionEn || '').trim();
    const posKey = normalizeCanonicalPosKey(raw.partOfSpeech);
    seenPosKeys.add(posKey);
    primaryCountByPos.set(posKey, (primaryCountByPos.get(posKey) ?? 0) + 1);

    const primaryText = cleanMeaning || cleanDefEn;
    const compKey = buildSenseComparisonKey(raw.partOfSpeech, primaryText);
    const provenance =
      raw.provenance && raw.provenance.length > 0
        ? deduplicateProvenance(raw.provenance)
        : buildDefaultProvenanceFromSources(
            primaryVi.sources,
            primaryText,
            compKey,
            'online-primary'
          );

    const cloned: ViSense = {
      ...raw,
      examples: [...(raw.examples || [])],
      ...(raw.synonyms?.length ? { synonyms: [...raw.synonyms] } : {}),
      ...(raw.antonyms?.length ? { antonyms: [...raw.antonyms] } : {}),
      ...(raw.semanticRelations
        ? { semanticRelations: mergeSemanticRelations(raw.semanticRelations, undefined) }
        : {}),
      ...(raw.labels?.length ? { labels: [...raw.labels] } : {}),
      isSupplemental: Boolean(raw.isSupplemental),
      provenance,
    };

    const idx = mergedSenses.length;
    mergedSenses.push(cloned);
    if (compKey) {
      exactIndexByKey.set(compKey, idx);
    }
    if (cleanMeaning && cleanDefEn) {
      const defEnKey = buildSenseComparisonKey(raw.partOfSpeech, cleanDefEn);
      if (defEnKey && !exactIndexByKey.has(defEnKey)) {
        exactIndexByKey.set(defEnKey, idx);
      }
    }
    if (raw.definitionVi) {
      const defViKey = buildSenseComparisonKey(raw.partOfSpeech, raw.definitionVi);
      if (defViKey && !exactIndexByKey.has(defViKey)) {
        exactIndexByKey.set(defViKey, idx);
      }
    }
  }

  let addedCount = 0;
  let deduplicatedCount = 0;
  let preservedConflictCount = 0;
  let contributedFromSecondary = false;

  for (const sec of eligibleSecondary) {
    const rawMeaning = (sec.meaningVi || '').trim();
    const meaningVi = isPlaceholderMeaningVi(rawMeaning) ? '' : rawMeaning;
    const defEn = (sec.definitionEn || '').trim();
    const primaryText = meaningVi || defEn;
    if (!primaryText) continue;

    const posKey = normalizeCanonicalPosKey(sec.partOfSpeech);
    const compKey = buildSenseComparisonKey(sec.partOfSpeech, primaryText);
    const altDefEnKey = defEn ? buildSenseComparisonKey(sec.partOfSpeech, defEn) : '';

    const secProvenance =
      sec.provenance && sec.provenance.length > 0
        ? deduplicateProvenance(sec.provenance)
        : buildDefaultProvenanceFromSources(
            secondaryVi.sources,
            primaryText,
            compKey,
            'local-supplemental'
          );

    const existingIdx =
      (compKey ? exactIndexByKey.get(compKey) : undefined) ??
      (altDefEnKey ? exactIndexByKey.get(altDefEnKey) : undefined);

    if (existingIdx !== undefined) {
      const existing = mergedSenses[existingIdx];
      existing.examples = mergeViExamples(existing.examples, sec.examples, 4);
      if (!existing.definitionEn && defEn) {
        existing.definitionEn = defEn;
      }
      if (!existing.definitionVi && sec.definitionVi) {
        existing.definitionVi = sec.definitionVi;
      }
      const mergedSyns = mergeUniqueStrings(existing.synonyms, sec.synonyms, 10);
      if (mergedSyns.length > 0) existing.synonyms = mergedSyns;
      const mergedAnts = mergeUniqueStrings(existing.antonyms, sec.antonyms, 10);
      if (mergedAnts.length > 0) existing.antonyms = mergedAnts;
      const mergedRel = mergeSemanticRelations(existing.semanticRelations, sec.semanticRelations);
      if (mergedRel) existing.semanticRelations = mergedRel;
      const mergedLabels = mergeUniqueStrings(existing.labels, sec.labels, 6);
      if (mergedLabels.length > 0) existing.labels = mergedLabels;
      existing.provenance = deduplicateProvenance([
        ...(existing.provenance || []),
        ...secProvenance,
      ]);
      deduplicatedCount += 1;
      contributedFromSecondary = true;
      continue;
    }

    if (seenPosKeys.has(posKey) && (primaryCountByPos.get(posKey) ?? 0) > 0) {
      preservedConflictCount += 1;
    }

    const newSyns = mergeUniqueStrings(sec.synonyms, undefined, 10);
    const newAnts = mergeUniqueStrings(sec.antonyms, undefined, 10);
    const newRel = mergeSemanticRelations(sec.semanticRelations, undefined);
    const newLabels = mergeUniqueStrings(sec.labels, undefined, 6);

    const newSense: ViSense = {
      partOfSpeech: sec.partOfSpeech,
      meaningVi,
      ...(defEn ? { definitionEn: defEn } : {}),
      ...(sec.definitionVi ? { definitionVi: sec.definitionVi } : {}),
      ...(sec.isPendingTranslation ? { isPendingTranslation: sec.isPendingTranslation } : {}),
      examples: mergeViExamples(sec.examples, [], 4),
      ...(newSyns.length > 0 ? { synonyms: newSyns } : {}),
      ...(newAnts.length > 0 ? { antonyms: newAnts } : {}),
      ...(newRel ? { semanticRelations: newRel } : {}),
      ...(newLabels.length > 0 ? { labels: newLabels } : {}),
      ...(sec.domainMeta ? { domainMeta: sec.domainMeta } : {}),
      ...(sec.translationStatus ? { translationStatus: sec.translationStatus } : {}),
      ...(sec.reviewReasons?.length ? { reviewReasons: [...sec.reviewReasons] } : {}),
      isSupplemental: true,
      provenance: secProvenance,
    };

    const nextIdx = mergedSenses.length;
    mergedSenses.push(newSense);
    if (compKey) exactIndexByKey.set(compKey, nextIdx);
    if (altDefEnKey && !exactIndexByKey.has(altDefEnKey)) {
      exactIndexByKey.set(altDefEnKey, nextIdx);
    }
    addedCount += 1;
    contributedFromSecondary = true;
  }

  const eligibleSecondarySources = secondaryVi.sources.filter((src) =>
    isSourceEligibleForMode(src.name, mode, {
      allowUnverifiedSourcesInStaging: allowStaging,
      allowPrivateUsePromotedSources:
        allowPrivateUse || eligibleSecondary.some((s) => s.provenance?.some((p) => p.ownerPrivateUseOverride)),
    })
  );

  const mergedSources = contributedFromSecondary
    ? deduplicateSources([...primaryVi.sources, ...eligibleSecondarySources])
    : primaryVi.sources;

  const aggregatedRelations = aggregateResponseSemanticRelations([
    primaryVi.semanticRelations,
    contributedFromSecondary ? secondaryVi.semanticRelations : undefined,
    ...mergedSenses.map((s) => s.semanticRelations),
  ]);

  return {
    data: {
      word: primaryVi.word || secondaryVi.word,
      senses: mergedSenses,
      sources: mergedSources,
      ...(aggregatedRelations ? { semanticRelations: aggregatedRelations } : {}),
    },
    stats: {
      primaryCount: primaryVi.senses.length,
      secondaryCount: eligibleSecondary.length,
      addedCount,
      deduplicatedCount,
      preservedConflictCount,
      rejectedByLicenseGateCount: rejectedCount,
      totalOutputCount: mergedSenses.length,
    },
  };
}

/**
 * Merges secondary/local EN–EN entries into a primary (e.g. Free Dictionary API) lookup response.
 * - Preserves primary entries and pronunciations (filling missing UK/US IPA cleanly).
 * - Appends distinct senses within matching POS or adds missing POS sections as supplemental.
 * - Conservatively deduplicates exact normalized English definitions per POS.
 */
export function mergeEnLookupWithLocalData(
  primaryEn: EnLookupResponse,
  secondaryEn: EnLookupResponse | null | undefined,
  options?: {
    mode?: 'production' | 'staging';
    allowUnverifiedSourcesInStaging?: boolean;
    allowPrivateUsePromotedSources?: boolean;
  }
): MultiSourceLookupMergeResult<EnLookupResponse> {
  const mode = options?.mode ?? 'production';
  const allowStaging = Boolean(options?.allowUnverifiedSourcesInStaging);
  const allowPrivateUse = Boolean(options?.allowPrivateUsePromotedSources);

  if (!secondaryEn || secondaryEn.entries.length === 0) {
    const count = primaryEn.entries.reduce((acc, e) => acc + e.senses.length, 0);
    return {
      data: primaryEn,
      stats: {
        primaryCount: count,
        secondaryCount: 0,
        addedCount: 0,
        deduplicatedCount: 0,
        preservedConflictCount: 0,
        rejectedByLicenseGateCount: 0,
        totalOutputCount: count,
      },
    };
  }

  const entriesByPos = new Map<string, EnEntry>();
  const orderedPosKeys: string[] = [];
  const exactSenseByKey = new Map<string, EnSense>();
  let primaryTotal = 0;

  let fallbackUkIpa: string | null = null;
  let fallbackUsIpa: string | null = null;
  for (const secEntry of secondaryEn.entries) {
    if (!fallbackUkIpa && secEntry.pronunciations?.uk?.ipa) {
      fallbackUkIpa = secEntry.pronunciations.uk.ipa;
    }
    if (!fallbackUsIpa && secEntry.pronunciations?.us?.ipa) {
      fallbackUsIpa = secEntry.pronunciations.us.ipa;
    }
  }

  for (const entry of primaryEn.entries) {
    const posKey = normalizeCanonicalPosKey(entry.partOfSpeech);
    let target = entriesByPos.get(posKey);
    if (!target) {
      target = {
        partOfSpeech: entry.partOfSpeech,
        pronunciations: {
          uk: {
            ipa: entry.pronunciations.uk.ipa || fallbackUkIpa,
            audio: entry.pronunciations.uk.audio,
          },
          us: {
            ipa: entry.pronunciations.us.ipa || fallbackUsIpa,
            audio: entry.pronunciations.us.audio,
          },
        },
        senses: [],
      };
      entriesByPos.set(posKey, target);
      orderedPosKeys.push(posKey);
    }

    for (const s of entry.senses) {
      const def = (s.definition || '').trim();
      if (!def) continue;
      primaryTotal += 1;
      const compKey = buildSenseComparisonKey(entry.partOfSpeech, def);
      const provenance =
        s.provenance && s.provenance.length > 0
          ? deduplicateProvenance(s.provenance)
          : buildDefaultProvenanceFromSources(
              primaryEn.sources,
              def,
              compKey,
              'online-primary'
            );
      const cloned: EnSense = {
        ...s,
        examples: [...(s.examples || [])],
        synonyms: [...(s.synonyms || [])],
        ...(s.antonyms?.length ? { antonyms: [...s.antonyms] } : {}),
        ...(s.semanticRelations
          ? { semanticRelations: mergeSemanticRelations(s.semanticRelations, undefined) }
          : {}),
        labels: [...(s.labels || [])],
        isSupplemental: Boolean(s.isSupplemental),
        provenance,
      };
      target.senses.push(cloned);
      if (compKey && !exactSenseByKey.has(compKey)) {
        exactSenseByKey.set(compKey, cloned);
      }
    }
  }

  let secondaryTotal = 0;
  let addedCount = 0;
  let deduplicatedCount = 0;
  let preservedConflictCount = 0;
  let rejectedCount = 0;
  let contributed = false;

  for (const secEntry of secondaryEn.entries) {
    const { eligible, rejectedCount: entryRejected } = filterSensesByEligibility(
      secEntry.senses,
      mode,
      allowStaging,
      allowPrivateUse
    );
    rejectedCount += entryRejected;
    const posKey = normalizeCanonicalPosKey(secEntry.partOfSpeech);
    const hadPrimaryInPos = entriesByPos.has(posKey);

    for (const secSense of eligible) {
      const def = (secSense.definition || '').trim();
      if (!def || isPlaceholderMeaningVi(def)) continue;
      secondaryTotal += 1;

      const compKey = buildSenseComparisonKey(secEntry.partOfSpeech, def);
      const secProv =
        secSense.provenance && secSense.provenance.length > 0
          ? deduplicateProvenance(secSense.provenance)
          : buildDefaultProvenanceFromSources(
              secondaryEn.sources,
              def,
              compKey,
              'local-supplemental'
            );

      const existing = compKey ? exactSenseByKey.get(compKey) : undefined;
      if (existing) {
        existing.examples = mergeEnExamples(existing.examples, secSense.examples, 4);
        existing.synonyms = mergeUniqueStrings(existing.synonyms, secSense.synonyms, 10);
        const mergedAnts = mergeUniqueStrings(existing.antonyms, secSense.antonyms, 10);
        if (mergedAnts.length > 0) existing.antonyms = mergedAnts;
        const mergedRel = mergeSemanticRelations(
          existing.semanticRelations,
          secSense.semanticRelations
        );
        if (mergedRel) existing.semanticRelations = mergedRel;
        existing.labels = mergeUniqueStrings(existing.labels, secSense.labels, 6);
        existing.provenance = deduplicateProvenance([
          ...(existing.provenance || []),
          ...secProv,
        ]);
        deduplicatedCount += 1;
        contributed = true;
        continue;
      }

      if (hadPrimaryInPos) {
        preservedConflictCount += 1;
      }

      let target = entriesByPos.get(posKey);
      if (!target) {
        target = {
          partOfSpeech: secEntry.partOfSpeech,
          pronunciations: {
            uk: {
              ipa: secEntry.pronunciations.uk.ipa,
              audio: secEntry.pronunciations.uk.audio,
            },
            us: {
              ipa: secEntry.pronunciations.us.ipa,
              audio: secEntry.pronunciations.us.audio,
            },
          },
          senses: [],
        };
        entriesByPos.set(posKey, target);
        orderedPosKeys.push(posKey);
      }

      const newAnts = mergeUniqueStrings(secSense.antonyms, undefined, 10);
      const newRel = mergeSemanticRelations(secSense.semanticRelations, undefined);
      const added: EnSense = {
        definition: def,
        examples: mergeEnExamples(secSense.examples, [], 4),
        synonyms: mergeUniqueStrings(secSense.synonyms, [], 10),
        ...(newAnts.length > 0 ? { antonyms: newAnts } : {}),
        ...(newRel ? { semanticRelations: newRel } : {}),
        labels: mergeUniqueStrings(secSense.labels, [], 4),
        ...(secSense.domainMeta ? { domainMeta: secSense.domainMeta } : {}),
        ...(secSense.translationStatus ? { translationStatus: secSense.translationStatus } : {}),
        ...(secSense.reviewReasons?.length ? { reviewReasons: [...secSense.reviewReasons] } : {}),
        isSupplemental: true,
        provenance: secProv,
      };
      target.senses.push(added);
      if (compKey) exactSenseByKey.set(compKey, added);
      addedCount += 1;
      contributed = true;
    }
  }

  const finalEntries = orderedPosKeys.map((k) => entriesByPos.get(k)!);
  const eligibleSecondarySources = secondaryEn.sources.filter((src) =>
    isSourceEligibleForMode(src.name, mode, {
      allowUnverifiedSourcesInStaging: allowStaging,
      allowPrivateUsePromotedSources:
        allowPrivateUse ||
        secondaryEn.entries.some((e) =>
          e.senses.some((s) => s.provenance?.some((p) => p.ownerPrivateUseOverride))
        ),
    })
  );

  const aggregatedRelations = aggregateResponseSemanticRelations([
    primaryEn.semanticRelations,
    contributed ? secondaryEn.semanticRelations : undefined,
    ...finalEntries.flatMap((e) => e.senses.map((s) => s.semanticRelations)),
  ]);

  return {
    data: {
      word: primaryEn.word || secondaryEn.word,
      entries: finalEntries,
      sources: contributed
        ? deduplicateSources([...primaryEn.sources, ...eligibleSecondarySources])
        : primaryEn.sources,
      ...(aggregatedRelations ? { semanticRelations: aggregatedRelations } : {}),
    },
    stats: {
      primaryCount: primaryTotal,
      secondaryCount: secondaryTotal,
      addedCount,
      deduplicatedCount,
      preservedConflictCount,
      rejectedByLicenseGateCount: rejectedCount,
      totalOutputCount: finalEntries.reduce((acc, e) => acc + e.senses.length, 0),
    },
  };
}

function areSourceRefsEligible(
  refs: ReadonlyArray<OfflineSourceRef>,
  mode: 'production' | 'staging',
  allowUnverifiedSourcesInStaging: boolean,
  allowPrivateUsePromotedSources = false
): boolean {
  for (const ref of refs) {
    if (
      !isSourceEligibleForMode(ref.sourceRepo, mode, {
        allowUnverifiedSourcesInStaging,
        allowPrivateUsePromotedSources,
      })
    ) {
      return false;
    }
    if (
      mode === 'production' &&
      ref.legalHoldStatus !== 'cc_by_sa_4_0_compatible' &&
      !(allowPrivateUsePromotedSources && ref.legalHoldStatus === 'hold_unresolved_license')
    ) {
      return false;
    }
  }
  return true;
}

function mergeSourceRefs(
  a: ReadonlyArray<OfflineSourceRef>,
  b: ReadonlyArray<OfflineSourceRef>
): OfflineSourceRef[] {
  const out: OfflineSourceRef[] = [];
  const seen = new Set<string>();
  for (const ref of [...a, ...b]) {
    const key = `${ref.sourceRepo}::${ref.sourceRecordId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(ref);
  }
  return out;
}

function mergePronunciations(
  a: ReadonlyArray<OfflinePronunciation>,
  b: ReadonlyArray<OfflinePronunciation>
): OfflinePronunciation[] {
  const out: OfflinePronunciation[] = [];
  const seen = new Map<string, OfflinePronunciation>();
  for (const pron of [...a, ...b]) {
    const key = `${pron.region}::${pron.phonemicNormalized || pron.ipa.replace(/\./g, '')}`;
    const existing = seen.get(key);
    if (existing) {
      existing.rawRegions = mergeUniqueStrings(existing.rawRegions, pron.rawRegions, 8);
      existing.sourceRepos = mergeUniqueStrings(
        existing.sourceRepos,
        pron.sourceRepos,
        8
      ) as OfflineSourceRepoKey[];
      existing.sourceRecordIds = mergeUniqueStrings(
        existing.sourceRecordIds,
        pron.sourceRecordIds,
        16
      );
      continue;
    }
    const copy: OfflinePronunciation = {
      ...pron,
      rawRegions: [...pron.rawRegions],
      sourceRepos: [...pron.sourceRepos],
      sourceRecordIds: [...pron.sourceRecordIds],
    };
    seen.set(key, copy);
    out.push(copy);
  }
  return out;
}

function mergeCanonicalSenseItems(
  primary: OfflineCanonicalSense,
  secondary: OfflineCanonicalSense
): OfflineCanonicalSense {
  const existingVmKeys = new Set(
    primary.vietnameseMeanings.map(
      (vm) => `${vm.sourceRepo}::${vm.sourceRecordId}::${normalizeMeaningComparisonKey(vm.text)}`
    )
  );
  const mergedVm: OfflineVietnameseGloss[] = [...primary.vietnameseMeanings];
  for (const vm of secondary.vietnameseMeanings) {
    const key = `${vm.sourceRepo}::${vm.sourceRecordId}::${normalizeMeaningComparisonKey(vm.text)}`;
    if (!existingVmKeys.has(key)) {
      existingVmKeys.add(key);
      mergedVm.push({ ...vm, isPrimary: false });
    }
  }

  const existingDefKeys = new Set(
    primary.englishDefinitions.map(
      (d) => `${d.sourceRepo}::${d.sourceRecordId}::${d.text.trim().toLowerCase()}`
    )
  );
  const mergedDefs = [...primary.englishDefinitions];
  for (const d of secondary.englishDefinitions) {
    const key = `${d.sourceRepo}::${d.sourceRecordId}::${d.text.trim().toLowerCase()}`;
    if (!existingDefKeys.has(key)) {
      existingDefKeys.add(key);
      mergedDefs.push(d);
    }
  }

  const existingExKeys = new Set(
    primary.examples.map((ex) => `${ex.textEn.trim().toLowerCase()}::${ex.sourceRepo}`)
  );
  const mergedExamples = [...primary.examples];
  for (const ex of secondary.examples) {
    const key = `${ex.textEn.trim().toLowerCase()}::${ex.sourceRepo}`;
    if (!existingExKeys.has(key)) {
      existingExKeys.add(key);
      mergedExamples.push(ex);
    }
  }

  const mergedSourceRefs = mergeSourceRefs(primary.sourceRefs, secondary.sourceRefs);
  const distinctRepos = new Set(mergedSourceRefs.map((r) => r.sourceRepo));
  const mergedSemanticRelations = mergeSemanticRelations(
    primary.semanticRelations,
    secondary.semanticRelations,
    16
  );

  return {
    ...primary,
    vietnameseMeanings: mergedVm,
    definitionEn: primary.definitionEn || secondary.definitionEn,
    englishDefinitions: mergedDefs,
    unalignedDefinitionsEn: mergeUniqueStrings(
      primary.unalignedDefinitionsEn,
      secondary.unalignedDefinitionsEn,
      10
    ),
    examples: mergedExamples,
    ...(mergedSemanticRelations ? { semanticRelations: mergedSemanticRelations } : {}),
    ...(primary.labels?.length || secondary.labels?.length
      ? { labels: mergeUniqueStrings(primary.labels, secondary.labels, 6) }
      : {}),
    agreementCount: Math.max(primary.agreementCount, distinctRepos.size),
    confidenceProvenance: [...primary.confidenceProvenance, ...secondary.confidenceProvenance],
    sourceRefs: mergedSourceRefs,
    qualityFlags: mergeUniqueStrings(primary.qualityFlags, secondary.qualityFlags, 24),
  };
}

/**
 * Deterministic multi-source canonical entry merger for offline/staging datasets.
 * - Enforces license eligibility gate (`mode: 'production'` blocks unresolved-license sources).
 * - Never overwrites existing primary senses (`thichhoc-dict`, `koreader-en-vi`).
 * - Groups strictly by `(normalizedHeadword, canonicalPos)` and deduplicates conservatively.
 */
export function mergeCanonicalOfflineEntries(
  primaryEntries: ReadonlyArray<OfflineCanonicalEntry>,
  secondaryEntries: ReadonlyArray<OfflineCanonicalEntry>,
  options?: {
    mode?: 'production' | 'staging';
    allowUnverifiedSourcesInStaging?: boolean;
    allowPrivateUsePromotedSources?: boolean;
  }
): {
  entries: OfflineCanonicalEntry[];
  stats: MultiSourceMergeStats;
} {
  const mode = options?.mode ?? 'production';
  const allowStaging = Boolean(options?.allowUnverifiedSourcesInStaging);
  const allowPrivateUse = Boolean(options?.allowPrivateUsePromotedSources);

  const hasAuthorizedPrivateOverride = (entry: OfflineCanonicalEntry): boolean =>
    Boolean(
      allowPrivateUse &&
        entry.ownerPrivateUseOverride?.authorizedByOwner === true &&
        entry.ownerPrivateUseOverride?.scope === 'private_personal_use_only' &&
        entry.ownerPrivateUseOverride?.publicRedistributionApproved === false
    );

  const byHeadwordPos = new Map<string, OfflineCanonicalEntry>();
  const orderedKeys: string[] = [];
  const senseIndexByEntryAndKey = new Map<string, Map<string, number>>();
  let primarySenseCount = 0;
  let secondarySenseCount = 0;
  let addedCount = 0;
  let deduplicatedCount = 0;
  let preservedConflictCount = 0;
  let rejectedByGate = 0;

  const getBucketKey = (entry: OfflineCanonicalEntry) =>
    `${entry.normalizedHeadword}::${normalizeCanonicalPosKey(entry.partOfSpeech)}`;

  for (const rawPrimary of primaryEntries) {
    const allowPrimaryPrivate = hasAuthorizedPrivateOverride(rawPrimary);
    if (
      !areSourceRefsEligible(rawPrimary.sourceRefs, mode, allowStaging, allowPrimaryPrivate) ||
      (mode === 'production' && rawPrimary.containsUnresolvedProvenance && !allowPrimaryPrivate)
    ) {
      rejectedByGate += rawPrimary.senses.length;
      continue;
    }

    const bucketKey = getBucketKey(rawPrimary);
    const cloned: OfflineCanonicalEntry = {
      ...rawPrimary,
      displayForms: [...rawPrimary.displayForms],
      headwordAliases: [...rawPrimary.headwordAliases],
      originalPartOfSpeech: [...rawPrimary.originalPartOfSpeech],
      senses: rawPrimary.senses.map((s) => ({
        ...s,
        vietnameseMeanings: [...s.vietnameseMeanings],
        englishDefinitions: [...s.englishDefinitions],
        unalignedDefinitionsEn: [...s.unalignedDefinitionsEn],
        examples: [...s.examples],
        ...(s.semanticRelations
          ? { semanticRelations: mergeSemanticRelations(s.semanticRelations, undefined, 16) }
          : {}),
        confidenceProvenance: [...s.confidenceProvenance],
        sourceRefs: [...s.sourceRefs],
        qualityFlags: [...s.qualityFlags],
      })),
      pronunciations: [...rawPrimary.pronunciations],
      sourceRefs: [...rawPrimary.sourceRefs],
      qualityFlags: [...rawPrimary.qualityFlags],
      legalHoldStatuses: [...rawPrimary.legalHoldStatuses],
    };

    byHeadwordPos.set(bucketKey, cloned);
    orderedKeys.push(bucketKey);

    const senseMap = new Map<string, number>();
    cloned.senses.forEach((s, idx) => {
      primarySenseCount += 1;
      const key = buildSenseComparisonKey(cloned.partOfSpeech, s.meaningVi || s.definitionEn);
      if (key && !senseMap.has(key)) senseMap.set(key, idx);
    });
    senseIndexByEntryAndKey.set(bucketKey, senseMap);
  }

  for (const rawSec of secondaryEntries) {
    const allowSecPrivate = hasAuthorizedPrivateOverride(rawSec);
    if (
      !areSourceRefsEligible(rawSec.sourceRefs, mode, allowStaging, allowSecPrivate) ||
      (mode === 'production' && rawSec.containsUnresolvedProvenance && !allowSecPrivate)
    ) {
      rejectedByGate += rawSec.senses.length;
      continue;
    }

    const bucketKey = getBucketKey(rawSec);
    let target = byHeadwordPos.get(bucketKey);
    let senseMap = senseIndexByEntryAndKey.get(bucketKey);

    if (!target) {
      target = {
        ...rawSec,
        displayForms: [...rawSec.displayForms],
        headwordAliases: [...rawSec.headwordAliases],
        originalPartOfSpeech: [...rawSec.originalPartOfSpeech],
        senses: [],
        pronunciations: [...rawSec.pronunciations],
        sourceRefs: [...rawSec.sourceRefs],
        qualityFlags: [...rawSec.qualityFlags],
        legalHoldStatuses: [...rawSec.legalHoldStatuses],
      };
      byHeadwordPos.set(bucketKey, target);
      orderedKeys.push(bucketKey);
      senseMap = new Map<string, number>();
      senseIndexByEntryAndKey.set(bucketKey, senseMap);
    } else {
      target.displayForms = mergeUniqueStrings(target.displayForms, rawSec.displayForms, 10);
      target.headwordAliases = mergeUniqueStrings(target.headwordAliases, rawSec.headwordAliases, 16);
      target.originalPartOfSpeech = mergeUniqueStrings(
        target.originalPartOfSpeech,
        rawSec.originalPartOfSpeech,
        10
      );
      target.pronunciations = mergePronunciations(target.pronunciations, rawSec.pronunciations);
      target.sourceRefs = mergeSourceRefs(target.sourceRefs, rawSec.sourceRefs);
      target.qualityFlags = mergeUniqueStrings(target.qualityFlags, rawSec.qualityFlags, 24);
    }

    const hadInitialSenses = target.senses.length > 0;

    for (const secSense of rawSec.senses) {
      if (!areSourceRefsEligible(secSense.sourceRefs, mode, allowStaging, allowSecPrivate)) {
        rejectedByGate += 1;
        continue;
      }
      secondarySenseCount += 1;
      const key = buildSenseComparisonKey(rawSec.partOfSpeech, secSense.meaningVi || secSense.definitionEn);
      const existingIdx = key ? senseMap!.get(key) : undefined;
      if (existingIdx !== undefined) {
        target.senses[existingIdx] = mergeCanonicalSenseItems(target.senses[existingIdx], secSense);
        deduplicatedCount += 1;
      } else {
        if (hadInitialSenses) preservedConflictCount += 1;
        const nextIdx = target.senses.length;
        target.senses.push({
          ...secSense,
          vietnameseMeanings: [...secSense.vietnameseMeanings],
          englishDefinitions: [...secSense.englishDefinitions],
          unalignedDefinitionsEn: [...secSense.unalignedDefinitionsEn],
          examples: [...secSense.examples],
          ...(secSense.semanticRelations
            ? { semanticRelations: mergeSemanticRelations(secSense.semanticRelations, undefined, 16) }
            : {}),
          confidenceProvenance: [...secSense.confidenceProvenance],
          sourceRefs: [...secSense.sourceRefs],
          qualityFlags: [...secSense.qualityFlags],
        });
        if (key && !senseMap!.has(key)) senseMap!.set(key, nextIdx);
        addedCount += 1;
      }
    }
  }

  const entries = orderedKeys.map((k) => byHeadwordPos.get(k)!);
  const totalOutputCount = entries.reduce((acc, e) => acc + e.senses.length, 0);

  return {
    entries,
    stats: {
      primaryCount: primarySenseCount,
      secondaryCount: secondarySenseCount,
      addedCount,
      deduplicatedCount,
      preservedConflictCount,
      rejectedByLicenseGateCount: rejectedByGate,
      totalOutputCount,
    },
  };
}
