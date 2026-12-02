import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { CanonicalEntry, CanonicalInflection } from './mergeCore';

export interface ShardRangeSpec<T> {
  shardId: string;
  prefixStart: string;
  prefixEnd: string;
  minKey: string;
  maxKey: string;
  items: T[];
}

export interface PackagedShardMeta {
  shardId: string;
  kind: 'entries' | 'inflections';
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

const ASCII_ALPHA_START = /^[a-z]/;

/**
 * Computes a deterministic lexicographic routing key for prefix-sharding.
 * - Words starting with ASCII a-z map to their lowercased ASCII letter sequence
 *   (e.g. "a-bomb" -> "abomb", "can't" -> "cant").
 * - Words starting with digits, punctuation, or non-ASCII characters map to
 *   "!" + lowercased key so they cleanly group into the leading "_other" shard
 *   (ASCII '!' = 33 < 'a' = 97).
 */
export function computeRoutingKey(normalizedWord: string): string {
  const norm = normalizedWord.normalize('NFC').trim().toLowerCase();
  if (!norm) return '!';
  if (ASCII_ALPHA_START.test(norm)) {
    const letters = norm.replace(/[^a-z]/g, '');
    return letters || '!';
  }
  return `!${norm}`;
}

export function getPrefixBucket(routeKey: string, depth: number): string {
  if (routeKey.startsWith('!')) return '!';
  return routeKey.slice(0, depth);
}

/**
 * Adaptive balanced prefix sharding:
 * 1. Groups records by 1-char routing prefix ('!', 'a'..'z').
 * 2. Keeps prefixes <= targetMaxRecords as single shards.
 * 3. Splits large 1-char prefixes to 2-char prefixes (and splits hot 2-char prefixes
 *    such as "co", "ge", "ca" to 3-char prefixes), then packs consecutive sibling
 *    prefix groups sequentially without ever splitting an atomic prefix group.
 */
export function buildAdaptivePrefixShards<T>(
  items: readonly T[],
  getKey: (item: T) => string,
  options?: {
    kind?: 'entries' | 'inflections';
    targetMaxRecords?: number;
  }
): ShardRangeSpec<T>[] {
  const kind = options?.kind ?? 'entries';
  const targetMax = options?.targetMaxRecords ?? 1600;
  const prefixTag = kind === 'entries' ? 'e' : 'i';

  if (items.length === 0) return [];

  const decorated = items.map((item) => {
    const norm = getKey(item).normalize('NFC').trim().toLowerCase();
    const routeKey = computeRoutingKey(norm);
    return { item, norm, routeKey };
  });

  decorated.sort((a, b) => {
    if (a.routeKey !== b.routeKey) return a.routeKey < b.routeKey ? -1 : 1;
    return a.norm < b.norm ? -1 : a.norm > b.norm ? 1 : 0;
  });

  // Step 1: Partition into 1-char groups ('!', 'a'..'z')
  const byFirstChar = new Map<string, typeof decorated>();
  for (const d of decorated) {
    const p1 = getPrefixBucket(d.routeKey, 1);
    const list = byFirstChar.get(p1);
    if (list) list.push(d);
    else byFirstChar.set(p1, [d]);
  }

  // Step 2: Build atomic prefix chunks (1-char, 2-char, or 3-char)
  const atomicChunks: Array<{ prefix: string; rows: typeof decorated }> = [];
  const firstChars = [...byFirstChar.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  for (const p1 of firstChars) {
    const group1 = byFirstChar.get(p1)!;
    if (p1 === '!' || group1.length <= targetMax) {
      atomicChunks.push({ prefix: p1, rows: group1 });
      continue;
    }

    const bySecondChar = new Map<string, typeof decorated>();
    for (const d of group1) {
      const p2 = getPrefixBucket(d.routeKey, 2);
      const list = bySecondChar.get(p2);
      if (list) list.push(d);
      else bySecondChar.set(p2, [d]);
    }
    const secondKeys = [...bySecondChar.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    for (const p2 of secondKeys) {
      const group2 = bySecondChar.get(p2)!;
      if (p2.length < 2 || group2.length <= targetMax) {
        atomicChunks.push({ prefix: p2, rows: group2 });
        continue;
      }

      // Split hot 2-char prefix into 3-char sub-prefixes
      const byThirdChar = new Map<string, typeof decorated>();
      for (const d of group2) {
        const p3 = getPrefixBucket(d.routeKey, 3);
        const list = byThirdChar.get(p3);
        if (list) list.push(d);
        else byThirdChar.set(p3, [d]);
      }
      const thirdKeys = [...byThirdChar.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      for (const p3 of thirdKeys) {
        atomicChunks.push({ prefix: p3, rows: byThirdChar.get(p3)! });
      }
    }
  }

  // Step 3: Greedily pack adjacent atomic chunks within the same first char up to targetMax
  const shards: ShardRangeSpec<T>[] = [];
  let currentRows: typeof decorated = [];
  let startPrefix = '';
  let endPrefix = '';
  let currentFirstChar = '';

  const flush = () => {
    if (currentRows.length === 0) return;
    const minKey = currentRows[0].routeKey;
    const maxKey = currentRows[currentRows.length - 1].routeKey;
    const labelStart = startPrefix === '!' ? 'other' : startPrefix;
    const labelEnd = endPrefix === '!' ? 'other' : endPrefix;
    const shardSlug = labelStart === labelEnd ? labelStart : `${labelStart}-${labelEnd}`;
    shards.push({
      shardId: `${prefixTag}-${shardSlug}`,
      prefixStart: startPrefix,
      prefixEnd: endPrefix,
      minKey,
      maxKey,
      items: currentRows.map((r) => r.item),
    });
    currentRows = [];
    startPrefix = '';
    endPrefix = '';
    currentFirstChar = '';
  };

  for (const chunk of atomicChunks) {
    const cFirst = chunk.prefix[0];
    if (
      currentRows.length > 0 &&
      (cFirst !== currentFirstChar || currentRows.length + chunk.rows.length > targetMax)
    ) {
      flush();
    }
    if (currentRows.length === 0) {
      startPrefix = chunk.prefix;
      currentFirstChar = cFirst;
    }
    endPrefix = chunk.prefix;
    currentRows.push(...chunk.rows);
  }
  flush();

  return shards;
}

/**
 * Resolves the unique shard covering a given normalized headword/variant using
 * binary search over monotonic shard.prefixStart bounds.
 */
export function resolveShardForTerm<T extends { prefixStart: string }>(
  shards: readonly T[],
  normalizedTerm: string
): T | null {
  if (shards.length === 0) return null;
  const routeKey = computeRoutingKey(normalizedTerm);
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

export function packageShardGzipJsonl<T>(
  shard: ShardRangeSpec<T>,
  kind: 'entries' | 'inflections'
): {
  meta: PackagedShardMeta;
  gzipBuffer: Buffer;
  jsonlString: string;
} {
  const jsonlString = shard.items.map((item) => JSON.stringify(item)).join('\n') + '\n';
  const rawBuf = Buffer.from(jsonlString, 'utf8');
  // Deterministic gzip (mtime=0 via OS/level default; node zlib gzipSync uses mtime=0 by default on raw buffers or we verify uncompressed SHA-256)
  const gzipBuffer = gzipSync(rawBuf, { level: 9 });
  const uncompressedSha256 = createHash('sha256').update(rawBuf).digest('hex');
  const gzipSha256 = createHash('sha256').update(gzipBuffer).digest('hex');

  return {
    meta: {
      shardId: shard.shardId,
      kind,
      relativePath: `${kind}/${shard.shardId}.jsonl.gz`,
      prefixStart: shard.prefixStart,
      prefixEnd: shard.prefixEnd,
      minKey: shard.minKey,
      maxKey: shard.maxKey,
      recordCount: shard.items.length,
      uncompressedBytes: rawBuf.byteLength,
      gzipBytes: gzipBuffer.byteLength,
      uncompressedSha256,
      gzipSha256,
    },
    gzipBuffer,
    jsonlString,
  };
}

export function verifyPackagedShardRoundTrip(
  gzipBuffer: Buffer,
  expectedMeta: PackagedShardMeta
): { ok: boolean; parsedCount: number } {
  const gzipSha = createHash('sha256').update(gzipBuffer).digest('hex');
  if (gzipSha !== expectedMeta.gzipSha256) {
    return { ok: false, parsedCount: 0 };
  }
  const decompressed = gunzipSync(gzipBuffer);
  const rawSha = createHash('sha256').update(decompressed).digest('hex');
  if (rawSha !== expectedMeta.uncompressedSha256) {
    return { ok: false, parsedCount: 0 };
  }
  const lines = decompressed
    .toString('utf8')
    .split('\n')
    .filter((l) => l.trim().length > 0);
  for (const line of lines) {
    JSON.parse(line);
  }
  return { ok: lines.length === expectedMeta.recordCount, parsedCount: lines.length };
}

export function assertNoSkypediacodeContribution(
  entry: CanonicalEntry,
  inflections: readonly CanonicalInflection[] = []
): void {
  if (entry.containsUnresolvedProvenance) {
    throw new Error(`Entry ${entry.id} has containsUnresolvedProvenance=true`);
  }
  if (entry.legalHoldStatuses.includes('unresolved_ovdp_gplv2_and_hnd_hold')) {
    throw new Error(`Entry ${entry.id} contains skypediacode legal hold status`);
  }
  for (const ref of entry.sourceRefs) {
    if ((ref.sourceRepo as string) === 'skypediacode-en-vi') {
      throw new Error(`Entry ${entry.id} references skypediacode-en-vi`);
    }
  }
  for (const flag of entry.qualityFlags) {
    if (flag.startsWith('SKY-')) {
      throw new Error(`Entry ${entry.id} carries Skypediacode flag ${flag}`);
    }
  }
  for (const sense of entry.senses) {
    for (const vm of sense.vietnameseMeanings) {
      if ((vm.sourceRepo as string) === 'skypediacode-en-vi') {
        throw new Error(`Sense ${sense.id} contains skypediacode meaningVi`);
      }
    }
    for (const ed of sense.englishDefinitions) {
      if ((ed.sourceRepo as string) === 'skypediacode-en-vi') {
        throw new Error(`Sense ${sense.id} contains skypediacode definitionEn`);
      }
    }
    for (const ex of sense.examples) {
      if ((ex.sourceRepo as string) === 'skypediacode-en-vi') {
        throw new Error(`Sense ${sense.id} contains skypediacode example`);
      }
    }
  }
  for (const pron of entry.pronunciations) {
    if (pron.sourceRepos.some((r) => (r as string) === 'skypediacode-en-vi')) {
      throw new Error(`Entry ${entry.id} contains skypediacode pronunciation`);
    }
  }
  for (const infl of inflections) {
    if ((infl.sourceRepo as string) === 'skypediacode-en-vi') {
      throw new Error(`Inflection ${infl.id} references skypediacode-en-vi`);
    }
  }
}
