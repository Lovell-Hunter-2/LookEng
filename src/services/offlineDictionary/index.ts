export {
  OFFLINE_DICT_DB_NAME,
  OFFLINE_DICT_DB_SCHEMA_VERSION,
  DexieOfflineDictStorage,
  LookEngOfflineDictDB,
  createInMemoryOfflineDictStorage,
  type InMemoryStorageOptions,
  type OfflineDictImportTx,
  type OfflineDictStorageAdapter,
} from './database';

export {
  ShardValidationError,
  decompressGzipBytes,
  sha256Hex,
  verifyDecompressAndParseShard,
  type ShardCodecErrorCode,
} from './codec';

export {
  computeShardRoutingKey,
  normalizeDictionaryQuery,
  parseManifestJson,
  resolveManifestShard,
  resolveShardAssetUrl,
} from './normalization';

export {
  OfflineDictionaryEngine,
  clearOfflineDictionary,
  ensureShardInstalled,
  getDictionaryStorageStats,
  getInstalledShardStatus,
  lookupHeadword,
  lookupInflection,
  offlineDictionaryEngine,
  removeInstalledShard,
  type OfflineDictionaryEngineConfig,
} from './engine';

export {
  DEFAULT_OFFLINE_DICTIONARY_PREFERENCES,
  OFFLINE_CACHE_LIMIT_PRESETS,
  OFFLINE_DICT_PREFS_STORAGE_KEY,
  enforceOfflineCacheLimit,
  formatByteSize,
  getOfflineDictionaryPreferences,
  saveOfflineDictionaryPreferences,
  type OfflineDictionaryPreferences,
  type StorageLike,
} from './preferences';

export {
  convertOfflineEntriesToLookupData,
  lookupDictionaryWithOfflineFallback,
  type IntegratedLookupOptions,
  type IntegratedLookupResult,
  type LookupSourceLayer,
  type OfflineAdapterEngine,
  type OfflineFallbackLookupStatus,
} from './lookupAdapter';

export type {
  DictionaryStorageStats,
  EnsureShardOptions,
  EnsureShardResult,
  EvictionResult,
  HeadwordLookupFailure,
  HeadwordLookupResult,
  HeadwordLookupSuccess,
  InflectionLookupFailure,
  InflectionLookupResult,
  InflectionLookupSuccess,
  InflectionMatchItem,
  InstalledShardStatusSummary,
  LookupEngineOptions,
  OfflineCanonicalEntry,
  OfflineCanonicalInflection,
  OfflineCanonicalPos,
  OfflineCanonicalSense,
  OfflineConfidenceProvenanceItem,
  OfflineDictEntryRecord,
  OfflineDictInflectionRecord,
  OfflineDictMetaRecord,
  OfflineDictShardRecord,
  OfflineEnglishDefinition,
  OfflineExample,
  OfflineInflectionQualityTier,
  OfflineInflectionVariantType,
  OfflineInstallStatus,
  OfflineLegalHoldStatus,
  OfflineLlmConfidence,
  OfflinePronunciation,
  OfflineSourceMethod,
  OfflineSourceRef,
  OfflineSourceRepoKey,
  OfflineVietnameseGloss,
  ShardKind,
  ShardLoadStatus,
  ShardManifest,
  ShardManifestItem,
  StorageEstimateInfo,
  VersionUpdateResult,
} from './types';
