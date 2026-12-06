import { SOURCE_ELIGIBILITY_REGISTRY } from './multiSourceMerge';
import type {
  DeferredPackCategory,
  OfflinePackDefinition,
  OwnerPrivateUseOverrideMeta,
  PackAttributionMeta,
  PackShardManifestItem,
  PacksManifest,
  ShardManifest,
  ShardManifestItem,
} from './types';

function isValidOwnerPrivateUseOverride(raw: unknown): raw is OwnerPrivateUseOverrideMeta {
  if (!raw || typeof raw !== 'object') return false;
  const o = raw as Record<string, unknown>;
  return (
    o.authorizedByOwner === true &&
    o.scope === 'private_personal_use_only' &&
    o.publicRedistributionApproved === false &&
    typeof o.heldSource === 'string' &&
    o.heldSource.trim().length > 0 &&
    typeof o.upstreamHoldStatus === 'string' &&
    o.upstreamHoldStatus.trim().length > 0 &&
    typeof o.reason === 'string' &&
    o.reason.trim().length > 0
  );
}

const ASCII_ALPHA_START = /^[a-z]/;
const ALLOWED_MANIFEST_SCHEMA = 'lookeng-offline-pack-4b0.v1';
const ALLOWED_PACKS_MANIFEST_SCHEMA = 'lookeng-offline-packs-4b3b.v1';
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;
const PACK_ID_RE = /^[a-z0-9-]+$/;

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
  if (!SHA256_HEX_RE.test(obj.gzipSha256 as string) || !SHA256_HEX_RE.test(obj.uncompressedSha256 as string)) {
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

  const seenEntryShardIds = new Set<string>();
  for (let i = 0; i < entryShards.length; i += 1) {
    if (seenEntryShardIds.has(entryShards[i].shardId)) {
      throw new Error(`Duplicate entry shardId "${entryShards[i].shardId}" in manifest`);
    }
    seenEntryShardIds.add(entryShards[i].shardId);
    if (i > 0 && entryShards[i].prefixStart <= entryShards[i - 1].prefixStart) {
      throw new Error(`Non-monotonic entryShards prefixStart at ${entryShards[i].shardId}`);
    }
  }
  const seenInflectionShardIds = new Set<string>();
  for (let i = 0; i < inflectionShards.length; i += 1) {
    if (seenEntryShardIds.has(inflectionShards[i].shardId) || seenInflectionShardIds.has(inflectionShards[i].shardId)) {
      throw new Error(`Duplicate inflection shardId "${inflectionShards[i].shardId}" in manifest`);
    }
    seenInflectionShardIds.add(inflectionShards[i].shardId);
    if (i > 0 && inflectionShards[i].prefixStart <= inflectionShards[i - 1].prefixStart) {
      throw new Error(`Non-monotonic inflectionShards prefixStart at ${inflectionShards[i].shardId}`);
    }
  }

  if (
    obj.ownerPrivateUseOverride !== undefined &&
    obj.ownerPrivateUseOverride !== null &&
    !isValidOwnerPrivateUseOverride(obj.ownerPrivateUseOverride)
  ) {
    throw new Error('Manifest has invalid ownerPrivateUseOverride metadata');
  }

  return {
    schemaVersion: obj.schemaVersion,
    datasetVersion: obj.datasetVersion,
    license: obj.license,
    ...(obj.ownerPrivateUseOverride
      ? { ownerPrivateUseOverride: obj.ownerPrivateUseOverride as OwnerPrivateUseOverrideMeta }
      : {}),
    ...(Array.isArray(obj.privateUsePromotedHolds)
      ? { privateUsePromotedHolds: [...(obj.privateUsePromotedHolds as string[])] }
      : {}),
    shardingStrategy: obj.shardingStrategy as ShardManifest['shardingStrategy'],
    benchmarkSummary: (obj.benchmarkSummary as Record<string, unknown> | undefined) ?? undefined,
    entryShards,
    inflectionShards,
  };
}

function assertValidPackAttribution(raw: unknown, context: string): PackAttributionMeta {
  if (!raw || typeof raw !== 'object') {
    throw new Error(`Missing attribution object on ${context}`);
  }
  const obj = raw as Record<string, unknown>;
  if (obj.license !== 'CC BY-SA 4.0') {
    throw new Error(`Invalid attribution license on ${context}`);
  }
  if (typeof obj.attributionNotice !== 'string' || !obj.attributionNotice.trim()) {
    throw new Error(`Missing attributionNotice on ${context}`);
  }
  if (!Array.isArray(obj.excludedSources)) {
    throw new Error(`Missing excludedSources on ${context}`);
  }
  if (!Array.isArray(obj.sources) || obj.sources.length === 0) {
    throw new Error(`Missing sources on ${context}`);
  }
  const hasValidOverride = isValidOwnerPrivateUseOverride(obj.ownerPrivateUseOverride);
  if (
    obj.ownerPrivateUseOverride !== undefined &&
    obj.ownerPrivateUseOverride !== null &&
    !hasValidOverride
  ) {
    throw new Error(`Invalid ownerPrivateUseOverride on ${context}`);
  }
  for (const s of obj.sources) {
    if (!s || typeof s !== 'object') {
      throw new Error(`Invalid attribution source item on ${context}`);
    }
    const src = s as Record<string, unknown>;
    const isPromotedSky =
      src.repo === 'skypediacode-en-vi' &&
      hasValidOverride &&
      src.privateUseOverride === true &&
      src.publicRedistributionApproved === false;
    const reg =
      typeof src.repo === 'string' ? SOURCE_ELIGIBILITY_REGISTRY[src.repo] : undefined;
    const isPublicEligible = reg?.status === 'eligible_production';
    if (!isPublicEligible && !isPromotedSky) {
      throw new Error(`Disallowed attribution repo "${String(src.repo)}" on ${context}`);
    }
    if (
      typeof src.name !== 'string' ||
      !src.name.trim() ||
      typeof src.url !== 'string' ||
      !src.url.trim() ||
      typeof src.license !== 'string' ||
      !src.license.trim()
    ) {
      throw new Error(`Incomplete attribution source item on ${context}`);
    }
  }
  return obj as unknown as PackAttributionMeta;
}

function assertValidPackShardItem(item: unknown, idx: number, expectedPackId: string): PackShardManifestItem {
  if (!item || typeof item !== 'object') {
    throw new Error(`Invalid pack shard descriptor at index ${idx}`);
  }
  const obj = item as Record<string, unknown>;
  const kind = obj.kind;
  if (kind !== 'entries' && kind !== 'inflections') {
    throw new Error(`Invalid pack shard kind "${String(kind)}" at index ${idx}`);
  }
  const base = assertValidShardItem(item, idx, kind);
  if (typeof obj.packId !== 'string' || obj.packId !== expectedPackId) {
    throw new Error(`Pack shard ${base.shardId} packId mismatch (${String(obj.packId)} !== ${expectedPackId})`);
  }
  if (!base.relativePath.startsWith(`packs/${expectedPackId}/`) || !base.relativePath.endsWith('.jsonl.gz')) {
    throw new Error(`Invalid pack shard relativePath "${base.relativePath}" on ${base.shardId}`);
  }
  if (base.recordCount < 1 || base.uncompressedBytes < 1 || base.gzipBytes < 1) {
    throw new Error(`Pack shard ${base.shardId} must have positive counts and byte sizes`);
  }
  return base as PackShardManifestItem;
}

/**
 * Resolves transitive pack dependencies in deterministic post-order (dependencies before dependents),
 * deduplicating shared packs and shard descriptors while detecting cycles or missing pack references.
 */
export function resolvePackDependencies(
  manifest: Pick<PacksManifest, 'packs'>,
  packId: string
): {
  orderedPacks: OfflinePackDefinition[];
  orderedPackIds: string[];
  uniqueShardIds: string[];
  uniqueShards: PackShardManifestItem[];
} {
  const byId = new Map<string, OfflinePackDefinition>();
  for (const p of manifest.packs) {
    byId.set(p.packId, p);
  }
  if (!byId.has(packId)) {
    throw new Error(`Unknown offline dictionary pack: "${packId}"`);
  }

  const orderedPacks: OfflinePackDefinition[] = [];
  const visited = new Set<string>();
  const visiting = new Set<string>();

  const dfs = (id: string) => {
    if (visited.has(id)) return;
    if (visiting.has(id)) {
      throw new Error(`Circular pack dependency detected at "${id}"`);
    }
    const def = byId.get(id);
    if (!def) {
      throw new Error(`Missing dependency pack "${id}" referenced from "${packId}"`);
    }
    visiting.add(id);
    for (const depId of def.dependencies) {
      dfs(depId);
    }
    visiting.delete(id);
    visited.add(id);
    orderedPacks.push(def);
  };

  dfs(packId);

  const uniqueShards: PackShardManifestItem[] = [];
  const seenShardIds = new Set<string>();
  for (const p of orderedPacks) {
    for (const sh of p.shards) {
      if (!seenShardIds.has(sh.shardId)) {
        seenShardIds.add(sh.shardId);
        uniqueShards.push(sh);
      }
    }
  }

  return {
    orderedPacks,
    orderedPackIds: orderedPacks.map((p) => p.packId),
    uniqueShardIds: [...seenShardIds],
    uniqueShards,
  };
}

/**
 * Validates and parses a raw `packs-manifest.json` production manifest (Phase 4B-3B).
 */
export function parsePacksManifestJson(raw: unknown): PacksManifest {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Packs manifest payload is not an object');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== ALLOWED_PACKS_MANIFEST_SCHEMA) {
    throw new Error(`Unsupported packs manifest schemaVersion: ${String(obj.schemaVersion)}`);
  }
  if (typeof obj.datasetVersion !== 'string' || !obj.datasetVersion.trim()) {
    throw new Error('Packs manifest missing datasetVersion');
  }
  if (typeof obj.packVersion !== 'string' || !obj.packVersion.trim()) {
    throw new Error('Packs manifest missing packVersion');
  }
  if (obj.license !== 'CC BY-SA 4.0') {
    throw new Error(`Unsupported packs manifest license: ${String(obj.license)}`);
  }
  if (obj.activePayloadFormat !== 'canonical_entry_jsonl_gz') {
    throw new Error(`Unsupported packs activePayloadFormat: ${String(obj.activePayloadFormat)}`);
  }

  const attribution = assertValidPackAttribution(obj.attribution, 'packs-manifest');
  if (!obj.sizeEstimationMethodology || typeof obj.sizeEstimationMethodology !== 'object') {
    throw new Error('Packs manifest missing sizeEstimationMethodology');
  }
  const sem = obj.sizeEstimationMethodology as Record<string, unknown>;
  for (const k of ['compressedSizeBytes', 'uncompressedSizeBytes', 'estimatedStorageSizeBytes']) {
    if (typeof sem[k] !== 'string' || !(sem[k] as string).trim()) {
      throw new Error(`Packs manifest sizeEstimationMethodology missing ${k}`);
    }
  }

  if (!Array.isArray(obj.packs) || obj.packs.length === 0) {
    throw new Error('Packs manifest packs must be a non-empty array');
  }

  const seenPackIds = new Set<string>();
  const seenBaseShardIds = new Set<string>();
  const parsedPacks: OfflinePackDefinition[] = [];

  for (let i = 0; i < obj.packs.length; i += 1) {
    const rawPack = obj.packs[i];
    if (!rawPack || typeof rawPack !== 'object') {
      throw new Error(`Invalid pack entry at index ${i}`);
    }
    const p = rawPack as Record<string, unknown>;
    if (typeof p.packId !== 'string' || !PACK_ID_RE.test(p.packId)) {
      throw new Error(`Invalid packId at index ${i}: ${String(p.packId)}`);
    }
    if (seenPackIds.has(p.packId)) {
      throw new Error(`Duplicate packId in manifest: ${p.packId}`);
    }
    seenPackIds.add(p.packId);

    const reqStrings = [
      'displayName',
      'description',
      'classificationRule',
      'classificationConfidence',
      'datasetVersion',
      'packVersion',
    ] as const;
    for (const k of reqStrings) {
      if (typeof p[k] !== 'string' || !(p[k] as string).trim()) {
        throw new Error(`Pack ${p.packId} missing ${k}`);
      }
    }
    if (p.datasetVersion !== obj.datasetVersion) {
      throw new Error(`Pack ${p.packId} datasetVersion mismatch with root manifest`);
    }
    if (p.license !== 'CC BY-SA 4.0') {
      throw new Error(`Pack ${p.packId} invalid license`);
    }
    if (typeof p.recommendedDefault !== 'boolean') {
      throw new Error(`Pack ${p.packId} missing boolean recommendedDefault`);
    }
    if (p.packKind !== 'base_segment' && p.packKind !== 'composite_bundle') {
      throw new Error(`Pack ${p.packId} invalid packKind: ${String(p.packKind)}`);
    }
    if (typeof p.sha256 !== 'string' || !SHA256_HEX_RE.test(p.sha256)) {
      throw new Error(`Pack ${p.packId} invalid sha256 digest`);
    }

    const numFields = [
      'entryCount',
      'senseCount',
      'inflectionCount',
      'compressedSizeBytes',
      'uncompressedSizeBytes',
      'estimatedStorageSizeBytes',
      'shardCount',
    ] as const;
    for (const nf of numFields) {
      if (typeof p[nf] !== 'number' || !Number.isFinite(p[nf]) || (p[nf] as number) < 0) {
        throw new Error(`Pack ${p.packId} invalid numeric ${nf}`);
      }
    }
    if ((p.compressedSizeBytes as number) < 1 || (p.uncompressedSizeBytes as number) < 1) {
      throw new Error(`Pack ${p.packId} must have positive byte sizes`);
    }
    if (!Array.isArray(p.requiredShardIds) || p.requiredShardIds.length === 0) {
      throw new Error(`Pack ${p.packId} requiredShardIds must be non-empty`);
    }
    if (
      p.requiredShardIds.some((id) => typeof id !== 'string' || !id.trim()) ||
      new Set(p.requiredShardIds as string[]).size !== p.requiredShardIds.length
    ) {
      throw new Error(`Pack ${p.packId} requiredShardIds contains invalid or duplicate shardId`);
    }
    if (!Array.isArray(p.dependencies)) {
      throw new Error(`Pack ${p.packId} dependencies must be an array`);
    }
    if (
      p.dependencies.some((id) => typeof id !== 'string' || !id.trim() || id === p.packId) ||
      new Set(p.dependencies as string[]).size !== p.dependencies.length
    ) {
      throw new Error(`Pack ${p.packId} dependencies contains invalid, self, or duplicate packId`);
    }
    if (!Array.isArray(p.shards)) {
      throw new Error(`Pack ${p.packId} shards must be an array`);
    }

    const packAttribution = assertValidPackAttribution(p.attribution, `pack:${p.packId}`);
    const shards = p.shards.map((s, sIdx) => assertValidPackShardItem(s, sIdx, p.packId as string));

    if (p.packKind === 'base_segment') {
      if (shards.length === 0) {
        throw new Error(`Base pack ${p.packId} must include inline shards`);
      }
      for (const sh of shards) {
        if (seenBaseShardIds.has(sh.shardId)) {
          throw new Error(`Duplicate shardId "${sh.shardId}" across base packs`);
        }
        seenBaseShardIds.add(sh.shardId);
      }
      const shardIdsFromItems = shards.map((s) => s.shardId);
      const reqIds = p.requiredShardIds as string[];
      if (
        shardIdsFromItems.length !== reqIds.length ||
        shardIdsFromItems.some((id, idx) => id !== reqIds[idx])
      ) {
        throw new Error(`Base pack ${p.packId} requiredShardIds does not match inline shards`);
      }
    } else {
      if (shards.length !== 0) {
        throw new Error(`Composite pack ${p.packId} must not duplicate inline shards`);
      }
      if ((p.dependencies as unknown[]).length === 0) {
        throw new Error(`Composite pack ${p.packId} must declare dependencies`);
      }
    }

    if ((p.shardCount as number) !== (p.requiredShardIds as string[]).length) {
      throw new Error(`Pack ${p.packId} shardCount !== requiredShardIds.length`);
    }

    parsedPacks.push({
      packId: p.packId,
      displayName: p.displayName as string,
      description: p.description as string,
      packKind: p.packKind,
      classificationRule: p.classificationRule as string,
      classificationConfidence: p.classificationConfidence as string,
      recommendedDefault: p.recommendedDefault as boolean,
      datasetVersion: p.datasetVersion as string,
      packVersion: p.packVersion as string,
      license: p.license as string,
      entryCount: p.entryCount as number,
      senseCount: p.senseCount as number,
      inflectionCount: p.inflectionCount as number,
      requiredShardIds: [...(p.requiredShardIds as string[])],
      dependencies: [...(p.dependencies as string[])],
      compressedSizeBytes: p.compressedSizeBytes as number,
      uncompressedSizeBytes: p.uncompressedSizeBytes as number,
      estimatedStorageSizeBytes: p.estimatedStorageSizeBytes as number,
      shardCount: p.shardCount as number,
      sha256: p.sha256 as string,
      attribution: packAttribution,
      shards,
    });
  }

  // Validate acyclic dependency resolution and exact requiredShardIds coverage on composite packs
  for (const pack of parsedPacks) {
    const resolved = resolvePackDependencies({ packs: parsedPacks }, pack.packId);
    const reqSet = new Set(pack.requiredShardIds);
    const resolvedSet = new Set(resolved.uniqueShardIds);
    if (
      reqSet.size !== resolvedSet.size ||
      pack.requiredShardIds.some((id) => !resolvedSet.has(id))
    ) {
      throw new Error(
        `Pack ${pack.packId} requiredShardIds does not match transitive resolved shards`
      );
    }
  }

  const deferredCategories: DeferredPackCategory[] = [];
  if (obj.deferredCategories !== undefined) {
    if (!Array.isArray(obj.deferredCategories)) {
      throw new Error('Packs manifest deferredCategories must be an array');
    }
    for (let i = 0; i < obj.deferredCategories.length; i += 1) {
      const cat = obj.deferredCategories[i];
      if (!cat || typeof cat !== 'object') {
        throw new Error(`Packs manifest deferredCategories[${i}] is invalid`);
      }
      deferredCategories.push(cat as DeferredPackCategory);
    }
  }

  if (
    obj.privatePersonalUsePromotion !== undefined &&
    obj.privatePersonalUsePromotion !== null &&
    !isValidOwnerPrivateUseOverride(obj.privatePersonalUsePromotion)
  ) {
    throw new Error('Packs manifest contains invalid privatePersonalUsePromotion metadata');
  }

  return {
    schemaVersion: ALLOWED_PACKS_MANIFEST_SCHEMA,
    datasetVersion: obj.datasetVersion,
    packVersion: obj.packVersion,
    license: obj.license,
    activePayloadFormat: obj.activePayloadFormat,
    ...(obj.privatePersonalUsePromotion
      ? {
          privatePersonalUsePromotion:
            obj.privatePersonalUsePromotion as OwnerPrivateUseOverrideMeta,
        }
      : {}),
    attribution,
    sizeEstimationMethodology: sem as PacksManifest['sizeEstimationMethodology'],
    packs: parsedPacks,
    deferredCategories,
  };
}
