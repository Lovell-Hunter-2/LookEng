import type {
  DomainMetaSummary,
  EnEntry,
  EnExample,
  EnLookupResponse,
  EnSense,
  SemanticRelations,
  SenseSourceProvenance,
  TranslationStatus,
  ViExample,
  ViLookupResponse,
  ViSense,
} from '../types';
import { isPlaceholderMeaningVi } from './offlineDictionary/broadLookupSafety';

export interface DisplayPronunciationItem {
  id: 'uk' | 'us' | 'shared';
  accent: 'uk' | 'us';
  label: string;
  ipa: string | null;
  audio: string | null;
}

export interface DisplayInflectionRelation {
  variant: string;
  lemma: string;
  lemmaClickable: boolean;
  showQueryVariant: boolean;
}

export interface DisplayInflectionInfo {
  relation: DisplayInflectionRelation | null;
  wordForms: string[];
}

export interface DisplayViSense {
  partOfSpeech: string | null;
  meaningVi: string;
  definitionVi: string | null;
  definitionEn: string | null;
  isPendingTranslation: boolean;
  examples: ViExample[];
  synonyms: string[];
  antonyms: string[];
  semanticRelations?: SemanticRelations;
  labels: string[];
  isSupplemental?: boolean;
  domainMeta?: DomainMetaSummary;
  translationStatus?: TranslationStatus;
  reviewReasons?: string[];
  provenance?: SenseSourceProvenance[];
}

export interface DisplayViPosGroup {
  posKey: string;
  partOfSpeech: string | null;
  senses: DisplayViSense[];
}

export interface GroupedViSensesResult {
  groups: DisplayViPosGroup[];
  totalCount: number;
  visibleCount: number;
  hasMore: boolean;
  remainingCount: number;
  isSinglePos: boolean;
  hasMultiplePos: boolean;
}

export interface DisplayEnSense {
  definition: string;
  examples: EnExample[];
  synonyms: string[];
  antonyms: string[];
  semanticRelations?: SemanticRelations;
  labels: string[];
  isSupplemental?: boolean;
  domainMeta?: DomainMetaSummary;
  translationStatus?: TranslationStatus;
  reviewReasons?: string[];
  provenance?: SenseSourceProvenance[];
}

export interface DisplayEnPosGroup {
  posKey: string;
  partOfSpeech: string | null;
  senses: DisplayEnSense[];
}

export interface GroupedEnEntriesResult {
  groups: DisplayEnPosGroup[];
  totalCount: number;
  visibleCount: number;
  hasMore: boolean;
  remainingCount: number;
  isSinglePos: boolean;
  hasMultiplePos: boolean;
}

const MISSING_POS_VALUES = new Set(['', 'null', 'undefined', 'unknown', 'none', 'n/a']);
const INVALID_IPA_VALUES = new Set(['', '-', '--', 'n/a', 'none', 'null', 'undefined', 'phát âm']);

function cleanText(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim();
}

function normalizeIpa(raw: string | null | undefined): string | null {
  const cleaned = cleanText(raw);
  if (!cleaned) return null;
  if (INVALID_IPA_VALUES.has(cleaned.toLowerCase())) return null;
  return cleaned;
}

function normalizeAudioUrl(raw: string | null | undefined): string | null {
  const cleaned = cleanText(raw);
  if (!cleaned) return null;
  if (cleaned.startsWith('http://') || cleaned.startsWith('https://') || cleaned.startsWith('/')) {
    return cleaned;
  }
  return null;
}

function formatPosLabel(raw: string): string {
  const spaced = raw.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  if (!spaced) return '';
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function normalizePosForDisplay(rawPos?: string | null): {
  key: string;
  label: string | null;
} {
  const cleaned = cleanText(rawPos).replace(/_/g, ' ');
  const lower = cleaned.toLowerCase();
  if (!cleaned || MISSING_POS_VALUES.has(lower)) {
    return { key: '__missing__', label: null };
  }
  return {
    key: lower,
    label: formatPosLabel(cleaned),
  };
}

const RAW_SYNSET_ID_RE = /^(?:oewn-)?\d{6,}-[nvars]$/i;

function sanitizeRelationTerms(
  items: ReadonlyArray<string | null | undefined>,
  excludeLower?: string
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    const cleaned = cleanText(raw);
    if (!cleaned || RAW_SYNSET_ID_RE.test(cleaned)) continue;
    const key = cleaned.toLowerCase();
    if (excludeLower && key === excludeLower) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

function deduplicateStringsCaseInsensitive(items: ReadonlyArray<string | null | undefined>): string[] {
  return sanitizeRelationTerms(items);
}

function mergeDisplaySemanticRelations(
  a?: SemanticRelations,
  b?: SemanticRelations,
  excludeLower?: string
): SemanticRelations | undefined {
  if (!a && !b) return undefined;
  const keys: ReadonlyArray<keyof SemanticRelations> = [
    'synonyms',
    'antonyms',
    'hypernyms',
    'hyponyms',
    'meronyms',
    'holonyms',
    'related',
  ];
  const out: SemanticRelations = {};
  let hasAny = false;
  for (const k of keys) {
    const merged = sanitizeRelationTerms([...(a?.[k] || []), ...(b?.[k] || [])], excludeLower);
    if (merged.length > 0) {
      out[k] = merged;
      hasAny = true;
    }
  }
  return hasAny ? out : undefined;
}

function deduplicateProvenanceList(
  items: ReadonlyArray<SenseSourceProvenance> | undefined
): SenseSourceProvenance[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const out: SenseSourceProvenance[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (!item || !item.sourceRepo) continue;
    const key = `${item.sourceId}::${item.sourceRepo}::${item.sourceRecordId || ''}::${item.normalizedComparisonKey || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function deduplicateViExamples(examples: ReadonlyArray<ViExample> | undefined, maxCount = 5): ViExample[] {
  if (!Array.isArray(examples) || examples.length === 0) return [];
  const out: ViExample[] = [];
  const seen = new Set<string>();
  for (const ex of examples) {
    if (!ex) continue;
    const en = cleanText(ex.en);
    const vi = cleanText(ex.vi);
    if (!en && !vi) continue;
    const key = `${en.toLowerCase()}::${vi.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ en, vi });
    if (out.length >= maxCount) break;
  }
  return out;
}

function deduplicateEnExamples(examples: ReadonlyArray<EnExample> | undefined, maxCount = 5): EnExample[] {
  if (!Array.isArray(examples) || examples.length === 0) return [];
  const out: EnExample[] = [];
  const seen = new Set<string>();
  for (const ex of examples) {
    if (!ex) continue;
    const en = cleanText(ex.en);
    const vi = cleanText(ex.vi);
    if (!en && !vi) continue;
    const key = `${en.toLowerCase()}::${vi.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ en, vi: vi || null });
    if (out.length >= maxCount) break;
  }
  return out;
}

/**
 * Extracts clean UK/US/shared pronunciation items across entries without fabricating
 * IPA or placeholder labels when phonetic/audio data is missing.
 */
export function buildPronunciationDisplayItems(
  enData: EnLookupResponse | null | undefined,
  fallbackIpa?: string | null
): DisplayPronunciationItem[] {
  let ukIpa: string | null = null;
  let ukAudio: string | null = null;
  let usIpa: string | null = null;
  let usAudio: string | null = null;

  for (const entry of enData?.entries || []) {
    const uk = entry?.pronunciations?.uk;
    const us = entry?.pronunciations?.us;
    if (!ukIpa) ukIpa = normalizeIpa(uk?.ipa);
    if (!ukAudio) ukAudio = normalizeAudioUrl(uk?.audio);
    if (!usIpa) usIpa = normalizeIpa(us?.ipa);
    if (!usAudio) usAudio = normalizeAudioUrl(us?.audio);
  }

  const normalizedFallbackIpa = normalizeIpa(fallbackIpa);
  if (!ukIpa && normalizedFallbackIpa) ukIpa = normalizedFallbackIpa;
  if (!usIpa && normalizedFallbackIpa) usIpa = normalizedFallbackIpa;

  const hasUk = Boolean(ukIpa || ukAudio);
  const hasUs = Boolean(usIpa || usAudio);

  if (!hasUk && !hasUs) {
    return [];
  }

  if (hasUk && hasUs) {
    const sameIpa = Boolean(ukIpa && usIpa && ukIpa === usIpa);
    const sameAudio = ukAudio === usAudio;
    if (sameIpa && sameAudio) {
      return [
        {
          id: 'shared',
          accent: 'us',
          label: 'IPA',
          ipa: ukIpa,
          audio: ukAudio,
        },
      ];
    }

    return [
      {
        id: 'uk',
        accent: 'uk',
        label: 'UK',
        ipa: ukIpa,
        audio: ukAudio,
      },
      {
        id: 'us',
        accent: 'us',
        label: 'US',
        ipa: usIpa,
        audio: usAudio,
      },
    ];
  }

  if (hasUk) {
    return [
      {
        id: 'uk',
        accent: 'uk',
        label: 'UK',
        ipa: ukIpa,
        audio: ukAudio,
      },
    ];
  }

  return [
    {
      id: 'us',
      accent: 'us',
      label: 'US',
      ipa: usIpa,
      audio: usAudio,
    },
  ];
}

/**
 * Formats query-vs-lemma inflection relation and deduplicates any word forms
 * cleanly at the presentation layer without mutating stored data.
 */
export function buildInflectionDisplayInfo(params: {
  headword: string;
  matchedInflection?: { variant: string; lemma: string } | null;
  wordForms?: ReadonlyArray<string> | null;
}): DisplayInflectionInfo {
  const cleanHeadword = cleanText(params.headword);
  const headwordLower = cleanHeadword.toLowerCase();

  let relation: DisplayInflectionRelation | null = null;
  if (params.matchedInflection) {
    const variant = cleanText(params.matchedInflection.variant);
    const lemma = cleanText(params.matchedInflection.lemma) || cleanHeadword;
    const isDistinctRelation =
      Boolean(variant && lemma) &&
      (variant.toLowerCase() !== lemma.toLowerCase() ||
        variant.toLowerCase() !== headwordLower ||
        lemma.toLowerCase() !== headwordLower);

    if (isDistinctRelation) {
      relation = {
        variant,
        lemma,
        lemmaClickable: Boolean(lemma) && lemma.toLowerCase() !== headwordLower,
        showQueryVariant: Boolean(variant) && variant.toLowerCase() !== headwordLower,
      };
    }
  }

  const dedupedForms = deduplicateStringsCaseInsensitive(params.wordForms || []).filter(
    (form) => form.toLowerCase() !== headwordLower
  );

  return {
    relation,
    wordForms: dedupedForms,
  };
}

function cleanViSense(sense: ViSense & { labels?: string[] }): {
  posKey: string;
  posLabel: string | null;
  display: DisplayViSense;
} | null {
  const { key: posKey, label: posLabel } = normalizePosForDisplay(sense.partOfSpeech);
  const rawMeaningVi = cleanText(sense.meaningVi);
  const meaningVi = isPlaceholderMeaningVi(rawMeaningVi) ? '' : rawMeaningVi;

  const rawDefVi = cleanText(sense.definitionVi);
  const cleanedDefVi = rawDefVi && !isPlaceholderMeaningVi(rawDefVi) ? rawDefVi : '';
  const definitionVi =
    cleanedDefVi && cleanedDefVi.toLowerCase() !== meaningVi.toLowerCase() ? cleanedDefVi : null;

  const rawDefEn = cleanText(sense.definitionEn);
  const definitionEn = rawDefEn && !isPlaceholderMeaningVi(rawDefEn) ? rawDefEn : null;

  const examples = deduplicateViExamples(sense.examples, 4);
  const labels = deduplicateStringsCaseInsensitive(sense.labels || []);
  const semanticRelations = mergeDisplaySemanticRelations(sense.semanticRelations);
  const synonyms = deduplicateStringsCaseInsensitive([
    ...(sense.synonyms || []),
    ...(semanticRelations?.synonyms || []),
  ]);
  const antonyms = deduplicateStringsCaseInsensitive([
    ...(sense.antonyms || []),
    ...(semanticRelations?.antonyms || []),
  ]);

  if (!meaningVi && !definitionVi && !definitionEn && examples.length === 0) {
    return null;
  }

  return {
    posKey,
    posLabel,
    display: {
      partOfSpeech: posLabel,
      meaningVi,
      definitionVi,
      definitionEn,
      isPendingTranslation: Boolean(sense.isPendingTranslation) && !meaningVi && !definitionVi,
      examples,
      synonyms,
      antonyms,
      ...(semanticRelations ? { semanticRelations } : {}),
      labels,
      ...(sense.isSupplemental ? { isSupplemental: true } : {}),
      ...(sense.domainMeta ? { domainMeta: sense.domainMeta } : {}),
      ...(sense.translationStatus ? { translationStatus: sense.translationStatus } : {}),
      ...(sense.reviewReasons?.length ? { reviewReasons: [...sense.reviewReasons] } : {}),
      ...(sense.provenance && sense.provenance.length > 0
        ? { provenance: deduplicateProvenanceList(sense.provenance) }
        : {}),
    },
  };
}

function getViSenseSortTier(sense: DisplayViSense): number {
  const hasVietnamese = Boolean(sense.meaningVi || sense.definitionVi);
  if (hasVietnamese && !sense.isSupplemental) return 0;
  if (hasVietnamese && sense.isSupplemental) return 1;
  return 2;
}

/**
 * Groups EN–VI senses deterministically by normalized part of speech, prioritizing
 * primary Vietnamese meanings -> supplemental Vietnamese meanings -> English-only fallbacks,
 * removing placeholder/empty senses, and safely deduplicating exact sense duplicates.
 */
export function groupViSensesByPos(
  senses: ReadonlyArray<ViSense> | null | undefined,
  options?: { limit?: number }
): GroupedViSensesResult {
  const rawList = Array.isArray(senses) ? senses : [];
  const groupsMap = new Map<string, DisplayViPosGroup>();
  const orderedGroupKeys: string[] = [];
  const seenSenseKeys = new Map<string, DisplayViSense>();
  let totalCount = 0;

  for (const rawSense of rawList) {
    if (!rawSense) continue;
    const cleaned = cleanViSense(rawSense as ViSense & { labels?: string[] });
    if (!cleaned) continue;

    const { posKey, posLabel, display } = cleaned;
    const senseDedupeKey = [
      posKey,
      display.meaningVi.toLowerCase(),
      (display.definitionVi || '').toLowerCase(),
      (display.definitionEn || '').toLowerCase(),
    ].join('::');

    const existingSense = seenSenseKeys.get(senseDedupeKey);
    if (existingSense) {
      existingSense.examples = deduplicateViExamples(
        [...existingSense.examples, ...display.examples],
        4
      );
      existingSense.synonyms = deduplicateStringsCaseInsensitive([
        ...existingSense.synonyms,
        ...display.synonyms,
      ]);
      existingSense.antonyms = deduplicateStringsCaseInsensitive([
        ...existingSense.antonyms,
        ...display.antonyms,
      ]);
      const combinedRel = mergeDisplaySemanticRelations(
        existingSense.semanticRelations,
        display.semanticRelations
      );
      if (combinedRel) {
        existingSense.semanticRelations = combinedRel;
      }
      existingSense.labels = deduplicateStringsCaseInsensitive([
        ...existingSense.labels,
        ...display.labels,
      ]);
      const combinedProv = deduplicateProvenanceList([
        ...(existingSense.provenance || []),
        ...(display.provenance || []),
      ]);
      if (combinedProv.length > 0) {
        existingSense.provenance = combinedProv;
      }
      if (!display.isSupplemental && existingSense.isSupplemental) {
        existingSense.isSupplemental = false;
      }
      continue;
    }

    let group = groupsMap.get(posKey);
    if (!group) {
      group = {
        posKey,
        partOfSpeech: posLabel,
        senses: [],
      };
      groupsMap.set(posKey, group);
      orderedGroupKeys.push(posKey);
    }

    group.senses.push(display);
    seenSenseKeys.set(senseDedupeKey, display);
    totalCount += 1;
  }

  const allGroups = orderedGroupKeys.map((k) => {
    const grp = groupsMap.get(k)!;
    grp.senses.sort((a, b) => getViSenseSortTier(a) - getViSenseSortTier(b));
    return grp;
  });
  const limit = options?.limit;

  let visibleGroups: DisplayViPosGroup[];
  let visibleCount = 0;

  if (typeof limit === 'number' && limit >= 0 && totalCount > limit) {
    visibleGroups = [];
    for (const group of allGroups) {
      if (visibleCount >= limit) break;
      const remainingBudget = limit - visibleCount;
      const slicedSenses = group.senses.slice(0, remainingBudget);
      if (slicedSenses.length > 0) {
        visibleGroups.push({
          ...group,
          senses: slicedSenses,
        });
        visibleCount += slicedSenses.length;
      }
    }
  } else {
    visibleGroups = allGroups;
    visibleCount = totalCount;
  }

  const remainingCount = Math.max(0, totalCount - visibleCount);
  const namedGroupCount = allGroups.filter((g) => g.partOfSpeech !== null).length;

  return {
    groups: visibleGroups,
    totalCount,
    visibleCount,
    hasMore: remainingCount > 0,
    remainingCount,
    isSinglePos: allGroups.length === 1 && namedGroupCount === 1,
    hasMultiplePos: allGroups.length > 1,
  };
}

function cleanEnSense(sense: EnSense): DisplayEnSense | null {
  const rawDef = cleanText(sense.definition);
  if (!rawDef || isPlaceholderMeaningVi(rawDef)) return null;

  const semanticRelations = mergeDisplaySemanticRelations(sense.semanticRelations);
  const synonyms = deduplicateStringsCaseInsensitive([
    ...(sense.synonyms || []),
    ...(semanticRelations?.synonyms || []),
  ]);
  const antonyms = deduplicateStringsCaseInsensitive([
    ...(sense.antonyms || []),
    ...(semanticRelations?.antonyms || []),
  ]);

  return {
    definition: rawDef,
    examples: deduplicateEnExamples(sense.examples, 4),
    synonyms,
    antonyms,
    ...(semanticRelations ? { semanticRelations } : {}),
    labels: deduplicateStringsCaseInsensitive(sense.labels || []),
    ...(sense.isSupplemental ? { isSupplemental: true } : {}),
    ...(sense.domainMeta ? { domainMeta: sense.domainMeta } : {}),
    ...(sense.translationStatus ? { translationStatus: sense.translationStatus } : {}),
    ...(sense.reviewReasons?.length ? { reviewReasons: [...sense.reviewReasons] } : {}),
    ...(sense.provenance && sense.provenance.length > 0
      ? { provenance: deduplicateProvenanceList(sense.provenance) }
      : {}),
  };
}

/**
 * Groups EN–EN dictionary entries deterministically by normalized part of speech,
 * merging split entries sharing the same POS and cleanly removing blank/placeholder senses.
 */
export function groupEnEntriesByPos(
  entries: ReadonlyArray<EnEntry> | null | undefined,
  options?: { limit?: number }
): GroupedEnEntriesResult {
  const rawEntries = Array.isArray(entries) ? entries : [];
  const groupsMap = new Map<string, DisplayEnPosGroup>();
  const orderedGroupKeys: string[] = [];
  const seenSenseKeys = new Map<string, DisplayEnSense>();
  let totalCount = 0;

  for (const entry of rawEntries) {
    if (!entry) continue;
    const { key: posKey, label: posLabel } = normalizePosForDisplay(entry.partOfSpeech);

    for (const rawSense of entry.senses || []) {
      if (!rawSense) continue;
      const cleaned = cleanEnSense(rawSense);
      if (!cleaned) continue;

      const senseDedupeKey = `${posKey}::${cleaned.definition.toLowerCase()}`;
      const existingSense = seenSenseKeys.get(senseDedupeKey);
      if (existingSense) {
        existingSense.examples = deduplicateEnExamples(
          [...existingSense.examples, ...cleaned.examples],
          4
        );
        existingSense.synonyms = deduplicateStringsCaseInsensitive([
          ...existingSense.synonyms,
          ...cleaned.synonyms,
        ]);
        existingSense.antonyms = deduplicateStringsCaseInsensitive([
          ...existingSense.antonyms,
          ...cleaned.antonyms,
        ]);
        const combinedRel = mergeDisplaySemanticRelations(
          existingSense.semanticRelations,
          cleaned.semanticRelations
        );
        if (combinedRel) {
          existingSense.semanticRelations = combinedRel;
        }
        existingSense.labels = deduplicateStringsCaseInsensitive([
          ...existingSense.labels,
          ...cleaned.labels,
        ]);
        const combinedProv = deduplicateProvenanceList([
          ...(existingSense.provenance || []),
          ...(cleaned.provenance || []),
        ]);
        if (combinedProv.length > 0) {
          existingSense.provenance = combinedProv;
        }
        if (!cleaned.isSupplemental && existingSense.isSupplemental) {
          existingSense.isSupplemental = false;
        }
        continue;
      }

      let group = groupsMap.get(posKey);
      if (!group) {
        group = {
          posKey,
          partOfSpeech: posLabel,
          senses: [],
        };
        groupsMap.set(posKey, group);
        orderedGroupKeys.push(posKey);
      }

      group.senses.push(cleaned);
      seenSenseKeys.set(senseDedupeKey, cleaned);
      totalCount += 1;
    }
  }

  const allGroups = orderedGroupKeys.map((k) => {
    const grp = groupsMap.get(k)!;
    grp.senses.sort((a, b) => Number(Boolean(a.isSupplemental)) - Number(Boolean(b.isSupplemental)));
    return grp;
  });
  const limit = options?.limit;

  let visibleGroups: DisplayEnPosGroup[];
  let visibleCount = 0;

  if (typeof limit === 'number' && limit >= 0 && totalCount > limit) {
    visibleGroups = [];
    for (const group of allGroups) {
      if (visibleCount >= limit) break;
      const remainingBudget = limit - visibleCount;
      const slicedSenses = group.senses.slice(0, remainingBudget);
      if (slicedSenses.length > 0) {
        visibleGroups.push({
          ...group,
          senses: slicedSenses,
        });
        visibleCount += slicedSenses.length;
      }
    }
  } else {
    visibleGroups = allGroups;
    visibleCount = totalCount;
  }

  const remainingCount = Math.max(0, totalCount - visibleCount);
  const namedGroupCount = allGroups.filter((g) => g.partOfSpeech !== null).length;

  return {
    groups: visibleGroups,
    totalCount,
    visibleCount,
    hasMore: remainingCount > 0,
    remainingCount,
    isSinglePos: allGroups.length === 1 && namedGroupCount === 1,
    hasMultiplePos: allGroups.length > 1,
  };
}

/**
 * Extracts a clean default Vietnamese/English meaning for saving vocabulary items
 * while skipping empty or placeholder strings.
 */
export function extractDefaultDisplayMeaning(
  viData: ViLookupResponse | null | undefined,
  enData: EnLookupResponse | null | undefined
): string {
  const viGrouped = groupViSensesByPos(viData?.senses);
  const firstVi = viGrouped.groups[0]?.senses[0];
  if (firstVi) {
    return firstVi.meaningVi || firstVi.definitionVi || firstVi.definitionEn || '';
  }
  const enGrouped = groupEnEntriesByPos(enData?.entries);
  return enGrouped.groups[0]?.senses[0]?.definition || '';
}

export interface AggregatedSemanticRelations {
  synonyms: string[];
  antonyms: string[];
  hypernyms: string[];
  hyponyms: string[];
  meronyms: string[];
  holonyms: string[];
  related: string[];
  totalCount: number;
}

/**
 * Aggregates and deduplicates WordNet / dictionary semantic relations across
 * response-level and sense-level data while stripping the headword itself and
 * any malformed/raw synset identifiers.
 */
export function aggregateSemanticRelations(
  enData: EnLookupResponse | null | undefined,
  viData: ViLookupResponse | null | undefined,
  excludeWord?: string | null
): AggregatedSemanticRelations | null {
  const excludeLower = cleanText(excludeWord).toLowerCase() || undefined;
  let merged: SemanticRelations | undefined;

  if (enData?.semanticRelations) {
    merged = mergeDisplaySemanticRelations(merged, enData.semanticRelations, excludeLower);
  }
  if (viData?.semanticRelations) {
    merged = mergeDisplaySemanticRelations(merged, viData.semanticRelations, excludeLower);
  }

  for (const entry of enData?.entries || []) {
    for (const s of entry.senses || []) {
      merged = mergeDisplaySemanticRelations(
        merged,
        {
          ...(s.semanticRelations || {}),
          synonyms: [...(s.synonyms || []), ...(s.semanticRelations?.synonyms || [])],
          antonyms: [...(s.antonyms || []), ...(s.semanticRelations?.antonyms || [])],
        },
        excludeLower
      );
    }
  }

  for (const s of viData?.senses || []) {
    merged = mergeDisplaySemanticRelations(
      merged,
      {
        ...(s.semanticRelations || {}),
        synonyms: [...(s.synonyms || []), ...(s.semanticRelations?.synonyms || [])],
        antonyms: [...(s.antonyms || []), ...(s.semanticRelations?.antonyms || [])],
      },
      excludeLower
    );
  }

  if (!merged) return null;

  const synonyms = (merged.synonyms || []).slice(0, 12);
  const antonyms = (merged.antonyms || []).slice(0, 10);
  const hypernyms = (merged.hypernyms || []).slice(0, 8);
  const hyponyms = (merged.hyponyms || []).slice(0, 10);
  const meronyms = (merged.meronyms || []).slice(0, 8);
  const holonyms = (merged.holonyms || []).slice(0, 8);
  const related = (merged.related || []).slice(0, 10);

  const totalCount =
    synonyms.length +
    antonyms.length +
    hypernyms.length +
    hyponyms.length +
    meronyms.length +
    holonyms.length +
    related.length;

  if (totalCount === 0) return null;

  return {
    synonyms,
    antonyms,
    hypernyms,
    hyponyms,
    meronyms,
    holonyms,
    related,
    totalCount,
  };
}
