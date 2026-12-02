import type { ShardManifest, ShardManifestItem } from './types';

const ASCII_ALPHA_START = /^[a-z]/;
const ALLOWED_MANIFEST_SCHEMA = 'lookeng-offline-pack-4b0.v1';

/**
 * Normalizes dictionary queries consistently with LookEng lookup & vocabulary conventions
 * (NFC normalization, smart quote folding, whitespace collapse, lowercasing) without stemming.
 */
export function normalizeDictionaryQuery(raw: string): string {
  if (typeof raw !== 'string') return '';
  return raw
    .normalize('NFC')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/**
 * Computes the deterministic lexicographic routing key matching Phase 4B-0 shard generation:
 * - ASCII [a-z]-leading terms -> lowercased ASCII letters only (e.g. "a-bomb" -> "abomb")
 * - All other terms (symbols, digits, non-ASCII leading) -> "!" + normalized term
 */
export function computeShardRoutingKey(normalizedTerm: string): string {
  const norm = normalizeDictionaryQuery(normalizedTerm);
  if (!norm) return '!';
  if (ASCII_ALPHA_START.test(norm)) {
    const letters = norm.replace(/[^a-z]/g, '');
    return letters || '!';
  }
  return `!${norm}`;
}

/**
 * Resolves the unique manifest shard covering `query` via binary search over monotonic `prefixStart`.
 * Never uses hardcoded word lists.
 */
export function resolveManifestShard(
  shards: readonly ShardManifestItem[],
  query: string
): ShardManifestItem | null {
  if (!Array.isArray(shards) || shards.length === 0) return null;
  const routeKey = computeShardRoutingKey(query);

  let lo = 0;
  let hi = shards.length - 1;
  let matchIdx = 0;

  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (shards[mid].prefixStart <= routeKey) {
      matchIdx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  return shards[matchIdx] ?? null;
}

/**
 * Resolves a manifest relativePath against the configured dictionary asset base URL safely.
 */
export function resolveShardAssetUrl(baseUrl: string, relativePath: string): string {
  const trimmedPath = (relativePath || '').trim().replace(/^\/+/, '');
  if (!trimmedPath || trimmedPath.includes('..') || /^[a-z]+:/i.test(trimmedPath)) {
    throw new Error(`Unsafe or invalid shard relativePath: "${relativePath}"`);
  }
  const cleanBase = (baseUrl || '/dict-pack').replace(/\/+$/, '');
  return `${cleanBase}/${trimmedPath}`;
}

function assertValidShardItem(item: unknown, idx: number, expectedKind: 'entries' | 'inflections'): ShardManifestItem {
  if (!item || typeof item !== 'object') {
    throw new Error(`Invalid shard descriptor at index ${idx}`);
  }
  const obj = item as Record<string, unknown>;
  const reqStrings = [
    'shardId',
    'relativePath',
    'prefixStart',
    'prefixEnd',
    'minKey',
    'maxKey',
    'uncompressedSha256',
    'gzipSha256',
  ] as const;
  for (const field of reqStrings) {
    if (typeof obj[field] !== 'string' || (obj[field] as string).length === 0) {
      throw new Error(`Missing or invalid shard.${field} at index ${idx}`);
    }
  }
  if (obj.kind !== expectedKind) {
    throw new Error(`Unexpected shard kind "${String(obj.kind)}" for ${String(obj.shardId)}`);
  }
  const reqNums = ['recordCount', 'uncompressedBytes', 'gzipBytes'] as const;
  for (const field of reqNums) {
    if (typeof obj[field] !== 'number' || !Number.isFinite(obj[field]) || (obj[field] as number) < 0) {
      throw new Error(`Invalid numeric shard.${field} on ${String(obj.shardId)}`);
    }
  }
  if (!/^[a-f0-9]{64}$/i.test(obj.gzipSha256 as string) || !/^[a-f0-9]{64}$/i.test(obj.uncompressedSha256 as string)) {
    throw new Error(`Invalid SHA-256 hex digest on shard ${String(obj.shardId)}`);
  }
  return obj as unknown as ShardManifestItem;
}

/**
 * Validates and parses a raw shard-manifest.json object.
 */
export function parseManifestJson(raw: unknown): ShardManifest {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Manifest payload is not an object');
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.schemaVersion !== 'string' || obj.schemaVersion !== ALLOWED_MANIFEST_SCHEMA) {
    throw new Error(`Unsupported manifest schemaVersion: ${String(obj.schemaVersion)}`);
  }
  if (typeof obj.datasetVersion !== 'string' || !obj.datasetVersion.trim()) {
    throw new Error('Manifest missing datasetVersion');
  }
  if (typeof obj.license !== 'string' || !obj.license.trim()) {
    throw new Error('Manifest missing license');
  }
  if (!obj.shardingStrategy || typeof obj.shardingStrategy !== 'object') {
    throw new Error('Manifest missing shardingStrategy');
  }
  if (!Array.isArray(obj.entryShards) || obj.entryShards.length === 0) {
    throw new Error('Manifest entryShards must be a non-empty array');
  }
  if (!Array.isArray(obj.inflectionShards) || obj.inflectionShards.length === 0) {
    throw new Error('Manifest inflectionShards must be a non-empty array');
  }

  const entryShards = obj.entryShards.map((item, idx) => assertValidShardItem(item, idx, 'entries'));
  const inflectionShards = obj.inflectionShards.map((item, idx) =>
    assertValidShardItem(item, idx, 'inflections')
  );

  for (let i = 1; i < entryShards.length; i += 1) {
    if (entryShards[i].prefixStart <= entryShards[i - 1].prefixStart) {
      throw new Error(`Non-monotonic entryShards prefixStart at ${entryShards[i].shardId}`);
    }
  }
  for (let i = 1; i < inflectionShards.length; i += 1) {
    if (inflectionShards[i].prefixStart <= inflectionShards[i - 1].prefixStart) {
      throw new Error(`Non-monotonic inflectionShards prefixStart at ${inflectionShards[i].shardId}`);
    }
  }

  return {
    schemaVersion: obj.schemaVersion,
    datasetVersion: obj.datasetVersion,
    license: obj.license,
    shardingStrategy: obj.shardingStrategy as ShardManifest['shardingStrategy'],
    benchmarkSummary: (obj.benchmarkSummary as Record<string, unknown> | undefined) ?? undefined,
    entryShards,
    inflectionShards,
  };
}
