import {
  ShardValidationError,
  sha256Hex,
  verifyDecompressAndParseShard,
} from './codec';
import {
  DexieOfflineDictStorage,
  type OfflineDictStorageAdapter,
} from './database';
import {
  classifyStorageExceptionReason,
  isAbortError,
  isIndexedDbUnavailableError,
  isQuotaExceededError,
  resolvePackInfoFromShardId,
} from './errorClassification';
import {
  computeShardRoutingKey,
  normalizeDictionaryQuery,
  parseManifestJson,
  parsePacksManifestJson,
  resolveManifestShard,
  resolvePackDependencies,
  resolveShardAssetUrl,
} from './normalization';
import type {
  DictionaryStorageStats,
  EnsureShardOptions,
  EnsureShardResult,
  EvictionResult,
  HeadwordLookupResult,
  InflectionLookupResult,
  InflectionMatchItem,
  InstalledShardStatusSummary,
  InstallPackOptions,
  InstallPackResult,
  LookupEngineOptions,
  OfflineCanonicalEntry,
  OfflineDictEntryRecord,
  OfflineDictInflectionRecord,
  OfflineDictMetaRecord,
  OfflineDictPackRecord,
  OfflineDictShardRecord,
  OfflinePackDefinition,
  OfflinePackStatusSummary,
  PackDownloadProgress,
  PackInstallStatus,
  PackShardManifestItem,
  PacksManifest,
  RemovePackResult,
  ResolvedPackInstallPlan,
  ShardManifest,
  ShardManifestItem,
  StorageEstimateInfo,
  VersionUpdateResult,
} from './types';

export interface OfflineDictionaryEngineConfig {
  assetBaseUrl?: string;
  storage?: OfflineDictStorageAdapter;
  fetchFn?: typeof fetch;
  isOnlineFn?: () => boolean;
  storageEstimateFn?: () => Promise<StorageEstimateInfo>;
  nowFn?: () => number;
  defaultTimeoutMs?: number;
}

const DEFAULT_ASSET_BASE_URL = '/dict-pack';
const DEFAULT_TIMEOUT_MS = 15_000;
const IMPORT_HEADROOM_MULTIPLIER = 1.5;

function combineSignals(timeoutMs: number, externalSignal?: AbortSignal): AbortSignal | undefined {
  const hasTimeout = typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal && timeoutMs > 0;
  const timeoutSignal = hasTimeout ? AbortSignal.timeout(timeoutMs) : undefined;
  if (externalSignal && timeoutSignal && 'any' in AbortSignal) {
    return AbortSignal.any([externalSignal, timeoutSignal]);
  }
  return externalSignal ?? timeoutSignal;
}

async function defaultStorageEstimate(): Promise<StorageEstimateInfo> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
    return {
      supported: false,
      quotaBytes: null,
      usageBytes: null,
      availableBytes: null,
    };
  }
  try {
    const est = await navigator.storage.estimate();
    const quotaBytes = typeof est.quota === 'number' ? est.quota : null;
    const usageBytes = typeof est.usage === 'number' ? est.usage : null;
    const availableBytes =
      quotaBytes !== null && usageBytes !== null ? Math.max(0, quotaBytes - usageBytes) : null;
    return {
      supported: true,
      quotaBytes,
      usageBytes,
      availableBytes,
    };
  } catch {
    return {
      supported: false,
      quotaBytes: null,
      usageBytes: null,
      availableBytes: null,
    };
  }
}

export class OfflineDictionaryEngine {
  private readonly assetBaseUrl: string;
  private readonly storage: OfflineDictStorageAdapter;
  private readonly fetchFn?: typeof fetch;
  private readonly isOnlineFn: () => boolean;
  private readonly storageEstimateFn: () => Promise<StorageEstimateInfo>;
  private readonly nowFn: () => number;
  private readonly defaultTimeoutMs: number;

  private memoryManifest: ShardManifest | null = null;
  private inFlightManifest: Promise<
    | { ok: true; manifest: ShardManifest; manifestSha256: string }
    | { ok: false; reason: 'unavailable_offline' | 'corrupted' | 'aborted' | 'failed'; detail: string }
  > | null = null;
  private memoryPacksManifest: PacksManifest | null = null;
  private inFlightPacksManifest: Promise<
    | { ok: true; manifest: PacksManifest; manifestSha256: string }
    | { ok: false; reason: 'unavailable_offline' | 'corrupted' | 'aborted' | 'failed'; detail: string }
  > | null = null;
  private readonly inFlightShards = new Map<string, Promise<EnsureShardResult>>();
  private readonly inFlightPackInstalls = new Map<string, Promise<InstallPackResult>>();
  private readonly activeShardOperations = new Map<string, number>();
  private activeDatasetUpdate = false;

  constructor(config?: OfflineDictionaryEngineConfig) {
    this.assetBaseUrl = config?.assetBaseUrl ?? DEFAULT_ASSET_BASE_URL;
    this.storage = config?.storage ?? new DexieOfflineDictStorage();
    this.fetchFn =
      config?.fetchFn ??
      (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : undefined);
    this.isOnlineFn =
      config?.isOnlineFn ??
      (() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
    this.storageEstimateFn = config?.storageEstimateFn ?? defaultStorageEstimate;
    this.nowFn = config?.nowFn ?? (() => Date.now());
    this.defaultTimeoutMs = config?.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  get dbName(): 'LookEngOfflineDictDB' {
    return this.storage.dbName;
  }

  get dbSchemaVersion(): number {
    return this.storage.dbSchemaVersion;
  }

  private shardLockKey(datasetVersion: string, shardId: string): string {
    return `${datasetVersion}:${shardId}`;
  }

  private async withShardLock<T>(
    datasetVersion: string,
    shardId: string,
    fn: () => Promise<T>
  ): Promise<T> {
    const key = this.shardLockKey(datasetVersion, shardId);
    this.activeShardOperations.set(key, (this.activeShardOperations.get(key) ?? 0) + 1);
    try {
      return await fn();
    } finally {
      const next = (this.activeShardOperations.get(key) ?? 1) - 1;
      if (next <= 0) {
        this.activeShardOperations.delete(key);
      } else {
        this.activeShardOperations.set(key, next);
      }
    }
  }

  private async getOrInitPackState(): Promise<OfflineDictMetaRecord> {
    const existing = await this.storage.getMeta('pack_state');
    if (existing) return existing;
    const initial: OfflineDictMetaRecord = {
      key: 'pack_state',
      activeDatasetVersion: null,
      previousDatasetVersion: null,
      stagedDatasetVersion: null,
      dbSchemaVersion: this.storage.dbSchemaVersion,
      installStatus: 'not_installed',
      lastUpdatedAt: this.nowFn(),
    };
    return initial;
  }

  private async touchShardAccessBestEffort(
    datasetVersion: string,
    shardId: string,
    accessedAt: number
  ): Promise<void> {
    try {
      await this.storage.touchShardAccess(datasetVersion, shardId, accessedAt);
    } catch (err) {
      console.warn('[LookEngOfflineDict] Non-fatal touchShardAccess failure:', err);
    }
  }

  private async inspectShardPayloadHealth(
    datasetVersion: string,
    shard: OfflineDictShardRecord
  ): Promise<{ status: 'valid' } | { status: 'corrupt' } | { status: 'io_error'; error: unknown }> {
    if (shard.decodeStatus !== 'decoded') return { status: 'corrupt' };
    if (shard.recordCount <= 0) return { status: 'corrupt' };
    try {
      if (shard.kind === 'entries' && this.storage.countEntriesByShard) {
        const count = await this.storage.countEntriesByShard(datasetVersion, shard.shardId);
        if (shard.packId) {
          return count >= shard.recordCount ? { status: 'valid' } : { status: 'corrupt' };
        }
        return count > 0 ? { status: 'valid' } : { status: 'corrupt' };
      }
      if (shard.kind === 'inflections' && this.storage.countInflectionsByShard) {
        const count = await this.storage.countInflectionsByShard(datasetVersion, shard.shardId);
        if (shard.packId) {
          return count >= shard.recordCount ? { status: 'valid' } : { status: 'corrupt' };
        }
        return count > 0 ? { status: 'valid' } : { status: 'corrupt' };
      }
    } catch (err) {
      return { status: 'io_error', error: err };
    }
    return { status: 'valid' };
  }

  private async isShardPayloadValid(
    datasetVersion: string,
    shard: OfflineDictShardRecord
  ): Promise<boolean> {
    const res = await this.inspectShardPayloadHealth(datasetVersion, shard);
    return res.status === 'valid';
  }

  private async recoverOrphanedStagingIfNeeded(): Promise<void> {
    if (this.activeDatasetUpdate) return;
    try {
      const pack = await this.storage.getMeta('pack_state');
      if (!pack) return;
      const activeVersion = pack.activeDatasetVersion ?? null;
      const hasOrphanStagingMeta =
        pack.installStatus === 'staging_update' || Boolean(pack.stagedDatasetVersion);

      if (pack.stagedDatasetVersion && pack.stagedDatasetVersion !== activeVersion) {
        await this.storage.deleteDatasetVersionData(pack.stagedDatasetVersion);
      }

      let removedStagedInActive = false;
      if (activeVersion) {
        const activeShards = await this.storage.listShards(activeVersion);
        for (const sh of activeShards) {
          if (sh.decodeStatus === 'staged') {
            await this.storage.removeShardAndRecords(activeVersion, sh.shardId);
            removedStagedInActive = true;
          }
        }
      }

      if (hasOrphanStagingMeta || removedStagedInActive) {
        const remainingActive = activeVersion ? await this.storage.listShards(activeVersion) : [];
        const packsManifest = activeVersion ? await this.getCachedPacksManifest(activeVersion) : null;
        const allBase = activeVersion
          ? await this.areAllBasePacksInstalled(activeVersion, packsManifest)
          : false;
        await this.storage.putMeta({
          ...pack,
          stagedDatasetVersion: null,
          installStatus:
            remainingActive.length === 0
              ? 'not_installed'
              : allBase
              ? 'installed_full'
              : 'partial_lazy',
          progress: undefined,
          lastUpdatedAt: this.nowFn(),
        });
      }
    } catch {
      // Non-fatal recovery best effort
    }
  }

  /**
   * Loads and validates `shard-manifest.json` lazily on demand (never at app startup).
   * Falls back to cached manifest in `LookEngOfflineDictDB.meta` when offline or when cached.
   */
  async loadManifest(options?: {
    forceRefresh?: boolean;
    allowNetwork?: boolean;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<
    | { ok: true; manifest: ShardManifest; manifestSha256: string }
    | { ok: false; reason: 'unavailable_offline' | 'corrupted' | 'aborted' | 'failed'; detail: string }
  > {
    const forceRefresh = options?.forceRefresh ?? false;
    const allowNetwork = options?.allowNetwork ?? true;

    if (options?.signal?.aborted) {
      return { ok: false, reason: 'aborted', detail: 'Manifest fetch aborted' };
    }

    if (!forceRefresh && this.memoryManifest) {
      const [pack, cachedMeta] = await Promise.all([
        this.storage.getMeta('pack_state'),
        this.storage.getMeta(`manifest:${this.memoryManifest.datasetVersion}`),
      ]);
      if (pack || cachedMeta) {
        return {
          ok: true,
          manifest: this.memoryManifest,
          manifestSha256: cachedMeta?.manifestSha256 ?? pack?.manifestSha256 ?? '',
        };
      }
      this.memoryManifest = null;
    }

    if (!forceRefresh) {
      const pack = await this.storage.getMeta('pack_state');
      const cachedVersion = pack?.activeDatasetVersion ?? pack?.datasetVersion;
      if (cachedVersion) {
        const hasInstalledActiveShards = pack?.activeDatasetVersion
          ? (await this.storage.listShards(pack.activeDatasetVersion)).some(
              (s) => s.decodeStatus === 'decoded'
            )
          : false;
        const canUseIdbManifest =
          hasInstalledActiveShards || !allowNetwork || !this.isOnlineFn() || !this.fetchFn;
        if (canUseIdbManifest) {
          const cachedMeta = await this.storage.getMeta(`manifest:${cachedVersion}`);
          if (cachedMeta?.manifest) {
            try {
              const validated = parseManifestJson(cachedMeta.manifest);
              this.memoryManifest = validated;
              return {
                ok: true,
                manifest: validated,
                manifestSha256: cachedMeta.manifestSha256 ?? '',
              };
            } catch {
              // Fall through to network fetch if cached manifest was somehow malformed
            }
          }
        }
      }
    }

    if (this.inFlightManifest) {
      return this.inFlightManifest;
    }

    if (!allowNetwork || !this.isOnlineFn()) {
      return {
        ok: false,
        reason: 'unavailable_offline',
        detail: 'Cannot load shard-manifest.json while offline and no cached manifest exists',
      };
    }

    if (!this.fetchFn) {
      return {
        ok: false,
        reason: 'failed',
        detail: 'Fetch implementation is unavailable',
      };
    }

    const promise = (async (): Promise<
      | { ok: true; manifest: ShardManifest; manifestSha256: string }
      | { ok: false; reason: 'unavailable_offline' | 'corrupted' | 'aborted' | 'failed'; detail: string }
    > => {
      try {
        const url = resolveShardAssetUrl(this.assetBaseUrl, 'shard-manifest.json');
        const signal = combineSignals(options?.timeoutMs ?? this.defaultTimeoutMs, options?.signal);
        const res = await this.fetchFn!(url, {
          cache: 'no-cache',
          headers: { Accept: 'application/json' },
          signal,
        });
        if (!res.ok) {
          return {
            ok: false,
            reason: 'failed',
            detail: `HTTP ${res.status} fetching shard-manifest.json`,
          };
        }
        const buf = new Uint8Array(await res.arrayBuffer());
        const manifestSha256 = await sha256Hex(buf);
        const rawJson = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buf)) as unknown;
        const manifest = parseManifestJson(rawJson);

        this.memoryManifest = manifest;
        const now = this.nowFn();
        await this.storage.putMeta({
          key: `manifest:${manifest.datasetVersion}`,
          datasetVersion: manifest.datasetVersion,
          manifestSchemaVersion: manifest.schemaVersion,
          dbSchemaVersion: this.storage.dbSchemaVersion,
          installStatus: 'not_installed',
          lastUpdatedAt: now,
          manifestSha256,
          manifest,
        });

        const currentPack = await this.getOrInitPackState();
        if (!currentPack.activeDatasetVersion) {
          await this.storage.putMeta({
            ...currentPack,
            datasetVersion: manifest.datasetVersion,
            manifestSchemaVersion: manifest.schemaVersion,
            manifestSha256,
            lastUpdatedAt: now,
          });
        }

        return { ok: true, manifest, manifestSha256 };
      } catch (err) {
        if (isAbortError(err)) {
          return {
            ok: false,
            reason: 'aborted',
            detail: err instanceof Error ? err.message : 'Manifest fetch aborted',
          };
        }
        if (isQuotaExceededError(err) || isIndexedDbUnavailableError(err)) {
          throw err;
        }
        if (!this.isOnlineFn()) {
          return {
            ok: false,
            reason: 'unavailable_offline',
            detail: 'Network offline while fetching shard-manifest.json',
          };
        }
        const message = err instanceof Error ? err.message : String(err);
        if (err instanceof SyntaxError || /manifest|schemaVersion|sha-256|prefixStart/i.test(message)) {
          return { ok: false, reason: 'corrupted', detail: message };
        }
        return { ok: false, reason: 'failed', detail: message };
      } finally {
        this.inFlightManifest = null;
      }
    })();

    this.inFlightManifest = promise;
    return promise;
  }

  /**
   * Loads and validates `packs-manifest.json` lazily on demand (never at app startup).
   * Falls back to cached packs manifest in `LookEngOfflineDictDB.meta` when offline or cached.
   */
  async loadPacksManifest(options?: {
    forceRefresh?: boolean;
    allowNetwork?: boolean;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<
    | { ok: true; manifest: PacksManifest; manifestSha256: string }
    | { ok: false; reason: 'unavailable_offline' | 'corrupted' | 'aborted' | 'failed'; detail: string }
  > {
    const forceRefresh = options?.forceRefresh ?? false;
    const allowNetwork = options?.allowNetwork ?? true;

    if (options?.signal?.aborted) {
      return { ok: false, reason: 'aborted', detail: 'Packs manifest fetch aborted' };
    }

    if (!forceRefresh && this.memoryPacksManifest) {
      const [pack, cachedMeta] = await Promise.all([
        this.storage.getMeta('pack_state'),
        this.storage.getMeta(`packs_manifest:${this.memoryPacksManifest.datasetVersion}`),
      ]);
      if (pack || cachedMeta) {
        return {
          ok: true,
          manifest: this.memoryPacksManifest,
          manifestSha256: cachedMeta?.manifestSha256 ?? pack?.manifestSha256 ?? '',
        };
      }
      this.memoryPacksManifest = null;
    }

    if (!forceRefresh) {
      const pack = await this.storage.getMeta('pack_state');
      const cachedVersion = pack?.activeDatasetVersion ?? pack?.datasetVersion;
      if (cachedVersion) {
        const hasInstalledActiveShards = pack?.activeDatasetVersion
          ? (await this.storage.listShards(pack.activeDatasetVersion)).some(
              (s) => s.decodeStatus === 'decoded'
            )
          : false;
        const canUseIdbManifest =
          hasInstalledActiveShards || !allowNetwork || !this.isOnlineFn() || !this.fetchFn;
        if (canUseIdbManifest) {
          const cachedMeta = await this.storage.getMeta(`packs_manifest:${cachedVersion}`);
          if (cachedMeta?.packsManifest) {
            try {
              const validated = parsePacksManifestJson(cachedMeta.packsManifest);
              this.memoryPacksManifest = validated;
              return {
                ok: true,
                manifest: validated,
                manifestSha256: cachedMeta.manifestSha256 ?? '',
              };
            } catch {
              // Fall through to network fetch if cached packs manifest was malformed
            }
          }
        }
      }
    }

    if (this.inFlightPacksManifest) {
      return this.inFlightPacksManifest;
    }

    if (!allowNetwork || !this.isOnlineFn()) {
      return {
        ok: false,
        reason: 'unavailable_offline',
        detail: 'Cannot load packs-manifest.json while offline and no cached manifest exists',
      };
    }

    if (!this.fetchFn) {
      return {
        ok: false,
        reason: 'failed',
        detail: 'Fetch implementation is unavailable',
      };
    }

    const promise = (async (): Promise<
      | { ok: true; manifest: PacksManifest; manifestSha256: string }
      | { ok: false; reason: 'unavailable_offline' | 'corrupted' | 'aborted' | 'failed'; detail: string }
    > => {
      try {
        const url = resolveShardAssetUrl(this.assetBaseUrl, 'packs-manifest.json');
        const signal = combineSignals(options?.timeoutMs ?? this.defaultTimeoutMs, options?.signal);
        const res = await this.fetchFn!(url, {
          cache: 'no-cache',
          headers: { Accept: 'application/json' },
          signal,
        });
        if (!res.ok) {
          return {
            ok: false,
            reason: 'failed',
            detail: `HTTP ${res.status} fetching packs-manifest.json`,
          };
        }
        const buf = new Uint8Array(await res.arrayBuffer());
        const manifestSha256 = await sha256Hex(buf);
        const rawJson = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buf)) as unknown;
        const manifest = parsePacksManifestJson(rawJson);

        this.memoryPacksManifest = manifest;
        const now = this.nowFn();
        await this.storage.putMeta({
          key: `packs_manifest:${manifest.datasetVersion}`,
          datasetVersion: manifest.datasetVersion,
          manifestSchemaVersion: manifest.schemaVersion,
          dbSchemaVersion: this.storage.dbSchemaVersion,
          installStatus: 'not_installed',
          lastUpdatedAt: now,
          manifestSha256,
          packsManifest: manifest,
        });

        const currentPack = await this.getOrInitPackState();
        if (!currentPack.activeDatasetVersion) {
          await this.storage.putMeta({
            ...currentPack,
            datasetVersion: manifest.datasetVersion,
            lastUpdatedAt: now,
          });
        }

        return { ok: true, manifest, manifestSha256 };
      } catch (err) {
        if (isAbortError(err)) {
          return {
            ok: false,
            reason: 'aborted',
            detail: err instanceof Error ? err.message : 'Packs manifest fetch aborted',
          };
        }
        if (isQuotaExceededError(err) || isIndexedDbUnavailableError(err)) {
          throw err;
        }
        if (!this.isOnlineFn()) {
          return {
            ok: false,
            reason: 'unavailable_offline',
            detail: 'Network offline while fetching packs-manifest.json',
          };
        }
        const message = err instanceof Error ? err.message : String(err);
        if (
          err instanceof SyntaxError ||
          /manifest|schemaVersion|sha-256|packId|shardId|dependency|dependencies/i.test(message)
        ) {
          return { ok: false, reason: 'corrupted', detail: message };
        }
        return { ok: false, reason: 'failed', detail: message };
      } finally {
        this.inFlightPacksManifest = null;
      }
    })();

    this.inFlightPacksManifest = promise;
    return promise;
  }

  private findManifestShardById(
    manifest: ShardManifest,
    shardId: string
  ): ShardManifestItem | null {
    return (
      manifest.entryShards.find((s) => s.shardId === shardId) ??
      manifest.inflectionShards.find((s) => s.shardId === shardId) ??
      null
    );
  }

  private findPackShardById(
    packsManifest: PacksManifest,
    shardId: string
  ): PackShardManifestItem | null {
    for (const pack of packsManifest.packs) {
      for (const sh of pack.shards) {
        if (sh.shardId === shardId) return sh;
      }
    }
    return null;
  }

  private async getCachedPacksManifest(datasetVersion: string): Promise<PacksManifest | null> {
    if (this.memoryPacksManifest && this.memoryPacksManifest.datasetVersion === datasetVersion) {
      return this.memoryPacksManifest;
    }
    const meta = await this.storage.getMeta(`packs_manifest:${datasetVersion}`);
    if (meta?.packsManifest) {
      try {
        const validated = parsePacksManifestJson(meta.packsManifest);
        this.memoryPacksManifest = validated;
        return validated;
      } catch {
        return null;
      }
    }
    return null;
  }

  private async getProtectedPackShardIds(datasetVersion: string): Promise<Set<string>> {
    const packs = await this.storage.listPacks(datasetVersion);
    const protectedIds = new Set<string>();
    for (const p of packs) {
      if (p.status === 'installed' || p.status === 'partial' || p.status === 'downloading') {
        for (const sid of p.requiredShardIds) {
          protectedIds.add(sid);
        }
      }
    }
    const shards = await this.storage.listShards(datasetVersion);
    for (const sh of shards) {
      if (sh.packId && sh.pinned) {
        protectedIds.add(sh.shardId);
      }
    }
    return protectedIds;
  }

  private async resolveActiveDatasetAndManifest(options?: {
    allowNetwork?: boolean;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<
    | {
        ok: true;
        datasetVersion: string;
        manifest: ShardManifest | null;
        packsManifest: PacksManifest | null;
      }
    | { ok: false; reason: 'unavailable_offline' | 'corrupted' | 'aborted' | 'failed'; detail: string }
  > {
    const pack = await this.storage.getMeta('pack_state');
    const activeVersion = pack?.activeDatasetVersion ?? pack?.datasetVersion ?? null;
    if (activeVersion) {
      let cachedShardManifest: ShardManifest | null = null;
      if (this.memoryManifest && this.memoryManifest.datasetVersion === activeVersion) {
        cachedShardManifest = this.memoryManifest;
      } else {
        const cached = await this.storage.getMeta(`manifest:${activeVersion}`);
        if (cached?.manifest) {
          try {
            cachedShardManifest = parseManifestJson(cached.manifest);
            this.memoryManifest = cachedShardManifest;
          } catch {
            cachedShardManifest = null;
          }
        }
      }

      const cachedPacksManifest = await this.getCachedPacksManifest(activeVersion);

      if (cachedShardManifest) {
        return {
          ok: true,
          datasetVersion: activeVersion,
          manifest: cachedShardManifest,
          packsManifest: cachedPacksManifest,
        };
      }

      if (cachedPacksManifest) {
        // Offline lookups after pack installation work without needing shard-manifest.json;
        // if online & network is allowed, caller can still optionally load shard-manifest on demand.
        return {
          ok: true,
          datasetVersion: activeVersion,
          manifest: null,
          packsManifest: cachedPacksManifest,
        };
      }
    }

    const loaded = await this.loadManifest(options);
    if (!loaded.ok) return loaded;
    const datasetVersion = pack?.activeDatasetVersion ?? loaded.manifest.datasetVersion;
    const cachedPacksManifest = await this.getCachedPacksManifest(datasetVersion);
    return {
      ok: true,
      datasetVersion,
      manifest: loaded.manifest,
      packsManifest: cachedPacksManifest,
    };
  }

  private async ensureShardFromDescriptor(
    shardMeta: ShardManifestItem,
    context: {
      datasetVersion: string;
      compressionFormat: string;
      manifestSchemaVersion?: string;
      manifestSha256?: string;
      totalManifestShards?: number;
      skipGlobalPackMetaUpdate?: boolean;
    },
    options?: EnsureShardOptions
  ): Promise<EnsureShardResult> {
    const shardId = shardMeta.shardId;
    const targetVersion = options?.datasetVersion ?? context.datasetVersion;
    if (targetVersion !== context.datasetVersion) {
      return {
        ok: false,
        status: 'version_mismatch',
        shardId,
        kind: shardMeta.kind,
        datasetVersion: targetVersion,
        fromCache: false,
        recordCount: 0,
        gzipBytes: shardMeta.gzipBytes,
        storageSizeBytes: 0,
        errorCode: 'version_mismatch',
        errorDetail: `Requested datasetVersion "${targetVersion}" does not match manifest "${context.datasetVersion}"`,
      };
    }

    const isPackShard = Boolean(shardMeta.packId);
    const shouldPin = isPackShard || (options?.pinned ?? false);

    const existing = await this.storage.getShard(targetVersion, shardId);
    if (existing && (existing.decodeStatus === 'decoded' || (options?.stageOnly && existing.decodeStatus === 'staged'))) {
      if (existing.checksumSha256 !== shardMeta.uncompressedSha256) {
        return {
          ok: false,
          status: 'version_mismatch',
          shardId,
          kind: shardMeta.kind,
          datasetVersion: targetVersion,
          fromCache: false,
          recordCount: 0,
          gzipBytes: shardMeta.gzipBytes,
          storageSizeBytes: 0,
          errorCode: 'checksum_drift',
          errorDetail: `Installed shard ${shardId} checksum differs from manifest`,
        };
      }
      let payloadHealthy = true;
      if (existing.decodeStatus === 'decoded' && !options?.stageOnly) {
        const health = await this.inspectShardPayloadHealth(targetVersion, existing);
        if (health.status === 'io_error') {
          throw health.error;
        }
        payloadHealthy = health.status === 'valid';
      }
      if (!payloadHealthy) {
        await this.storage.removeShardAndRecords(targetVersion, shardId);
      } else {
        if (shouldPin && !existing.pinned) {
          await this.storage.runImportTransaction(async (tx) => {
            await tx.putShard({
              ...existing,
              pinned: true,
              packId: shardMeta.packId ?? existing.packId,
              lastAccessedAt: this.nowFn(),
            });
          });
        } else {
          await this.touchShardAccessBestEffort(targetVersion, shardId, this.nowFn());
        }
        return {
          ok: true,
          status: 'installed',
          shardId,
          kind: shardMeta.kind,
          datasetVersion: targetVersion,
          fromCache: true,
          recordCount: existing.recordCount,
          gzipBytes: existing.gzipBytes,
          storageSizeBytes: existing.storageSizeBytes,
        };
      }
    }

    const flightKey = this.shardLockKey(targetVersion, shardId);
    const existingFlight = this.inFlightShards.get(flightKey);
    if (existingFlight) {
      return existingFlight;
    }

    if (options?.allowNetwork === false || !this.isOnlineFn()) {
      return {
        ok: false,
        status: 'unavailable_offline',
        shardId,
        kind: shardMeta.kind,
        datasetVersion: targetVersion,
        fromCache: false,
        recordCount: 0,
        gzipBytes: shardMeta.gzipBytes,
        storageSizeBytes: 0,
        errorCode: 'unavailable_offline',
        errorDetail: `Shard ${shardId} is not installed and network is offline`,
      };
    }

    if (!this.fetchFn) {
      return {
        ok: false,
        status: 'failed',
        shardId,
        kind: shardMeta.kind,
        datasetVersion: targetVersion,
        fromCache: false,
        recordCount: 0,
        gzipBytes: shardMeta.gzipBytes,
        storageSizeBytes: 0,
        errorCode: 'fetch_unavailable',
        errorDetail: 'Fetch API is unavailable',
      };
    }

    const downloadPromise = this.withShardLock(targetVersion, shardId, async (): Promise<EnsureShardResult> => {
      try {
        // Storage estimate preflight
        const est = await this.storageEstimateFn();
        const estimatedRequiredBytes = Math.ceil(shardMeta.uncompressedBytes * IMPORT_HEADROOM_MULTIPLIER);
        if (est.supported && est.availableBytes !== null && est.availableBytes < estimatedRequiredBytes) {
          return {
            ok: false,
            status: 'insufficient_storage',
            shardId,
            kind: shardMeta.kind,
            datasetVersion: targetVersion,
            fromCache: false,
            recordCount: 0,
            gzipBytes: shardMeta.gzipBytes,
            storageSizeBytes: 0,
            errorCode: 'insufficient_storage',
            errorDetail: `Available storage ${est.availableBytes} bytes < required ${estimatedRequiredBytes} bytes`,
          };
        }

        const url = resolveShardAssetUrl(this.assetBaseUrl, shardMeta.relativePath);
        const signal = combineSignals(options?.timeoutMs ?? this.defaultTimeoutMs, options?.signal);
        const response = await this.fetchFn!(url, { signal });
        if (!response.ok) {
          return {
            ok: false,
            status: 'failed',
            shardId,
            kind: shardMeta.kind,
            datasetVersion: targetVersion,
            fromCache: false,
            recordCount: 0,
            gzipBytes: shardMeta.gzipBytes,
            storageSizeBytes: 0,
            errorCode: `http_${response.status}`,
            errorDetail: `HTTP ${response.status} downloading ${shardMeta.relativePath}`,
          };
        }

        const contentEncoding = response.headers?.get?.('content-encoding')?.toLowerCase() ?? '';
        const downloadedBytes = new Uint8Array(await response.arrayBuffer());
        const decoded = await verifyDecompressAndParseShard(downloadedBytes, shardMeta, {
          alreadyDecompressedByTransport: contentEncoding.includes('gzip'),
        });

        const now = this.nowFn();
        const storageSizeBytes = decoded.uncompressedBytes;
        const shardRecord: OfflineDictShardRecord = {
          pk: `${targetVersion}:${shardId}`,
          shardId,
          ...(shardMeta.packId ? { packId: shardMeta.packId } : {}),
          kind: shardMeta.kind,
          datasetVersion: targetVersion,
          relativePath: shardMeta.relativePath,
          prefixStart: shardMeta.prefixStart,
          prefixEnd: shardMeta.prefixEnd,
          minKey: shardMeta.minKey,
          maxKey: shardMeta.maxKey,
          compressionFormat: context.compressionFormat,
          decodeStatus: options?.stageOnly ? 'staged' : 'decoded',
          recordCount: decoded.records.length,
          checksumSha256: shardMeta.uncompressedSha256,
          gzipSha256: shardMeta.gzipSha256,
          uncompressedBytes: shardMeta.uncompressedBytes,
          gzipBytes: shardMeta.gzipBytes,
          storageSizeBytes,
          installedAt: now,
          lastAccessedAt: now,
          pinned: shouldPin,
        };

        const protectedPackShards = !isPackShard
          ? await this.getProtectedPackShardIds(targetVersion)
          : null;

        await this.storage.runImportTransaction(async (tx) => {
          if (decoded.kind === 'entries') {
            await tx.deleteEntriesByShard(targetVersion, shardId);
            const allRows: OfflineDictEntryRecord[] = decoded.records.map((rec) => ({
              ...rec,
              pk: `${targetVersion}:${rec.id}`,
              datasetVersion: targetVersion,
              shardId,
            }));
            let rowsToWrite = allRows;
            if (protectedPackShards && protectedPackShards.size > 0) {
              const owners = await tx.getEntryShardOwners(allRows.map((r) => r.pk));
              rowsToWrite = allRows.filter((r) => {
                const currentOwner = owners.get(r.pk);
                return !currentOwner || !protectedPackShards.has(currentOwner);
              });
            }
            if (rowsToWrite.length > 0) {
              await tx.putEntries(rowsToWrite);
            }
          } else {
            await tx.deleteInflectionsByShard(targetVersion, shardId);
            const allRows: OfflineDictInflectionRecord[] = decoded.records.map((rec) => ({
              ...rec,
              pk: `${targetVersion}:${rec.id}`,
              datasetVersion: targetVersion,
              shardId,
            }));
            let rowsToWrite = allRows;
            if (protectedPackShards && protectedPackShards.size > 0) {
              const owners = await tx.getInflectionShardOwners(allRows.map((r) => r.pk));
              rowsToWrite = allRows.filter((r) => {
                const currentOwner = owners.get(r.pk);
                return !currentOwner || !protectedPackShards.has(currentOwner);
              });
            }
            if (rowsToWrite.length > 0) {
              await tx.putInflections(rowsToWrite);
            }
          }
          await tx.putShard(shardRecord);
        });

        if (!options?.stageOnly && !context.skipGlobalPackMetaUpdate) {
          const pack = await this.getOrInitPackState();
          const allShards = await this.storage.listShards(targetVersion);
          const totalManifestShards = context.totalManifestShards ?? 0;
          await this.storage.putMeta({
            ...pack,
            datasetVersion: targetVersion,
            activeDatasetVersion: pack.activeDatasetVersion ?? targetVersion,
            manifestSchemaVersion: context.manifestSchemaVersion ?? pack.manifestSchemaVersion,
            dbSchemaVersion: this.storage.dbSchemaVersion,
            installStatus:
              totalManifestShards > 0 && allShards.length >= totalManifestShards
                ? 'installed_full'
                : 'partial_lazy',
            lastUpdatedAt: now,
            manifestSha256: context.manifestSha256 || pack.manifestSha256,
          });
        }

        return {
          ok: true,
          status: 'installed',
          shardId,
          kind: shardMeta.kind,
          datasetVersion: targetVersion,
          fromCache: false,
          recordCount: decoded.records.length,
          gzipBytes: shardMeta.gzipBytes,
          storageSizeBytes,
        };
      } catch (err) {
        if (err instanceof ShardValidationError) {
          return {
            ok: false,
            status: err.code === 'version_mismatch' ? 'version_mismatch' : err.code === 'corrupted' ? 'corrupted' : 'failed',
            shardId,
            kind: shardMeta.kind,
            datasetVersion: targetVersion,
            fromCache: false,
            recordCount: 0,
            gzipBytes: shardMeta.gzipBytes,
            storageSizeBytes: 0,
            errorCode: err.code,
            errorDetail: err.message,
          };
        }
        if (isQuotaExceededError(err)) {
          return {
            ok: false,
            status: 'quota_exceeded',
            shardId,
            kind: shardMeta.kind,
            datasetVersion: targetVersion,
            fromCache: false,
            recordCount: 0,
            gzipBytes: shardMeta.gzipBytes,
            storageSizeBytes: 0,
            errorCode: 'quota_exceeded',
            errorDetail: err instanceof Error ? err.message : 'IndexedDB quota exceeded',
          };
        }
        if (isAbortError(err)) {
          return {
            ok: false,
            status: 'failed',
            shardId,
            kind: shardMeta.kind,
            datasetVersion: targetVersion,
            fromCache: false,
            recordCount: 0,
            gzipBytes: shardMeta.gzipBytes,
            storageSizeBytes: 0,
            errorCode: 'aborted',
            errorDetail: err instanceof Error ? err.message : 'Shard download aborted',
          };
        }
        if (!this.isOnlineFn()) {
          return {
            ok: false,
            status: 'unavailable_offline',
            shardId,
            kind: shardMeta.kind,
            datasetVersion: targetVersion,
            fromCache: false,
            recordCount: 0,
            gzipBytes: shardMeta.gzipBytes,
            storageSizeBytes: 0,
            errorCode: 'unavailable_offline',
            errorDetail: err instanceof Error ? err.message : 'Network offline during download',
          };
        }
        return {
          ok: false,
          status: 'failed',
          shardId,
          kind: shardMeta.kind,
          datasetVersion: targetVersion,
          fromCache: false,
          recordCount: 0,
          gzipBytes: shardMeta.gzipBytes,
          storageSizeBytes: 0,
          errorCode: 'failed',
          errorDetail: err instanceof Error ? err.message : String(err),
        };
      } finally {
        this.inFlightShards.delete(flightKey);
      }
    });

    this.inFlightShards.set(flightKey, downloadPromise);
    return downloadPromise;
  }

  /**
   * Ensures a single manifest or pack shard is installed in `LookEngOfflineDictDB`, deduplicating
   * concurrent requests, verifying checksums & decompression, enforcing quota preflight,
   * and importing transactionally without partial state.
   */
  async ensureShardInstalled(
    shardId: string,
    options?: EnsureShardOptions
  ): Promise<EnsureShardResult> {
    if (shardId.includes(':')) {
      const packsLoaded = await this.loadPacksManifest({
        allowNetwork: options?.allowNetwork,
        signal: options?.signal,
        timeoutMs: options?.timeoutMs,
      });
      if (packsLoaded.ok) {
        const packShard = this.findPackShardById(packsLoaded.manifest, shardId);
        if (packShard) {
          return this.ensureShardFromDescriptor(
            packShard,
            {
              datasetVersion: packsLoaded.manifest.datasetVersion,
              compressionFormat: 'gzip-level-9',
              manifestSchemaVersion: packsLoaded.manifest.schemaVersion,
            },
            { ...options, pinned: true }
          );
        }
      }
    }

    const loaded = await this.loadManifest({
      allowNetwork: options?.allowNetwork,
      signal: options?.signal,
      timeoutMs: options?.timeoutMs,
    });
    if (!loaded.ok) {
      return {
        ok: false,
        status: loaded.reason === 'unavailable_offline' ? 'unavailable_offline' : loaded.reason === 'corrupted' ? 'corrupted' : 'failed',
        shardId,
        kind: shardId.startsWith('i-') || shardId.includes(':i-') ? 'inflections' : 'entries',
        datasetVersion: options?.datasetVersion ?? '',
        fromCache: false,
        recordCount: 0,
        gzipBytes: 0,
        storageSizeBytes: 0,
        errorCode: loaded.reason,
        errorDetail: loaded.detail,
      };
    }

    const manifest = loaded.manifest;
    const shardMeta = this.findManifestShardById(manifest, shardId);
    if (!shardMeta) {
      return {
        ok: false,
        status: 'failed',
        shardId,
        kind: shardId.startsWith('i-') || shardId.includes(':i-') ? 'inflections' : 'entries',
        datasetVersion: options?.datasetVersion ?? manifest.datasetVersion,
        fromCache: false,
        recordCount: 0,
        gzipBytes: 0,
        storageSizeBytes: 0,
        errorCode: 'unknown_shard',
        errorDetail: `Shard "${shardId}" does not exist in manifest ${manifest.datasetVersion}`,
      };
    }

    return this.ensureShardFromDescriptor(
      shardMeta,
      {
        datasetVersion: manifest.datasetVersion,
        compressionFormat: manifest.shardingStrategy.compression,
        manifestSchemaVersion: manifest.schemaVersion,
        manifestSha256: loaded.manifestSha256,
        totalManifestShards: manifest.entryShards.length + manifest.inflectionShards.length,
      },
      options
    );
  }

  private async areAllBasePacksInstalled(
    datasetVersion: string,
    packsManifest: PacksManifest | null
  ): Promise<boolean> {
    if (!packsManifest) return false;
    const basePacks = packsManifest.packs.filter((p) => p.packKind === 'base_segment');
    if (basePacks.length === 0) return false;
    const shards = await this.storage.listShards(datasetVersion);
    const decodedIds = new Set(
      shards.filter((s) => s.decodeStatus === 'decoded').map((s) => s.shardId)
    );
    const allMetaPresent = basePacks.every((p) =>
      p.requiredShardIds.every((id) => decodedIds.has(id))
    );
    if (!allMetaPresent) return false;
    const expectsEntries = basePacks.some((p) => p.entryCount > 0);
    if (expectsEntries) {
      const actualEntries = await this.storage.countEntries(datasetVersion);
      if (actualEntries === 0) return false;
    }
    return true;
  }

  /**
   * Looks up exact normalized headwords locally, lazily installing the required entry shard
   * when online, and preserving case-distinct headwords (`Bush` vs `bush`), proper nouns,
   * multiple senses, and provenance.
   */
  async lookupHeadword(
    query: string,
    options?: LookupEngineOptions
  ): Promise<HeadwordLookupResult> {
    const trimmedRaw = typeof query === 'string' ? query.trim() : '';
    const normalizedQuery = normalizeDictionaryQuery(query);
    if (!normalizedQuery) {
      return {
        ok: false,
        matchKind: 'none',
        reason: 'invalid_query',
        query: typeof query === 'string' ? query : '',
        normalizedQuery: '',
        datasetVersion: null,
        shardId: null,
        shardStatus: null,
        requiredBytes: null,
      };
    }

    try {
      const resolved = await this.resolveActiveDatasetAndManifest({
        allowNetwork: options?.allowNetwork,
        signal: options?.signal,
        timeoutMs: options?.timeoutMs,
      });
      if (!resolved.ok) {
        return {
          ok: false,
          matchKind: 'none',
          reason:
            resolved.reason === 'unavailable_offline'
              ? 'unavailable_offline'
              : resolved.reason === 'corrupted'
              ? 'corrupted'
              : resolved.reason === 'aborted'
              ? 'aborted'
              : 'manifest_unavailable',
          query: trimmedRaw,
          normalizedQuery,
          datasetVersion: null,
          shardId: null,
          shardStatus: null,
          requiredBytes: null,
          errorDetail: resolved.detail,
        };
      }

      const { datasetVersion, packsManifest } = resolved;
      let manifest = resolved.manifest;
      let shardInstalledJustNow = false;
      let resolvedShardId: string | null = null;
      let entries: OfflineDictEntryRecord[] = [];
      let corruptedShard: OfflineDictShardRecord | null = null;

      if (manifest) {
        const targetShard = resolveManifestShard(manifest.entryShards, normalizedQuery);
        if (targetShard) {
          resolvedShardId = targetShard.shardId;
          const installedShard = await this.storage.getShard(datasetVersion, targetShard.shardId);
          if (installedShard?.decodeStatus === 'decoded') {
            entries = await this.withShardLock(datasetVersion, targetShard.shardId, async () => {
              await this.touchShardAccessBestEffort(datasetVersion, targetShard.shardId, this.nowFn());
              return this.storage.queryEntriesByNormalizedHeadword(datasetVersion, normalizedQuery);
            });
            if (entries.length === 0) {
              const health = await this.inspectShardPayloadHealth(datasetVersion, installedShard);
              if (health.status === 'io_error') {
                throw health.error;
              }
              if (health.status === 'corrupt') {
                corruptedShard = installedShard;
                const packCount = installedShard.packId
                  ? 1
                  : (await this.storage.listPacks(datasetVersion)).length;
                if (installedShard.packId || packCount === 0) {
                  try {
                    await this.storage.removeShardAndRecords(datasetVersion, targetShard.shardId);
                  } catch (rmErr) {
                    console.warn('[LookEngOfflineDict] Failed cleaning corrupt entry shard:', rmErr);
                  }
                }
              }
            }
          }
        }
      }

      if (entries.length === 0) {
        entries = await this.storage.queryEntriesByNormalizedHeadword(
          datasetVersion,
          normalizedQuery
        );
      }

      if (entries.length === 0) {
        const routeKey = computeShardRoutingKey(normalizedQuery);
        const installedEntryShards = await this.storage.listShards(datasetVersion, 'entries');
        for (const sh of installedEntryShards) {
          if (sh.decodeStatus !== 'decoded' || !sh.packId) continue;
          const inRange =
            sh.prefixStart <= routeKey &&
            (routeKey <= sh.maxKey || routeKey <= sh.prefixEnd || routeKey.startsWith(sh.prefixEnd));
          if (!inRange) continue;
          const health = await this.inspectShardPayloadHealth(datasetVersion, sh);
          if (health.status === 'io_error') {
            throw health.error;
          }
          if (health.status === 'corrupt') {
            if (!corruptedShard) corruptedShard = sh;
            try {
              await this.storage.removeShardAndRecords(datasetVersion, sh.shardId);
            } catch (rmErr) {
              console.warn('[LookEngOfflineDict] Failed cleaning corrupt pack entry shard:', rmErr);
            }
          }
        }
      }

      if (entries.length > 0) {
        const now = this.nowFn();
        const uniqueShardIds = Array.from(new Set(entries.map((e) => e.shardId)));
        for (const sid of uniqueShardIds) {
          if (sid !== resolvedShardId) {
            await this.touchShardAccessBestEffort(datasetVersion, sid, now);
          }
        }
        resolvedShardId = resolvedShardId ?? uniqueShardIds[0] ?? null;
      } else {
        if (
          corruptedShard &&
          (options?.allowNetwork === false || !this.isOnlineFn() || options?.lazyInstall === false)
        ) {
          const packInfo = resolvePackInfoFromShardId(
            corruptedShard.shardId,
            packsManifest,
            corruptedShard.packId
          );
          return {
            ok: false,
            matchKind: 'none',
            reason: 'corrupted',
            query: trimmedRaw,
            normalizedQuery,
            datasetVersion,
            shardId: corruptedShard.shardId,
            shardStatus: 'corrupted',
            requiredBytes: corruptedShard.gzipBytes,
            affectedPackId: packInfo.packId,
            affectedPackName: packInfo.packName,
            errorDetail: 'Installed offline shard payload is missing or corrupted',
          };
        }

        if (!manifest && options?.allowNetwork !== false && this.isOnlineFn()) {
          const loaded = await this.loadManifest({
            allowNetwork: options?.allowNetwork,
            signal: options?.signal,
            timeoutMs: options?.timeoutMs,
          });
          if (loaded.ok) {
            manifest = loaded.manifest;
          }
        }

        if (!manifest) {
          const allInstalled = await this.areAllBasePacksInstalled(datasetVersion, packsManifest);
          if (allInstalled) {
            return {
              ok: false,
              matchKind: 'none',
              reason: 'not_found',
              query: trimmedRaw,
              normalizedQuery,
              datasetVersion,
              shardId: null,
              shardStatus: 'installed',
              requiredBytes: null,
            };
          }
          const offline = !this.isOnlineFn() || options?.allowNetwork === false;
          return {
            ok: false,
            matchKind: 'none',
            reason: offline ? 'unavailable_offline' : 'manifest_unavailable',
            query: trimmedRaw,
            normalizedQuery,
            datasetVersion,
            shardId: null,
            shardStatus: offline ? 'unavailable_offline' : 'not_installed',
            requiredBytes: null,
          };
        }

        const targetShard = resolveManifestShard(manifest.entryShards, normalizedQuery);
        if (!targetShard) {
          return {
            ok: false,
            matchKind: 'none',
            reason: 'not_found',
            query: trimmedRaw,
            normalizedQuery,
            datasetVersion,
            shardId: null,
            shardStatus: 'installed',
            requiredBytes: null,
          };
        }
        resolvedShardId = targetShard.shardId;

        const installedShard = await this.storage.getShard(datasetVersion, targetShard.shardId);
        if (!installedShard || installedShard.decodeStatus !== 'decoded') {
          const lazyInstall = options?.lazyInstall ?? true;
          if (!lazyInstall || options?.allowNetwork === false || !this.isOnlineFn()) {
            const allInstalled = await this.areAllBasePacksInstalled(datasetVersion, packsManifest);
            if (allInstalled) {
              return {
                ok: false,
                matchKind: 'none',
                reason: 'not_found',
                query: trimmedRaw,
                normalizedQuery,
                datasetVersion,
                shardId: targetShard.shardId,
                shardStatus: 'installed',
                requiredBytes: null,
              };
            }
            const offline = !this.isOnlineFn() || options?.allowNetwork === false;
            return {
              ok: false,
              matchKind: 'none',
              reason: offline ? 'unavailable_offline' : 'shard_not_installed',
              query: trimmedRaw,
              normalizedQuery,
              datasetVersion,
              shardId: targetShard.shardId,
              shardStatus: offline ? 'unavailable_offline' : 'not_installed',
              requiredBytes: targetShard.gzipBytes,
            };
          }

          const installRes = await this.ensureShardInstalled(targetShard.shardId, {
            datasetVersion,
            allowNetwork: options?.allowNetwork,
            signal: options?.signal,
            timeoutMs: options?.timeoutMs,
          });

          if (!installRes.ok) {
            const reasonMap: Record<
              string,
              | 'unavailable_offline'
              | 'corrupted'
              | 'insufficient_storage'
              | 'quota_exceeded'
              | 'version_mismatch'
              | 'aborted'
              | 'failed'
            > = {
              unavailable_offline: 'unavailable_offline',
              corrupted: 'corrupted',
              insufficient_storage: 'insufficient_storage',
              quota_exceeded: 'quota_exceeded',
              version_mismatch: 'version_mismatch',
            };
            const failureReason =
              installRes.errorCode === 'aborted'
                ? 'aborted'
                : reasonMap[installRes.status] ?? 'failed';
            const packInfo =
              failureReason === 'corrupted' || failureReason === 'version_mismatch'
                ? resolvePackInfoFromShardId(targetShard.shardId, packsManifest)
                : { packId: null, packName: null };
            return {
              ok: false,
              matchKind: 'none',
              reason: failureReason,
              query: trimmedRaw,
              normalizedQuery,
              datasetVersion,
              shardId: targetShard.shardId,
              shardStatus:
                installRes.status === 'unavailable_offline' ||
                installRes.status === 'corrupted' ||
                installRes.status === 'failed'
                  ? installRes.status
                  : 'failed',
              requiredBytes: targetShard.gzipBytes,
              affectedPackId: packInfo.packId,
              affectedPackName: packInfo.packName,
              errorDetail: installRes.errorDetail,
            };
          }
          shardInstalledJustNow = !installRes.fromCache;

          entries = await this.withShardLock(datasetVersion, targetShard.shardId, async () => {
            await this.touchShardAccessBestEffort(datasetVersion, targetShard.shardId, this.nowFn());
            return this.storage.queryEntriesByNormalizedHeadword(datasetVersion, normalizedQuery);
          });
        }
      }

      if (entries.length === 0) {
        return {
          ok: false,
          matchKind: 'none',
          reason: 'not_found',
          query: trimmedRaw,
          normalizedQuery,
          datasetVersion,
          shardId: resolvedShardId,
          shardStatus: 'installed',
          requiredBytes: null,
        };
      }

      // Preserve exact query case preference first if caller typed uppercase (e.g. "Bush" vs "bush"),
      // and ensure lowercase queries surface common lexical entries ahead of proper nouns.
      const hasExplicitUppercase = trimmedRaw !== normalizedQuery;
      const sortedEntries: OfflineCanonicalEntry[] = [...entries]
        .map(({ pk: _pk, datasetVersion: _dv, shardId: _sid, ...canonical }) => canonical)
        .sort((a, b) => {
          if (hasExplicitUppercase) {
            const aExact = a.headword === trimmedRaw || a.displayForms.includes(trimmedRaw) ? 0 : 1;
            const bExact = b.headword === trimmedRaw || b.displayForms.includes(trimmedRaw) ? 0 : 1;
            if (aExact !== bExact) return aExact - bExact;
            const aProper = a.partOfSpeech === 'proper_noun' ? 0 : 1;
            const bProper = b.partOfSpeech === 'proper_noun' ? 0 : 1;
            if (aProper !== bProper) return aProper - bProper;
          } else {
            const aLowerExact = a.headword === normalizedQuery ? 0 : 1;
            const bLowerExact = b.headword === normalizedQuery ? 0 : 1;
            if (aLowerExact !== bLowerExact) return aLowerExact - bLowerExact;
            const aCommon = a.partOfSpeech === 'proper_noun' ? 1 : 0;
            const bCommon = b.partOfSpeech === 'proper_noun' ? 1 : 0;
            if (aCommon !== bCommon) return aCommon - bCommon;
          }
          if (a.headword !== b.headword) return a.headword < b.headword ? -1 : 1;
          return (a.partOfSpeech ?? '') < (b.partOfSpeech ?? '') ? -1 : 1;
        });

      const distinctDisplayForms = new Set(sortedEntries.map((e) => e.headword));
      const hasProperNoun = sortedEntries.some((e) => e.partOfSpeech === 'proper_noun');

      return {
        ok: true,
        matchKind: 'exact_headword',
        query: trimmedRaw,
        normalizedQuery,
        datasetVersion,
        shardId: resolvedShardId ?? entries[0].shardId,
        shardInstalledJustNow,
        entries: sortedEntries,
        hasCaseCollisions: distinctDisplayForms.size > 1,
        hasProperNoun,
      };
    } catch (err) {
      const reason = classifyStorageExceptionReason(err);
      if (reason === 'failed') {
        console.error('[LookEngOfflineDict] Headword lookup failure:', err);
      }
      return {
        ok: false,
        matchKind: 'none',
        reason,
        query: trimmedRaw,
        normalizedQuery,
        datasetVersion: null,
        shardId: null,
        shardStatus: 'failed',
        requiredBytes: null,
        errorDetail: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * Looks up inflected/variant forms locally and resolves lemma entries while strictly preserving
   * `canonical` vs `broad_lookup` quality tiers.
   */
  async lookupInflection(
    query: string,
    options?: LookupEngineOptions
  ): Promise<InflectionLookupResult> {
    const trimmedRaw = typeof query === 'string' ? query.trim() : '';
    const normalizedQuery = normalizeDictionaryQuery(query);
    if (!normalizedQuery) {
      return {
        ok: false,
        matchKind: 'none',
        reason: 'invalid_query',
        query: typeof query === 'string' ? query : '',
        normalizedQuery: '',
        datasetVersion: null,
        inflectionShardId: null,
        shardStatus: null,
        requiredBytes: null,
      };
    }

    try {
      const resolved = await this.resolveActiveDatasetAndManifest({
        allowNetwork: options?.allowNetwork,
        signal: options?.signal,
        timeoutMs: options?.timeoutMs,
      });
      if (!resolved.ok) {
        return {
          ok: false,
          matchKind: 'none',
          reason:
            resolved.reason === 'unavailable_offline'
              ? 'unavailable_offline'
              : resolved.reason === 'corrupted'
              ? 'corrupted'
              : resolved.reason === 'aborted'
              ? 'aborted'
              : 'manifest_unavailable',
          query: trimmedRaw,
          normalizedQuery,
          datasetVersion: null,
          inflectionShardId: null,
          shardStatus: null,
          requiredBytes: null,
          errorDetail: resolved.detail,
        };
      }

      const { datasetVersion, packsManifest } = resolved;
      let manifest = resolved.manifest;
      let inflectionShardInstalledJustNow = false;
      let resolvedInflectionShardId: string | null = null;
      let records: OfflineDictInflectionRecord[] = [];
      let corruptedShard: OfflineDictShardRecord | null = null;

      if (manifest) {
        const targetShard = resolveManifestShard(manifest.inflectionShards, normalizedQuery);
        if (targetShard) {
          resolvedInflectionShardId = targetShard.shardId;
          const installedShard = await this.storage.getShard(datasetVersion, targetShard.shardId);
          if (installedShard?.decodeStatus === 'decoded') {
            records = await this.withShardLock(datasetVersion, targetShard.shardId, async () => {
              await this.touchShardAccessBestEffort(datasetVersion, targetShard.shardId, this.nowFn());
              return this.storage.queryInflectionsByNormalizedVariant(
                datasetVersion,
                normalizedQuery
              );
            });
            if (records.length === 0) {
              const health = await this.inspectShardPayloadHealth(datasetVersion, installedShard);
              if (health.status === 'io_error') {
                throw health.error;
              }
              if (health.status === 'corrupt') {
                corruptedShard = installedShard;
                const packCount = installedShard.packId
                  ? 1
                  : (await this.storage.listPacks(datasetVersion)).length;
                if (installedShard.packId || packCount === 0) {
                  try {
                    await this.storage.removeShardAndRecords(datasetVersion, targetShard.shardId);
                  } catch (rmErr) {
                    console.warn('[LookEngOfflineDict] Failed cleaning corrupt inflection shard:', rmErr);
                  }
                }
              }
            }
          }
        }
      }

      if (records.length === 0) {
        records = await this.storage.queryInflectionsByNormalizedVariant(
          datasetVersion,
          normalizedQuery
        );
      }

      if (records.length === 0) {
        const routeKey = computeShardRoutingKey(normalizedQuery);
        const installedInflShards = await this.storage.listShards(datasetVersion, 'inflections');
        for (const sh of installedInflShards) {
          if (sh.decodeStatus !== 'decoded' || !sh.packId) continue;
          const inRange =
            sh.prefixStart <= routeKey &&
            (routeKey <= sh.maxKey || routeKey <= sh.prefixEnd || routeKey.startsWith(sh.prefixEnd));
          if (!inRange) continue;
          const health = await this.inspectShardPayloadHealth(datasetVersion, sh);
          if (health.status === 'io_error') {
            throw health.error;
          }
          if (health.status === 'corrupt') {
            if (!corruptedShard) corruptedShard = sh;
            try {
              await this.storage.removeShardAndRecords(datasetVersion, sh.shardId);
            } catch (rmErr) {
              console.warn('[LookEngOfflineDict] Failed cleaning corrupt pack inflection shard:', rmErr);
            }
          }
        }
      }

      if (records.length > 0) {
        const now = this.nowFn();
        const uniqueShardIds = Array.from(new Set(records.map((r) => r.shardId)));
        for (const sid of uniqueShardIds) {
          if (sid !== resolvedInflectionShardId) {
            await this.touchShardAccessBestEffort(datasetVersion, sid, now);
          }
        }
        resolvedInflectionShardId = resolvedInflectionShardId ?? uniqueShardIds[0] ?? null;
      } else {
        if (
          corruptedShard &&
          (options?.allowNetwork === false || !this.isOnlineFn() || options?.lazyInstall === false)
        ) {
          const packInfo = resolvePackInfoFromShardId(
            corruptedShard.shardId,
            packsManifest,
            corruptedShard.packId
          );
          return {
            ok: false,
            matchKind: 'none',
            reason: 'corrupted',
            query: trimmedRaw,
            normalizedQuery,
            datasetVersion,
            inflectionShardId: corruptedShard.shardId,
            shardStatus: 'corrupted',
            requiredBytes: corruptedShard.gzipBytes,
            affectedPackId: packInfo.packId,
            affectedPackName: packInfo.packName,
            errorDetail: 'Installed offline inflection shard payload is missing or corrupted',
          };
        }

        if (!manifest && options?.allowNetwork !== false && this.isOnlineFn()) {
          const loaded = await this.loadManifest({
            allowNetwork: options?.allowNetwork,
            signal: options?.signal,
            timeoutMs: options?.timeoutMs,
          });
          if (loaded.ok) {
            manifest = loaded.manifest;
          }
        }

        if (!manifest) {
          const allInstalled = await this.areAllBasePacksInstalled(datasetVersion, packsManifest);
          if (allInstalled) {
            return {
              ok: false,
              matchKind: 'none',
              reason: 'not_found',
              query: trimmedRaw,
              normalizedQuery,
              datasetVersion,
              inflectionShardId: null,
              shardStatus: 'installed',
              requiredBytes: null,
            };
          }
          const offline = !this.isOnlineFn() || options?.allowNetwork === false;
          return {
            ok: false,
            matchKind: 'none',
            reason: offline ? 'unavailable_offline' : 'manifest_unavailable',
            query: trimmedRaw,
            normalizedQuery,
            datasetVersion,
            inflectionShardId: null,
            shardStatus: offline ? 'unavailable_offline' : 'not_installed',
            requiredBytes: null,
          };
        }

        const targetShard = resolveManifestShard(manifest.inflectionShards, normalizedQuery);
        if (!targetShard) {
          return {
            ok: false,
            matchKind: 'none',
            reason: 'not_found',
            query: trimmedRaw,
            normalizedQuery,
            datasetVersion,
            inflectionShardId: null,
            shardStatus: 'installed',
            requiredBytes: null,
          };
        }
        resolvedInflectionShardId = targetShard.shardId;

        const installedShard = await this.storage.getShard(datasetVersion, targetShard.shardId);
        if (!installedShard || installedShard.decodeStatus !== 'decoded') {
          const lazyInstall = options?.lazyInstall ?? true;
          if (!lazyInstall || options?.allowNetwork === false || !this.isOnlineFn()) {
            const allInstalled = await this.areAllBasePacksInstalled(datasetVersion, packsManifest);
            if (allInstalled) {
              return {
                ok: false,
                matchKind: 'none',
                reason: 'not_found',
                query: trimmedRaw,
                normalizedQuery,
                datasetVersion,
                inflectionShardId: targetShard.shardId,
                shardStatus: 'installed',
                requiredBytes: null,
              };
            }
            const offline = !this.isOnlineFn() || options?.allowNetwork === false;
            return {
              ok: false,
              matchKind: 'none',
              reason: offline ? 'unavailable_offline' : 'shard_not_installed',
              query: trimmedRaw,
              normalizedQuery,
              datasetVersion,
              inflectionShardId: targetShard.shardId,
              shardStatus: offline ? 'unavailable_offline' : 'not_installed',
              requiredBytes: targetShard.gzipBytes,
            };
          }

          const installRes = await this.ensureShardInstalled(targetShard.shardId, {
            datasetVersion,
            allowNetwork: options?.allowNetwork,
            signal: options?.signal,
            timeoutMs: options?.timeoutMs,
          });

          if (!installRes.ok) {
            const failureReason =
              installRes.errorCode === 'aborted'
                ? 'aborted'
                : installRes.status === 'unavailable_offline'
                ? 'unavailable_offline'
                : installRes.status === 'corrupted'
                ? 'corrupted'
                : installRes.status === 'insufficient_storage'
                ? 'insufficient_storage'
                : installRes.status === 'quota_exceeded'
                ? 'quota_exceeded'
                : installRes.status === 'version_mismatch'
                ? 'version_mismatch'
                : 'failed';
            const packInfo =
              failureReason === 'corrupted' || failureReason === 'version_mismatch'
                ? resolvePackInfoFromShardId(targetShard.shardId, packsManifest)
                : { packId: null, packName: null };
            return {
              ok: false,
              matchKind: 'none',
              reason: failureReason,
              query: trimmedRaw,
              normalizedQuery,
              datasetVersion,
              inflectionShardId: targetShard.shardId,
              shardStatus:
                installRes.status === 'unavailable_offline' ||
                installRes.status === 'corrupted' ||
                installRes.status === 'failed'
                  ? installRes.status
                  : 'failed',
              requiredBytes: targetShard.gzipBytes,
              affectedPackId: packInfo.packId,
              affectedPackName: packInfo.packName,
              errorDetail: installRes.errorDetail,
            };
          }
          inflectionShardInstalledJustNow = !installRes.fromCache;

          records = await this.withShardLock(datasetVersion, targetShard.shardId, async () => {
            await this.touchShardAccessBestEffort(datasetVersion, targetShard.shardId, this.nowFn());
            return this.storage.queryInflectionsByNormalizedVariant(datasetVersion, normalizedQuery);
          });
        }
      }

      if (records.length === 0) {
        return {
          ok: false,
          matchKind: 'none',
          reason: 'not_found',
          query: trimmedRaw,
          normalizedQuery,
          datasetVersion,
          inflectionShardId: resolvedInflectionShardId,
          shardStatus: 'installed',
          requiredBytes: null,
        };
      }

      const toMatchItem = (r: OfflineDictInflectionRecord): InflectionMatchItem => ({
        inflectionId: r.id,
        normalizedVariant: r.normalizedVariant,
        displayVariant: r.displayVariant,
        normalizedLemma: r.normalizedLemma,
        displayLemma: r.displayLemma,
        canonicalEntryId: r.canonicalEntryId,
        partOfSpeech: r.partOfSpeech,
        qualityTier: r.qualityTier,
        variantType: r.variantType,
        sourceRepo: r.sourceRepo,
        sourceRecordIds: r.sourceRecordIds,
        provenanceRule: r.provenanceRule,
        qualityFlags: r.qualityFlags,
      });

      const canonicalMatches = records
        .filter((r) => r.qualityTier === 'canonical')
        .map(toMatchItem);
      const broadLookupMatches = records
        .filter((r) => r.qualityTier === 'broad_lookup')
        .map(toMatchItem);

      const resolvedEntries: OfflineCanonicalEntry[] = [];
      const unresolvedLemmaShards: Array<{
        canonicalEntryId: string;
        normalizedLemma: string;
        shardId: string;
        status: EnsureShardResult['status'];
      }> = [];

      if (options?.resolveEntriesForInflections !== false) {
        const seenEntryIds = new Set<string>();
        const orderedTargets = [...canonicalMatches, ...broadLookupMatches];

        for (const item of orderedTargets) {
          if (seenEntryIds.has(item.canonicalEntryId)) continue;
          seenEntryIds.add(item.canonicalEntryId);

          let entryRec = await this.storage.queryEntryByCanonicalId(
            datasetVersion,
            item.canonicalEntryId
          );

          if (entryRec) {
            await this.touchShardAccessBestEffort(datasetVersion, entryRec.shardId, this.nowFn());
          } else {
            if (!manifest && options?.allowNetwork !== false && this.isOnlineFn()) {
              const loaded = await this.loadManifest({
                allowNetwork: options?.allowNetwork,
                signal: options?.signal,
                timeoutMs: options?.timeoutMs,
              });
              if (loaded.ok) {
                manifest = loaded.manifest;
              }
            }
            if (!manifest) {
              unresolvedLemmaShards.push({
                canonicalEntryId: item.canonicalEntryId,
                normalizedLemma: item.normalizedLemma,
                shardId: item.canonicalEntryId,
                status:
                  !this.isOnlineFn() || options?.allowNetwork === false
                    ? 'unavailable_offline'
                    : 'not_installed',
              });
              continue;
            }

            const lemmaShard = resolveManifestShard(manifest.entryShards, item.normalizedLemma);
            if (!lemmaShard) continue;

            const installedLemmaShard = await this.storage.getShard(
              datasetVersion,
              lemmaShard.shardId
            );
            if (!installedLemmaShard || installedLemmaShard.decodeStatus !== 'decoded') {
              if ((options?.lazyInstall ?? true) && options?.allowNetwork !== false && this.isOnlineFn()) {
                const res = await this.ensureShardInstalled(lemmaShard.shardId, {
                  datasetVersion,
                  allowNetwork: options?.allowNetwork,
                  signal: options?.signal,
                  timeoutMs: options?.timeoutMs,
                });
                if (!res.ok) {
                  unresolvedLemmaShards.push({
                    canonicalEntryId: item.canonicalEntryId,
                    normalizedLemma: item.normalizedLemma,
                    shardId: lemmaShard.shardId,
                    status: res.status,
                  });
                  continue;
                }
              } else {
                unresolvedLemmaShards.push({
                  canonicalEntryId: item.canonicalEntryId,
                  normalizedLemma: item.normalizedLemma,
                  shardId: lemmaShard.shardId,
                  status: !this.isOnlineFn() || options?.allowNetwork === false
                    ? 'unavailable_offline'
                    : 'not_installed',
                });
                continue;
              }
            }
            entryRec = await this.withShardLock(datasetVersion, lemmaShard.shardId, async () => {
              await this.touchShardAccessBestEffort(datasetVersion, lemmaShard.shardId, this.nowFn());
              return this.storage.queryEntryByCanonicalId(datasetVersion, item.canonicalEntryId);
            });
          }

          if (entryRec) {
            const { pk: _pk, datasetVersion: _dv, shardId: _sid, ...canonical } = entryRec;
            resolvedEntries.push(canonical);
          }
        }
      }

      return {
        ok: true,
        matchKind: 'inflection_to_lemma',
        query: trimmedRaw,
        normalizedQuery,
        datasetVersion,
        inflectionShardId: resolvedInflectionShardId ?? records[0].shardId,
        inflectionShardInstalledJustNow,
        canonicalMatches,
        broadLookupMatches,
        resolvedEntries,
        unresolvedLemmaShards,
      };
    } catch (err) {
      const reason = classifyStorageExceptionReason(err);
      if (reason === 'failed') {
        console.error('[LookEngOfflineDict] Inflection lookup failure:', err);
      }
      return {
        ok: false,
        matchKind: 'none',
        reason,
        query: trimmedRaw,
        normalizedQuery,
        datasetVersion: null,
        inflectionShardId: null,
        shardStatus: 'failed',
        requiredBytes: null,
        errorDetail: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async getInstalledShardStatus(): Promise<InstalledShardStatusSummary> {
    await this.recoverOrphanedStagingIfNeeded();
    const pack = await this.getOrInitPackState();
    const activeVersion = pack.activeDatasetVersion ?? pack.datasetVersion ?? null;
    const shards = activeVersion ? await this.storage.listShards(activeVersion) : [];
    const decodedShards = shards.filter((s) => s.decodeStatus === 'decoded');

    let totalAvailableShards: number | null = null;
    const manifestVersion = this.memoryManifest?.datasetVersion ?? activeVersion;
    if (this.memoryManifest) {
      totalAvailableShards =
        this.memoryManifest.entryShards.length + this.memoryManifest.inflectionShards.length;
    } else if (activeVersion) {
      const cached = await this.storage.getMeta(`manifest:${activeVersion}`);
      if (cached?.manifest) {
        totalAvailableShards =
          cached.manifest.entryShards.length + cached.manifest.inflectionShards.length;
      }
    }

    return {
      dbSchemaVersion: this.storage.dbSchemaVersion,
      activeDatasetVersion: pack.activeDatasetVersion ?? null,
      previousDatasetVersion: pack.previousDatasetVersion ?? null,
      stagedDatasetVersion: pack.stagedDatasetVersion ?? null,
      manifestDatasetVersion: manifestVersion ?? null,
      installStatus: pack.installStatus,
      lastUpdatedAt: pack.lastUpdatedAt ?? null,
      installedEntryShards: decodedShards
        .filter((s) => s.kind === 'entries')
        .sort((a, b) => (a.shardId < b.shardId ? -1 : 1)),
      installedInflectionShards: decodedShards
        .filter((s) => s.kind === 'inflections')
        .sort((a, b) => (a.shardId < b.shardId ? -1 : 1)),
      totalAvailableShards,
    };
  }

  async getDictionaryStorageStats(): Promise<DictionaryStorageStats> {
    const pack = await this.getOrInitPackState();
    const activeVersion = pack.activeDatasetVersion ?? pack.datasetVersion ?? null;
    const shards = activeVersion ? await this.storage.listShards(activeVersion) : [];
    const decoded = shards.filter((s) => s.decodeStatus === 'decoded');
    const entryCount = activeVersion ? await this.storage.countEntries(activeVersion) : 0;
    const inflectionCount = activeVersion ? await this.storage.countInflections(activeVersion) : 0;
    const browserEstimate = await this.storageEstimateFn();

    return {
      dbName: this.storage.dbName,
      dbSchemaVersion: this.storage.dbSchemaVersion,
      activeDatasetVersion: pack.activeDatasetVersion ?? null,
      installedShardCount: decoded.length,
      installedEntryShardCount: decoded.filter((s) => s.kind === 'entries').length,
      installedInflectionShardCount: decoded.filter((s) => s.kind === 'inflections').length,
      entryRecordCount: entryCount,
      inflectionRecordCount: inflectionCount,
      estimatedStoredBytes: decoded.reduce((acc, s) => acc + s.storageSizeBytes, 0),
      totalGzipBytes: decoded.reduce((acc, s) => acc + s.gzipBytes, 0),
      totalUncompressedBytes: decoded.reduce((acc, s) => acc + s.uncompressedBytes, 0),
      browserEstimate,
    };
  }

  async removeInstalledShard(
    shardId: string,
    options?: { datasetVersion?: string }
  ): Promise<{ removed: boolean; reason?: 'not_found' | 'shard_in_use' }> {
    const pack = await this.getOrInitPackState();
    const targetVersion = options?.datasetVersion ?? pack.activeDatasetVersion ?? pack.datasetVersion;
    if (!targetVersion) return { removed: false, reason: 'not_found' };

    const lockKey = this.shardLockKey(targetVersion, shardId);
    if ((this.activeShardOperations.get(lockKey) ?? 0) > 0 || this.inFlightShards.has(lockKey)) {
      return { removed: false, reason: 'shard_in_use' };
    }

    const existing = await this.storage.getShard(targetVersion, shardId);
    if (!existing) return { removed: false, reason: 'not_found' };

    await this.storage.removeShardAndRecords(targetVersion, shardId);
    const remaining = await this.storage.listShards(targetVersion);
    await this.storage.putMeta({
      ...pack,
      installStatus: remaining.length === 0 ? 'not_installed' : 'partial_lazy',
      lastUpdatedAt: this.nowFn(),
    });
    return { removed: true };
  }

  /**
   * Safely evicts oldest least-recently-used unpinned shards inside `LookEngOfflineDictDB`
   * while protecting shards currently undergoing imports/lookups and shards belonging to
   * any installed, downloading, or partial offline pack.
   */
  async evictLruShards(
    bytesToFree: number,
    options?: { includePinned?: boolean; datasetVersion?: string; excludeShardIds?: string[] }
  ): Promise<EvictionResult> {
    const pack = await this.getOrInitPackState();
    const targetVersion = options?.datasetVersion ?? pack.activeDatasetVersion ?? pack.datasetVersion;
    if (!targetVersion || bytesToFree <= 0) {
      return {
        evictedShardIds: [],
        freedBytes: 0,
        skippedActiveShardIds: [],
        skippedPinnedShardIds: [],
      };
    }

    const excluded = new Set(options?.excludeShardIds ?? []);
    const protectedPackShards = await this.getProtectedPackShardIds(targetVersion);
    const shards = await this.storage.listShards(targetVersion);
    const ordered = [...shards]
      .filter((s) => s.decodeStatus === 'decoded')
      .sort((a, b) => a.lastAccessedAt - b.lastAccessedAt || (a.shardId < b.shardId ? -1 : 1));

    const evictedShardIds: string[] = [];
    const skippedActiveShardIds: string[] = [];
    const skippedPinnedShardIds: string[] = [];
    let freedBytes = 0;

    for (const sh of ordered) {
      if (freedBytes >= bytesToFree) break;
      const lockKey = this.shardLockKey(targetVersion, sh.shardId);
      if (
        excluded.has(sh.shardId) ||
        (this.activeShardOperations.get(lockKey) ?? 0) > 0 ||
        this.inFlightShards.has(lockKey)
      ) {
        skippedActiveShardIds.push(sh.shardId);
        continue;
      }
      if ((sh.pinned || protectedPackShards.has(sh.shardId)) && !options?.includePinned) {
        skippedPinnedShardIds.push(sh.shardId);
        continue;
      }
      await this.storage.removeShardAndRecords(targetVersion, sh.shardId);
      evictedShardIds.push(sh.shardId);
      freedBytes += sh.storageSizeBytes;
    }

    if (evictedShardIds.length > 0) {
      const remaining = await this.storage.listShards(targetVersion);
      await this.storage.putMeta({
        ...pack,
        installStatus: remaining.length === 0 ? 'not_installed' : 'partial_lazy',
        lastUpdatedAt: this.nowFn(),
      });
    }

    return {
      evictedShardIds,
      freedBytes,
      skippedActiveShardIds,
      skippedPinnedShardIds,
    };
  }

  /**
   * Returns all pack definitions from `packs-manifest.json` (lazily fetched or cached).
   */
  async getAvailablePacks(options?: {
    forceRefresh?: boolean;
    allowNetwork?: boolean;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<
    | { ok: true; manifest: PacksManifest; packs: OfflinePackDefinition[] }
    | { ok: false; reason: 'unavailable_offline' | 'corrupted' | 'aborted' | 'failed'; detail: string }
  > {
    const loaded = await this.loadPacksManifest(options);
    if (!loaded.ok) return loaded;
    return {
      ok: true,
      manifest: loaded.manifest,
      packs: loaded.manifest.packs,
    };
  }

  private buildInstallPlanFromManifest(
    manifest: PacksManifest,
    packId: string,
    installedShards: readonly OfflineDictShardRecord[]
  ): ResolvedPackInstallPlan {
    const resolved = resolvePackDependencies(manifest, packId);
    const targetDef = resolved.orderedPacks[resolved.orderedPacks.length - 1];
    const shardById = new Map<string, OfflineDictShardRecord>();
    for (const sh of installedShards) {
      if (sh.decodeStatus === 'decoded') {
        shardById.set(sh.shardId, sh);
      }
    }

    const alreadyInstalledShardIds: string[] = [];
    const missingShards: PackShardManifestItem[] = [];
    let totalCompressedBytes = 0;
    let remainingCompressedBytes = 0;
    let totalUncompressedBytes = 0;
    let remainingUncompressedBytes = 0;

    for (const sh of resolved.uniqueShards) {
      totalCompressedBytes += sh.gzipBytes;
      totalUncompressedBytes += sh.uncompressedBytes;
      const existing = shardById.get(sh.shardId);
      if (existing && existing.checksumSha256 === sh.uncompressedSha256) {
        alreadyInstalledShardIds.push(sh.shardId);
      } else {
        missingShards.push(sh);
        remainingCompressedBytes += sh.gzipBytes;
        remainingUncompressedBytes += sh.uncompressedBytes;
      }
    }

    return {
      packId,
      datasetVersion: manifest.datasetVersion,
      packVersion: targetDef.packVersion,
      orderedPackIds: resolved.orderedPackIds,
      requiredShardIds: resolved.uniqueShardIds,
      alreadyInstalledShardIds,
      missingShardIds: missingShards.map((s) => s.shardId),
      missingShards,
      totalCompressedBytes,
      remainingCompressedBytes,
      totalUncompressedBytes,
      remainingUncompressedBytes,
      estimatedStorageSizeBytes: Math.ceil(totalUncompressedBytes * IMPORT_HEADROOM_MULTIPLIER),
      remainingEstimatedStorageBytes: Math.ceil(
        remainingUncompressedBytes * IMPORT_HEADROOM_MULTIPLIER
      ),
    };
  }

  /**
   * Resolves transitive dependencies, inspects already-installed shards, and computes exact
   * remaining bytes to download and store for `packId` without duplicating shared shards.
   */
  async resolvePackInstallPlan(
    packId: string,
    options?: {
      datasetVersion?: string;
      allowNetwork?: boolean;
      signal?: AbortSignal;
      timeoutMs?: number;
    }
  ): Promise<
    | { ok: true; plan: ResolvedPackInstallPlan }
    | {
        ok: false;
        reason:
          | 'unavailable_offline'
          | 'corrupted'
          | 'aborted'
          | 'failed'
          | 'unknown_pack'
          | 'version_mismatch';
        detail: string;
      }
  > {
    const loaded = await this.loadPacksManifest(options);
    if (!loaded.ok) return loaded;

    const manifest = loaded.manifest;
    if (options?.datasetVersion && options.datasetVersion !== manifest.datasetVersion) {
      return {
        ok: false,
        reason: 'version_mismatch',
        detail: `Requested datasetVersion "${options.datasetVersion}" does not match packs manifest "${manifest.datasetVersion}"`,
      };
    }

    try {
      const shards = await this.storage.listShards(manifest.datasetVersion);
      const plan = this.buildInstallPlanFromManifest(manifest, packId, shards);
      return { ok: true, plan };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        reason: /unknown offline dictionary pack/i.test(msg) ? 'unknown_pack' : 'failed',
        detail: msg,
      };
    }
  }

  private summarizePackStatus(
    manifest: PacksManifest,
    packDef: OfflinePackDefinition,
    allPackRecords: readonly OfflineDictPackRecord[],
    allDecodedShards: readonly OfflineDictShardRecord[]
  ): OfflinePackStatusSummary {
    const recordMap = new Map<string, OfflineDictPackRecord>();
    for (const rec of allPackRecords) {
      recordMap.set(rec.packId, rec);
    }
    const plan = this.buildInstallPlanFromManifest(manifest, packDef.packId, allDecodedShards);
    const record = recordMap.get(packDef.packId) ?? null;

    const dependentInstalledPackIds: string[] = [];
    for (const rec of allPackRecords) {
      if (rec.packId === packDef.packId) continue;
      const isRecLive = this.inFlightPackInstalls.has(rec.packId);
      const isActiveDependency =
        rec.status === 'installed' ||
        rec.status === 'partial' ||
        (rec.status === 'downloading' && (isRecLive || rec.installedShardIds.length > 0));
      if (!isActiveDependency) {
        continue;
      }
      try {
        const depResolution = resolvePackDependencies(manifest, rec.packId);
        if (depResolution.orderedPackIds.includes(packDef.packId)) {
          dependentInstalledPackIds.push(rec.packId);
        }
      } catch {
        if (rec.dependencies.includes(packDef.packId)) {
          dependentInstalledPackIds.push(rec.packId);
        }
      }
    }

    const isLiveDownloading = this.inFlightPackInstalls.has(packDef.packId);
    const wasInterruptedDownload = !isLiveDownloading && record?.status === 'downloading';

    let status: PackInstallStatus;
    if (isLiveDownloading) {
      status = 'downloading';
    } else if (plan.missingShardIds.length === 0) {
      status = 'installed';
    } else if (plan.alreadyInstalledShardIds.length > 0) {
      status = 'partial';
    } else if (record?.status === 'failed' || wasInterruptedDownload) {
      status = 'failed';
    } else {
      status = 'not_installed';
    }

    const normalizedRecord: OfflineDictPackRecord | null =
      wasInterruptedDownload && record
        ? {
            ...record,
            status,
            installedShardIds: plan.alreadyInstalledShardIds,
            lastErrorCode: record.lastErrorCode ?? 'interrupted',
            lastErrorDetail:
              record.lastErrorDetail ?? 'Pack download was interrupted before completion.',
          }
        : record;

    return {
      pack: packDef,
      status,
      record: normalizedRecord,
      installedShardCount: plan.alreadyInstalledShardIds.length,
      totalShardCount: plan.requiredShardIds.length,
      missingShardCount: plan.missingShardIds.length,
      downloadedCompressedBytes: plan.totalCompressedBytes - plan.remainingCompressedBytes,
      remainingCompressedBytes: plan.remainingCompressedBytes,
      estimatedStorageSizeBytes: plan.estimatedStorageSizeBytes,
      remainingEstimatedStorageBytes: plan.remainingEstimatedStorageBytes,
      dependentInstalledPackIds,
      canRemoveSafely:
        Boolean(normalizedRecord) &&
        status !== 'downloading' &&
        dependentInstalledPackIds.length === 0,
    };
  }

  async getPackStatus(
    packId: string,
    options?: { allowNetwork?: boolean; signal?: AbortSignal; timeoutMs?: number }
  ): Promise<
    | { ok: true; summary: OfflinePackStatusSummary }
    | { ok: false; reason: 'unavailable_offline' | 'corrupted' | 'aborted' | 'failed' | 'unknown_pack'; detail: string }
  > {
    try {
      const loaded = await this.loadPacksManifest(options);
      if (!loaded.ok) return loaded;
      const packDef = loaded.manifest.packs.find((p) => p.packId === packId);
      if (!packDef) {
        return { ok: false, reason: 'unknown_pack', detail: `Unknown pack: "${packId}"` };
      }
      const [records, shards] = await Promise.all([
        this.storage.listPacks(loaded.manifest.datasetVersion),
        this.storage.listShards(loaded.manifest.datasetVersion),
      ]);
      return {
        ok: true,
        summary: this.summarizePackStatus(loaded.manifest, packDef, records, shards),
      };
    } catch (err) {
      return {
        ok: false,
        reason: isAbortError(err) ? 'aborted' : 'failed',
        detail: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async listPacksWithStatus(options?: {
    allowNetwork?: boolean;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<
    | { ok: true; manifest: PacksManifest; packs: OfflinePackStatusSummary[] }
    | { ok: false; reason: 'unavailable_offline' | 'corrupted' | 'aborted' | 'failed'; detail: string }
  > {
    try {
      const loaded = await this.loadPacksManifest(options);
      if (!loaded.ok) return loaded;
      const [records, shards] = await Promise.all([
        this.storage.listPacks(loaded.manifest.datasetVersion),
        this.storage.listShards(loaded.manifest.datasetVersion),
      ]);
      return {
        ok: true,
        manifest: loaded.manifest,
        packs: loaded.manifest.packs.map((packDef) =>
          this.summarizePackStatus(loaded.manifest, packDef, records, shards)
        ),
      };
    } catch (err) {
      return {
        ok: false,
        reason: isAbortError(err) ? 'aborted' : 'failed',
        detail: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * Installs an offline dictionary content-type pack (or composite bundle) into `LookEngOfflineDictDB`.
   * Resolves dependencies, skips already-installed shards without duplicate downloads/storage,
   * validates gzip/uncompressed SHA-256 checksums, supports bounded concurrency and retry/resume
   * after interruption, and protects committed shards.
   */
  async installOfflinePack(
    packId: string,
    options?: InstallPackOptions
  ): Promise<InstallPackResult> {
    const existingFlight = this.inFlightPackInstalls.get(packId);
    if (existingFlight) {
      return existingFlight;
    }

    const installPromise = (async (): Promise<InstallPackResult> => {
      if (options?.signal?.aborted) {
        return {
          ok: false,
          packId,
          status: 'failed',
          datasetVersion: options?.datasetVersion ?? '',
          packVersion: '',
          resolvedPackIds: [],
          installedShardIds: [],
          skippedAlreadyInstalledShardIds: [],
          failedShardId: null,
          downloadedBytes: 0,
          totalCompressedBytes: 0,
          errorCode: 'aborted',
          errorDetail: 'Pack installation aborted before start',
        };
      }

      let targetVersion = options?.datasetVersion ?? '';
      let packVersion = '';
      let resolvedPackIds: string[] = [];
      let totalCompressedBytes = 0;

      try {
        const loaded = await this.loadPacksManifest({
          allowNetwork: options?.allowNetwork,
          signal: options?.signal,
          timeoutMs: options?.timeoutMs,
        });
        if (!loaded.ok) {
          return {
            ok: false,
            packId,
            status: 'failed',
            datasetVersion: options?.datasetVersion ?? '',
            packVersion: '',
            resolvedPackIds: [],
            installedShardIds: [],
            skippedAlreadyInstalledShardIds: [],
            failedShardId: null,
            downloadedBytes: 0,
            totalCompressedBytes: 0,
            errorCode: loaded.reason,
            errorDetail: loaded.detail,
          };
        }

        const manifest = loaded.manifest;
        targetVersion = manifest.datasetVersion;
        if (options?.datasetVersion && options.datasetVersion !== targetVersion) {
          return {
            ok: false,
            packId,
            status: 'failed',
            datasetVersion: options.datasetVersion,
            packVersion: '',
            resolvedPackIds: [],
            installedShardIds: [],
            skippedAlreadyInstalledShardIds: [],
            failedShardId: null,
            downloadedBytes: 0,
            totalCompressedBytes: 0,
            errorCode: 'version_mismatch',
            errorDetail: `Requested datasetVersion "${options.datasetVersion}" does not match manifest "${targetVersion}"`,
          };
        }

        const packState = await this.getOrInitPackState();
        if (packState.activeDatasetVersion && packState.activeDatasetVersion !== targetVersion) {
          return {
            ok: false,
            packId,
            status: 'failed',
            datasetVersion: targetVersion,
            packVersion: manifest.packVersion,
            resolvedPackIds: [],
            installedShardIds: [],
            skippedAlreadyInstalledShardIds: [],
            failedShardId: null,
            downloadedBytes: 0,
            totalCompressedBytes: 0,
            errorCode: 'version_mismatch',
            errorDetail: `Active datasetVersion "${packState.activeDatasetVersion}" is incompatible with pack datasetVersion "${targetVersion}"`,
          };
        }

        let resolvedDeps: ReturnType<typeof resolvePackDependencies>;
        try {
          resolvedDeps = resolvePackDependencies(manifest, packId);
        } catch (err) {
          return {
            ok: false,
            packId,
            status: 'failed',
            datasetVersion: targetVersion,
            packVersion: manifest.packVersion,
            resolvedPackIds: [],
            installedShardIds: [],
            skippedAlreadyInstalledShardIds: [],
            failedShardId: null,
            downloadedBytes: 0,
            totalCompressedBytes: 0,
            errorCode: 'unknown_pack',
            errorDetail: err instanceof Error ? err.message : String(err),
          };
        }

        const targetDef = resolvedDeps.orderedPacks[resolvedDeps.orderedPacks.length - 1];
        packVersion = targetDef.packVersion;
        resolvedPackIds = resolvedDeps.orderedPackIds;

        const requiredShardSet = new Set(resolvedDeps.uniqueShardIds);
        const rawExistingShards = await this.storage.listShards(targetVersion);
        const existingShards: OfflineDictShardRecord[] = [];
        for (const sh of rawExistingShards) {
          if (requiredShardSet.has(sh.shardId) && sh.decodeStatus === 'decoded') {
            const intact = await this.isShardPayloadValid(targetVersion, sh);
            if (!intact) {
              await this.storage.removeShardAndRecords(targetVersion, sh.shardId);
              continue;
            }
          }
          existingShards.push(sh);
        }

        const plan = this.buildInstallPlanFromManifest(manifest, packId, existingShards);
        totalCompressedBytes = plan.totalCompressedBytes;

        const est = await this.storageEstimateFn();
        if (
          est.supported &&
          est.availableBytes !== null &&
          plan.remainingEstimatedStorageBytes > 0 &&
          est.availableBytes < plan.remainingEstimatedStorageBytes
        ) {
          const preStatus: PackInstallStatus =
            plan.alreadyInstalledShardIds.length > 0 ? 'partial' : 'failed';
          return {
            ok: false,
            packId,
            status: preStatus,
            datasetVersion: targetVersion,
            packVersion: targetDef.packVersion,
            resolvedPackIds: plan.orderedPackIds,
            installedShardIds: plan.alreadyInstalledShardIds,
            skippedAlreadyInstalledShardIds: plan.alreadyInstalledShardIds,
            failedShardId: plan.missingShardIds[0] ?? null,
            downloadedBytes: plan.totalCompressedBytes - plan.remainingCompressedBytes,
            totalCompressedBytes: plan.totalCompressedBytes,
            errorCode: 'insufficient_storage',
            errorDetail: `Available storage ${est.availableBytes} bytes < required ${plan.remainingEstimatedStorageBytes} bytes`,
          };
        }

        const nowStart = this.nowFn();
        const existingPackRecord = await this.storage.getPack(targetVersion, packId);

        // Promote already-installed shards to pinned so LRU eviction preserves them
        if (plan.alreadyInstalledShardIds.length > 0) {
          for (const sid of plan.alreadyInstalledShardIds) {
            const rec = existingShards.find((s) => s.shardId === sid);
            if (rec && !rec.pinned) {
              await this.storage.runImportTransaction(async (tx) => {
                await tx.putShard({ ...rec, pinned: true, lastAccessedAt: nowStart });
              });
            }
          }
        }

        await this.storage.putPack({
          pk: `${targetVersion}:${packId}`,
          packId,
          datasetVersion: targetVersion,
          packVersion: targetDef.packVersion,
          packKind: targetDef.packKind,
          status: plan.missingShards.length === 0 ? 'installed' : 'downloading',
          requiredShardIds: plan.requiredShardIds,
          installedShardIds: plan.alreadyInstalledShardIds,
          dependencies: targetDef.dependencies,
          sha256: targetDef.sha256,
          installedAt: existingPackRecord?.installedAt ?? null,
          lastUpdatedAt: nowStart,
        });

        const alreadyDownloadedBytes = plan.totalCompressedBytes - plan.remainingCompressedBytes;
        let completedCount = plan.alreadyInstalledShardIds.length;
        let downloadedBytes = alreadyDownloadedBytes;

        const emitProgress = (status: PackInstallStatus, currentShardId: string | null) => {
          options?.onProgress?.({
            packId,
            datasetVersion: targetVersion,
            status,
            totalShards: plan.requiredShardIds.length,
            completedShards: completedCount,
            skippedAlreadyInstalledShards: plan.alreadyInstalledShardIds.length,
            currentShardId,
            totalCompressedBytes: plan.totalCompressedBytes,
            downloadedBytes,
            remainingCompressedBytes: Math.max(0, plan.totalCompressedBytes - downloadedBytes),
          } satisfies PackDownloadProgress);
        };

        emitProgress(plan.missingShards.length === 0 ? 'installed' : 'downloading', null);

        let failureInfo: { shardId: string; code: string; detail: string } | null = null;
        let queueIndex = 0;
        const concurrency = Math.max(1, Math.min(4, Math.floor(options?.concurrency ?? 2)));
        const workerCount = Math.min(concurrency, Math.max(1, plan.missingShards.length));

        const worker = async () => {
          while (true) {
            if (failureInfo) return;
            if (options?.signal?.aborted) {
              failureInfo = {
                shardId: plan.missingShards[queueIndex]?.shardId ?? packId,
                code: 'aborted',
                detail: 'Pack installation aborted',
              };
              return;
            }
            const idx = queueIndex;
            queueIndex += 1;
            if (idx >= plan.missingShards.length) return;

            const shardMeta = plan.missingShards[idx];
            emitProgress('downloading', shardMeta.shardId);

            const res = await this.ensureShardFromDescriptor(
              shardMeta,
              {
                datasetVersion: targetVersion,
                compressionFormat: 'gzip-level-9',
                manifestSchemaVersion: manifest.schemaVersion,
                skipGlobalPackMetaUpdate: true,
              },
              {
                datasetVersion: targetVersion,
                allowNetwork: options?.allowNetwork,
                signal: options?.signal,
                timeoutMs: options?.timeoutMs,
                pinned: true,
              }
            );

            if (!res.ok) {
              if (!failureInfo) {
                failureInfo = {
                  shardId: shardMeta.shardId,
                  code: res.errorCode ?? res.status,
                  detail: res.errorDetail ?? `Failed downloading shard ${shardMeta.shardId}`,
                };
              }
              return;
            }

            completedCount += 1;
            downloadedBytes += shardMeta.gzipBytes;
            emitProgress('downloading', shardMeta.shardId);
          }
        };

        if (plan.missingShards.length > 0) {
          await Promise.all(Array.from({ length: workerCount }, () => worker()));
        }

        const nowEnd = this.nowFn();
        const postShards = await this.storage.listShards(targetVersion);
        const postPlan = this.buildInstallPlanFromManifest(manifest, packId, postShards);

        if (failureInfo || postPlan.missingShardIds.length > 0) {
          let fail = failureInfo ?? {
            shardId: postPlan.missingShardIds[0] ?? packId,
            code: 'incomplete_pack',
            detail: `${postPlan.missingShardIds.length} shard(s) still missing after pack install`,
          };

          if (
            fail.code === 'http_404' &&
            this.fetchFn &&
            this.isOnlineFn() &&
            options?.allowNetwork !== false
          ) {
            try {
              const probeUrl = resolveShardAssetUrl(this.assetBaseUrl, 'packs-manifest.json');
              const probeRes = await this.fetchFn(probeUrl, {
                cache: 'no-cache',
                headers: { Accept: 'application/json' },
              });
              if (probeRes.ok) {
                const probeRaw = (await probeRes.json()) as unknown;
                const remoteManifest = parsePacksManifestJson(probeRaw);
                if (remoteManifest.datasetVersion !== targetVersion) {
                  fail = {
                    shardId: fail.shardId,
                    code: 'version_mismatch',
                    detail: `Máy chủ đã nâng cấp bộ dữ liệu từ ${targetVersion} lên ${remoteManifest.datasetVersion}; mảnh ${fail.shardId} không còn trên máy chủ.`,
                  };
                }
              }
            } catch {
              // Preserve original http_404 failure if probe fails
            }
          }

          const finalStatus: PackInstallStatus =
            postPlan.alreadyInstalledShardIds.length > 0 ? 'partial' : 'failed';

          await this.storage.putPack({
            pk: `${targetVersion}:${packId}`,
            packId,
            datasetVersion: targetVersion,
            packVersion: targetDef.packVersion,
            packKind: targetDef.packKind,
            status: finalStatus,
            requiredShardIds: postPlan.requiredShardIds,
            installedShardIds: postPlan.alreadyInstalledShardIds,
            dependencies: targetDef.dependencies,
            sha256: targetDef.sha256,
            installedAt: existingPackRecord?.installedAt ?? null,
            lastUpdatedAt: nowEnd,
            lastErrorCode: fail.code,
            lastErrorDetail: fail.detail,
          });

          // Ensure pack_state reflects activeDatasetVersion if partial shards were committed
          if (postShards.length > 0) {
            const curState = await this.getOrInitPackState();
            await this.storage.putMeta({
              ...curState,
              datasetVersion: targetVersion,
              activeDatasetVersion: curState.activeDatasetVersion ?? targetVersion,
              dbSchemaVersion: this.storage.dbSchemaVersion,
              installStatus: 'partial_lazy',
              lastUpdatedAt: nowEnd,
            });
          }

          emitProgress(finalStatus, fail.shardId);

          return {
            ok: false,
            packId,
            status: finalStatus,
            datasetVersion: targetVersion,
            packVersion: targetDef.packVersion,
            resolvedPackIds: postPlan.orderedPackIds,
            installedShardIds: postPlan.alreadyInstalledShardIds,
            skippedAlreadyInstalledShardIds: plan.alreadyInstalledShardIds,
            failedShardId: fail.shardId,
            downloadedBytes: postPlan.totalCompressedBytes - postPlan.remainingCompressedBytes,
            totalCompressedBytes: postPlan.totalCompressedBytes,
            errorCode: fail.code,
            errorDetail: fail.detail,
          };
        }

        // All required shards verified and committed -> mark pack installed
        await this.storage.putPack({
          pk: `${targetVersion}:${packId}`,
          packId,
          datasetVersion: targetVersion,
          packVersion: targetDef.packVersion,
          packKind: targetDef.packKind,
          status: 'installed',
          requiredShardIds: postPlan.requiredShardIds,
          installedShardIds: postPlan.requiredShardIds,
          dependencies: targetDef.dependencies,
          sha256: targetDef.sha256,
          installedAt: existingPackRecord?.installedAt ?? nowEnd,
          lastUpdatedAt: nowEnd,
        });

        const allBaseInstalled = await this.areAllBasePacksInstalled(targetVersion, manifest);
        const latestState = await this.getOrInitPackState();
        await this.storage.putMeta({
          ...latestState,
          datasetVersion: targetVersion,
          activeDatasetVersion: latestState.activeDatasetVersion ?? targetVersion,
          manifestSchemaVersion: latestState.manifestSchemaVersion ?? manifest.schemaVersion,
          dbSchemaVersion: this.storage.dbSchemaVersion,
          installStatus: allBaseInstalled ? 'installed_full' : 'partial_lazy',
          lastUpdatedAt: nowEnd,
        });

        completedCount = postPlan.requiredShardIds.length;
        downloadedBytes = postPlan.totalCompressedBytes;
        emitProgress('installed', null);

        return {
          ok: true,
          packId,
          status: 'installed',
          datasetVersion: targetVersion,
          packVersion: targetDef.packVersion,
          resolvedPackIds: postPlan.orderedPackIds,
          installedShardIds: postPlan.requiredShardIds,
          skippedAlreadyInstalledShardIds: plan.alreadyInstalledShardIds,
          failedShardId: null,
          downloadedBytes: postPlan.totalCompressedBytes,
          totalCompressedBytes: postPlan.totalCompressedBytes,
        };
      } catch (err) {
        const errorCode = isQuotaExceededError(err)
          ? 'quota_exceeded'
          : isAbortError(err)
          ? 'aborted'
          : 'storage_error';
        const errorDetail = err instanceof Error ? err.message : String(err);

        let installedShardIds: string[] = [];
        try {
          if (targetVersion) {
            const shards = await this.storage.listShards(targetVersion);
            const cachedManifest = await this.getCachedPacksManifest(targetVersion);
            if (cachedManifest) {
              const recoveryPlan = this.buildInstallPlanFromManifest(cachedManifest, packId, shards);
              installedShardIds = recoveryPlan.alreadyInstalledShardIds;
              resolvedPackIds =
                resolvedPackIds.length > 0 ? resolvedPackIds : recoveryPlan.orderedPackIds;
              totalCompressedBytes =
                totalCompressedBytes > 0 ? totalCompressedBytes : recoveryPlan.totalCompressedBytes;
              const targetDef = cachedManifest.packs.find((p) => p.packId === packId);
              if (targetDef) {
                await this.storage.putPack({
                  pk: `${targetVersion}:${packId}`,
                  packId,
                  datasetVersion: targetVersion,
                  packVersion: targetDef.packVersion,
                  packKind: targetDef.packKind,
                  status: installedShardIds.length > 0 ? 'partial' : 'failed',
                  requiredShardIds: recoveryPlan.requiredShardIds,
                  installedShardIds,
                  dependencies: targetDef.dependencies,
                  sha256: targetDef.sha256,
                  installedAt: null,
                  lastUpdatedAt: this.nowFn(),
                  lastErrorCode: errorCode,
                  lastErrorDetail: errorDetail,
                });
              }
            }
          }
        } catch {
          // Ignore nested recovery errors if IDB itself is unavailable
        }

        return {
          ok: false,
          packId,
          status: installedShardIds.length > 0 ? 'partial' : 'failed',
          datasetVersion: targetVersion,
          packVersion,
          resolvedPackIds,
          installedShardIds,
          skippedAlreadyInstalledShardIds: installedShardIds,
          failedShardId: null,
          downloadedBytes: 0,
          totalCompressedBytes,
          errorCode,
          errorDetail,
        };
      }
    })();

    this.inFlightPackInstalls.set(packId, installPromise);
    try {
      return await installPromise;
    } finally {
      this.inFlightPackInstalls.delete(packId);
    }
  }

  /**
   * Safely removes an installed/partial pack only when no other installed pack depends on
   * or shares its shards. Shared shards required by other installed packs are preserved intact.
   */
  async removeOfflinePack(
    packId: string,
    options?: { datasetVersion?: string }
  ): Promise<RemovePackResult> {
    if (this.inFlightPackInstalls.has(packId)) {
      return {
        removed: false,
        packId,
        reason: 'pack_in_use',
        blockingPackIds: [],
        removedShardIds: [],
        retainedSharedShardIds: [],
        freedStorageBytes: 0,
      };
    }

    try {
      const packState = await this.getOrInitPackState();
      const targetVersion =
        options?.datasetVersion ?? packState.activeDatasetVersion ?? packState.datasetVersion;
      if (!targetVersion) {
        return {
          removed: false,
          packId,
          reason: 'not_installed',
          blockingPackIds: [],
          removedShardIds: [],
          retainedSharedShardIds: [],
          freedStorageBytes: 0,
        };
      }

      const allPackRecords = await this.storage.listPacks(targetVersion);
      const cachedPacksManifest = await this.getCachedPacksManifest(targetVersion);
      const targetRecord = allPackRecords.find((p) => p.packId === packId);

      const blockingPackIds: string[] = [];
      const stillNeededShardIds = new Set<string>();

      for (const other of allPackRecords) {
        if (other.packId === packId) continue;
        const otherInFlight = this.inFlightPackInstalls.has(other.packId);
        const otherActive =
          other.status === 'installed' ||
          other.status === 'partial' ||
          (other.status === 'downloading' && (otherInFlight || other.installedShardIds.length > 0));
        if (!otherActive) {
          continue;
        }

        let dependsOnTarget = other.dependencies.includes(packId);
        if (!dependsOnTarget && cachedPacksManifest) {
          try {
            dependsOnTarget = resolvePackDependencies(
              cachedPacksManifest,
              other.packId
            ).orderedPackIds.includes(packId);
          } catch {
            // Ignore unknown pack in cached manifest
          }
        }
        if (dependsOnTarget) {
          blockingPackIds.push(other.packId);
        }

        for (const sid of other.requiredShardIds) {
          stillNeededShardIds.add(sid);
        }
      }

      if (blockingPackIds.length > 0) {
        const targetRequired =
          targetRecord?.requiredShardIds ??
          cachedPacksManifest?.packs.find((p) => p.packId === packId)?.requiredShardIds ??
          [];
        return {
          removed: false,
          packId,
          reason: 'required_by_installed_pack',
          blockingPackIds,
          removedShardIds: [],
          retainedSharedShardIds: targetRequired,
          freedStorageBytes: 0,
        };
      }

      if (!targetRecord) {
        return {
          removed: false,
          packId,
          reason: 'not_installed',
          blockingPackIds: [],
          removedShardIds: [],
          retainedSharedShardIds: [],
          freedStorageBytes: 0,
        };
      }

      for (const sid of targetRecord.requiredShardIds) {
        const lockKey = this.shardLockKey(targetVersion, sid);
        if ((this.activeShardOperations.get(lockKey) ?? 0) > 0 || this.inFlightShards.has(lockKey)) {
          return {
            removed: false,
            packId,
            reason: 'pack_in_use',
            blockingPackIds: [],
            removedShardIds: [],
            retainedSharedShardIds: [],
            freedStorageBytes: 0,
          };
        }
      }

      const removedShardIds: string[] = [];
      const retainedSharedShardIds: string[] = [];
      let freedStorageBytes = 0;

      for (const sid of targetRecord.requiredShardIds) {
        if (stillNeededShardIds.has(sid)) {
          retainedSharedShardIds.push(sid);
          continue;
        }
        const existingShard = await this.storage.getShard(targetVersion, sid);
        if (existingShard) {
          freedStorageBytes += existingShard.storageSizeBytes;
          await this.storage.removeShardAndRecords(targetVersion, sid);
          removedShardIds.push(sid);
        }
      }

      await this.storage.deletePack(targetVersion, packId);

      const remainingShards = await this.storage.listShards(targetVersion);
      const allBaseInstalled = await this.areAllBasePacksInstalled(
        targetVersion,
        cachedPacksManifest
      );
      await this.storage.putMeta({
        ...packState,
        installStatus:
          remainingShards.length === 0
            ? 'not_installed'
            : allBaseInstalled
            ? 'installed_full'
            : 'partial_lazy',
        lastUpdatedAt: this.nowFn(),
      });

      return {
        removed: true,
        packId,
        blockingPackIds: [],
        removedShardIds,
        retainedSharedShardIds,
        freedStorageBytes,
      };
    } catch {
      return {
        removed: false,
        packId,
        reason: 'storage_error',
        blockingPackIds: [],
        removedShardIds: [],
        retainedSharedShardIds: [],
        freedStorageBytes: 0,
      };
    }
  }

  /**
   * Stages a new dataset version alongside the currently active dataset without overwriting
   * active working shards, validates every staged shard, and atomically activates or rolls back.
   */
  async stageAndActivateDatasetUpdate(
    shardIdsToStage: string[],
    options?: { allowNetwork?: boolean; signal?: AbortSignal; timeoutMs?: number }
  ): Promise<VersionUpdateResult> {
    this.activeDatasetUpdate = true;
    await this.recoverOrphanedStagingIfNeeded();

    const previousPack = await this.getOrInitPackState();
    const oldActiveVersion = previousPack.activeDatasetVersion ?? null;

    try {
      const loaded = await this.loadManifest({
        forceRefresh: true,
        allowNetwork: options?.allowNetwork,
        signal: options?.signal,
        timeoutMs: options?.timeoutMs,
      });

      if (!loaded.ok) {
        return {
          ok: false,
          activeDatasetVersion: oldActiveVersion,
          previousDatasetVersion: previousPack.previousDatasetVersion ?? null,
          stagedDatasetVersion: null,
          rolledBack: false,
          errorCode: loaded.reason,
          errorDetail: loaded.detail,
        };
      }

      const packsLoaded = await this.loadPacksManifest({
        forceRefresh: true,
        allowNetwork: options?.allowNetwork,
        signal: options?.signal,
        timeoutMs: options?.timeoutMs,
      });
      const packsManifest =
        packsLoaded.ok && packsLoaded.manifest.datasetVersion === loaded.manifest.datasetVersion
          ? packsLoaded.manifest
          : null;

      const newVersion = loaded.manifest.datasetVersion;
      const sameShardManifest =
        oldActiveVersion &&
        newVersion === oldActiveVersion &&
        loaded.manifestSha256 === previousPack.manifestSha256;
      const prevPacksMeta = oldActiveVersion
        ? await this.storage.getMeta(`packs_manifest:${oldActiveVersion}`)
        : undefined;
      const samePacksManifest =
        !packsManifest ||
        !packsLoaded.ok ||
        packsLoaded.manifestSha256 === prevPacksMeta?.manifestSha256;

      if (sameShardManifest && samePacksManifest) {
        return {
          ok: true,
          activeDatasetVersion: oldActiveVersion,
          previousDatasetVersion: previousPack.previousDatasetVersion ?? null,
          stagedDatasetVersion: null,
          rolledBack: false,
        };
      }

      const resolveUpdateShardDescriptor = (shardId: string): ShardManifestItem | null =>
        (packsManifest && shardId.includes(':') ? this.findPackShardById(packsManifest, shardId) : null) ??
        this.findManifestShardById(loaded.manifest, shardId) ??
        (packsManifest ? this.findPackShardById(packsManifest, shardId) : null);

      const isSameVersion = Boolean(oldActiveVersion && newVersion === oldActiveVersion);
      const now = this.nowFn();
      await this.storage.putMeta({
        ...previousPack,
        stagedDatasetVersion: newVersion,
        installStatus: 'staging_update',
        lastUpdatedAt: now,
        progress: {
          totalShards: shardIdsToStage.length,
          completedShards: 0,
          currentShardId: null,
          bytesDownloaded: 0,
          statusMessage: `Staging ${newVersion}`,
        },
      });

      let completed = 0;
      let bytesDownloaded = 0;

      if (isSameVersion) {
        // Atomic same-version staging in memory before touching active working shards
        type PreparedShard = {
          shardMeta: ShardManifestItem;
          decoded: Awaited<ReturnType<typeof verifyDecompressAndParseShard>>;
          pinned: boolean;
        };
        const prepared: PreparedShard[] = [];

        const abortSameVersion = async (
          errorCode: string,
          errorDetail?: string
        ): Promise<VersionUpdateResult> => {
          await this.storage.putMeta({
            ...previousPack,
            activeDatasetVersion: oldActiveVersion,
            stagedDatasetVersion: null,
            installStatus: oldActiveVersion ? previousPack.installStatus : 'not_installed',
            lastUpdatedAt: this.nowFn(),
          });
          return {
            ok: false,
            activeDatasetVersion: oldActiveVersion,
            previousDatasetVersion: previousPack.previousDatasetVersion ?? null,
            stagedDatasetVersion: null,
            rolledBack: true,
            errorCode,
            errorDetail,
          };
        };

        for (const shardId of shardIdsToStage) {
          const shardMeta = resolveUpdateShardDescriptor(shardId);
          if (!shardMeta) {
            return abortSameVersion('unknown_shard', `Shard "${shardId}" not found in manifest`);
          }
          const existing = await this.storage.getShard(newVersion, shardId);
          if (
            existing?.decodeStatus === 'decoded' &&
            existing.checksumSha256 === shardMeta.uncompressedSha256 &&
            (await this.isShardPayloadValid(newVersion, existing))
          ) {
            completed += 1;
            continue;
          }

          if (options?.allowNetwork === false || !this.isOnlineFn()) {
            return abortSameVersion(
              'unavailable_offline',
              `Network offline while staging ${shardId}`
            );
          }
          if (!this.fetchFn) {
            return abortSameVersion('fetch_unavailable', 'Fetch API is unavailable');
          }

          try {
            const est = await this.storageEstimateFn();
            const reqBytes = Math.ceil(shardMeta.uncompressedBytes * IMPORT_HEADROOM_MULTIPLIER);
            if (est.supported && est.availableBytes !== null && est.availableBytes < reqBytes) {
              return abortSameVersion(
                'insufficient_storage',
                `Available storage ${est.availableBytes} bytes < required ${reqBytes} bytes`
              );
            }
            const url = resolveShardAssetUrl(this.assetBaseUrl, shardMeta.relativePath);
            const signal = combineSignals(options?.timeoutMs ?? this.defaultTimeoutMs, options?.signal);
            const response = await this.fetchFn(url, { signal });
            if (!response.ok) {
              return abortSameVersion(
                `http_${response.status}`,
                `HTTP ${response.status} downloading ${shardMeta.relativePath}`
              );
            }
            const contentEncoding = response.headers?.get?.('content-encoding')?.toLowerCase() ?? '';
            const downloadedBytes = new Uint8Array(await response.arrayBuffer());
            const decoded = await verifyDecompressAndParseShard(downloadedBytes, shardMeta, {
              alreadyDecompressedByTransport: contentEncoding.includes('gzip'),
            });
            prepared.push({
              shardMeta,
              decoded,
              pinned: Boolean(shardMeta.packId || existing?.pinned),
            });
            completed += 1;
            bytesDownloaded += shardMeta.gzipBytes;
          } catch (err) {
            const code =
              err instanceof ShardValidationError
                ? err.code
                : isAbortError(err)
                ? 'aborted'
                : !this.isOnlineFn()
                ? 'unavailable_offline'
                : 'failed';
            return abortSameVersion(code, err instanceof Error ? err.message : String(err));
          }
        }

        if (prepared.length > 0) {
          try {
            await this.storage.runImportTransaction(async (tx) => {
              const commitTs = this.nowFn();
              for (const item of prepared) {
                const { shardMeta, decoded, pinned } = item;
                if (decoded.kind === 'entries') {
                  await tx.deleteEntriesByShard(newVersion, shardMeta.shardId);
                  const rows: OfflineDictEntryRecord[] = decoded.records.map((rec) => ({
                    ...rec,
                    pk: `${newVersion}:${rec.id}`,
                    datasetVersion: newVersion,
                    shardId: shardMeta.shardId,
                  }));
                  if (rows.length > 0) await tx.putEntries(rows);
                } else {
                  await tx.deleteInflectionsByShard(newVersion, shardMeta.shardId);
                  const rows: OfflineDictInflectionRecord[] = decoded.records.map((rec) => ({
                    ...rec,
                    pk: `${newVersion}:${rec.id}`,
                    datasetVersion: newVersion,
                    shardId: shardMeta.shardId,
                  }));
                  if (rows.length > 0) await tx.putInflections(rows);
                }
                await tx.putShard({
                  pk: `${newVersion}:${shardMeta.shardId}`,
                  shardId: shardMeta.shardId,
                  ...(shardMeta.packId ? { packId: shardMeta.packId } : {}),
                  kind: shardMeta.kind,
                  datasetVersion: newVersion,
                  relativePath: shardMeta.relativePath,
                  prefixStart: shardMeta.prefixStart,
                  prefixEnd: shardMeta.prefixEnd,
                  minKey: shardMeta.minKey,
                  maxKey: shardMeta.maxKey,
                  compressionFormat: loaded.manifest.shardingStrategy.compression,
                  decodeStatus: 'decoded',
                  recordCount: decoded.records.length,
                  checksumSha256: shardMeta.uncompressedSha256,
                  gzipSha256: shardMeta.gzipSha256,
                  uncompressedBytes: shardMeta.uncompressedBytes,
                  gzipBytes: shardMeta.gzipBytes,
                  storageSizeBytes: decoded.uncompressedBytes,
                  installedAt: commitTs,
                  lastAccessedAt: commitTs,
                  pinned,
                });
              }
            });
          } catch (err) {
            return abortSameVersion(
              isQuotaExceededError(err) ? 'quota_exceeded' : 'storage_error',
              err instanceof Error ? err.message : String(err)
            );
          }
        }
      } else {
        for (const shardId of shardIdsToStage) {
          const res = await this.ensureShardInstalled(shardId, {
            datasetVersion: newVersion,
            stageOnly: true,
            allowNetwork: options?.allowNetwork,
            signal: options?.signal,
            timeoutMs: options?.timeoutMs,
          });

          if (!res.ok) {
            // Rollback only staged new-version data; never delete active working shards
            await this.storage.deleteDatasetVersionData(newVersion);
            await this.storage.putMeta({
              ...previousPack,
              activeDatasetVersion: oldActiveVersion,
              stagedDatasetVersion: null,
              installStatus: oldActiveVersion ? previousPack.installStatus : 'not_installed',
              lastUpdatedAt: this.nowFn(),
            });
            return {
              ok: false,
              activeDatasetVersion: oldActiveVersion,
              previousDatasetVersion: previousPack.previousDatasetVersion ?? null,
              stagedDatasetVersion: null,
              rolledBack: true,
              errorCode: res.errorCode ?? res.status,
              errorDetail: res.errorDetail,
            };
          }

          completed += 1;
          bytesDownloaded += res.gzipBytes;
        }

        // Validate all staged shards match either shard-manifest or packs-manifest before cutover
        const stagedShards = await this.storage.listShards(newVersion);
        for (const st of stagedShards) {
          const mShard = resolveUpdateShardDescriptor(st.shardId);
          if (!mShard || st.checksumSha256 !== mShard.uncompressedSha256) {
            await this.storage.deleteDatasetVersionData(newVersion);
            await this.storage.putMeta({
              ...previousPack,
              activeDatasetVersion: oldActiveVersion,
              stagedDatasetVersion: null,
              installStatus: oldActiveVersion ? previousPack.installStatus : 'not_installed',
              lastUpdatedAt: this.nowFn(),
            });
            return {
              ok: false,
              activeDatasetVersion: oldActiveVersion,
              previousDatasetVersion: previousPack.previousDatasetVersion ?? null,
              stagedDatasetVersion: null,
              rolledBack: true,
              errorCode: 'version_mismatch',
              errorDetail: `Staged shard ${st.shardId} failed manifest checksum validation`,
            };
          }
        }

        // Promote staged shards to decoded
        await this.storage.runImportTransaction(async (tx) => {
          for (const st of stagedShards) {
            await tx.putShard({ ...st, decodeStatus: 'decoded' });
          }
        });
      }

      const finalShards = await this.storage.listShards(newVersion);
      if (packsManifest) {
        const decodedIds = new Set(
          finalShards.filter((s) => s.decodeStatus === 'decoded').map((s) => s.shardId)
        );
        const nowSync = this.nowFn();
        for (const pDef of packsManifest.packs) {
          const installedIds = pDef.requiredShardIds.filter((id) => decodedIds.has(id));
          if (installedIds.length === 0) continue;
          const prevRec = oldActiveVersion
            ? await this.storage.getPack(oldActiveVersion, pDef.packId)
            : undefined;
          if (!prevRec && installedIds.length < pDef.requiredShardIds.length) continue;
          await this.storage.putPack({
            pk: `${newVersion}:${pDef.packId}`,
            packId: pDef.packId,
            datasetVersion: newVersion,
            packVersion: pDef.packVersion,
            packKind: pDef.packKind,
            status: installedIds.length === pDef.requiredShardIds.length ? 'installed' : 'partial',
            requiredShardIds: pDef.requiredShardIds,
            installedShardIds: installedIds,
            dependencies: pDef.dependencies,
            sha256: pDef.sha256,
            installedAt:
              installedIds.length === pDef.requiredShardIds.length
                ? prevRec?.installedAt ?? nowSync
                : null,
            lastUpdatedAt: nowSync,
          });
        }
      }

      const totalAvailable =
        loaded.manifest.entryShards.length + loaded.manifest.inflectionShards.length;
      const allBaseInstalled = await this.areAllBasePacksInstalled(newVersion, packsManifest);
      await this.storage.putMeta({
        key: 'pack_state',
        datasetVersion: newVersion,
        activeDatasetVersion: newVersion,
        previousDatasetVersion: isSameVersion
          ? previousPack.previousDatasetVersion ?? null
          : oldActiveVersion,
        stagedDatasetVersion: null,
        manifestSchemaVersion: loaded.manifest.schemaVersion,
        dbSchemaVersion: this.storage.dbSchemaVersion,
        installStatus:
          finalShards.length === 0
            ? 'not_installed'
            : finalShards.length >= totalAvailable || allBaseInstalled
              ? 'installed_full'
              : 'partial_lazy',
        lastUpdatedAt: this.nowFn(),
        manifestSha256: loaded.manifestSha256,
        progress: {
          totalShards: shardIdsToStage.length,
          completedShards: completed,
          currentShardId: null,
          bytesDownloaded,
          statusMessage: `Activated ${newVersion}`,
        },
      });

      return {
        ok: true,
        activeDatasetVersion: newVersion,
        previousDatasetVersion: isSameVersion
          ? previousPack.previousDatasetVersion ?? null
          : oldActiveVersion,
        stagedDatasetVersion: null,
        rolledBack: false,
      };
    } catch (err) {
      try {
        await this.storage.putMeta({
          ...previousPack,
          activeDatasetVersion: oldActiveVersion,
          stagedDatasetVersion: null,
          installStatus: oldActiveVersion ? previousPack.installStatus : 'not_installed',
          lastUpdatedAt: this.nowFn(),
        });
      } catch {
        // Ignore nested recovery error
      }
      return {
        ok: false,
        activeDatasetVersion: oldActiveVersion,
        previousDatasetVersion: previousPack.previousDatasetVersion ?? null,
        stagedDatasetVersion: null,
        rolledBack: Boolean(oldActiveVersion),
        errorCode: isQuotaExceededError(err) ? 'quota_exceeded' : 'storage_error',
        errorDetail: err instanceof Error ? err.message : String(err),
      };
    } finally {
      this.activeDatasetUpdate = false;
    }
  }

  /**
   * Rolls back `activeDatasetVersion` to `previousDatasetVersion` if a previous working
   * dataset version exists in `LookEngOfflineDictDB`.
   */
  async rollbackDatasetVersion(): Promise<VersionUpdateResult> {
    const pack = await this.getOrInitPackState();
    const prev = pack.previousDatasetVersion ?? null;
    const current = pack.activeDatasetVersion ?? null;
    if (!prev) {
      return {
        ok: false,
        activeDatasetVersion: current,
        previousDatasetVersion: null,
        stagedDatasetVersion: pack.stagedDatasetVersion ?? null,
        rolledBack: false,
        errorCode: 'no_previous_version',
        errorDetail: 'No previous active dataset version recorded for rollback',
      };
    }

    try {
      if (current && current !== prev) {
        await this.storage.deleteDatasetVersionData(current);
      }
      this.memoryManifest = null;
      this.memoryPacksManifest = null;

      const prevShards = await this.storage.listShards(prev);
      const prevManifestMeta = await this.storage.getMeta(`manifest:${prev}`);
      if (prevManifestMeta?.manifest) {
        this.memoryManifest = prevManifestMeta.manifest;
      }
      const prevPacksManifestMeta = await this.storage.getMeta(`packs_manifest:${prev}`);
      let prevPacksManifest: PacksManifest | null = null;
      if (prevPacksManifestMeta?.packsManifest) {
        try {
          prevPacksManifest = parsePacksManifestJson(prevPacksManifestMeta.packsManifest);
          this.memoryPacksManifest = prevPacksManifest;
        } catch {
          prevPacksManifest = null;
        }
      }

      const allBaseInstalled = await this.areAllBasePacksInstalled(prev, prevPacksManifest);
      const totalManifestShards = prevManifestMeta?.manifest
        ? prevManifestMeta.manifest.entryShards.length +
          prevManifestMeta.manifest.inflectionShards.length
        : 0;
      const installStatus =
        prevShards.length === 0
          ? 'not_installed'
          : allBaseInstalled ||
            (totalManifestShards > 0 && prevShards.length >= totalManifestShards)
          ? 'installed_full'
          : 'partial_lazy';

      await this.storage.putMeta({
        key: 'pack_state',
        datasetVersion: prev,
        activeDatasetVersion: prev,
        previousDatasetVersion: null,
        stagedDatasetVersion: null,
        manifestSchemaVersion:
          prevManifestMeta?.manifestSchemaVersion ?? prevPacksManifestMeta?.manifestSchemaVersion,
        dbSchemaVersion: this.storage.dbSchemaVersion,
        installStatus,
        lastUpdatedAt: this.nowFn(),
        manifestSha256: prevManifestMeta?.manifestSha256,
      });

      return {
        ok: true,
        activeDatasetVersion: prev,
        previousDatasetVersion: null,
        stagedDatasetVersion: null,
        rolledBack: true,
      };
    } catch (err) {
      return {
        ok: false,
        activeDatasetVersion: current,
        previousDatasetVersion: prev,
        stagedDatasetVersion: pack.stagedDatasetVersion ?? null,
        rolledBack: false,
        errorCode: 'storage_error',
        errorDetail: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async checkForDatasetUpdate(options?: {
    allowNetwork?: boolean;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<{
    ok: boolean;
    currentVersion: string | null;
    remoteVersion: string | null;
    hasUpdate: boolean;
    totalAvailableShards: number | null;
    availableShardIdsInRemote: string[];
    errorCode?: string;
    errorDetail?: string;
  }> {
    const pack = await this.getOrInitPackState();
    const currentVersion = pack.activeDatasetVersion ?? null;
    const prevPacksMeta = currentVersion
      ? await this.storage.getMeta(`packs_manifest:${currentVersion}`)
      : undefined;

    const loaded = await this.loadManifest({
      forceRefresh: true,
      allowNetwork: options?.allowNetwork ?? true,
      signal: options?.signal,
      timeoutMs: options?.timeoutMs,
    });
    if (!loaded.ok) {
      return {
        ok: false,
        currentVersion,
        remoteVersion: null,
        hasUpdate: false,
        totalAvailableShards: null,
        availableShardIdsInRemote: [],
        errorCode: loaded.reason,
        errorDetail: loaded.detail,
      };
    }

    const packsLoaded = await this.loadPacksManifest({
      forceRefresh: true,
      allowNetwork: options?.allowNetwork ?? true,
      signal: options?.signal,
      timeoutMs: options?.timeoutMs,
    });

    const remoteVersion = loaded.manifest.datasetVersion;
    const remoteShardIds = [
      ...loaded.manifest.entryShards.map((s) => s.shardId),
      ...loaded.manifest.inflectionShards.map((s) => s.shardId),
    ];
    const packsDigestChanged = Boolean(
      packsLoaded.ok &&
        prevPacksMeta?.manifestSha256 &&
        packsLoaded.manifestSha256 &&
        prevPacksMeta.manifestSha256 !== packsLoaded.manifestSha256
    );
    const hasUpdate = Boolean(
      currentVersion &&
        (remoteVersion !== currentVersion ||
          (pack.manifestSha256 &&
            loaded.manifestSha256 &&
            pack.manifestSha256 !== loaded.manifestSha256) ||
          packsDigestChanged)
    );

    return {
      ok: true,
      currentVersion,
      remoteVersion,
      hasUpdate,
      totalAvailableShards: remoteShardIds.length,
      availableShardIdsInRemote: remoteShardIds,
    };
  }

  async clearOfflineDictionary(): Promise<void> {
    this.memoryManifest = null;
    this.inFlightManifest = null;
    this.memoryPacksManifest = null;
    this.inFlightPacksManifest = null;
    this.inFlightShards.clear();
    this.inFlightPackInstalls.clear();
    await this.storage.clearAll();
  }
}

export const offlineDictionaryEngine = new OfflineDictionaryEngine();

export const lookupHeadword = (query: string, options?: LookupEngineOptions) =>
  offlineDictionaryEngine.lookupHeadword(query, options);

export const lookupInflection = (query: string, options?: LookupEngineOptions) =>
  offlineDictionaryEngine.lookupInflection(query, options);

export const ensureShardInstalled = (shardId: string, options?: EnsureShardOptions) =>
  offlineDictionaryEngine.ensureShardInstalled(shardId, options);

export const getInstalledShardStatus = () => offlineDictionaryEngine.getInstalledShardStatus();

export const getDictionaryStorageStats = () =>
  offlineDictionaryEngine.getDictionaryStorageStats();

export const removeInstalledShard = (shardId: string, options?: { datasetVersion?: string }) =>
  offlineDictionaryEngine.removeInstalledShard(shardId, options);

export const getAvailableOfflinePacks = (options?: {
  forceRefresh?: boolean;
  allowNetwork?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
}) => offlineDictionaryEngine.getAvailablePacks(options);

export const resolveOfflinePackInstallPlan = (
  packId: string,
  options?: {
    datasetVersion?: string;
    allowNetwork?: boolean;
    signal?: AbortSignal;
    timeoutMs?: number;
  }
) => offlineDictionaryEngine.resolvePackInstallPlan(packId, options);

export const getOfflinePackStatus = (
  packId: string,
  options?: { allowNetwork?: boolean; signal?: AbortSignal; timeoutMs?: number }
) => offlineDictionaryEngine.getPackStatus(packId, options);

export const listOfflinePacksWithStatus = (options?: {
  allowNetwork?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
}) => offlineDictionaryEngine.listPacksWithStatus(options);

export const installOfflinePack = (packId: string, options?: InstallPackOptions) =>
  offlineDictionaryEngine.installOfflinePack(packId, options);

export const removeOfflinePack = (packId: string, options?: { datasetVersion?: string }) =>
  offlineDictionaryEngine.removeOfflinePack(packId, options);

export const clearOfflineDictionary = () => offlineDictionaryEngine.clearOfflineDictionary();
