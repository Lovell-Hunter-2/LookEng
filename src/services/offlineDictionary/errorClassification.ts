import type { PacksManifest } from './types';

export type OfflineFailureKind =
  | 'missing_offline_pack'
  | 'not_found_in_installed_packs'
  | 'quota_exceeded'
  | 'indexeddb_unavailable'
  | 'pack_integrity_error'
  | 'unexpected_internal_error';

export interface OfflineFailureDetails {
  kind: OfflineFailureKind;
  affectedPackId?: string | null;
  affectedPackName?: string | null;
}

const KNOWN_PACK_DISPLAY_NAMES: Record<string, string> = {
  'core-single-word': 'Gói từ vựng cốt lõi (A–Z)',
  'phrasal-verbs-open': 'Gói Phrasal Verbs mở rộng',
  'expressions-koreader': 'Gói cụm từ & cách diễn đạt',
  'extended-multiword': 'Gói từ ghép & thuật ngữ mở rộng',
  'full-offline-dictionary': 'Trọn bộ từ điển offline',
};

function readErrorChain(err: unknown): Array<{ name: string; message: string; code?: number }> {
  const chain: Array<{ name: string; message: string; code?: number }> = [];
  const seen = new Set<unknown>();
  let current: unknown = err;
  let depth = 0;

  while (current && typeof current === 'object' && !seen.has(current) && depth < 5) {
    seen.add(current);
    depth += 1;
    const obj = current as {
      name?: unknown;
      message?: unknown;
      code?: unknown;
      inner?: unknown;
      cause?: unknown;
    };
    chain.push({
      name: typeof obj.name === 'string' ? obj.name : '',
      message: typeof obj.message === 'string' ? obj.message : '',
      code: typeof obj.code === 'number' ? obj.code : undefined,
    });
    current = obj.inner ?? obj.cause ?? null;
  }

  return chain;
}

export function isAbortError(err: unknown): boolean {
  return readErrorChain(err).some((item) => item.name === 'AbortError');
}

export function isQuotaExceededError(err: unknown): boolean {
  if (!err) return false;
  if (typeof err === 'string') return /quota/i.test(err);
  return readErrorChain(err).some(
    (item) =>
      item.name === 'QuotaExceededError' ||
      item.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      item.code === 22 ||
      /quota/i.test(item.message)
  );
}

export function isIndexedDbUnavailableError(err: unknown): boolean {
  if (!err) return false;
  const text = typeof err === 'string' ? err : '';
  if (
    text &&
    /MissingAPIError|DatabaseClosedError|OpenFailedError|BlockedError|indexeddb.*(unavailable|blocked|disabled|restricted|denied|private|not supported|not available)|backing store/i.test(
      text
    )
  ) {
    return true;
  }

  const unavailableNames = new Set([
    'MissingAPIError',
    'DatabaseClosedError',
    'OpenFailedError',
    'BlockedError',
    'VersionError',
    'SecurityError',
    'InvalidStateError',
    'UnknownError',
  ]);

  return readErrorChain(err).some(
    (item) =>
      unavailableNames.has(item.name) ||
      /MissingAPIError|DatabaseClosedError|OpenFailedError|BlockedError|SecurityError.*indexedDB|indexeddb.*(unavailable|blocked|disabled|restricted|denied|private|not supported|not available)|operation failed for reasons unrelated to the database|backing store/i.test(
        item.message
      )
  );
}

export function classifyStorageExceptionReason(
  err: unknown
): 'aborted' | 'quota_exceeded' | 'storage_unavailable' | 'failed' {
  if (isAbortError(err)) return 'aborted';
  if (isQuotaExceededError(err)) return 'quota_exceeded';
  if (isIndexedDbUnavailableError(err)) return 'storage_unavailable';
  return 'failed';
}

export function resolvePackInfoFromShardId(
  shardId: string | null | undefined,
  packsManifest?: PacksManifest | null,
  explicitPackId?: string | null
): { packId: string | null; packName: string | null } {
  const manifestPacks = packsManifest?.packs ?? [];
  const candidatePackId =
    explicitPackId?.trim() ||
    (shardId && shardId.includes(':') ? shardId.split(':')[0].trim() : null);

  if (shardId && manifestPacks.length > 0) {
    const byShard =
      manifestPacks.find(
        (pack) =>
          pack.packKind === 'base_segment' &&
          (pack.requiredShardIds.includes(shardId) ||
            pack.shards.some((sh) => sh.shardId === shardId))
      ) ??
      manifestPacks.find(
        (pack) =>
          pack.requiredShardIds.includes(shardId) ||
          pack.shards.some((sh) => sh.shardId === shardId)
      );
    if (byShard) {
      return {
        packId: byShard.packId,
        packName: byShard.displayName,
      };
    }
  }

  if (candidatePackId) {
    const byId = manifestPacks.find((pack) => pack.packId === candidatePackId);
    return {
      packId: candidatePackId,
      packName: byId?.displayName ?? KNOWN_PACK_DISPLAY_NAMES[candidatePackId] ?? candidatePackId,
    };
  }

  return { packId: null, packName: null };
}

export function classifyOfflineEngineFailure(params: {
  reason?: string | null;
  status?: 'not_found' | 'unavailable_offline' | 'storage_error' | 'network_error' | 'found';
  affectedPackId?: string | null;
  affectedPackName?: string | null;
}): OfflineFailureDetails {
  const reason = (params.reason ?? '').toLowerCase();

  if (reason === 'storage_unavailable') {
    return { kind: 'indexeddb_unavailable' };
  }

  if (reason === 'quota_exceeded' || reason === 'insufficient_storage') {
    return { kind: 'quota_exceeded' };
  }

  if (reason === 'corrupted' || reason === 'version_mismatch' || reason === 'checksum_drift') {
    return {
      kind: 'pack_integrity_error',
      affectedPackId: params.affectedPackId ?? null,
      affectedPackName: params.affectedPackName ?? null,
    };
  }

  if (
    reason === 'unavailable_offline' ||
    reason === 'shard_not_installed' ||
    reason === 'manifest_unavailable'
  ) {
    return { kind: 'missing_offline_pack' };
  }

  if (reason === 'not_found') {
    return { kind: 'not_found_in_installed_packs' };
  }

  if (params.status === 'storage_error' || reason === 'failed') {
    return { kind: 'unexpected_internal_error' };
  }

  if (params.status === 'unavailable_offline') {
    return { kind: 'missing_offline_pack' };
  }

  return { kind: 'not_found_in_installed_packs' };
}
