import { convertOfflineEntriesToLookupData, type LookupSourceLayer, type OfflineFallbackLookupStatus } from './lookupAdapter';
import type { OfflineDictionaryEngine } from './engine';
import { computeInstalledPacksOverview, resolvePackUiStatus } from './packPresentation';
import type { StorageLike } from './preferences';
import type {
  DictionaryStorageStats,
  InstalledShardStatusSummary,
  OfflinePackStatusSummary,
} from './types';
import type { DictTab } from '../../types';

export const OFFLINE_DICTIONARY_SETTINGS_ROUTE = '/settings?section=offline-dictionary';
export const OFFLINE_DISCOVERABILITY_DISMISSED_KEY = 'lookeng_offline_dict_discoverability_dismissed_v1';
export const OFFLINE_PACKS_UPDATED_EVENT = 'lookeng:offline-packs-updated';

export interface InstalledPackBrief {
  packId: string;
  displayName: string;
  entryCount: number;
}

export interface OfflineDiscoverabilitySnapshot {
  installedShardCount: number;
  entryRecordCount: number;
  inflectionRecordCount: number;
  installedBasePacks: InstalledPackBrief[];
  totalBasePackCount: number | null;
  hasFullBundleInstalled: boolean;
  allBasePacksInstalled: boolean;
  hasManifestMetadata: boolean;
  activeDatasetVersion: string | null;
}

export type LookupOfflineAvailability =
  | 'available_offline'
  | 'not_in_installed_packs'
  | 'all_packs_installed_not_found'
  | 'unknown';

export type HomeDiscoverabilityMode =
  | 'none'
  | 'no_packs'
  | 'partial_cache_only'
  | 'packs_ready'
  | 'all_ready';

export interface HomeDiscoverabilityModel {
  mode: HomeDiscoverabilityMode;
  title: string;
  description: string;
  actionLabel: string;
  settingsRoute: string;
  canDismiss: boolean;
  isPromptToDownload: boolean;
}

export type LookupDiscoverabilityMode =
  | 'none'
  | 'not_installed_hint';

export interface LookupDiscoverabilityModel {
  mode: LookupDiscoverabilityMode;
  title: string;
  description: string;
  actionLabel: string;
  settingsRoute: string;
  canDismiss: boolean;
}

export type OfflineDiscoverabilityEngine = Pick<
  OfflineDictionaryEngine,
  | 'getDictionaryStorageStats'
  | 'getInstalledShardStatus'
  | 'listPacksWithStatus'
  | 'lookupHeadword'
  | 'lookupInflection'
>;

function resolveLocalStorage(customStorage?: StorageLike): StorageLike | null {
  if (customStorage) return customStorage;
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    return null;
  }
  return null;
}

export function getOfflineDiscoverabilityDismissed(storage?: StorageLike): boolean {
  const store = resolveLocalStorage(storage);
  if (!store) return false;
  try {
    return store.getItem(OFFLINE_DISCOVERABILITY_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function setOfflineDiscoverabilityDismissed(
  dismissed: boolean,
  storage?: StorageLike
): boolean {
  const store = resolveLocalStorage(storage);
  if (store) {
    try {
      store.setItem(OFFLINE_DISCOVERABILITY_DISMISSED_KEY, dismissed ? '1' : '0');
    } catch {
      // Ignore storage errors in restricted environments
    }
  }
  return dismissed;
}

export function notifyOfflinePacksUpdated(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(OFFLINE_PACKS_UPDATED_EVENT));
  }
}

/**
 * Summarizes locally installed pack/shard state from already-collected stats and cached pack summaries.
 * Never infers uninstalled pack membership or triggers network requests.
 */
export function buildOfflineDiscoverabilitySnapshot(params: {
  stats: Pick<
    DictionaryStorageStats,
    'activeDatasetVersion' | 'installedShardCount' | 'entryRecordCount' | 'inflectionRecordCount'
  >;
  shardStatus?: Pick<InstalledShardStatusSummary, 'activeDatasetVersion'> | null;
  packSummaries?: readonly OfflinePackStatusSummary[] | null;
}): OfflineDiscoverabilitySnapshot {
  const { stats, shardStatus, packSummaries } = params;
  const summaries = packSummaries ?? [];
  const hasManifestMetadata = summaries.length > 0;

  const baseSummaries = summaries.filter((s) => s.pack.packKind === 'base_segment');
  const installedBasePacks: InstalledPackBrief[] = baseSummaries
    .filter((s) => {
      const ui = resolvePackUiStatus(s);
      return ui === 'installed' || ui === 'needs_update';
    })
    .map((s) => ({
      packId: s.pack.packId,
      displayName: s.pack.displayName,
      entryCount: s.pack.entryCount,
    }));

  const overview = hasManifestMetadata ? computeInstalledPacksOverview(summaries) : null;
  const totalBasePackCount =
    overview && overview.totalBasePackCount > 0 ? overview.totalBasePackCount : null;
  const hasFullBundleInstalled = overview?.hasFullBundleInstalled ?? false;
  const allBasePacksInstalled = Boolean(
    hasFullBundleInstalled ||
      (totalBasePackCount !== null && installedBasePacks.length >= totalBasePackCount)
  );

  return {
    installedShardCount: stats.installedShardCount,
    entryRecordCount: stats.entryRecordCount,
    inflectionRecordCount: stats.inflectionRecordCount,
    installedBasePacks,
    totalBasePackCount,
    hasFullBundleInstalled,
    allBasePacksInstalled,
    hasManifestMetadata,
    activeDatasetVersion: stats.activeDatasetVersion ?? shardStatus?.activeDatasetVersion ?? null,
  };
}

/**
 * Reads installed offline dictionary state strictly from IndexedDB / memory cache (`allowNetwork: false`).
 * Safe to invoke on Dictionary view mount without causing startup or lookup network requests.
 */
export async function readOfflineDiscoverabilitySnapshot(
  engine: Pick<
    OfflineDictionaryEngine,
    'getDictionaryStorageStats' | 'getInstalledShardStatus' | 'listPacksWithStatus'
  >
): Promise<OfflineDiscoverabilitySnapshot> {
  const [stats, shardStatus, packsRes] = await Promise.all([
    engine.getDictionaryStorageStats(),
    engine.getInstalledShardStatus(),
    engine.listPacksWithStatus({ allowNetwork: false }),
  ]);

  return buildOfflineDiscoverabilitySnapshot({
    stats,
    shardStatus,
    packSummaries: packsRes.ok ? packsRes.packs : null,
  });
}

/**
 * Checks strictly locally (`allowNetwork: false, lazyInstall: false`) whether a queried term
 * is genuinely available offline via curated local expressions, already-served offline dictionary,
 * personal lookup cache, or an indexed query against `LookEngOfflineDictDB`.
 *
 * Never scans the full dictionary and never guesses which uninstalled pack contains a missing word.
 */
export async function probeLocalOfflineAvailability(params: {
  term: string;
  mode: DictTab;
  sourceLayer: LookupSourceLayer;
  snapshot: OfflineDiscoverabilitySnapshot;
  engine: Pick<OfflineDictionaryEngine, 'lookupHeadword' | 'lookupInflection'>;
}): Promise<LookupOfflineAvailability> {
  const { term, mode, sourceLayer, snapshot, engine } = params;
  const clean = term.trim().toLowerCase();
  if (!clean) return 'unknown';

  if (
    sourceLayer === 'offline_dictionary' ||
    sourceLayer === 'local_expressions' ||
    sourceLayer === 'personal_cache'
  ) {
    return 'available_offline';
  }

  if (snapshot.installedShardCount === 0) {
    return 'not_in_installed_packs';
  }

  try {
    const headRes = await engine.lookupHeadword(clean, {
      allowNetwork: false,
      lazyInstall: false,
    });
    if (headRes.ok) {
      const converted = convertOfflineEntriesToLookupData(clean, headRes.entries);
      const usable =
        mode === 'en' ? converted.enData.entries.length > 0 : converted.viData.senses.length > 0;
      if (usable) return 'available_offline';
    }

    const inflRes = await engine.lookupInflection(clean, {
      allowNetwork: false,
      lazyInstall: false,
      resolveEntriesForInflections: true,
    });
    if (inflRes.ok && inflRes.resolvedEntries.length > 0) {
      const converted = convertOfflineEntriesToLookupData(clean, inflRes.resolvedEntries);
      const usable =
        mode === 'en' ? converted.enData.entries.length > 0 : converted.viData.senses.length > 0;
      if (usable) return 'available_offline';
    }
  } catch {
    return 'unknown';
  }

  return snapshot.allBasePacksInstalled
    ? 'all_packs_installed_not_found'
    : 'not_in_installed_packs';
}

/**
 * Pure presentation model for the compact Dictionary home discoverability helper.
 */
export function buildHomeDiscoverabilityModel(params: {
  snapshot: OfflineDiscoverabilitySnapshot | null;
  isOnline: boolean;
  dismissed: boolean;
}): HomeDiscoverabilityModel {
  const { snapshot, isOnline, dismissed } = params;
  if (!snapshot) {
    return {
      mode: 'none',
      title: '',
      description: '',
      actionLabel: '',
      settingsRoute: OFFLINE_DICTIONARY_SETTINGS_ROUTE,
      canDismiss: false,
      isPromptToDownload: false,
    };
  }

  if (snapshot.installedBasePacks.length > 0) {
    if (snapshot.allBasePacksInstalled) {
      return {
        mode: 'all_ready',
        title: 'Từ điển offline đã sẵn sàng đầy đủ',
        description: snapshot.totalBasePackCount
          ? `Đã cài ${snapshot.installedBasePacks.length}/${snapshot.totalBasePackCount} gói nội dung (${snapshot.entryRecordCount.toLocaleString('vi-VN')} mục từ).`
          : `Đã cài ${snapshot.installedBasePacks.length} gói từ điển offline.`,
        actionLabel: 'Quản lý',
        settingsRoute: OFFLINE_DICTIONARY_SETTINGS_ROUTE,
        canDismiss: false,
        isPromptToDownload: false,
      };
    }

    const packNames = snapshot.installedBasePacks.map((p) => p.displayName);
    const namesLabel =
      packNames.length === 1
        ? packNames[0]
        : `${packNames.length}${snapshot.totalBasePackCount ? `/${snapshot.totalBasePackCount}` : ''} gói (${packNames.join(', ')})`;

    return {
      mode: 'packs_ready',
      title: 'Từ điển offline đã sẵn sàng',
      description:
        snapshot.installedBasePacks.length === 1 && snapshot.totalBasePackCount
          ? `Đã cài 1/${snapshot.totalBasePackCount} gói: ${packNames[0]}.`
          : `Đã cài ${namesLabel}.`,
      actionLabel: 'Quản lý gói',
      settingsRoute: OFFLINE_DICTIONARY_SETTINGS_ROUTE,
      canDismiss: false,
      isPromptToDownload: false,
    };
  }

  if (snapshot.installedShardCount > 0) {
    return {
      mode: 'partial_cache_only',
      title: 'Đang lưu tạm một phần dữ liệu offline',
      description: `Đã có ${snapshot.entryRecordCount.toLocaleString('vi-VN')} mục từ trong bộ nhớ đệm. Bạn có thể tải trọn gói trong Cài đặt.`,
      actionLabel: 'Mở Cài đặt',
      settingsRoute: OFFLINE_DICTIONARY_SETTINGS_ROUTE,
      canDismiss: false,
      isPromptToDownload: false,
    };
  }

  if (dismissed && isOnline) {
    return {
      mode: 'none',
      title: '',
      description: '',
      actionLabel: '',
      settingsRoute: OFFLINE_DICTIONARY_SETTINGS_ROUTE,
      canDismiss: false,
      isPromptToDownload: false,
    };
  }

  return {
    mode: 'no_packs',
    title: 'Tra từ khi không có mạng',
    description: isOnline
      ? 'Tải gói từ điển offline trong Cài đặt. Từ vựng cá nhân bạn đã lưu vẫn xem được mà không cần tải gói.'
      : 'Thiết bị đang ngoại tuyến và chưa cài gói từ điển offline. Bạn vẫn xem được từ vựng đã lưu; kết nối mạng để tải gói trong Cài đặt.',
    actionLabel: 'Mở Cài đặt',
    settingsRoute: OFFLINE_DICTIONARY_SETTINGS_ROUTE,
    canDismiss: isOnline,
    isPromptToDownload: true,
  };
}

/**
 * Pure presentation model for the secondary post-lookup discoverability hint.
 * Keeps normal online lookup results unobstructed and avoids repeating dismissed online prompts.
 */
export function buildLookupDiscoverabilityModel(params: {
  snapshot: OfflineDiscoverabilitySnapshot | null;
  lookupStatus: OfflineFallbackLookupStatus;
  availability: LookupOfflineAvailability;
  isOnline: boolean;
  dismissed: boolean;
}): LookupDiscoverabilityModel {
  const { snapshot, lookupStatus, availability, isOnline, dismissed } = params;

  if (!snapshot || lookupStatus !== 'found') {
    return {
      mode: 'none',
      title: '',
      description: '',
      actionLabel: '',
      settingsRoute: OFFLINE_DICTIONARY_SETTINGS_ROUTE,
      canDismiss: false,
    };
  }

  if (
    availability === 'available_offline' ||
    availability === 'all_packs_installed_not_found' ||
    availability === 'unknown' ||
    snapshot.allBasePacksInstalled
  ) {
    return {
      mode: 'none',
      title: '',
      description: '',
      actionLabel: '',
      settingsRoute: OFFLINE_DICTIONARY_SETTINGS_ROUTE,
      canDismiss: false,
    };
  }

  if (dismissed && isOnline) {
    return {
      mode: 'none',
      title: '',
      description: '',
      actionLabel: '',
      settingsRoute: OFFLINE_DICTIONARY_SETTINGS_ROUTE,
      canDismiss: false,
    };
  }

  const hasInstalledPacks = snapshot.installedBasePacks.length > 0;
  return {
    mode: 'not_installed_hint',
    title: hasInstalledPacks
      ? 'Chưa có trong gói offline đã cài'
      : 'Tra từ khi không có mạng',
    description: hasInstalledPacks
      ? 'Mục này không nằm trong các gói offline hiện có trên máy. Bạn có thể quản lý hoặc tải thêm gói trong Cài đặt.'
      : 'Tải gói từ điển offline trong Cài đặt để tra ngay cả khi mất mạng. Từ đã lưu của bạn vẫn dùng được offline.',
    actionLabel: 'Mở Cài đặt',
    settingsRoute: OFFLINE_DICTIONARY_SETTINGS_ROUTE,
    canDismiss: isOnline,
  };
}
