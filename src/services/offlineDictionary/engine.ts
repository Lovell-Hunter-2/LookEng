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
  normalizeDictionaryQuery,
  parseManifestJson,
  resolveManifestShard,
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
  LookupEngineOptions,
  OfflineCanonicalEntry,
  OfflineDictEntryRecord,
  OfflineDictInflectionRecord,
  OfflineDictMetaRecord,
  OfflineDictShardRecord,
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

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string; code?: number };
  if (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22) {
    return true;
  }
  return typeof e.message === 'string' && /quota/i.test(e.message);
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  return (err as { name?: string }).name === 'AbortError';
}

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
  private readonly inFlightShards = new Map<string, Promise<EnsureShardResult>>();
  private readonly activeShardOperations = new Map<string, number>();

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

    if (!forceRefresh && this.memoryManifest) {
      const pack = await this.storage.getMeta('pack_state');
      return {
        ok: true,
        manifest: this.memoryManifest,
        manifestSha256: pack?.manifestSha256 ?? '',
      };
    }

    if (!forceRefresh) {
      const pack = await this.storage.getMeta('pack_state');
      const cachedVersion = pack?.activeDatasetVersion ?? pack?.datasetVersion;
      if (cachedVersion) {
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

  private async resolveActiveDatasetAndManifest(options?: {
    allowNetwork?: boolean;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<
    | { ok: true; datasetVersion: string; manifest: ShardManifest }
    | { ok: false; reason: 'unavailable_offline' | 'corrupted' | 'aborted' | 'failed'; detail: string }
  > {
    const pack = await this.storage.getMeta('pack_state');
    if (pack?.activeDatasetVersion) {
      const cached = await this.storage.getMeta(`manifest:${pack.activeDatasetVersion}`);
      if (cached?.manifest) {
        try {
          const validated = parseManifestJson(cached.manifest);
          this.memoryManifest = validated;
          return { ok: true, datasetVersion: pack.activeDatasetVersion, manifest: validated };
        } catch {
          // Continue to loadManifest
        }
      }
    }
    const loaded = await this.loadManifest(options);
    if (!loaded.ok) return loaded;
    return {
      ok: true,
      datasetVersion: pack?.activeDatasetVersion ?? loaded.manifest.datasetVersion,
      manifest: loaded.manifest,
    };
  }

  /**
   * Ensures a single manifest shard is installed in `LookEngOfflineDictDB`, deduplicating
   * concurrent requests, verifying checksums & decompression, enforcing quota preflight,
   * and importing transactionally without partial state.
   */
  async ensureShardInstalled(
    shardId: string,
    options?: EnsureShardOptions
  ): Promise<EnsureShardResult> {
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
        kind: shardId.startsWith('i-') ? 'inflections' : 'entries',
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
    const targetVersion = options?.datasetVersion ?? manifest.datasetVersion;
    if (targetVersion !== manifest.datasetVersion) {
      return {
        ok: false,
        status: 'version_mismatch',
        shardId,
        kind: shardId.startsWith('i-') ? 'inflections' : 'entries',
        datasetVersion: targetVersion,
        fromCache: false,
        recordCount: 0,
        gzipBytes: 0,
        storageSizeBytes: 0,
        errorCode: 'version_mismatch',
        errorDetail: `Requested datasetVersion "${targetVersion}" does not match manifest "${manifest.datasetVersion}"`,
      };
    }

    const shardMeta = this.findManifestShardById(manifest, shardId);
    if (!shardMeta) {
      return {
        ok: false,
        status: 'failed',
        shardId,
        kind: shardId.startsWith('i-') ? 'inflections' : 'entries',
        datasetVersion: targetVersion,
        fromCache: false,
        recordCount: 0,
        gzipBytes: 0,
        storageSizeBytes: 0,
        errorCode: 'unknown_shard',
        errorDetail: `Shard "${shardId}" does not exist in manifest ${targetVersion}`,
      };
    }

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
      await this.storage.touchShardAccess(targetVersion, shardId, this.nowFn());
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
          kind: shardMeta.kind,
          datasetVersion: targetVersion,
          relativePath: shardMeta.relativePath,
          prefixStart: shardMeta.prefixStart,
          prefixEnd: shardMeta.prefixEnd,
          minKey: shardMeta.minKey,
          maxKey: shardMeta.maxKey,
          compressionFormat: manifest.shardingStrategy.compression,
          decodeStatus: options?.stageOnly ? 'staged' : 'decoded',
          recordCount: decoded.records.length,
          checksumSha256: shardMeta.uncompressedSha256,
          gzipSha256: shardMeta.gzipSha256,
          uncompressedBytes: shardMeta.uncompressedBytes,
          gzipBytes: shardMeta.gzipBytes,
          storageSizeBytes,
          installedAt: now,
          lastAccessedAt: now,
          pinned: options?.pinned ?? false,
        };

        await this.storage.runImportTransaction(async (tx) => {
          if (decoded.kind === 'entries') {
            await tx.deleteEntriesByShard(targetVersion, shardId);
            const rows: OfflineDictEntryRecord[] = decoded.records.map((rec) => ({
              ...rec,
              pk: `${targetVersion}:${rec.id}`,
              datasetVersion: targetVersion,
              shardId,
            }));
            await tx.putEntries(rows);
          } else {
            await tx.deleteInflectionsByShard(targetVersion, shardId);
            const rows: OfflineDictInflectionRecord[] = decoded.records.map((rec) => ({
              ...rec,
              pk: `${targetVersion}:${rec.id}`,
              datasetVersion: targetVersion,
              shardId,
            }));
            await tx.putInflections(rows);
          }
          await tx.putShard(shardRecord);
        });

        if (!options?.stageOnly) {
          const pack = await this.getOrInitPackState();
          const allShards = await this.storage.listShards(targetVersion);
          const totalManifestShards =
            manifest.entryShards.length + manifest.inflectionShards.length;
          await this.storage.putMeta({
            ...pack,
            datasetVersion: targetVersion,
            activeDatasetVersion: pack.activeDatasetVersion ?? targetVersion,
            manifestSchemaVersion: manifest.schemaVersion,
            dbSchemaVersion: this.storage.dbSchemaVersion,
            installStatus:
              allShards.length >= totalManifestShards ? 'installed_full' : 'partial_lazy',
            lastUpdatedAt: now,
            manifestSha256: loaded.manifestSha256 || pack.manifestSha256,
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

    const { datasetVersion, manifest } = resolved;
    const targetShard = resolveManifestShard(manifest.entryShards, normalizedQuery);
    if (!targetShard) {
      return {
        ok: false,
        matchKind: 'none',
        reason: 'failed',
        query: trimmedRaw,
        normalizedQuery,
        datasetVersion,
        shardId: null,
        shardStatus: null,
        requiredBytes: null,
        errorDetail: 'Unable to map normalized query to any manifest entry shard',
      };
    }

    let shardInstalledJustNow = false;
    let installedShard = await this.storage.getShard(datasetVersion, targetShard.shardId);

    if (!installedShard || installedShard.decodeStatus !== 'decoded') {
      const lazyInstall = options?.lazyInstall ?? true;
      if (!lazyInstall || options?.allowNetwork === false || !this.isOnlineFn()) {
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
        return {
          ok: false,
          matchKind: 'none',
          reason:
            installRes.errorCode === 'aborted'
              ? 'aborted'
              : reasonMap[installRes.status] ?? 'failed',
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
          errorDetail: installRes.errorDetail,
        };
      }
      shardInstalledJustNow = !installRes.fromCache;
      installedShard = await this.storage.getShard(datasetVersion, targetShard.shardId);
    }

    const entries = await this.withShardLock(datasetVersion, targetShard.shardId, async () => {
      await this.storage.touchShardAccess(datasetVersion, targetShard.shardId, this.nowFn());
      return this.storage.queryEntriesByNormalizedHeadword(datasetVersion, normalizedQuery);
    });

    if (entries.length === 0) {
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

    // Preserve exact query case preference first if caller typed uppercase (e.g. "Bush" vs "bush")
    const hasExplicitUppercase = trimmedRaw !== normalizedQuery;
    const sortedEntries: OfflineCanonicalEntry[] = [...entries]
      .map(({ pk: _pk, datasetVersion: _dv, shardId: _sid, ...canonical }) => canonical)
      .sort((a, b) => {
        if (hasExplicitUppercase) {
          const aExact = a.headword === trimmedRaw || a.displayForms.includes(trimmedRaw) ? 0 : 1;
          const bExact = b.headword === trimmedRaw || b.displayForms.includes(trimmedRaw) ? 0 : 1;
          if (aExact !== bExact) return aExact - bExact;
        }
        const aProper = a.partOfSpeech === 'proper_noun' ? 0 : 1;
        const bProper = b.partOfSpeech === 'proper_noun' ? 0 : 1;
        if (hasExplicitUppercase && aProper !== bProper) return aProper - bProper;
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
      shardId: targetShard.shardId,
      shardInstalledJustNow,
      entries: sortedEntries,
      hasCaseCollisions: distinctDisplayForms.size > 1,
      hasProperNoun,
    };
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

    const { datasetVersion, manifest } = resolved;
    const targetShard = resolveManifestShard(manifest.inflectionShards, normalizedQuery);
    if (!targetShard) {
      return {
        ok: false,
        matchKind: 'none',
        reason: 'failed',
        query: trimmedRaw,
        normalizedQuery,
        datasetVersion,
        inflectionShardId: null,
        shardStatus: null,
        requiredBytes: null,
        errorDetail: 'Unable to map normalized query to any manifest inflection shard',
      };
    }

    let inflectionShardInstalledJustNow = false;
    const installedShard = await this.storage.getShard(datasetVersion, targetShard.shardId);
    if (!installedShard || installedShard.decodeStatus !== 'decoded') {
      const lazyInstall = options?.lazyInstall ?? true;
      if (!lazyInstall || options?.allowNetwork === false || !this.isOnlineFn()) {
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
        return {
          ok: false,
          matchKind: 'none',
          reason:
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
              : 'failed',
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
          errorDetail: installRes.errorDetail,
        };
      }
      inflectionShardInstalledJustNow = !installRes.fromCache;
    }

    const records = await this.withShardLock(datasetVersion, targetShard.shardId, async () => {
      await this.storage.touchShardAccess(datasetVersion, targetShard.shardId, this.nowFn());
      return this.storage.queryInflectionsByNormalizedVariant(datasetVersion, normalizedQuery);
    });

    if (records.length === 0) {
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

        const lemmaShard = resolveManifestShard(manifest.entryShards, item.normalizedLemma);
        if (!lemmaShard) continue;

        let entryRec = await this.storage.queryEntryByCanonicalId(
          datasetVersion,
          item.canonicalEntryId
        );

        if (!entryRec) {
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
            await this.storage.touchShardAccess(datasetVersion, lemmaShard.shardId, this.nowFn());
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
      inflectionShardId: targetShard.shardId,
      inflectionShardInstalledJustNow,
      canonicalMatches,
      broadLookupMatches,
      resolvedEntries,
      unresolvedLemmaShards,
    };
  }

  async getInstalledShardStatus(): Promise<InstalledShardStatusSummary> {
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
   * while protecting shards currently undergoing imports or lookups.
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
      if (sh.pinned && !options?.includePinned) {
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
   * Stages a new dataset version alongside the currently active dataset without overwriting
   * active working shards, validates every staged shard, and atomically activates or rolls back.
   */
  async stageAndActivateDatasetUpdate(
    shardIdsToStage: string[],
    options?: { allowNetwork?: boolean; signal?: AbortSignal; timeoutMs?: number }
  ): Promise<VersionUpdateResult> {
    const previousPack = await this.getOrInitPackState();
    const oldActiveVersion = previousPack.activeDatasetVersion ?? null;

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

    const newVersion = loaded.manifest.datasetVersion;
    if (oldActiveVersion && newVersion === oldActiveVersion && loaded.manifestSha256 === previousPack.manifestSha256) {
      return {
        ok: true,
        activeDatasetVersion: oldActiveVersion,
        previousDatasetVersion: previousPack.previousDatasetVersion ?? null,
        stagedDatasetVersion: null,
        rolledBack: false,
      };
    }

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
        if (!isSameVersion) {
          await this.storage.deleteDatasetVersionData(newVersion);
        }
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

    // Validate all staged shards match manifest before cutover
    const stagedShards = await this.storage.listShards(newVersion);
    for (const st of stagedShards) {
      const mShard = this.findManifestShardById(loaded.manifest, st.shardId);
      if (!mShard || st.checksumSha256 !== mShard.uncompressedSha256) {
        if (!isSameVersion) {
          await this.storage.deleteDatasetVersionData(newVersion);
        }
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

    const totalAvailable =
      loaded.manifest.entryShards.length + loaded.manifest.inflectionShards.length;
    await this.storage.putMeta({
      key: 'pack_state',
      datasetVersion: newVersion,
      activeDatasetVersion: newVersion,
      previousDatasetVersion: oldActiveVersion,
      stagedDatasetVersion: null,
      manifestSchemaVersion: loaded.manifest.schemaVersion,
      dbSchemaVersion: this.storage.dbSchemaVersion,
      installStatus: stagedShards.length >= totalAvailable ? 'installed_full' : 'partial_lazy',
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
      previousDatasetVersion: oldActiveVersion,
      stagedDatasetVersion: null,
      rolledBack: false,
    };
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

    if (current && current !== prev) {
      await this.storage.deleteDatasetVersionData(current);
    }
    this.memoryManifest = null;

    const prevShards = await this.storage.listShards(prev);
    const prevManifestMeta = await this.storage.getMeta(`manifest:${prev}`);
    if (prevManifestMeta?.manifest) {
      this.memoryManifest = prevManifestMeta.manifest;
    }

    await this.storage.putMeta({
      key: 'pack_state',
      datasetVersion: prev,
      activeDatasetVersion: prev,
      previousDatasetVersion: null,
      stagedDatasetVersion: null,
      manifestSchemaVersion: prevManifestMeta?.manifestSchemaVersion,
      dbSchemaVersion: this.storage.dbSchemaVersion,
      installStatus: prevShards.length > 0 ? 'partial_lazy' : 'not_installed',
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

    const remoteVersion = loaded.manifest.datasetVersion;
    const remoteShardIds = [
      ...loaded.manifest.entryShards.map((s) => s.shardId),
      ...loaded.manifest.inflectionShards.map((s) => s.shardId),
    ];
    const hasUpdate = Boolean(
      currentVersion &&
        (remoteVersion !== currentVersion ||
          (pack.manifestSha256 && loaded.manifestSha256 && pack.manifestSha256 !== loaded.manifestSha256))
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
    this.inFlightShards.clear();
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

export const clearOfflineDictionary = () => offlineDictionaryEngine.clearOfflineDictionary();
