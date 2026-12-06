import type {
  OfflineCanonicalEntry,
  OfflineCanonicalInflection,
  OwnerPrivateUseOverrideMeta,
  ShardManifestItem,
} from './types';

function hasValidOwnerPrivateUseOverride(raw: unknown): raw is OwnerPrivateUseOverrideMeta {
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

export type ShardCodecErrorCode = 'corrupted' | 'version_mismatch' | 'failed';

export class ShardValidationError extends Error {
  readonly code: ShardCodecErrorCode;

  constructor(code: ShardCodecErrorCode, message: string) {
    super(message);
    this.name = 'ShardValidationError';
    this.code = code;
  }
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new ShardValidationError('failed', 'WebCrypto SHA-256 is unavailable in this environment');
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
  const view = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < view.length; i += 1) {
    hex += view[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export async function decompressGzipBytes(gzBytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new ShardValidationError('failed', 'DecompressionStream("gzip") is unavailable');
  }
  try {
    const copy = new Uint8Array(gzBytes.byteLength);
    copy.set(gzBytes);
    const stream = new Blob([copy.buffer]).stream().pipeThrough(
      new DecompressionStream('gzip')
    );
    const buffer = await new Response(stream).arrayBuffer();
    return new Uint8Array(buffer);
  } catch (err) {
    throw new ShardValidationError(
      'corrupted',
      `Failed to decompress gzip shard: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

function assertCleanCoreEntry(raw: unknown, shardId: string, lineNum: number): OfflineCanonicalEntry {
  if (!raw || typeof raw !== 'object') {
    throw new ShardValidationError('corrupted', `Invalid entry JSON at ${shardId}:${lineNum}`);
  }
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.id !== 'string' ||
    obj.id.trim().length === 0 ||
    typeof obj.headword !== 'string' ||
    obj.headword.trim().length === 0 ||
    typeof obj.normalizedHeadword !== 'string' ||
    obj.normalizedHeadword.trim().length === 0 ||
    !Array.isArray(obj.senses) ||
    !Array.isArray(obj.sourceRefs)
  ) {
    throw new ShardValidationError('corrupted', `Malformed entry fields at ${shardId}:${lineNum}`);
  }
  const privateUseAuthorized = hasValidOwnerPrivateUseOverride(obj.ownerPrivateUseOverride);
  if (obj.containsUnresolvedProvenance === true && !privateUseAuthorized) {
    throw new ShardValidationError(
      'corrupted',
      `Unresolved provenance entry rejected in clean core (${obj.id})`
    );
  }
  if (
    Array.isArray(obj.legalHoldStatuses) &&
    obj.legalHoldStatuses.some(
      (s) =>
        s !== 'cc_by_sa_4_0_compatible' &&
        !(s === 'hold_unresolved_license' && privateUseAuthorized)
    )
  ) {
    throw new ShardValidationError(
      'corrupted',
      `Incompatible legal hold status rejected (${obj.id})`
    );
  }
  for (const ref of obj.sourceRefs) {
    if (!ref || typeof ref !== 'object') {
      throw new ShardValidationError('corrupted', `Malformed sourceRef in ${obj.id} at ${shardId}:${lineNum}`);
    }
    const repo = (ref as { sourceRepo?: string }).sourceRepo;
    if ((repo === 'skypediacode-en-vi' || repo === 'leipzig-glossing-rules') && !privateUseAuthorized) {
      throw new ShardValidationError(
        'corrupted',
        `Excluded source ${repo} rejected (${obj.id})`
      );
    }
  }
  for (const sense of obj.senses) {
    if (!sense || typeof sense !== 'object') {
      throw new ShardValidationError('corrupted', `Malformed sense item in ${obj.id} at ${shardId}:${lineNum}`);
    }
    const sObj = sense as Record<string, unknown>;
    if (Array.isArray(sObj.sourceRefs)) {
      for (const ref of sObj.sourceRefs) {
        if (!ref || typeof ref !== 'object') {
          throw new ShardValidationError('corrupted', `Malformed sense sourceRef in ${obj.id} at ${shardId}:${lineNum}`);
        }
        const repo = (ref as { sourceRepo?: string }).sourceRepo;
        if ((repo === 'skypediacode-en-vi' || repo === 'leipzig-glossing-rules') && !privateUseAuthorized) {
          throw new ShardValidationError(
            'corrupted',
            `Excluded source ${repo} rejected (${obj.id})`
          );
        }
      }
    }
    if (Array.isArray(sObj.vietnameseMeanings)) {
      for (const vm of sObj.vietnameseMeanings) {
        const vmRepo = vm && typeof vm === 'object' ? (vm as { sourceRepo?: string }).sourceRepo : undefined;
        if (
          (vmRepo === 'skypediacode-en-vi' || vmRepo === 'leipzig-glossing-rules') &&
          !privateUseAuthorized
        ) {
          throw new ShardValidationError(
            'corrupted',
            `Excluded source ${vmRepo} rejected (${obj.id})`
          );
        }
      }
    }
    if (Array.isArray(sObj.confidenceProvenance)) {
      for (const cp of sObj.confidenceProvenance) {
        const cpRepo = cp && typeof cp === 'object' ? (cp as { sourceRepo?: string }).sourceRepo : undefined;
        if (
          (cpRepo === 'skypediacode-en-vi' || cpRepo === 'leipzig-glossing-rules') &&
          !privateUseAuthorized
        ) {
          throw new ShardValidationError(
            'corrupted',
            `Excluded source ${cpRepo} rejected (${obj.id})`
          );
        }
      }
    }
  }
  return obj as unknown as OfflineCanonicalEntry;
}

function assertCleanCoreInflection(
  raw: unknown,
  shardId: string,
  lineNum: number
): OfflineCanonicalInflection {
  if (!raw || typeof raw !== 'object') {
    throw new ShardValidationError('corrupted', `Invalid inflection JSON at ${shardId}:${lineNum}`);
  }
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.id !== 'string' ||
    obj.id.trim().length === 0 ||
    typeof obj.normalizedVariant !== 'string' ||
    obj.normalizedVariant.trim().length === 0 ||
    typeof obj.normalizedLemma !== 'string' ||
    obj.normalizedLemma.trim().length === 0 ||
    typeof obj.canonicalEntryId !== 'string' ||
    obj.canonicalEntryId.trim().length === 0 ||
    (obj.qualityTier !== 'canonical' && obj.qualityTier !== 'broad_lookup')
  ) {
    throw new ShardValidationError(
      'corrupted',
      `Malformed inflection fields at ${shardId}:${lineNum}`
    );
  }
  const privateUseAuthorized = hasValidOwnerPrivateUseOverride(obj.ownerPrivateUseOverride);
  if (
    obj.legalHoldStatus !== undefined &&
    obj.legalHoldStatus !== 'cc_by_sa_4_0_compatible' &&
    !(obj.legalHoldStatus === 'hold_unresolved_license' && privateUseAuthorized)
  ) {
    throw new ShardValidationError(
      'corrupted',
      `Incompatible legal hold status rejected (${obj.id})`
    );
  }
  const inflRepo = obj.sourceRepo as string;
  if ((inflRepo === 'skypediacode-en-vi' || inflRepo === 'leipzig-glossing-rules') && !privateUseAuthorized) {
    throw new ShardValidationError(
      'corrupted',
      `Excluded source ${inflRepo} rejected (${obj.id})`
    );
  }
  return obj as unknown as OfflineCanonicalInflection;
}

export async function verifyDecompressAndParseShard(
  gzOrDecodedBytes: Uint8Array,
  shardMeta: ShardManifestItem,
  options?: { alreadyDecompressedByTransport?: boolean }
): Promise<
  | { kind: 'entries'; records: OfflineCanonicalEntry[]; uncompressedBytes: number }
  | { kind: 'inflections'; records: OfflineCanonicalInflection[]; uncompressedBytes: number }
> {
  const isGzipMagic =
    gzOrDecodedBytes.byteLength >= 2 &&
    gzOrDecodedBytes[0] === 0x1f &&
    gzOrDecodedBytes[1] === 0x8b;

  let rawBytes: Uint8Array;
  if (options?.alreadyDecompressedByTransport && !isGzipMagic) {
    rawBytes = gzOrDecodedBytes;
  } else {
    if (gzOrDecodedBytes.byteLength !== shardMeta.gzipBytes) {
      throw new ShardValidationError(
        'corrupted',
        `Gzip byte size mismatch on ${shardMeta.shardId}: expected ${shardMeta.gzipBytes}, got ${gzOrDecodedBytes.byteLength}`
      );
    }
    const actualGzipSha = await sha256Hex(gzOrDecodedBytes);
    if (actualGzipSha !== shardMeta.gzipSha256.toLowerCase()) {
      throw new ShardValidationError(
        'corrupted',
        `Gzip SHA-256 mismatch on ${shardMeta.shardId}: expected ${shardMeta.gzipSha256}, got ${actualGzipSha}`
      );
    }
    rawBytes = await decompressGzipBytes(gzOrDecodedBytes);
  }

  const actualRawSha = await sha256Hex(rawBytes);
  if (actualRawSha !== shardMeta.uncompressedSha256.toLowerCase()) {
    throw new ShardValidationError(
      'corrupted',
      `Uncompressed SHA-256 mismatch on ${shardMeta.shardId}: expected ${shardMeta.uncompressedSha256}, got ${actualRawSha}`
    );
  }
  if (rawBytes.byteLength !== shardMeta.uncompressedBytes) {
    throw new ShardValidationError(
      'corrupted',
      `Uncompressed byte size mismatch on ${shardMeta.shardId}: expected ${shardMeta.uncompressedBytes}, got ${rawBytes.byteLength}`
    );
  }

  const text = new TextDecoder('utf-8', { fatal: true }).decode(rawBytes);
  const lines = text.split('\n').filter((line) => line.trim().length > 0);
  if (lines.length !== shardMeta.recordCount) {
    throw new ShardValidationError(
      'corrupted',
      `Record count mismatch on ${shardMeta.shardId}: expected ${shardMeta.recordCount}, got ${lines.length}`
    );
  }

  if (shardMeta.kind === 'entries') {
    const records: OfflineCanonicalEntry[] = [];
    for (let i = 0; i < lines.length; i += 1) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(lines[i]);
      } catch {
        throw new ShardValidationError(
          'corrupted',
          `Invalid JSONL syntax in ${shardMeta.shardId} line ${i + 1}`
        );
      }
      records.push(assertCleanCoreEntry(parsed, shardMeta.shardId, i + 1));
    }
    return { kind: 'entries', records, uncompressedBytes: rawBytes.byteLength };
  }

  const records: OfflineCanonicalInflection[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(lines[i]);
    } catch {
      throw new ShardValidationError(
        'corrupted',
        `Invalid JSONL syntax in ${shardMeta.shardId} line ${i + 1}`
      );
    }
    records.push(assertCleanCoreInflection(parsed, shardMeta.shardId, i + 1));
  }
  return { kind: 'inflections', records, uncompressedBytes: rawBytes.byteLength };
}
