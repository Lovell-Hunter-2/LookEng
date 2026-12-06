export type OfflineDomainSourceRepoKey =
  | 'cftc-glossary'
  | 'cncf-glossary'
  | 'cncf-glossary-vi'
  | 'codata-casrai-rdm'
  | 'eurovoc-econ-biz-fin'
  | 'eurovoc-media-academic'
  | 'eurovoc-mkt-law'
  | 'google-ml-glossary'
  | 'iupac-goldbook-skos'
  | 'kaikki-en-academic'
  | 'kaikki-en-business-econ'
  | 'kaikki-en-finance-banking'
  | 'kaikki-en-journalism-media'
  | 'kaikki-en-law'
  | 'kaikki-en-linguistics'
  | 'kaikki-en-literature'
  | 'kaikki-en-marketing-ecom'
  | 'kaikki-en-science-edu'
  | 'kaikki-en-tech-it'
  | 'kaikki-vi-wiktionary'
  | 'kubernetes-glossary-vi'
  | 'leipzig-glossing-rules'
  | 'lookeng-6d4-context-llm'
  | 'mdn-web-docs-glossary'
  | 'nist-csrc-glossary'
  | 'oewn-2025-domain-filtered'
  | 'oewn-2025-journalism-media'
  | 'oewn-2025-linguistics'
  | 'oewn-2025-literary-terms'
  | 'oewn-2025-literary-vocab'
  | 'oewn-academic-awl-filtered'
  | 'schema-org-marketing'
  | 'schema-org-media'
  | 'sec-investor-glossary'
  | 'uscourts-glossary'
  | 'wikipedia-wikidata-en-vi'
  | 'wiktionary-wikipedia-business'
  | 'wiktionary-wikipedia-ling-lit'
  | 'wiktionary-wikipedia-marketing'
  | 'wiktionary-wikipedia-media-acad';

export type OfflineSourceRepoKey =
  | 'koreader-en-vi'
  | 'thichhoc-dict'
  | 'skypediacode-en-vi'
  | 'englishcue'
  | 'open-english-wordnet'
  | 'slanglane'
  | OfflineDomainSourceRepoKey;

export type OfflineCanonicalPos =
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

export type OfflineSourceMethod = 'wiktionary' | 'llm' | 'physics_curated' | 'legacy_db' | 'other';
export type OfflineLlmConfidence = 'high' | 'medium' | 'low';
export type OfflineLegalHoldStatus = 'cc_by_sa_4_0_compatible' | 'hold_unresolved_license';

export interface OwnerPrivateUseOverrideMeta {
  authorizedByOwner: boolean;
  scope: 'private_personal_use_only';
  publicRedistributionApproved: false;
  heldSource: string;
  upstreamHoldStatus: string;
  reason: string;
}
export type OfflineInflectionQualityTier = 'canonical' | 'broad_lookup';

export type OfflineInflectionVariantType =
  | 'regular_or_irregular_inflection'
  | 'shared_inflection'
  | 'archaic_or_dialectal'
  | 'rule_overgenerated'
  | 'multiword_alias'
  | 'non_ascii_variant';

export interface OfflinePronunciation {
  ipa: string;
  phonemicNormalized: string;
  region: 'uk' | 'us' | 'general';
  rawRegions: string[];
  sourceRepos: OfflineSourceRepoKey[];
  sourceRecordIds: string[];
  isSyntheticG2P: boolean | 'unknown';
}

export interface OfflineExample {
  textEn: string;
  textVi: string | null;
  sourceRepo: OfflineSourceRepoKey;
  sourceRecordId: string;
  qualityTier: 'curated_physics' | 'natural_or_unverified' | 'synthetic_template';
  isSyntheticExample: boolean;
}

export interface OfflineVietnameseGloss {
  text: string;
  rawText: string;
  sourceRepo: OfflineSourceRepoKey;
  sourceRecordId: string;
  trustTier: number;
  isPrimary: boolean;
  isSelfEchoMeaning: boolean;
}

export interface OfflineEnglishDefinition {
  text: string;
  sourceRepo: OfflineSourceRepoKey;
  sourceRecordId: string;
  alignmentStatus: string;
}

export interface OfflineConfidenceProvenanceItem {
  sourceRepo: OfflineSourceRepoKey;
  sourceRecordId: string;
  sourceMethod: OfflineSourceMethod;
  llmConfidence: OfflineLlmConfidence | null;
}

export interface OfflineSourceRef {
  sourceRepo: OfflineSourceRepoKey;
  sourceRecordId: string;
  originalRecordId?: string;
  license: string;
  originalPartOfSpeech: string | null;
  legalHoldStatus: OfflineLegalHoldStatus;
  sourceMethod: OfflineSourceMethod;
  llmConfidence: OfflineLlmConfidence | null;
  flags: string[];
  sourceIds?: Record<string, unknown>;
}

export interface OfflineSemanticRelations {
  synonyms?: string[];
  antonyms?: string[];
  hypernyms?: string[];
  hyponyms?: string[];
  meronyms?: string[];
  holonyms?: string[];
  related?: string[];
}

export type OfflineTranslationStatus =
  | 'SOURCE_VERIFIED'
  | 'MODEL_TRANSLATED'
  | 'HUMAN_REVIEW_REQUIRED'
  | 'PENDING';

export interface OfflineDomainMeta {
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

export interface OfflineTranslationProvenance {
  status: OfflineTranslationStatus;
  sourceType?: string;
  strategy?: string;
  sourceRepo?: OfflineSourceRepoKey | string;
  sourceRecordId?: string;
  license?: string;
  batchFile?: string;
  qualityScore?: number;
  reviewedFromHumanQueue?: boolean;
  reviewReasons?: string[];
  sourcePhase?: '6d2' | '6d3' | string;
  sourceEntryId?: string;
  sourceSenseId?: string;
}

export interface OfflineCanonicalSense {
  id: string;
  meaningVi: string;
  vietnameseMeanings: OfflineVietnameseGloss[];
  definitionEn: string | null;
  englishDefinitions: OfflineEnglishDefinition[];
  unalignedDefinitionsEn: string[];
  isPendingTranslation?: boolean;
  examples: OfflineExample[];
  agreementCount: number;
  trustTier: number;
  confidenceProvenance: OfflineConfidenceProvenanceItem[];
  sourceRefs: OfflineSourceRef[];
  qualityFlags: string[];
  isSelfEchoMeaning: boolean;
  isIsolatedOutlier: boolean;
  isSupplemental?: boolean;
  semanticRelations?: OfflineSemanticRelations;
  labels?: string[];
  slangMeta?: {
    category: string;
    register: string;
    maturity: 'general' | 'mature';
    safetyTier: 'sfw' | 'informal' | 'vulgar' | 'offensive' | 'mature';
    regions: string[];
    suitableForDefaultLearningList: boolean;
    releaseId?: string;
    checkedAt?: string;
    canonicalUrl?: string;
  };
  domainMeta?: OfflineDomainMeta;
  translationStatus?: OfflineTranslationStatus;
  translationProvenance?: OfflineTranslationProvenance;
}

export interface OfflineCanonicalEntry {
  id: string;
  recordType: 'lexical' | 'attribution_meta';
  originalId?: string;
  headword: string;
  normalizedHeadword: string;
  displayForms: string[];
  headwordAliases: string[];
  partOfSpeech: OfflineCanonicalPos | null;
  originalPartOfSpeech: string[];
  senses: OfflineCanonicalSense[];
  pronunciations: OfflinePronunciation[];
  sourceRefs: OfflineSourceRef[];
  qualityFlags: string[];
  legalHoldStatuses: OfflineLegalHoldStatus[];
  containsUnresolvedProvenance: boolean;
  ownerPrivateUseOverride?: OwnerPrivateUseOverrideMeta | null;
  freqTier: number | null;
  freq: number | null;
  license: string;
}

export interface OfflineCanonicalInflection {
  id: string;
  normalizedVariant: string;
  displayVariant: string;
  normalizedLemma: string;
  displayLemma: string;
  canonicalEntryId: string;
  partOfSpeech: OfflineCanonicalPos | null;
  sourceRepo: OfflineSourceRepoKey;
  sourceRecordIds: string[];
  qualityTier: OfflineInflectionQualityTier;
  variantType: OfflineInflectionVariantType;
  provenanceRule: string;
  qualityFlags: string[];
  legalHoldStatus: OfflineLegalHoldStatus;
}

export type ShardKind = 'entries' | 'inflections';

export interface ShardManifestItem {
  shardId: string;
  packId?: string;
  kind: ShardKind;
  relativePath: string;
  prefixStart: string;
  prefixEnd: string;
  minKey: string;
  maxKey: string;
  recordCount: number;
  uncompressedBytes: number;
  gzipBytes: number;
  uncompressedSha256: string;
  gzipSha256: string;
}

export interface ShardManifest {
  schemaVersion: string;
  datasetVersion: string;
  license: string;
  ownerPrivateUseOverride?: OwnerPrivateUseOverrideMeta | null;
  privateUsePromotedHolds?: string[];
  shardingStrategy: {
    algorithm: string;
    entryTargetMaxRecords: number;
    inflectionTargetMaxRecords: number;
    compression: string;
    workboxPrecache: boolean;
  };
  benchmarkSummary?: Record<string, unknown>;
  entryShards: ShardManifestItem[];
  inflectionShards: ShardManifestItem[];
}

export type PackKind = 'base_segment' | 'composite_bundle';

export interface PackSourceAttributionItem {
  name: string;
  repo: OfflineSourceRepoKey;
  url: string;
  license: string;
  legalHoldStatus?: string;
  privateUseOverride?: boolean;
  publicRedistributionApproved?: boolean;
}

export interface PackAttributionMeta {
  license: string;
  excludedSources: string[];
  privateUsePromotedHolds?: string[];
  ownerPrivateUseOverride?: OwnerPrivateUseOverrideMeta | null;
  attributionNotice: string;
  sources: PackSourceAttributionItem[];
}

export interface PackShardManifestItem extends ShardManifestItem {
  packId: string;
}

export interface OfflinePackDefinition {
  packId: string;
  displayName: string;
  description: string;
  packKind: PackKind;
  classificationRule: string;
  classificationConfidence: string;
  recommendedDefault: boolean;
  datasetVersion: string;
  packVersion: string;
  license: string;
  entryCount: number;
  senseCount: number;
  inflectionCount: number;
  requiredShardIds: string[];
  dependencies: string[];
  compressedSizeBytes: number;
  uncompressedSizeBytes: number;
  estimatedStorageSizeBytes: number;
  shardCount: number;
  sha256: string;
  attribution: PackAttributionMeta;
  shards: PackShardManifestItem[];
}

export interface DeferredPackCategory {
  categoryId: string;
  proposedName: string;
  status: 'deferred_unreliable_in_clean_core';
  cleanCoreTaggedCount: number;
  reason: string;
  futureRequirement: string;
}

export interface PacksManifest {
  schemaVersion: 'lookeng-offline-packs-4b3b.v1';
  datasetVersion: string;
  packVersion: string;
  license: string;
  activePayloadFormat: 'canonical_entry_jsonl_gz';
  privatePersonalUsePromotion?: OwnerPrivateUseOverrideMeta | null;
  attribution: PackAttributionMeta;
  sizeEstimationMethodology: {
    compressedSizeBytes: string;
    uncompressedSizeBytes: string;
    estimatedStorageSizeBytes: string;
  };
  packs: OfflinePackDefinition[];
  deferredCategories: DeferredPackCategory[];
}

export type PackInstallStatus =
  | 'not_installed'
  | 'downloading'
  | 'partial'
  | 'installed'
  | 'failed';

export type OfflineInstallStatus =
  | 'not_installed'
  | 'partial_lazy'
  | 'staging_update'
  | 'installed_full'
  | 'rollback_available'
  | 'failed';

export type ShardLoadStatus =
  | 'loading'
  | 'installed'
  | 'unavailable_offline'
  | 'corrupted'
  | 'failed'
  | 'not_installed';

export interface OfflineDictMetaRecord {
  key: 'pack_state' | `manifest:${string}` | `packs_manifest:${string}`;
  datasetVersion?: string;
  activeDatasetVersion?: string | null;
  previousDatasetVersion?: string | null;
  stagedDatasetVersion?: string | null;
  manifestSchemaVersion?: string;
  dbSchemaVersion: number;
  installStatus: OfflineInstallStatus;
  lastUpdatedAt: number;
  manifestSha256?: string;
  manifest?: ShardManifest;
  packsManifest?: PacksManifest;
  progress?: {
    totalShards: number;
    completedShards: number;
    currentShardId: string | null;
    bytesDownloaded: number;
    statusMessage?: string;
  };
}

export interface OfflineDictPackRecord {
  pk: string; // `${datasetVersion}:${packId}`
  packId: string;
  datasetVersion: string;
  packVersion: string;
  packKind: PackKind;
  status: PackInstallStatus;
  requiredShardIds: string[];
  installedShardIds: string[];
  dependencies: string[];
  sha256: string;
  installedAt: number | null;
  lastUpdatedAt: number;
  lastErrorCode?: string;
  lastErrorDetail?: string;
}

export interface OfflineDictShardRecord {
  pk: string; // `${datasetVersion}:${shardId}`
  shardId: string;
  packId?: string;
  kind: ShardKind;
  datasetVersion: string;
  relativePath: string;
  prefixStart: string;
  prefixEnd: string;
  minKey: string;
  maxKey: string;
  compressionFormat: string;
  decodeStatus: 'decoded' | 'staged' | 'failed';
  recordCount: number;
  checksumSha256: string; // uncompressed SHA-256
  gzipSha256: string;
  uncompressedBytes: number;
  gzipBytes: number;
  storageSizeBytes: number;
  installedAt: number;
  lastAccessedAt: number;
  pinned?: boolean;
}

export interface OfflineDictEntryRecord extends OfflineCanonicalEntry {
  pk: string; // `${datasetVersion}:${id}`
  datasetVersion: string;
  shardId: string;
}

export interface OfflineDictInflectionRecord extends OfflineCanonicalInflection {
  pk: string; // `${datasetVersion}:${id}`
  datasetVersion: string;
  shardId: string;
}

export interface StorageEstimateInfo {
  supported: boolean;
  quotaBytes: number | null;
  usageBytes: number | null;
  availableBytes: number | null;
}

export interface EnsureShardOptions {
  allowNetwork?: boolean;
  datasetVersion?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  pinned?: boolean;
  stageOnly?: boolean;
}

export interface EnsureShardResult {
  ok: boolean;
  status: ShardLoadStatus | 'insufficient_storage' | 'quota_exceeded' | 'version_mismatch';
  shardId: string;
  kind: ShardKind;
  datasetVersion: string;
  fromCache: boolean;
  recordCount: number;
  gzipBytes: number;
  storageSizeBytes: number;
  errorCode?: string;
  errorDetail?: string;
}

export interface LookupEngineOptions {
  allowNetwork?: boolean;
  lazyInstall?: boolean;
  resolveEntriesForInflections?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface HeadwordLookupSuccess {
  ok: true;
  matchKind: 'exact_headword';
  query: string;
  normalizedQuery: string;
  datasetVersion: string;
  shardId: string;
  shardInstalledJustNow: boolean;
  entries: OfflineCanonicalEntry[];
  hasCaseCollisions: boolean;
  hasProperNoun: boolean;
}

export interface HeadwordLookupFailure {
  ok: false;
  matchKind: 'none';
  reason:
    | 'not_found'
    | 'shard_not_installed'
    | 'unavailable_offline'
    | 'corrupted'
    | 'insufficient_storage'
    | 'quota_exceeded'
    | 'storage_unavailable'
    | 'version_mismatch'
    | 'manifest_unavailable'
    | 'invalid_query'
    | 'aborted'
    | 'failed';
  query: string;
  normalizedQuery: string;
  datasetVersion: string | null;
  shardId: string | null;
  shardStatus: ShardLoadStatus | null;
  requiredBytes: number | null;
  affectedPackId?: string | null;
  affectedPackName?: string | null;
  errorDetail?: string;
}

export type HeadwordLookupResult = HeadwordLookupSuccess | HeadwordLookupFailure;

export interface InflectionMatchItem {
  inflectionId: string;
  normalizedVariant: string;
  displayVariant: string;
  normalizedLemma: string;
  displayLemma: string;
  canonicalEntryId: string;
  partOfSpeech: OfflineCanonicalPos | null;
  qualityTier: OfflineInflectionQualityTier;
  variantType: OfflineInflectionVariantType;
  sourceRepo: OfflineSourceRepoKey;
  sourceRecordIds: string[];
  provenanceRule: string;
  qualityFlags: string[];
}

export interface InflectionLookupSuccess {
  ok: true;
  matchKind: 'inflection_to_lemma';
  query: string;
  normalizedQuery: string;
  datasetVersion: string;
  inflectionShardId: string;
  inflectionShardInstalledJustNow: boolean;
  canonicalMatches: InflectionMatchItem[];
  broadLookupMatches: InflectionMatchItem[];
  resolvedEntries: OfflineCanonicalEntry[];
  unresolvedLemmaShards: Array<{
    canonicalEntryId: string;
    normalizedLemma: string;
    shardId: string;
    status: ShardLoadStatus | 'insufficient_storage' | 'quota_exceeded' | 'version_mismatch';
  }>;
}

export interface InflectionLookupFailure {
  ok: false;
  matchKind: 'none';
  reason:
    | 'not_found'
    | 'shard_not_installed'
    | 'unavailable_offline'
    | 'corrupted'
    | 'insufficient_storage'
    | 'quota_exceeded'
    | 'storage_unavailable'
    | 'version_mismatch'
    | 'manifest_unavailable'
    | 'invalid_query'
    | 'aborted'
    | 'failed';
  query: string;
  normalizedQuery: string;
  datasetVersion: string | null;
  inflectionShardId: string | null;
  shardStatus: ShardLoadStatus | null;
  requiredBytes: number | null;
  affectedPackId?: string | null;
  affectedPackName?: string | null;
  errorDetail?: string;
}

export type InflectionLookupResult = InflectionLookupSuccess | InflectionLookupFailure;

export interface InstalledShardStatusSummary {
  dbSchemaVersion: number;
  activeDatasetVersion: string | null;
  previousDatasetVersion: string | null;
  stagedDatasetVersion: string | null;
  manifestDatasetVersion: string | null;
  installStatus: OfflineInstallStatus;
  lastUpdatedAt: number | null;
  installedEntryShards: OfflineDictShardRecord[];
  installedInflectionShards: OfflineDictShardRecord[];
  totalAvailableShards: number | null;
}

export interface DictionaryStorageStats {
  dbName: 'LookEngOfflineDictDB';
  dbSchemaVersion: number;
  activeDatasetVersion: string | null;
  installedShardCount: number;
  installedEntryShardCount: number;
  installedInflectionShardCount: number;
  entryRecordCount: number;
  inflectionRecordCount: number;
  estimatedStoredBytes: number;
  totalGzipBytes: number;
  totalUncompressedBytes: number;
  browserEstimate: StorageEstimateInfo;
}

export interface EvictionResult {
  evictedShardIds: string[];
  freedBytes: number;
  skippedActiveShardIds: string[];
  skippedPinnedShardIds: string[];
}

export interface VersionUpdateResult {
  ok: boolean;
  activeDatasetVersion: string | null;
  previousDatasetVersion: string | null;
  stagedDatasetVersion: string | null;
  rolledBack: boolean;
  errorCode?: string;
  errorDetail?: string;
}

export interface ResolvedPackInstallPlan {
  packId: string;
  datasetVersion: string;
  packVersion: string;
  orderedPackIds: string[];
  requiredShardIds: string[];
  alreadyInstalledShardIds: string[];
  missingShardIds: string[];
  missingShards: PackShardManifestItem[];
  totalCompressedBytes: number;
  remainingCompressedBytes: number;
  totalUncompressedBytes: number;
  remainingUncompressedBytes: number;
  estimatedStorageSizeBytes: number;
  remainingEstimatedStorageBytes: number;
}

export interface OfflinePackStatusSummary {
  pack: OfflinePackDefinition;
  status: PackInstallStatus;
  record: OfflineDictPackRecord | null;
  installedShardCount: number;
  totalShardCount: number;
  missingShardCount: number;
  downloadedCompressedBytes: number;
  remainingCompressedBytes: number;
  estimatedStorageSizeBytes: number;
  remainingEstimatedStorageBytes: number;
  dependentInstalledPackIds: string[];
  canRemoveSafely: boolean;
}

export interface PackDownloadProgress {
  packId: string;
  datasetVersion: string;
  status: PackInstallStatus;
  totalShards: number;
  completedShards: number;
  skippedAlreadyInstalledShards: number;
  currentShardId: string | null;
  totalCompressedBytes: number;
  downloadedBytes: number;
  remainingCompressedBytes: number;
}

export interface InstallPackOptions {
  datasetVersion?: string;
  allowNetwork?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
  concurrency?: number;
  onProgress?: (progress: PackDownloadProgress) => void;
}

export interface InstallPackResult {
  ok: boolean;
  packId: string;
  status: PackInstallStatus;
  datasetVersion: string;
  packVersion: string;
  resolvedPackIds: string[];
  installedShardIds: string[];
  skippedAlreadyInstalledShardIds: string[];
  failedShardId: string | null;
  downloadedBytes: number;
  totalCompressedBytes: number;
  errorCode?: string;
  errorDetail?: string;
}

export interface RemovePackResult {
  removed: boolean;
  packId: string;
  reason?: 'not_installed' | 'pack_in_use' | 'required_by_installed_pack' | 'storage_error';
  blockingPackIds: string[];
  removedShardIds: string[];
  retainedSharedShardIds: string[];
  freedStorageBytes: number;
}
