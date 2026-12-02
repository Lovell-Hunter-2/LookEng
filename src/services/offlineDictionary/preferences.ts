import type { OfflineDictionaryEngine } from './engine';
import type { EvictionResult } from './types';

export const OFFLINE_DICT_PREFS_STORAGE_KEY = 'lookeng_offline_dict_prefs_v1';

export interface OfflineDictionaryPreferences {
  autoDownloadWhenOnline: boolean;
  maxCacheBytes: number | null;
}

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

export const OFFLINE_CACHE_LIMIT_PRESETS: ReadonlyArray<{
  label: string;
  bytes: number | null;
}> = [
  { label: '25 MB', bytes: 25 * 1024 * 1024 },
  { label: '50 MB', bytes: 50 * 1024 * 1024 },
  { label: '100 MB', bytes: 100 * 1024 * 1024 },
  { label: '200 MB', bytes: 200 * 1024 * 1024 },
  { label: 'Không giới hạn', bytes: null },
];

export const DEFAULT_OFFLINE_DICTIONARY_PREFERENCES: OfflineDictionaryPreferences = {
  autoDownloadWhenOnline: true,
  maxCacheBytes: 50 * 1024 * 1024,
};

function resolveStorage(customStorage?: StorageLike): StorageLike | null {
  if (customStorage) return customStorage;
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    return null;
  }
  return null;
}

function sanitizePreferences(raw: unknown): OfflineDictionaryPreferences {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_OFFLINE_DICTIONARY_PREFERENCES };
  }
  const obj = raw as Record<string, unknown>;
  const autoDownloadWhenOnline =
    typeof obj.autoDownloadWhenOnline === 'boolean'
      ? obj.autoDownloadWhenOnline
      : DEFAULT_OFFLINE_DICTIONARY_PREFERENCES.autoDownloadWhenOnline;

  let maxCacheBytes: number | null = DEFAULT_OFFLINE_DICTIONARY_PREFERENCES.maxCacheBytes;
  if (obj.maxCacheBytes === null) {
    maxCacheBytes = null;
  } else if (
    typeof obj.maxCacheBytes === 'number' &&
    Number.isFinite(obj.maxCacheBytes) &&
    obj.maxCacheBytes > 0
  ) {
    maxCacheBytes = Math.round(obj.maxCacheBytes);
  }

  return {
    autoDownloadWhenOnline,
    maxCacheBytes,
  };
}

export function getOfflineDictionaryPreferences(
  storage?: StorageLike
): OfflineDictionaryPreferences {
  const store = resolveStorage(storage);
  if (!store) {
    return { ...DEFAULT_OFFLINE_DICTIONARY_PREFERENCES };
  }
  try {
    const raw = store.getItem(OFFLINE_DICT_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_OFFLINE_DICTIONARY_PREFERENCES };
    return sanitizePreferences(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_OFFLINE_DICTIONARY_PREFERENCES };
  }
}

export function saveOfflineDictionaryPreferences(
  patch: Partial<OfflineDictionaryPreferences>,
  storage?: StorageLike
): OfflineDictionaryPreferences {
  const current = getOfflineDictionaryPreferences(storage);
  const next = sanitizePreferences({
    ...current,
    ...patch,
  });
  const store = resolveStorage(storage);
  if (store) {
    try {
      store.setItem(OFFLINE_DICT_PREFS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota/security errors; return sanitized preferences
    }
  }
  return next;
}

export function formatByteSize(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export async function enforceOfflineCacheLimit(
  engine: Pick<OfflineDictionaryEngine, 'getDictionaryStorageStats' | 'evictLruShards'>,
  maxCacheBytes: number | null,
  options?: { excludeShardIds?: string[] }
): Promise<EvictionResult | null> {
  if (maxCacheBytes === null || !Number.isFinite(maxCacheBytes) || maxCacheBytes <= 0) {
    return null;
  }
  const stats = await engine.getDictionaryStorageStats();
  if (stats.estimatedStoredBytes <= maxCacheBytes) {
    return null;
  }
  const bytesToFree = stats.estimatedStoredBytes - maxCacheBytes;
  return engine.evictLruShards(bytesToFree, {
    excludeShardIds: options?.excludeShardIds,
  });
}
