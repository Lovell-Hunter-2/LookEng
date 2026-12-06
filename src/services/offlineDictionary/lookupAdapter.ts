import type {
  DictSource,
  DictTab,
  EnEntry,
  EnLookupResponse,
  EnSense,
  SemanticRelations,
  SenseSourceProvenance,
  SmartInputType,
  ViExample,
  ViLookupResponse,
  ViSense,
} from '../../types';
import { getEnglishCueLexicalEnrichment } from '../englishcue/enrichment';
import {
  detectInputType,
  enhanceVietnameseLookupWithEnglishDefinitions,
  fetchFreeDictionaryEntry,
  lookupSmartTerm,
  translateEnglishPartOfSpeech,
  type DefinitionTranslationCacheAdapter,
  type SmartLookupCacheAdapter,
  type SmartLookupResult,
  type TranslateTextsFn,
} from '../smartDictionary';
import {
  evaluateBroadLookupMatches,
  isPlaceholderMeaningVi,
} from './broadLookupSafety';
import {
  classifyOfflineEngineFailure,
  classifyStorageExceptionReason,
  resolvePackInfoFromShardId,
  type OfflineFailureDetails,
} from './errorClassification';
import { offlineDictionaryEngine, type OfflineDictionaryEngine } from './engine';
import {
  aggregateResponseSemanticRelations,
  buildSenseComparisonKey,
  mergeEnLookupWithLocalData,
  mergeSemanticRelations,
  mergeViLookupWithLocalData,
} from './multiSourceMerge';
import {
  enforceOfflineCacheLimit,
  getOfflineDictionaryPreferences,
  type OfflineDictionaryPreferences,
  type StorageLike,
} from './preferences';
import type {
  OfflineCanonicalEntry,
  OfflineInflectionQualityTier,
  OfflineSourceRef,
  OfflineSourceRepoKey,
} from './types';

export type OfflineFallbackLookupStatus =
  | 'found'
  | 'not_found'
  | 'unavailable_offline'
  | 'network_error'
  | 'storage_error';

export type LookupSourceLayer =
  | 'local_expressions'
  | 'online_api'
  | 'offline_dictionary'
  | 'personal_cache'
  | 'none';

export interface OnlineLocalEnrichmentStats {
  localEntriesMatched: number;
  addedSensesCount: number;
  deduplicatedSensesCount: number;
}

export interface IntegratedLookupResult extends SmartLookupResult {
  lookupStatus: OfflineFallbackLookupStatus;
  sourceLayer: LookupSourceLayer;
  fromOfflineDictionary: boolean;
  matchedInflection: {
    variant: string;
    lemma: string;
    qualityTier?: OfflineInflectionQualityTier;
  } | null;
  offlineShardId: string | null;
  offlineErrorCode?: string;
  offlineFailure?: OfflineFailureDetails;
  blockedBroadLookupCount?: number;
  enrichmentStats?: OnlineLocalEnrichmentStats;
}

export type OfflineAdapterEngine = Pick<
  OfflineDictionaryEngine,
  'lookupHeadword' | 'lookupInflection' | 'getDictionaryStorageStats' | 'evictLruShards'
>;

export interface IntegratedLookupOptions {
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
  offlineEngine?: OfflineAdapterEngine;
  preferences?: OfflineDictionaryPreferences;
  preferencesStorage?: StorageLike;
  /** Enrich online API results with already-installed local dictionary shards (strictly no network). Defaults to true. */
  enrichOnlineWithLocal?: boolean;
}

const CLEAN_CORE_SOURCE_MAP: Record<OfflineSourceRepoKey, DictSource> = {
  'thichhoc-dict': {
    name: 'Thichhoc Dictionary',
    url: 'https://github.com/thichhoc-org/thichhoc-dict',
    license: 'CC BY-SA 4.0',
  },
  'koreader-en-vi': {
    name: 'KOReader English–Vietnamese',
    url: 'https://github.com/DanielGregorini/koreader-dicts',
    license: 'CC BY-SA 4.0',
  },
  'skypediacode-en-vi': {
    name: 'SkyPedia EN–VI (bản cá nhân)',
    url: 'https://github.com/skypediacode/english-vietnamese-dictionary',
    license: 'Bản dùng cá nhân',
  },
  englishcue: {
    name: 'EnglishCue Datasets',
    url: 'https://englishcue.app/datasets',
    license: 'CC BY 4.0',
  },
  'open-english-wordnet': {
    name: 'Open English WordNet',
    url: 'https://en-word.net',
    license: 'CC BY 4.0',
  },
  slanglane: {
    name: 'SlangLane (CC BY 4.0)',
    url: 'https://slanglane.com/data',
    license: 'CC BY 4.0',
  },
  'cftc-glossary': {
    name: 'CFTC Glossary',
    url: 'https://www.cftc.gov/LearnAndProtect/AdvisoriesAndArticles/CFTCGlossary/index.htm',
    license: 'US Government Public Domain',
  },
  'cncf-glossary': {
    name: 'CNCF Cloud Native Glossary',
    url: 'https://glossary.cncf.io/',
    license: 'CC BY 4.0',
  },
  'cncf-glossary-vi': {
    name: 'CNCF Glossary (Vietnamese)',
    url: 'https://glossary.cncf.io/vi/',
    license: 'CC BY 4.0',
  },
  'codata-casrai-rdm': {
    name: 'CODATA CASRAI RDM Terminology',
    url: 'https://codata.org',
    license: 'CC BY 4.0 / CC0 1.0',
  },
  'eurovoc-econ-biz-fin': {
    name: 'EuroVoc (Economics & Finance)',
    url: 'http://eurovoc.europa.eu',
    license: 'CC BY 4.0',
  },
  'eurovoc-media-academic': {
    name: 'EuroVoc (Media & Academic)',
    url: 'http://eurovoc.europa.eu',
    license: 'CC BY 4.0',
  },
  'eurovoc-mkt-law': {
    name: 'EuroVoc (Marketing & Law)',
    url: 'http://eurovoc.europa.eu',
    license: 'CC BY 4.0',
  },
  'google-ml-glossary': {
    name: 'Google Machine Learning Glossary',
    url: 'https://developers.google.com/machine-learning/glossary',
    license: 'CC BY 4.0',
  },
  'iupac-goldbook-skos': {
    name: 'IUPAC Gold Book',
    url: 'https://goldbook.iupac.org/',
    license: 'CC BY-SA 4.0',
  },
  'kaikki-en-academic': {
    name: 'Wiktionary / Kaikki (Academic)',
    url: 'https://kaikki.org/dictionary/English/',
    license: 'CC BY-SA 4.0',
  },
  'kaikki-en-business-econ': {
    name: 'Wiktionary / Kaikki (Business & Econ)',
    url: 'https://kaikki.org/dictionary/English/',
    license: 'CC BY-SA 4.0',
  },
  'kaikki-en-finance-banking': {
    name: 'Wiktionary / Kaikki (Finance & Banking)',
    url: 'https://kaikki.org/dictionary/English/',
    license: 'CC BY-SA 4.0',
  },
  'kaikki-en-journalism-media': {
    name: 'Wiktionary / Kaikki (Journalism & Media)',
    url: 'https://kaikki.org/dictionary/English/',
    license: 'CC BY-SA 4.0',
  },
  'kaikki-en-law': {
    name: 'Wiktionary / Kaikki (Law)',
    url: 'https://kaikki.org/dictionary/English/',
    license: 'CC BY-SA 4.0',
  },
  'kaikki-en-linguistics': {
    name: 'Wiktionary / Kaikki (Linguistics)',
    url: 'https://kaikki.org/dictionary/English/',
    license: 'CC BY-SA 4.0',
  },
  'kaikki-en-literature': {
    name: 'Wiktionary / Kaikki (Literature)',
    url: 'https://kaikki.org/dictionary/English/',
    license: 'CC BY-SA 4.0',
  },
  'kaikki-en-marketing-ecom': {
    name: 'Wiktionary / Kaikki (Marketing & E-commerce)',
    url: 'https://kaikki.org/dictionary/English/',
    license: 'CC BY-SA 4.0',
  },
  'kaikki-en-science-edu': {
    name: 'Wiktionary / Kaikki (Science & Education)',
    url: 'https://kaikki.org/dictionary/English/',
    license: 'CC BY-SA 4.0',
  },
  'kaikki-en-tech-it': {
    name: 'Wiktionary / Kaikki (Tech & IT)',
    url: 'https://kaikki.org/dictionary/English/',
    license: 'CC BY-SA 4.0',
  },
  'kaikki-vi-wiktionary': {
    name: 'Wiktionary / Kaikki (Vietnamese)',
    url: 'https://kaikki.org/dictionary/Vietnamese/',
    license: 'CC BY-SA 4.0',
  },
  'kubernetes-glossary-vi': {
    name: 'Kubernetes Glossary (Vietnamese)',
    url: 'https://kubernetes.io/vi/docs/reference/glossary/',
    license: 'CC BY 4.0',
  },
  'leipzig-glossing-rules': {
    name: 'Leipzig Glossing Rules',
    url: 'https://www.eva.mpg.de/lingua/resources/glossing-rules.php',
    license: 'Open Academic Standard (Max Planck EVA)',
  },
  'lookeng-6d4-context-llm': {
    name: 'LookEng Domain EN–VI',
    url: 'https://lookeng.local',
    license: 'CC BY-SA 4.0',
  },
  'mdn-web-docs-glossary': {
    name: 'MDN Web Docs Glossary',
    url: 'https://developer.mozilla.org/en-US/docs/Glossary',
    license: 'CC BY-SA 2.5',
  },
  'nist-csrc-glossary': {
    name: 'NIST CSRC Glossary',
    url: 'https://csrc.nist.gov/glossary',
    license: 'Public Domain (U.S. Government / NIST)',
  },
  'oewn-2025-domain-filtered': {
    name: 'Open English WordNet (Domain Filtered)',
    url: 'https://en-word.net/',
    license: 'CC BY 4.0',
  },
  'oewn-2025-journalism-media': {
    name: 'Open English WordNet (Journalism & Media)',
    url: 'https://en-word.net/',
    license: 'CC BY 4.0',
  },
  'oewn-2025-linguistics': {
    name: 'Open English WordNet (Linguistics)',
    url: 'https://en-word.net/',
    license: 'CC BY 4.0',
  },
  'oewn-2025-literary-terms': {
    name: 'Open English WordNet (Literary Terms)',
    url: 'https://en-word.net/',
    license: 'CC BY 4.0',
  },
  'oewn-2025-literary-vocab': {
    name: 'Open English WordNet (Literary Vocab)',
    url: 'https://en-word.net/',
    license: 'CC BY 4.0',
  },
  'oewn-academic-awl-filtered': {
    name: 'Open English WordNet (Academic / AWL)',
    url: 'https://en-word.net/',
    license: 'CC BY 4.0',
  },
  'schema-org-marketing': {
    name: 'Schema.org (Marketing)',
    url: 'https://schema.org/',
    license: 'CC BY-SA 3.0',
  },
  'schema-org-media': {
    name: 'Schema.org (Media)',
    url: 'https://schema.org/',
    license: 'CC BY-SA 3.0',
  },
  'sec-investor-glossary': {
    name: 'SEC Investor.gov Glossary',
    url: 'https://www.investor.gov/introduction-investing/investing-basics/glossary',
    license: 'US Government Public Domain',
  },
  'uscourts-glossary': {
    name: 'US Courts Legal Glossary',
    url: 'https://www.uscourts.gov/glossary',
    license: 'US Government Public Domain',
  },
  'wikipedia-wikidata-en-vi': {
    name: 'Wikipedia / Wikidata EN–VI',
    url: 'https://www.wikidata.org/',
    license: 'CC0 1.0 / CC BY-SA 4.0',
  },
  'wiktionary-wikipedia-business': {
    name: 'Wiktionary & Wikipedia (Business)',
    url: 'https://en.wiktionary.org/',
    license: 'CC BY-SA 4.0',
  },
  'wiktionary-wikipedia-ling-lit': {
    name: 'Wiktionary & Wikipedia (Linguistics & Literature)',
    url: 'https://en.wiktionary.org/',
    license: 'CC BY-SA 4.0',
  },
  'wiktionary-wikipedia-marketing': {
    name: 'Wiktionary & Wikipedia (Marketing)',
    url: 'https://en.wiktionary.org/',
    license: 'CC BY-SA 4.0',
  },
  'wiktionary-wikipedia-media-acad': {
    name: 'Wiktionary & Wikipedia (Media & Academic)',
    url: 'https://en.wiktionary.org/',
    license: 'CC BY-SA 4.0',
  },
};

const EXTRA_POS_VI_MAP: Record<string, string> = {
  'proper noun': 'Danh từ riêng',
  'phrasal verb': 'Cụm động từ',
  affix: 'Phụ tố',
  particle: 'Tiểu từ',
  other: 'Khác',
};

function mapOfflinePosEnglish(pos: OfflineCanonicalEntry['partOfSpeech']): string {
  if (!pos) return 'other';
  return pos.replace(/_/g, ' ');
}

function mapOfflinePosVietnamese(pos: OfflineCanonicalEntry['partOfSpeech']): string {
  if (!pos) return '';
  const spaced = pos.replace(/_/g, ' ').toLowerCase();
  if (EXTRA_POS_VI_MAP[spaced]) return EXTRA_POS_VI_MAP[spaced];
  return translateEnglishPartOfSpeech(spaced);
}

function isSupportedOfflineSourceRepo(repo: OfflineSourceRepoKey): boolean {
  return Object.prototype.hasOwnProperty.call(CLEAN_CORE_SOURCE_MAP, repo);
}

function hasValidEntryPrivateUseOverride(entry: OfflineCanonicalEntry): boolean {
  const ov = entry.ownerPrivateUseOverride;
  return Boolean(
    ov &&
      ov.authorizedByOwner === true &&
      ov.scope === 'private_personal_use_only' &&
      ov.publicRedistributionApproved === false
  );
}

function extractOfflineSources(entries: OfflineCanonicalEntry[]): DictSource[] {
  const seen = new Set<OfflineSourceRepoKey>();
  const sources: DictSource[] = [];

  for (const entry of entries) {
    for (const ref of entry.sourceRefs || []) {
      const repo = ref.sourceRepo;
      if (isSupportedOfflineSourceRepo(repo) && !seen.has(repo)) {
        seen.add(repo);
        sources.push(CLEAN_CORE_SOURCE_MAP[repo]);
      }
    }
    for (const sense of entry.senses || []) {
      for (const ref of sense.sourceRefs || []) {
        const repo = ref.sourceRepo;
        if (isSupportedOfflineSourceRepo(repo) && !seen.has(repo)) {
          seen.add(repo);
          sources.push(CLEAN_CORE_SOURCE_MAP[repo]);
        }
      }
      for (const vm of sense.vietnameseMeanings || []) {
        const repo = vm.sourceRepo;
        if (
          repo !== 'lookeng-6d4-context-llm' &&
          isSupportedOfflineSourceRepo(repo) &&
          !seen.has(repo)
        ) {
          seen.add(repo);
          sources.push(CLEAN_CORE_SOURCE_MAP[repo]);
        }
      }
    }
  }

  if (sources.length === 0) {
    return [CLEAN_CORE_SOURCE_MAP['thichhoc-dict'], CLEAN_CORE_SOURCE_MAP['koreader-en-vi']];
  }
  return sources;
}

function extractUkUsPronunciations(entry: OfflineCanonicalEntry): {
  ukIpa: string | null;
  usIpa: string | null;
} {
  const prons = entry.pronunciations || [];
  const uk = prons.find((p) => p.region === 'uk')?.ipa || prons.find((p) => p.region === 'general')?.ipa || null;
  const us = prons.find((p) => p.region === 'us')?.ipa || prons.find((p) => p.region === 'general')?.ipa || null;
  return {
    ukIpa: uk ? uk.trim() : null,
    usIpa: us ? us.trim() : null,
  };
}

function deduplicateOfflineExamples(
  examples: OfflineCanonicalEntry['senses'][number]['examples'],
  limit = 3
): ViExample[] {
  // Prioritize curated / natural examples ahead of synthetic templates
  const ordered = [...(examples || [])].sort((a, b) => {
    const aSynth = a?.isSyntheticExample ? 1 : 0;
    const bSynth = b?.isSyntheticExample ? 1 : 0;
    return aSynth - bSynth;
  });
  const out: ViExample[] = [];
  const seen = new Set<string>();
  for (const ex of ordered) {
    const en = (ex.textEn || '').trim();
    const vi = (ex.textVi || '').trim();
    if (!en && !vi) continue;
    const key = `${en.toLowerCase()}::${vi.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ en, vi });
    if (out.length >= limit) break;
  }
  return out;
}

function buildSenseProvenanceFromRefs(
  refs: ReadonlyArray<OfflineSourceRef> | undefined,
  partOfSpeech: string | null | undefined,
  originalMeaning: string,
  fallbackId: string,
  entryPrivateUseOverride = false
): SenseSourceProvenance[] {
  const compKey = buildSenseComparisonKey(partOfSpeech, originalMeaning);
  if (!refs || refs.length === 0) {
    return [
      {
        sourceId: fallbackId,
        sourceRepo: 'thichhoc-dict',
        license: 'CC BY-SA 4.0',
        originalMeaning,
        normalizedComparisonKey: compKey,
      },
    ];
  }

  const out: SenseSourceProvenance[] = [];
  const seen = new Set<string>();
  for (const ref of refs) {
    const key = `${ref.sourceRepo}::${ref.sourceRecordId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const hasOverrideForRef =
      entryPrivateUseOverride &&
      (ref.sourceRepo === 'skypediacode-en-vi' || ref.legalHoldStatus === 'hold_unresolved_license');
    out.push({
      sourceId: `${ref.sourceRepo}:${ref.sourceRecordId}`,
      sourceRepo: ref.sourceRepo,
      sourceRecordId: ref.sourceRecordId,
      license: ref.license || 'CC BY-SA 4.0',
      ...(ref.legalHoldStatus ? { legalHoldStatus: ref.legalHoldStatus } : {}),
      ...(hasOverrideForRef ? { ownerPrivateUseOverride: true } : {}),
      originalMeaning,
      normalizedComparisonKey: compKey,
    });
  }
  return out;
}

function mergeProvenanceLists(
  a: ReadonlyArray<SenseSourceProvenance> | undefined,
  b: ReadonlyArray<SenseSourceProvenance> | undefined
): SenseSourceProvenance[] {
  const out: SenseSourceProvenance[] = [];
  const seen = new Set<string>();
  for (const item of [...(a || []), ...(b || [])]) {
    if (!item || !item.sourceRepo) continue;
    const key = `${item.sourceId}::${item.sourceRepo}::${item.sourceRecordId || ''}::${item.normalizedComparisonKey || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export function convertOfflineEntriesToLookupData(
  queryWord: string,
  entries: OfflineCanonicalEntry[]
): {
  headword: string;
  enData: EnLookupResponse;
  viData: ViLookupResponse;
} {
  const validEntries = entries
    .filter((e) => e.recordType !== 'attribution_meta')
    .sort((a, b) => {
      const aHasPrimary = (a.senses || []).some((s) => !s.isSupplemental);
      const bHasPrimary = (b.senses || []).some((s) => !s.isSupplemental);
      if (aHasPrimary === bHasPrimary) return 0;
      return aHasPrimary ? -1 : 1;
    });
  const headword = validEntries[0]?.headword || queryWord;
  const sources = extractOfflineSources(validEntries);

  const enEntries: EnEntry[] = [];
  const viSenses: ViSense[] = [];
  const seenViKeys = new Map<string, number>();
  const collectedRelations: SemanticRelations[] = [];

  for (const entry of validEntries) {
    const posEn = mapOfflinePosEnglish(entry.partOfSpeech);
    const posVi = mapOfflinePosVietnamese(entry.partOfSpeech);
    const { ukIpa, usIpa } = extractUkUsPronunciations(entry);
    const entryHasPrivateUseOverride = hasValidEntryPrivateUseOverride(entry);

    const enSensesWithPriority: Array<{ sense: EnSense; hasEnglishDef: boolean }> = [];
    const orderedEntrySenses = [...(entry.senses || [])].sort(
      (a, b) => Number(Boolean(a?.isSupplemental)) - Number(Boolean(b?.isSupplemental))
    );
    for (const sense of orderedEntrySenses) {
      const defEn = (sense.definitionEn || sense.unalignedDefinitionsEn?.[0] || '').trim();
      const rawMeaningVi = (sense.meaningVi || '').trim();
      const meaningVi = isPlaceholderMeaningVi(rawMeaningVi) ? '' : rawMeaningVi;
      const examples = deduplicateOfflineExamples(sense.examples, 3);
      const effectiveRefs =
        sense.sourceRefs && sense.sourceRefs.length > 0 ? sense.sourceRefs : entry.sourceRefs;
      const isSupplemental = Boolean(sense.isSupplemental);
      const senseRel = mergeSemanticRelations(sense.semanticRelations, undefined, 16);
      if (senseRel) {
        collectedRelations.push(senseRel);
      }
      const senseSyns = senseRel?.synonyms ? [...senseRel.synonyms] : [];
      const senseAnts = senseRel?.antonyms ? [...senseRel.antonyms] : [];
      const senseLabels = Array.isArray(sense.labels)
        ? Array.from(new Set(sense.labels.map((l) => (l || '').trim()).filter(Boolean)))
        : [];
      const domainMeta = sense.domainMeta;
      const translationStatus = sense.translationStatus;
      const reviewReasons = sense.translationProvenance?.reviewReasons?.filter(Boolean);

      if (defEn || meaningVi) {
        const enText = defEn || meaningVi;
        enSensesWithPriority.push({
          hasEnglishDef: Boolean(defEn),
          sense: {
            definition: enText,
            examples: examples
              .filter((e) => e.en)
              .map((e) => ({ en: e.en, vi: e.vi || null })),
            synonyms: senseSyns,
            ...(senseAnts.length > 0 ? { antonyms: senseAnts } : {}),
            ...(senseRel ? { semanticRelations: senseRel } : {}),
            labels: senseLabels,
            ...(domainMeta ? { domainMeta } : {}),
            ...(translationStatus ? { translationStatus } : {}),
            ...(reviewReasons?.length ? { reviewReasons } : {}),
            ...(isSupplemental ? { isSupplemental: true } : {}),
            provenance: buildSenseProvenanceFromRefs(
              effectiveRefs,
              posEn,
              enText,
              sense.id,
              entryHasPrivateUseOverride
            ),
          },
        });
      }

      if (meaningVi || defEn) {
        const dedupeKey = `${posVi.toLowerCase()}::${meaningVi.toLowerCase()}::${defEn.toLowerCase()}`;
        const existingIdx = seenViKeys.get(dedupeKey);
        const senseProvenance = buildSenseProvenanceFromRefs(
          effectiveRefs,
          posVi || posEn,
          meaningVi || defEn,
          sense.id,
          entryHasPrivateUseOverride
        );
        if (existingIdx !== undefined) {
          const prev = viSenses[existingIdx];
          if (!isSupplemental && prev.isSupplemental) {
            delete prev.isSupplemental;
          }
          if (!prev.domainMeta && domainMeta) {
            prev.domainMeta = domainMeta;
          }
          if (!prev.translationStatus && translationStatus) {
            prev.translationStatus = translationStatus;
          }
          if (reviewReasons?.length) {
            prev.reviewReasons = Array.from(
              new Set([...(prev.reviewReasons || []), ...reviewReasons])
            );
          }
          prev.provenance = mergeProvenanceLists(prev.provenance, senseProvenance);
          if (senseLabels.length > 0) {
            prev.labels = Array.from(new Set([...(prev.labels || []), ...senseLabels]));
          }
          if (senseRel) {
            prev.semanticRelations = mergeSemanticRelations(prev.semanticRelations, senseRel, 16);
          }
          if (senseSyns.length > 0) {
            prev.synonyms = Array.from(new Set([...(prev.synonyms || []), ...senseSyns])).slice(0, 10);
          }
          if (senseAnts.length > 0) {
            prev.antonyms = Array.from(new Set([...(prev.antonyms || []), ...senseAnts])).slice(0, 10);
          }
          if (prev.examples.length < 3 && examples.length > 0) {
            const existingExKeys = new Set(
              prev.examples.map((e) => `${e.en.toLowerCase()}::${e.vi.toLowerCase()}`)
            );
            for (const ex of examples) {
              const exKey = `${ex.en.toLowerCase()}::${ex.vi.toLowerCase()}`;
              if (!existingExKeys.has(exKey) && prev.examples.length < 3) {
                prev.examples.push(ex);
                existingExKeys.add(exKey);
              }
            }
          }
        } else {
          seenViKeys.set(dedupeKey, viSenses.length);
          viSenses.push({
            partOfSpeech: posVi,
            meaningVi,
            definitionEn: defEn || undefined,
            isPendingTranslation: !meaningVi && Boolean(defEn),
            examples,
            ...(senseSyns.length > 0 ? { synonyms: senseSyns } : {}),
            ...(senseAnts.length > 0 ? { antonyms: senseAnts } : {}),
            ...(senseRel ? { semanticRelations: senseRel } : {}),
            ...(senseLabels.length > 0 ? { labels: senseLabels } : {}),
            ...(domainMeta ? { domainMeta } : {}),
            ...(translationStatus ? { translationStatus } : {}),
            ...(reviewReasons?.length ? { reviewReasons } : {}),
            ...(isSupplemental ? { isSupplemental: true } : {}),
            provenance: senseProvenance,
          });
        }
      }
    }

    if (enSensesWithPriority.length > 0) {
      // Keep Core / primary senses before supplemental senses; prefer genuine English definitions within same tier
      enSensesWithPriority.sort((a, b) => {
        const aSupp = Boolean(a.sense.isSupplemental);
        const bSupp = Boolean(b.sense.isSupplemental);
        if (aSupp !== bSupp) return aSupp ? 1 : -1;
        if (a.hasEnglishDef === b.hasEnglishDef) return 0;
        return a.hasEnglishDef ? -1 : 1;
      });

      enEntries.push({
        partOfSpeech: posEn,
        pronunciations: {
          uk: { ipa: ukIpa, audio: null },
          us: { ipa: usIpa, audio: null },
        },
        senses: enSensesWithPriority.map((item) => item.sense),
      });
    }
  }

  const aggregatedRelations = aggregateResponseSemanticRelations(collectedRelations, 20);

  return {
    headword,
    enData: {
      word: headword,
      entries: enEntries,
      sources,
      ...(aggregatedRelations ? { semanticRelations: aggregatedRelations } : {}),
    },
    viData: {
      word: headword,
      senses: viSenses,
      sources,
      ...(aggregatedRelations ? { semanticRelations: aggregatedRelations } : {}),
    },
  };
}

function isStorageFailureReason(reason: string): boolean {
  return (
    reason === 'corrupted' ||
    reason === 'insufficient_storage' ||
    reason === 'quota_exceeded' ||
    reason === 'storage_unavailable' ||
    reason === 'version_mismatch' ||
    reason === 'failed'
  );
}

function isMissingShardReason(reason: string): boolean {
  return (
    reason === 'unavailable_offline' ||
    reason === 'shard_not_installed' ||
    reason === 'manifest_unavailable'
  );
}

interface OfflineEngineProbeResult {
  found: boolean;
  status: 'found' | 'not_found' | 'unavailable_offline' | 'storage_error';
  headword?: string;
  enData?: EnLookupResponse;
  viData?: ViLookupResponse;
  matchedInflection?: {
    variant: string;
    lemma: string;
    qualityTier?: OfflineInflectionQualityTier;
  } | null;
  shardId: string | null;
  errorCode?: string;
  offlineFailure?: OfflineFailureDetails;
  blockedBroadLookupCount?: number;
}

async function queryOfflineEngineSafe(
  engine: OfflineAdapterEngine,
  term: string,
  mode: DictTab,
  allowNetworkAndLazy: boolean,
  maxCacheBytes: number | null
): Promise<OfflineEngineProbeResult> {
  let sawUnavailableOffline = false;
  let sawStorageError = false;
  let lastShardId: string | null = null;
  let lastErrorCode: string | undefined;
  let lastPackId: string | null = null;
  let lastPackName: string | null = null;

  try {
    const headRes = await engine.lookupHeadword(term, {
      allowNetwork: allowNetworkAndLazy,
      lazyInstall: allowNetworkAndLazy,
    });

    if (headRes.ok) {
      lastShardId = headRes.shardId;
      if (headRes.shardInstalledJustNow) {
        try {
          await enforceOfflineCacheLimit(engine, maxCacheBytes, {
            excludeShardIds: [headRes.shardId],
          });
        } catch {
          // Do not fail lookup if cache eviction encounters an error
        }
      }
      const converted = convertOfflineEntriesToLookupData(term, headRes.entries);
      const hasUsableContent =
        mode === 'en' ? converted.enData.entries.length > 0 : converted.viData.senses.length > 0;
      if (hasUsableContent) {
        return {
          found: true,
          status: 'found',
          headword: converted.headword,
          enData: converted.enData,
          viData: converted.viData,
          matchedInflection: null,
          shardId: headRes.shardId,
        };
      }
    } else {
      lastShardId = headRes.shardId;
      if (isStorageFailureReason(headRes.reason)) {
        sawStorageError = true;
        lastErrorCode = headRes.reason;
        const resolvedPack = resolvePackInfoFromShardId(
          headRes.shardId,
          null,
          headRes.affectedPackId
        );
        lastPackId = headRes.affectedPackId ?? resolvedPack.packId;
        lastPackName = headRes.affectedPackName ?? resolvedPack.packName;
      } else if (isMissingShardReason(headRes.reason)) {
        sawUnavailableOffline = true;
        lastErrorCode = headRes.reason;
      }
    }

    // Try inflection -> lemma resolution if exact headword was not returned
    if (!headRes.ok && headRes.reason === 'invalid_query') {
      return {
        found: false,
        status: 'not_found',
        shardId: null,
        offlineFailure: { kind: 'not_found_in_installed_packs' },
      };
    }

    const inflRes = await engine.lookupInflection(term, {
      allowNetwork: allowNetworkAndLazy,
      lazyInstall: allowNetworkAndLazy,
      resolveEntriesForInflections: true,
    });

    if (inflRes.ok) {
      lastShardId = inflRes.inflectionShardId;
      if (inflRes.inflectionShardInstalledJustNow) {
        try {
          await enforceOfflineCacheLimit(engine, maxCacheBytes, {
            excludeShardIds: [inflRes.inflectionShardId],
          });
        } catch {
          // Non-fatal
        }
      }

      const safety = evaluateBroadLookupMatches(
        inflRes.normalizedQuery,
        inflRes.canonicalMatches,
        inflRes.broadLookupMatches
      );
      const acceptedTargets =
        safety.decision === 'use_canonical' ? inflRes.canonicalMatches : safety.safeMatches;
      const acceptedEntryIds = new Set(acceptedTargets.map((m) => m.canonicalEntryId));
      const safeResolvedEntries = inflRes.resolvedEntries.filter((e) =>
        acceptedEntryIds.has(e.id)
      );

      if (safeResolvedEntries.length > 0 && acceptedTargets.length > 0) {
        const converted = convertOfflineEntriesToLookupData(term, safeResolvedEntries);
        const hasUsableContent =
          mode === 'en' ? converted.enData.entries.length > 0 : converted.viData.senses.length > 0;
        if (hasUsableContent) {
          const primaryMatch = acceptedTargets[0];
          return {
            found: true,
            status: 'found',
            headword: converted.headword,
            enData: converted.enData,
            viData: converted.viData,
            matchedInflection: {
              variant: term,
              lemma: primaryMatch.displayLemma || converted.headword,
              qualityTier: primaryMatch.qualityTier,
            },
            shardId: inflRes.inflectionShardId,
          };
        }
      }

      if (acceptedTargets.length === 0 && safety.rejectedMatches.length > 0) {
        return {
          found: false,
          status: 'not_found',
          shardId: inflRes.inflectionShardId,
          offlineFailure: { kind: 'not_found_in_installed_packs' },
          blockedBroadLookupCount: safety.rejectedMatches.length,
        };
      }

      for (const unresolved of inflRes.unresolvedLemmaShards) {
        lastShardId = unresolved.shardId;
        if (
          unresolved.status === 'corrupted' ||
          unresolved.status === 'insufficient_storage' ||
          unresolved.status === 'quota_exceeded' ||
          unresolved.status === 'version_mismatch' ||
          unresolved.status === 'failed'
        ) {
          sawStorageError = true;
          lastErrorCode = unresolved.status;
          const resolvedPack = resolvePackInfoFromShardId(unresolved.shardId);
          lastPackId = resolvedPack.packId;
          lastPackName = resolvedPack.packName;
        } else if (
          unresolved.status === 'unavailable_offline' ||
          unresolved.status === 'not_installed'
        ) {
          sawUnavailableOffline = true;
          lastErrorCode = unresolved.status;
        }
      }
    } else {
      lastShardId = inflRes.inflectionShardId ?? lastShardId;
      if (isStorageFailureReason(inflRes.reason)) {
        sawStorageError = true;
        lastErrorCode = inflRes.reason;
        const resolvedPack = resolvePackInfoFromShardId(
          inflRes.inflectionShardId,
          null,
          inflRes.affectedPackId
        );
        lastPackId = inflRes.affectedPackId ?? resolvedPack.packId ?? lastPackId;
        lastPackName = inflRes.affectedPackName ?? resolvedPack.packName ?? lastPackName;
      } else if (isMissingShardReason(inflRes.reason)) {
        sawUnavailableOffline = true;
        lastErrorCode = inflRes.reason;
      }
    }
  } catch (err) {
    const classifiedReason = classifyStorageExceptionReason(err);
    if (classifiedReason === 'failed') {
      console.error('[LookEngOfflineDict] Query adapter failure:', err);
    }
    return {
      found: false,
      status: 'storage_error',
      shardId: lastShardId,
      errorCode: classifiedReason,
      offlineFailure: classifyOfflineEngineFailure({
        reason: classifiedReason,
        status: 'storage_error',
      }),
    };
  }

  if (sawStorageError) {
    return {
      found: false,
      status: 'storage_error',
      shardId: lastShardId,
      errorCode: lastErrorCode,
      offlineFailure: classifyOfflineEngineFailure({
        reason: lastErrorCode,
        status: 'storage_error',
        affectedPackId: lastPackId,
        affectedPackName: lastPackName,
      }),
    };
  }
  if (sawUnavailableOffline) {
    return {
      found: false,
      status: 'unavailable_offline',
      shardId: lastShardId,
      errorCode: lastErrorCode,
      offlineFailure: { kind: 'missing_offline_pack' },
    };
  }
  return {
    found: false,
    status: 'not_found',
    shardId: lastShardId,
    offlineFailure: { kind: 'not_found_in_installed_packs' },
  };
}

async function checkPersonalCacheSafe(
  term: string,
  mode: DictTab,
  inputType: SmartInputType,
  isOnline: boolean,
  options?: IntegratedLookupOptions
): Promise<IntegratedLookupResult | null> {
  if (!options?.cache) return null;
  const cacheKey = `${mode}:${term}`;
  try {
    const cached = await options.cache.get(cacheKey);
    const cachedEnForVi = mode === 'vi' ? await options.cache.get(`en:${term}`) : undefined;

    if (cached) {
      if (mode === 'en') {
        return {
          ok: true,
          inputType,
          term,
          fromCache: true,
          fromLocalDataset: false,
          matchedExpression: null,
          enData: cached.data as EnLookupResponse,
          viData: null,
          lookupStatus: 'found',
          sourceLayer: 'personal_cache',
          fromOfflineDictionary: false,
          matchedInflection: null,
          offlineShardId: null,
        };
      }

      let cachedViData = cached.data as ViLookupResponse;
      const hasPending = cachedViData.senses?.some((s) => s.isPendingTranslation);
      if (hasPending && isOnline) {
        const enSource = (cachedEnForVi?.data as EnLookupResponse | undefined) ?? null;
        const hydrated = await enhanceVietnameseLookupWithEnglishDefinitions({
          word: term,
          viData: cachedViData,
          enData: enSource,
          definitionCache: options.definitionCache,
          translateTextsFn: options.translateTextsFn,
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
        inputType,
        term,
        fromCache: true,
        fromLocalDataset: false,
        matchedExpression: null,
        enData: (cachedEnForVi?.data as EnLookupResponse | undefined) ?? null,
        viData: cachedViData,
        lookupStatus: 'found',
        sourceLayer: 'personal_cache',
        fromOfflineDictionary: false,
        matchedInflection: null,
        offlineShardId: null,
      };
    }

    if (mode === 'vi' && cachedEnForVi?.data) {
      const enCached = cachedEnForVi.data as EnLookupResponse;
      const builtVi = await enhanceVietnameseLookupWithEnglishDefinitions({
        word: term,
        viData: null,
        enData: enCached,
        definitionCache: options.definitionCache,
        translateTextsFn: options.translateTextsFn,
        isOnline,
      });
      if (builtVi && builtVi.senses.length > 0) {
        return {
          ok: true,
          inputType,
          term,
          fromCache: true,
          fromLocalDataset: false,
          matchedExpression: null,
          enData: enCached,
          viData: builtVi,
          lookupStatus: 'found',
          sourceLayer: 'personal_cache',
          fromOfflineDictionary: false,
          matchedInflection: null,
          offlineShardId: null,
        };
      }
    }
  } catch {
    return null;
  }

  return null;
}

function mapStatusToLegacyReason(
  status: OfflineFallbackLookupStatus
): 'not_found' | 'offline' | 'unavailable' | undefined {
  if (status === 'found') return undefined;
  if (status === 'not_found') return 'not_found';
  if (status === 'unavailable_offline') return 'offline';
  return 'unavailable';
}

function mergeEnAndOfflineAudio(
  offlineEn: EnLookupResponse | undefined,
  onlineEn: EnLookupResponse | null
): EnLookupResponse | null {
  if (onlineEn && offlineEn) {
    // Keep offline dictionary senses/entries, enrich UK/US audio from online API if missing
    const onlineFirst = onlineEn.entries?.[0];
    if (!onlineFirst) return offlineEn;
    return {
      ...offlineEn,
      entries: offlineEn.entries.map((entry) => ({
        ...entry,
        pronunciations: {
          uk: {
            ipa: entry.pronunciations.uk.ipa || onlineFirst.pronunciations.uk.ipa,
            audio: entry.pronunciations.uk.audio || onlineFirst.pronunciations.uk.audio,
          },
          us: {
            ipa: entry.pronunciations.us.ipa || onlineFirst.pronunciations.us.ipa,
            audio: entry.pronunciations.us.audio || onlineFirst.pronunciations.us.audio,
          },
        },
      })),
    };
  }
  return offlineEn ?? onlineEn;
}

/**
 * Strictly local, zero-network query against already-installed offline shards
 * inside LookEngOfflineDictDB. Used to enrich online lookups without triggering
 * downloads or failing when IndexedDB is empty or unavailable.
 */
async function queryLocalInstalledDictionaryNoNetwork(
  engine: OfflineAdapterEngine,
  term: string
): Promise<{
  localEntriesMatched: number;
  enData: EnLookupResponse;
  viData: ViLookupResponse;
} | null> {
  try {
    const headRes = await engine.lookupHeadword(term, {
      allowNetwork: false,
      lazyInstall: false,
    });
    if (headRes.ok && headRes.entries.length > 0) {
      const converted = convertOfflineEntriesToLookupData(term, headRes.entries);
      return {
        localEntriesMatched: headRes.entries.length,
        enData: converted.enData,
        viData: converted.viData,
      };
    }

    if (!headRes.ok && headRes.reason === 'invalid_query') {
      return null;
    }

    const inflRes = await engine.lookupInflection(term, {
      allowNetwork: false,
      lazyInstall: false,
      resolveEntriesForInflections: true,
    });
    if (inflRes.ok) {
      const safety = evaluateBroadLookupMatches(
        inflRes.normalizedQuery,
        inflRes.canonicalMatches,
        inflRes.broadLookupMatches
      );
      const acceptedTargets =
        safety.decision === 'use_canonical' ? inflRes.canonicalMatches : safety.safeMatches;
      const acceptedIds = new Set(acceptedTargets.map((m) => m.canonicalEntryId));
      const safeEntries = inflRes.resolvedEntries.filter((e) => acceptedIds.has(e.id));
      if (safeEntries.length > 0) {
        const converted = convertOfflineEntriesToLookupData(term, safeEntries);
        return {
          localEntriesMatched: safeEntries.length,
          enData: converted.enData,
          viData: converted.viData,
        };
      }
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Non-blocking online enrichment helper: lazily fetches only the relevant headword/inflection
 * shard when `autoDownloadWhenOnline` is enabled and no local shard was previously installed,
 * then merges WordNet/offline senses & semanticRelations conservatively with the online response.
 */
export async function enrichOnlineLookupWithLazyOfflineShard(params: {
  term: string;
  mode: DictTab;
  currentEn: EnLookupResponse | null;
  currentVi: ViLookupResponse | null;
  offlineEngine?: OfflineAdapterEngine;
  preferences?: OfflineDictionaryPreferences;
  preferencesStorage?: StorageLike;
}): Promise<{
  matched: boolean;
  enData: EnLookupResponse | null;
  viData: ViLookupResponse | null;
} | null> {
  const { term, mode, currentEn, currentVi } = params;
  const engine = params.offlineEngine ?? offlineDictionaryEngine;
  const prefs =
    params.preferences ?? getOfflineDictionaryPreferences(params.preferencesStorage);

  if (!prefs.autoDownloadWhenOnline) return null;

  try {
    const probe = await queryOfflineEngineSafe(
      engine,
      term,
      mode,
      true,
      prefs.maxCacheBytes
    );
    if (!probe.found) return null;

    const mergedEn = currentEn
      ? probe.enData && probe.enData.entries.length > 0
        ? mergeEnLookupWithLocalData(currentEn, probe.enData, { mode: 'production' }).data
        : currentEn
      : probe.enData ?? null;

    const mergedVi = currentVi
      ? probe.viData && probe.viData.senses.length > 0
        ? mergeViLookupWithLocalData(currentVi, probe.viData, { mode: 'production' }).data
        : currentVi
      : probe.viData ?? null;

    return {
      matched: true,
      enData: mergedEn,
      viData: mergedVi,
    };
  } catch {
    return null;
  }
}

/**
 * Integrated dictionary lookup pipeline for LookEng:
 * - Preserves curated local expressions (idioms / phrasal verbs / collocations)
 * - Online mode: prioritizes existing online API -> enriches conservatively from
 *   already-installed local indexed dictionary data (zero extra network requests) ->
 *   falls back to Offline Dictionary Engine (with optional lazy shard download when
 *   `autoDownloadWhenOnline` is enabled) -> falls back to TraTuDB personal cache (`db.lookups`).
 * - Offline mode: queries Offline Dictionary Engine first (no network) -> falls back to
 *   TraTuDB personal cache -> returns distinct `unavailable_offline` vs `not_found` vs `storage_error`.
 */
export async function lookupDictionaryWithOfflineFallback(
  rawTerm: string,
  mode: DictTab,
  options?: IntegratedLookupOptions
): Promise<IntegratedLookupResult> {
  const detection = detectInputType(rawTerm);
  const term = (detection.normalizedTerm || rawTerm.trim().toLowerCase()).trim();
  const isOnline = options?.isOnlineFn
    ? options.isOnlineFn()
    : typeof navigator === 'undefined' || navigator.onLine !== false;
  const engine = options?.offlineEngine ?? offlineDictionaryEngine;
  const prefs =
    options?.preferences ?? getOfflineDictionaryPreferences(options?.preferencesStorage);
  const shouldEnrichOnline = options?.enrichOnlineWithLocal !== false;

  // 1. Curated local expressions fast path (delegates to existing lookupSmartTerm)
  if (detection.matchedExpression) {
    const smartRes = await lookupSmartTerm(rawTerm, mode, {
      cache: options?.cache,
      definitionCache: options?.definitionCache,
      translateTextsFn: options?.translateTextsFn,
      fetchFn: options?.fetchFn,
      lookupEnFn: options?.lookupEnFn,
      lookupViFn: options?.lookupViFn,
      isOnlineFn: options?.isOnlineFn,
      localSuggestions: options?.localSuggestions,
    });
    const status: OfflineFallbackLookupStatus = smartRes.ok
      ? 'found'
      : smartRes.reason === 'offline'
      ? 'unavailable_offline'
      : smartRes.reason === 'unavailable'
      ? 'network_error'
      : 'not_found';

    let finalEn = smartRes.enData;
    let finalVi = smartRes.viData;
    let enrichmentStats: OnlineLocalEnrichmentStats | undefined;

    if (smartRes.ok && shouldEnrichOnline) {
      const localHit = await queryLocalInstalledDictionaryNoNetwork(engine, term);
      if (localHit) {
        if (mode === 'en' && finalEn) {
          const mergedEn = mergeEnLookupWithLocalData(finalEn, localHit.enData, {
            mode: 'production',
          });
          finalEn = mergedEn.data;
          enrichmentStats = {
            localEntriesMatched: localHit.localEntriesMatched,
            addedSensesCount: mergedEn.stats.addedCount,
            deduplicatedSensesCount: mergedEn.stats.deduplicatedCount,
          };
        } else if (mode === 'vi' && finalVi) {
          const mergedVi = mergeViLookupWithLocalData(finalVi, localHit.viData, {
            mode: 'production',
          });
          finalVi = mergedVi.data;
          finalEn = finalEn
            ? mergeEnLookupWithLocalData(finalEn, localHit.enData, { mode: 'production' }).data
            : localHit.enData.entries.length > 0
            ? localHit.enData
            : null;
          enrichmentStats = {
            localEntriesMatched: localHit.localEntriesMatched,
            addedSensesCount: mergedVi.stats.addedCount,
            deduplicatedSensesCount: mergedVi.stats.deduplicatedCount,
          };
        }
      }
    }

    const lexicalEnrichment =
      smartRes.lexicalEnrichment ?? getEnglishCueLexicalEnrichment(finalEn?.word || finalVi?.word || term);

    return {
      ...smartRes,
      enData: finalEn,
      viData: finalVi,
      ...(lexicalEnrichment ? { lexicalEnrichment } : {}),
      lookupStatus: status,
      sourceLayer: smartRes.ok ? 'local_expressions' : 'none',
      fromOfflineDictionary: false,
      matchedInflection: null,
      offlineShardId: null,
      ...(enrichmentStats ? { enrichmentStats } : {}),
    };
  }

  // 2. OFFLINE MODE: Offline Dictionary Engine first -> TraTuDB personal cache fallback
  if (!isOnline) {
    const offlineProbe = await queryOfflineEngineSafe(
      engine,
      term,
      mode,
      false,
      prefs.maxCacheBytes
    );

    if (offlineProbe.found) {
      const lexicalEnrichment = getEnglishCueLexicalEnrichment(
        offlineProbe.headword || term,
        offlineProbe.matchedInflection?.lemma
      );
      return {
        ok: true,
        inputType: detection.inputType,
        term,
        fromCache: false,
        fromLocalDataset: false,
        matchedExpression: null,
        enData: offlineProbe.enData ?? null,
        viData: mode === 'vi' ? offlineProbe.viData ?? null : null,
        ...(lexicalEnrichment ? { lexicalEnrichment } : {}),
        lookupStatus: 'found',
        sourceLayer: 'offline_dictionary',
        fromOfflineDictionary: true,
        matchedInflection: offlineProbe.matchedInflection ?? null,
        offlineShardId: offlineProbe.shardId,
      };
    }

    const personalHit = await checkPersonalCacheSafe(term, mode, detection.inputType, false, options);
    if (personalHit) {
      const lexicalEnrichment = getEnglishCueLexicalEnrichment(term);
      return lexicalEnrichment ? { ...personalHit, lexicalEnrichment } : personalHit;
    }

    const finalStatus: OfflineFallbackLookupStatus =
      offlineProbe.status === 'storage_error'
        ? 'storage_error'
        : offlineProbe.status === 'not_found'
        ? 'not_found'
        : 'unavailable_offline';

    return {
      ok: false,
      inputType: detection.inputType,
      term,
      fromCache: false,
      fromLocalDataset: false,
      matchedExpression: null,
      enData: null,
      viData: null,
      reason: mapStatusToLegacyReason(finalStatus),
      suggestions: options?.localSuggestions ?? [],
      lookupStatus: finalStatus,
      sourceLayer: 'none',
      fromOfflineDictionary: false,
      matchedInflection: null,
      offlineShardId: offlineProbe.shardId,
      offlineErrorCode: offlineProbe.errorCode,
      offlineFailure:
        finalStatus === 'storage_error'
          ? offlineProbe.offlineFailure ?? { kind: 'unexpected_internal_error' }
          : finalStatus === 'not_found'
          ? { kind: 'not_found_in_installed_packs' }
          : { kind: 'missing_offline_pack' },
      ...(offlineProbe.blockedBroadLookupCount
        ? { blockedBroadLookupCount: offlineProbe.blockedBroadLookupCount }
        : {}),
    };
  }

  // 3. ONLINE MODE: Prioritize existing online API first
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

  if (mode === 'en') {
    const onlineEn = await resolveOnlineEn();
    if (onlineEn.ok) {
      if (options?.cache) {
        try {
          await options.cache.put({
            key: `en:${term}`,
            word: term,
            lang: 'en',
            data: onlineEn.data,
            cachedAt: Date.now(),
          });
        } catch {
          // Non-fatal
        }
      }

      let finalEn = onlineEn.data;
      let enrichmentStats: OnlineLocalEnrichmentStats | undefined;

      if (shouldEnrichOnline) {
        const localHit = await queryLocalInstalledDictionaryNoNetwork(engine, term);
        if (localHit && localHit.enData.entries.length > 0) {
          const mergedEn = mergeEnLookupWithLocalData(onlineEn.data, localHit.enData, {
            mode: 'production',
          });
          finalEn = mergedEn.data;
          enrichmentStats = {
            localEntriesMatched: localHit.localEntriesMatched,
            addedSensesCount: mergedEn.stats.addedCount,
            deduplicatedSensesCount: mergedEn.stats.deduplicatedCount,
          };
        }
      }

      const lexicalEnrichment = getEnglishCueLexicalEnrichment(finalEn.word || term);
      return {
        ok: true,
        inputType: detection.inputType,
        term,
        fromCache: false,
        fromLocalDataset: false,
        matchedExpression: null,
        enData: finalEn,
        viData: null,
        ...(lexicalEnrichment ? { lexicalEnrichment } : {}),
        lookupStatus: 'found',
        sourceLayer: 'online_api',
        fromOfflineDictionary: false,
        matchedInflection: null,
        offlineShardId: null,
        ...(enrichmentStats ? { enrichmentStats } : {}),
      };
    }

    // Online EN API failed or returned not_found -> fall back to Offline Dictionary Engine
    const offlineProbe = await queryOfflineEngineSafe(
      engine,
      term,
      'en',
      prefs.autoDownloadWhenOnline,
      prefs.maxCacheBytes
    );
    if (offlineProbe.found && offlineProbe.enData) {
      const lexicalEnrichment = getEnglishCueLexicalEnrichment(
        offlineProbe.headword || term,
        offlineProbe.matchedInflection?.lemma
      );
      return {
        ok: true,
        inputType: detection.inputType,
        term,
        fromCache: false,
        fromLocalDataset: false,
        matchedExpression: null,
        enData: offlineProbe.enData,
        viData: null,
        ...(lexicalEnrichment ? { lexicalEnrichment } : {}),
        lookupStatus: 'found',
        sourceLayer: 'offline_dictionary',
        fromOfflineDictionary: true,
        matchedInflection: offlineProbe.matchedInflection ?? null,
        offlineShardId: offlineProbe.shardId,
      };
    }

    // Fall back to TraTuDB personal cache
    const personalHit = await checkPersonalCacheSafe(term, 'en', detection.inputType, true, options);
    if (personalHit) {
      const lexicalEnrichment = getEnglishCueLexicalEnrichment(term);
      return lexicalEnrichment ? { ...personalHit, lexicalEnrichment } : personalHit;
    }

    const apiIsNetworkError = onlineEn.reason !== 'not_found';
    const finalStatus: OfflineFallbackLookupStatus =
      offlineProbe.status === 'storage_error'
        ? 'storage_error'
        : onlineEn.reason === 'offline' && offlineProbe.status === 'unavailable_offline'
        ? 'unavailable_offline'
        : apiIsNetworkError
        ? 'network_error'
        : 'not_found';

    return {
      ok: false,
      inputType: detection.inputType,
      term,
      fromCache: false,
      fromLocalDataset: false,
      matchedExpression: null,
      enData: null,
      viData: null,
      reason: mapStatusToLegacyReason(finalStatus),
      suggestions:
        ('suggestions' in onlineEn && onlineEn.suggestions && onlineEn.suggestions.length > 0
          ? onlineEn.suggestions
          : options?.localSuggestions) ?? [],
      lookupStatus: finalStatus,
      sourceLayer: 'none',
      fromOfflineDictionary: false,
      matchedInflection: null,
      offlineShardId: offlineProbe.shardId,
      offlineErrorCode: offlineProbe.errorCode,
      offlineFailure:
        finalStatus === 'storage_error'
          ? offlineProbe.offlineFailure ?? { kind: 'unexpected_internal_error' }
          : finalStatus === 'unavailable_offline'
          ? { kind: 'missing_offline_pack' }
          : finalStatus === 'not_found'
          ? { kind: 'not_found_in_installed_packs' }
          : undefined,
      ...(offlineProbe.blockedBroadLookupCount
        ? { blockedBroadLookupCount: offlineProbe.blockedBroadLookupCount }
        : {}),
    };
  }

  // Mode: 'vi' when ONLINE
  let cachedEnRecord: { data: EnLookupResponse | ViLookupResponse } | undefined;
  if (options?.cache) {
    try {
      cachedEnRecord = await options.cache.get(`en:${term}`);
    } catch {
      cachedEnRecord = undefined;
    }
  }

  const [viRes, enRes] = await Promise.all([
    options?.lookupViFn
      ? options.lookupViFn(term)
      : Promise.resolve({ ok: false as const, reason: 'unavailable' as const }),
    cachedEnRecord?.data
      ? Promise.resolve({ ok: true as const, data: cachedEnRecord.data as EnLookupResponse })
      : resolveOnlineEn(),
  ]);

  const onlineEnData = enRes.ok ? enRes.data : null;
  if (enRes.ok && options?.cache && !cachedEnRecord) {
    try {
      await options.cache.put({
        key: `en:${term}`,
        word: term,
        lang: 'en',
        data: enRes.data,
        cachedAt: Date.now(),
      });
    } catch {
      // Non-fatal
    }
  }

  // If online Vietnamese API succeeded with senses, preserve existing online enhancement pipeline
  // and conservatively enrich with non-duplicate meanings from already-installed local dictionary shards
  if (viRes.ok && viRes.data.senses.length > 0) {
    const enhancedViData = await enhanceVietnameseLookupWithEnglishDefinitions({
      word: term,
      viData: viRes.data,
      enData: onlineEnData,
      definitionCache: options?.definitionCache,
      translateTextsFn: options?.translateTextsFn,
      isOnline: true,
    });
    if (enhancedViData && enhancedViData.senses.length > 0) {
      if (options?.cache) {
        try {
          await options.cache.put({
            key: `vi:${term}`,
            word: term,
            lang: 'vi',
            data: enhancedViData,
            cachedAt: Date.now(),
          });
        } catch {
          // Non-fatal
        }
      }

      let finalVi = enhancedViData;
      let finalEn = onlineEnData;
      let enrichmentStats: OnlineLocalEnrichmentStats | undefined;

      if (shouldEnrichOnline) {
        const localHit = await queryLocalInstalledDictionaryNoNetwork(engine, term);
        if (localHit) {
          const mergedVi = mergeViLookupWithLocalData(enhancedViData, localHit.viData, {
            mode: 'production',
          });
          finalVi = mergedVi.data;
          if (localHit.enData.entries.length > 0) {
            finalEn = onlineEnData
              ? mergeEnLookupWithLocalData(onlineEnData, localHit.enData, {
                  mode: 'production',
                }).data
              : localHit.enData;
          }
          enrichmentStats = {
            localEntriesMatched: localHit.localEntriesMatched,
            addedSensesCount: mergedVi.stats.addedCount,
            deduplicatedSensesCount: mergedVi.stats.deduplicatedCount,
          };
        }
      }

      const lexicalEnrichment = getEnglishCueLexicalEnrichment(finalVi.word || term);
      return {
        ok: true,
        inputType: detection.inputType,
        term,
        fromCache: false,
        fromLocalDataset: false,
        matchedExpression: null,
        enData: finalEn,
        viData: finalVi,
        ...(lexicalEnrichment ? { lexicalEnrichment } : {}),
        lookupStatus: 'found',
        sourceLayer: 'online_api',
        fromOfflineDictionary: false,
        matchedInflection: null,
        offlineShardId: null,
        ...(enrichmentStats ? { enrichmentStats } : {}),
      };
    }
  }

  // Online Vietnamese API failed or had no result -> fall back to Offline Dictionary Engine
  const offlineProbe = await queryOfflineEngineSafe(
    engine,
    term,
    'vi',
    prefs.autoDownloadWhenOnline,
    prefs.maxCacheBytes
  );
  if (offlineProbe.found && offlineProbe.viData) {
    let hydratedOfflineVi = offlineProbe.viData;
    if (hydratedOfflineVi.senses.some((s) => s.isPendingTranslation)) {
      const translated = await enhanceVietnameseLookupWithEnglishDefinitions({
        word: offlineProbe.headword || term,
        viData: hydratedOfflineVi,
        enData: null,
        definitionCache: options?.definitionCache,
        translateTextsFn: options?.translateTextsFn,
        isOnline: true,
      });
      if (translated && translated.senses.length > 0) {
        hydratedOfflineVi = translated;
      }
    }
    const lexicalEnrichment = getEnglishCueLexicalEnrichment(
      offlineProbe.headword || term,
      offlineProbe.matchedInflection?.lemma
    );
    return {
      ok: true,
      inputType: detection.inputType,
      term,
      fromCache: false,
      fromLocalDataset: false,
      matchedExpression: null,
      enData: mergeEnAndOfflineAudio(offlineProbe.enData, onlineEnData),
      viData: hydratedOfflineVi,
      ...(lexicalEnrichment ? { lexicalEnrichment } : {}),
      lookupStatus: 'found',
      sourceLayer: 'offline_dictionary',
      fromOfflineDictionary: true,
      matchedInflection: offlineProbe.matchedInflection ?? null,
      offlineShardId: offlineProbe.shardId,
    };
  }

  // If online EN API succeeded earlier, fall back to English-definition translation enhancement
  if (onlineEnData) {
    const translatedEnFallback = await enhanceVietnameseLookupWithEnglishDefinitions({
      word: term,
      viData: null,
      enData: onlineEnData,
      definitionCache: options?.definitionCache,
      translateTextsFn: options?.translateTextsFn,
      isOnline: true,
    });
    if (translatedEnFallback && translatedEnFallback.senses.length > 0) {
      if (options?.cache) {
        try {
          await options.cache.put({
            key: `vi:${term}`,
            word: term,
            lang: 'vi',
            data: translatedEnFallback,
            cachedAt: Date.now(),
          });
        } catch {
          // Non-fatal
        }
      }

      let finalVi = translatedEnFallback;
      let finalEn: EnLookupResponse | null = onlineEnData;
      let enrichmentStats: OnlineLocalEnrichmentStats | undefined;

      if (shouldEnrichOnline) {
        const localHit = await queryLocalInstalledDictionaryNoNetwork(engine, term);
        if (localHit) {
          const mergedVi = mergeViLookupWithLocalData(translatedEnFallback, localHit.viData, {
            mode: 'production',
          });
          finalVi = mergedVi.data;
          if (localHit.enData.entries.length > 0) {
            finalEn = mergeEnLookupWithLocalData(onlineEnData, localHit.enData, {
              mode: 'production',
            }).data;
          }
          enrichmentStats = {
            localEntriesMatched: localHit.localEntriesMatched,
            addedSensesCount: mergedVi.stats.addedCount,
            deduplicatedSensesCount: mergedVi.stats.deduplicatedCount,
          };
        }
      }

      const lexicalEnrichment = getEnglishCueLexicalEnrichment(finalVi.word || term);
      return {
        ok: true,
        inputType: detection.inputType,
        term,
        fromCache: false,
        fromLocalDataset: false,
        matchedExpression: null,
        enData: finalEn,
        viData: finalVi,
        ...(lexicalEnrichment ? { lexicalEnrichment } : {}),
        lookupStatus: 'found',
        sourceLayer: 'online_api',
        fromOfflineDictionary: false,
        matchedInflection: null,
        offlineShardId: null,
        ...(enrichmentStats ? { enrichmentStats } : {}),
      };
    }
  }

  // Fall back to TraTuDB personal cache
  const personalHit = await checkPersonalCacheSafe(term, 'vi', detection.inputType, true, options);
  if (personalHit) {
    const lexicalEnrichment = getEnglishCueLexicalEnrichment(term);
    return lexicalEnrichment ? { ...personalHit, lexicalEnrichment } : personalHit;
  }

  const viReason = !viRes.ok ? viRes.reason : 'not_found';
  const enReason = !enRes.ok ? enRes.reason : 'not_found';
  const hasNetworkError =
    (viReason !== 'not_found' && enReason !== 'not_found') ||
    viReason === 'offline' ||
    enReason === 'offline';

  const finalStatus: OfflineFallbackLookupStatus =
    offlineProbe.status === 'storage_error'
      ? 'storage_error'
      : (viReason === 'offline' || enReason === 'offline') &&
        offlineProbe.status === 'unavailable_offline'
      ? 'unavailable_offline'
      : hasNetworkError
      ? 'network_error'
      : 'not_found';

  return {
    ok: false,
    inputType: detection.inputType,
    term,
    fromCache: false,
    fromLocalDataset: false,
    matchedExpression: null,
    enData: null,
    viData: null,
    reason: mapStatusToLegacyReason(finalStatus),
    suggestions:
      (!viRes.ok && 'suggestions' in viRes && viRes.suggestions?.length
        ? viRes.suggestions
        : undefined) ||
      (!enRes.ok && 'suggestions' in enRes && enRes.suggestions?.length
        ? enRes.suggestions
        : undefined) ||
      options?.localSuggestions ||
      [],
    lookupStatus: finalStatus,
    sourceLayer: 'none',
    fromOfflineDictionary: false,
    matchedInflection: null,
    offlineShardId: offlineProbe.shardId,
    offlineErrorCode: offlineProbe.errorCode,
    offlineFailure:
      finalStatus === 'storage_error'
        ? offlineProbe.offlineFailure ?? { kind: 'unexpected_internal_error' }
        : finalStatus === 'unavailable_offline'
        ? { kind: 'missing_offline_pack' }
        : finalStatus === 'not_found'
        ? { kind: 'not_found_in_installed_packs' }
        : undefined,
    ...(offlineProbe.blockedBroadLookupCount
      ? { blockedBroadLookupCount: offlineProbe.blockedBroadLookupCount }
      : {}),
  };
}
