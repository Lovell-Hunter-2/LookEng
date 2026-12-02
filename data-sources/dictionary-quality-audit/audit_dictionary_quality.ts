#!/usr/bin/env tsx
/**
 * LookEng PWA — Phase 4C-1: Read-Only Dictionary Data Quality Audit
 * ===================================================================
 * Standalone, deterministic, streaming audit script inspecting the
 * production offline dictionary dataset in `public/dict-pack/`.
 *
 * Strictly READ-ONLY against `public/dict-pack/`, `data-sources/`, and `TraTuDB`.
 * Outputs reproducible audit artifacts into `data-sources/dictionary-quality-audit/`:
 *   - QUALITY_METRICS.json
 *   - ISSUE_SAMPLES.jsonl
 *   - AUDIT_REPORT.md
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import zlib from 'node:zlib';

const ROOT_DIR = process.cwd();
const DICT_PACK_DIR = path.join(ROOT_DIR, 'public', 'dict-pack');
const PACKS_MANIFEST_PATH = path.join(DICT_PACK_DIR, 'packs-manifest.json');
const SHARD_MANIFEST_PATH = path.join(DICT_PACK_DIR, 'shard-manifest.json');
const OUT_DIR = path.join(ROOT_DIR, 'data-sources', 'dictionary-quality-audit');

const ALLOWED_REPOS = new Set(['thichhoc-dict', 'koreader-en-vi']);
const ALLOWED_LEGAL_HOLD = 'cc_by_sa_4_0_compatible';
const VALID_POS = new Set([
  'noun',
  'proper_noun',
  'verb',
  'phrasal_verb',
  'adjective',
  'adverb',
  'pronoun',
  'preposition',
  'conjunction',
  'interjection',
  'determiner',
  'numeral',
  'idiom',
  'phrase',
  'abbreviation',
  'prefix',
  'suffix',
  'affix',
  'particle',
  'article',
  'other',
]);

const PARTICLES_STRICT = new Set([
  'about', 'across', 'after', 'ahead', 'along', 'apart', 'around', 'aside',
  'away', 'back', 'behind', 'by', 'down', 'forth', 'forward', 'in', 'into',
  'off', 'on', 'out', 'over', 'round', 'through', 'to', 'together', 'under',
  'up', 'upon',
]);

const ASCII_ALPHA_START = /^[a-z]/;
const HTML_TAG_RE = /<[a-zA-Z/][^>]*>/;
const BRAILLE_RE = /[\u2800-\u28FF]/;
const CONTROL_CHAR_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/;
const MOJIBAKE_RE = /(?:\uFFFD|Ã[\x80-\xBF]|Â[\x80-\xBF]|â€[œž™˜¦“”])/;
const VI_DIACRITIC_RE = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;
const TAXONOMIC_PREFIX_RE = /^(genus|family|order|suborder|superfamily|subfamily|tribe|phylum|subphylum|class|subclass|kingdom|division)\s+[a-z]/i;
const ENCYCLOPEDIC_NUM_RE = /^\d+(st|nd|rd|th)?\s+[a-z]/i;

const MAX_SAMPLES_PER_ISSUE = 15;

export type AuditSeverity = 'Critical' | 'High' | 'Medium' | 'Low' | 'Needs review';
export type ConfidenceLevel = 'verified_schema_or_data' | 'heuristic_high' | 'heuristic_medium';

export interface IssueSampleRecord {
  issueType: string;
  severity: AuditSeverity;
  confidence: ConfidenceLevel;
  packId: string;
  shardId: string;
  recordKind: 'entry' | 'sense' | 'inflection' | 'manifest';
  recordId: string;
  headword?: string;
  partOfSpeech?: string | null;
  description: string;
  flagReason: string;
  snippet?: Record<string, unknown>;
}

interface ShardDescriptor {
  shardId: string;
  packId?: string;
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

interface PackDescriptor {
  packId: string;
  displayName: string;
  packKind: 'base_segment' | 'composite_bundle';
  requiredShardIds: string[];
  dependencies: string[];
  entryCount: number;
  senseCount: number;
  inflectionCount: number;
  compressedSizeBytes: number;
  uncompressedSizeBytes: number;
  attribution: {
    license: string;
    excludedSources: string[];
    sources: Array<{ repo: string; name: string; url: string; license: string }>;
  };
  shards: ShardDescriptor[];
}

interface PacksManifestJson {
  schemaVersion: string;
  datasetVersion: string;
  packVersion: string;
  license: string;
  packs: PackDescriptor[];
}

interface ShardManifestJson {
  schemaVersion: string;
  datasetVersion: string;
  license: string;
  entryShards: ShardDescriptor[];
  inflectionShards: ShardDescriptor[];
}

interface EntryRefCompact {
  norm: string;
  headword: string;
  pos: string | null;
  packId: string;
  shardId: string;
  recordType: string;
}

function normalizeQuery(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function computeRoutingKey(normalizedTerm: string): string {
  const norm = normalizeQuery(normalizedTerm);
  if (!norm) return '!';
  if (ASCII_ALPHA_START.test(norm)) {
    const letters = norm.replace(/[^a-z]/g, '');
    return letters || '!';
  }
  return `!${norm}`;
}

function sha256File(filePath: string): string {
  const h = crypto.createHash('sha256');
  const buf = fs.readFileSync(filePath);
  h.update(buf);
  return h.digest('hex');
}

function sha256Buffer(buf: Uint8Array): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function hasUnbalancedParens(text: string): boolean {
  let round = 0;
  let square = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '(') round += 1;
    else if (ch === ')') {
      round -= 1;
      if (round < 0) return true;
    } else if (ch === '[') square += 1;
    else if (ch === ']') {
      square -= 1;
      if (square < 0) return true;
    }
  }
  return round !== 0 || square !== 0;
}

function looksMostlyEnglishInMeaningVi(meaningVi: string): boolean {
  const cleaned = meaningVi
    .replace(/^\([^)]+\)\s*/, '')
    .trim();
  if (!cleaned) return false;
  if (VI_DIACRITIC_RE.test(cleaned)) return false;
  // Require at least 3 ASCII alphabetic words of length >= 2 to reduce false positives on single loanwords ("vitamin A", "radio")
  const words = cleaned.split(/\s+/).filter((w) => /^[a-zA-Z]{2,}[.,;:!?]?$/.test(w));
  if (words.length < 3) return false;
  const totalWords = cleaned.split(/\s+/).length;
  return words.length / totalWords >= 0.8;
}

function detectViPosParentheticalMismatch(pos: string | null, meaningVi: string): string | null {
  if (!pos) return null;
  const lower = meaningVi.toLowerCase();
  const markerMap: Array<{ pattern: RegExp; expectedPos: string[]; label: string }> = [
    { pattern: /^\s*\((?:n|noun|danh từ)\)/, expectedPos: ['noun', 'proper_noun'], label: 'noun_marker' },
    { pattern: /^\s*\((?:v|verb|động từ|ngoại động từ|nội động từ)\)/, expectedPos: ['verb', 'phrasal_verb'], label: 'verb_marker' },
    { pattern: /^\s*\((?:adj|adjective|tính từ)\)/, expectedPos: ['adjective'], label: 'adj_marker' },
    { pattern: /^\s*\((?:adv|adverb|trạng từ|phó từ)\)/, expectedPos: ['adverb'], label: 'adv_marker' },
    { pattern: /^\s*\((?:thành ngữ|idiom)\)/, expectedPos: ['idiom', 'phrase'], label: 'idiom_marker' },
  ];
  for (const m of markerMap) {
    if (m.pattern.test(lower) && !m.expectedPos.includes(pos)) {
      return m.label;
    }
  }
  return null;
}

async function streamJsonlGz(
  absPath: string,
  verifyMeta: ShardDescriptor,
  onRecord: (obj: Record<string, unknown>, lineNumber: number) => void
): Promise<{ actualRecordCount: number; actualRawBytes: number; gzShaOk: boolean; rawShaOk: boolean; jsonErrors: number }> {
  const gzBytes = fs.readFileSync(absPath);
  const gzShaOk =
    gzBytes.byteLength === verifyMeta.gzipBytes &&
    sha256Buffer(gzBytes) === verifyMeta.gzipSha256;

  const rawHash = crypto.createHash('sha256');
  let actualRawBytes = 0;
  let actualRecordCount = 0;
  let jsonErrors = 0;

  const gunzip = zlib.createGunzip();
  const rs = fs.createReadStream(absPath, { highWaterMark: 256 * 1024 });

  gunzip.on('data', (chunk: Buffer) => {
    rawHash.update(chunk);
    actualRawBytes += chunk.byteLength;
  });

  const piped = rs.pipe(gunzip);
  const rl = readline.createInterface({
    input: piped,
    crlfDelay: Infinity,
  });

  let lineNumber = 0;
  for await (const line of rl) {
    lineNumber += 1;
    if (!line.trim()) continue;
    actualRecordCount += 1;
    try {
      const parsed = JSON.parse(line) as Record<string, unknown>;
      onRecord(parsed, lineNumber);
    } catch {
      jsonErrors += 1;
    }
  }

  const rawShaOk =
    actualRawBytes === verifyMeta.uncompressedBytes &&
    rawHash.digest('hex') === verifyMeta.uncompressedSha256;

  return { actualRecordCount, actualRawBytes, gzShaOk, rawShaOk, jsonErrors };
}

class SampleCollector {
  private readonly buckets = new Map<string, IssueSampleRecord[]>();
  readonly totalCounts = new Map<string, number>();

  record(sample: IssueSampleRecord): void {
    this.totalCounts.set(sample.issueType, (this.totalCounts.get(sample.issueType) ?? 0) + 1);
    const list = this.buckets.get(sample.issueType) ?? [];
    if (list.length < MAX_SAMPLES_PER_ISSUE) {
      list.push(sample);
      this.buckets.set(sample.issueType, list);
    }
  }

  allSamples(): IssueSampleRecord[] {
    const out: IssueSampleRecord[] = [];
    const sortedKeys = Array.from(this.buckets.keys()).sort();
    for (const k of sortedKeys) {
      out.push(...(this.buckets.get(k) ?? []));
    }
    return out;
  }
}

async function runAudit(): Promise<void> {
  const startedAt = new Date().toISOString();
  const packsManifestRaw = fs.readFileSync(PACKS_MANIFEST_PATH, 'utf8');
  const shardManifestRaw = fs.readFileSync(SHARD_MANIFEST_PATH, 'utf8');
  const packsManifest = JSON.parse(packsManifestRaw) as PacksManifestJson;
  const shardManifest = JSON.parse(shardManifestRaw) as ShardManifestJson;

  const samples = new SampleCollector();

  const entryIndex = new Map<string, EntryRefCompact>();
  const senseIdSeen = new Set<string>();
  const inflectionIdSeen = new Set<string>();

  // Cross-entry collision maps
  const normHeadwordToEntryIds = new Map<string, string[]>();
  const normHeadwordPosToEntryIds = new Map<string, string[]>();
  const routingKeyToNorms = new Map<string, Set<string>>();

  // Pack-level attribution tracking
  const packActualRepos = new Map<string, Set<string>>();
  const packDeclaredStats = new Map<string, {
    entries: number;
    senses: number;
    inflections: number;
    shards: number;
  }>();

  // Group A: Structural integrity counters
  let totalEntries = 0;
  let lexicalEntries = 0;
  let attributionMetaEntries = 0;
  let totalSenses = 0;
  let totalInflections = 0;
  let duplicateEntryIds = 0;
  let duplicateSenseIds = 0;
  let duplicateInflectionIds = 0;
  let missingEntryRequiredFields = 0;
  let normalizedHeadwordMismatches = 0;
  let zeroSenseLexicalEntries = 0;
  let invalidPosValues = 0;
  let nullPosEntries = 0;
  let nullPosLexicalEntries = 0;
  let unresolvedProvenanceEntries = 0;
  let invalidLegalHoldEntries = 0;
  let invalidLicenseEntries = 0;
  let jsonParseErrors = 0;
  let shardIntegrityFailures = 0;
  let nonAsciiOrWhitespaceTrimIssues = 0;
  let entriesWithBothMeaningAndDefEmpty = 0;
  let entriesWithExamples = 0;
  let totalExamplesCount = 0;

  // Group B: Duplicates & normalization
  const dupNormHeadwordSamePosGroups: Array<{ key: string; ids: string[] }> = [];
  const caseCollisionGroups: Array<{ norm: string; forms: string[] }> = [];
  let punctuationOrSymbolOnlyHeadwords = 0;
  let crossPackNormalizedHeadwordOverlaps = 0;
  let multiSpaceOrEdgeSpaceHeadwords = 0;
  let smartQuoteHeadwords = 0;
  let nonAsciiHeadwords = 0;

  // Group C: Meaning & POS quality
  let emptyMeaningViSenses = 0;
  let emptyMeaningViWithDefEnSenses = 0;
  let emptyMeaningViAndDefEnSenses = 0;
  let shortMeaningViSenses = 0; // <= 2 chars
  let selfEchoMeaningSenses = 0; // isSelfEchoMeaning or exact match with headword
  let duplicateSensesWithinEntry = 0;
  let englishInMeaningViSenses = 0;
  let unaccentedViFlagEntries = 0;
  let unaccentedViFlagSenses = 0;
  let posParentheticalMismatchSenses = 0;
  let crossSourcePosDisagreementEntries = 0;
  let htmlTagInTextSenses = 0;
  let controlCharInTextSenses = 0;
  let mojibakeInTextSenses = 0;
  let brailleInTextSenses = 0;
  let unbalancedParensSenses = 0;
  let ellipsisTruncatedSenses = 0;
  let ipaConflictEntries = 0;
  let entriesWithIpa = 0;
  let entriesWithSyntheticG2p = 0;
  let entriesWithDefinitionEn = 0;
  let sensesWithDefinitionEn = 0;

  const posCounts = new Map<string, number>();
  const entryFlagCounts = new Map<string, number>();
  const senseFlagCounts = new Map<string, number>();

  // Group D: Inflection quality
  let brokenInflectionEntryRefs = 0;
  let mismatchedInflectionLemma = 0;
  let mismatchedVariantNorm = 0;
  let mismatchedLemmaNorm = 0;
  let selfMappingInflections = 0; // normalizedVariant === normalizedLemma
  let canonicalInflections = 0;
  let broadLookupInflections = 0;
  let invalidInflectionLegalHold = 0;
  let invalidInflectionRepo = 0;
  let brailleInInflectionVariant = 0;
  const inflExactTupleSeen = new Set<string>();
  let exactDuplicateInflections = 0;
  const inflPairKeySeen = new Set<string>();
  let sameVariantSameEntryDuplicates = 0;
  const variantToLemmasCanonical = new Map<string, Set<string>>();
  const variantToLemmasBroad = new Map<string, Set<string>>();
  const inflectionVariantTypeCounts = new Map<string, number>();

  // Group E: Source attribution & provenance
  let missingEntrySourceRefs = 0;
  let missingSenseSourceRefs = 0;
  let skypediacodeLeaks = 0;
  let invalidSourceRefRepo = 0;
  let entryVsSenseRepoMismatch = 0;
  let pronRepoMismatch = 0;
  let emptyConfidenceProvenance = 0;
  let packAttributionExcessSources = 0;

  const sourceBreakdown = {
    thichhocOnly: 0,
    koreaderOnly: 0,
    bothSources: 0,
    otherOrEmpty: 0,
  };

  // Group F: Multiword entries
  let singleWordEntries = 0;
  let multiwordEntries = 0;
  const multiwordByWordCount = new Map<number, number>();
  const multiwordByPos = new Map<string, number>();
  const multiwordByPack = new Map<string, number>();
  let multiwordTaxonomicNoun = 0;
  let multiwordEncyclopedicNumeric = 0;
  let multiwordPhrasalStrictParticle = 0;
  let multiwordVerbOther = 0;
  let koreaderPhraseContractionsOrAbbr = 0;
  let koreaderPhraseSentenceOrProverb = 0;
  let koreaderPhraseOther = 0;
  let multiwordHyphenatedSingleTokens = 0;

  const basePacks = packsManifest.packs.filter((p) => p.packKind === 'base_segment');

  // 1. Audit prefix-sharded representation (shard-manifest.json) integrity metadata
  let prefixManifestEntriesTotal = 0;
  let prefixManifestInflectionsTotal = 0;
  for (const sh of shardManifest.entryShards) {
    const abs = path.join(DICT_PACK_DIR, sh.relativePath);
    if (!fs.existsSync(abs)) {
      shardIntegrityFailures += 1;
      samples.record({
        issueType: 'missing_prefix_shard',
        severity: 'Critical',
        confidence: 'verified_schema_or_data',
        packId: 'prefix-manifest',
        shardId: sh.shardId,
        recordKind: 'manifest',
        recordId: sh.shardId,
        description: `Prefix shard missing on disk: ${sh.relativePath}`,
        flagReason: 'File listed in shard-manifest.json does not exist in public/dict-pack/',
      });
      continue;
    }
    const diskBuf = fs.readFileSync(abs);
    if (diskBuf.byteLength !== sh.gzipBytes || sha256Buffer(diskBuf) !== sh.gzipSha256) {
      shardIntegrityFailures += 1;
      samples.record({
        issueType: 'prefix_shard_checksum_mismatch',
        severity: 'Critical',
        confidence: 'verified_schema_or_data',
        packId: 'prefix-manifest',
        shardId: sh.shardId,
        recordKind: 'manifest',
        recordId: sh.shardId,
        description: `Prefix shard ${sh.shardId} failed gzip size/SHA-256 check`,
        flagReason: 'gzipBytes or gzipSha256 mismatch',
      });
    }
    prefixManifestEntriesTotal += sh.recordCount;
  }
  for (const sh of shardManifest.inflectionShards) {
    const abs = path.join(DICT_PACK_DIR, sh.relativePath);
    if (!fs.existsSync(abs)) {
      shardIntegrityFailures += 1;
      continue;
    }
    const diskBuf = fs.readFileSync(abs);
    if (diskBuf.byteLength !== sh.gzipBytes || sha256Buffer(diskBuf) !== sh.gzipSha256) {
      shardIntegrityFailures += 1;
    }
    prefixManifestInflectionsTotal += sh.recordCount;
  }

  // 2. Stream all entry shards across base packs
  const inflectionShardTasks: Array<{ packId: string; shard: ShardDescriptor }> = [];

  for (const pack of basePacks) {
    const reposUsed = new Set<string>();
    packActualRepos.set(pack.packId, reposUsed);
    let pEntries = 0;
    let pSenses = 0;
    let pInflections = 0;

    for (const sh of pack.shards) {
      if (sh.kind === 'inflections') {
        inflectionShardTasks.push({ packId: pack.packId, shard: sh });
        continue;
      }

      const abs = path.join(DICT_PACK_DIR, sh.relativePath);
      if (!fs.existsSync(abs)) {
        shardIntegrityFailures += 1;
        samples.record({
          issueType: 'missing_pack_shard',
          severity: 'Critical',
          confidence: 'verified_schema_or_data',
          packId: pack.packId,
          shardId: sh.shardId,
          recordKind: 'manifest',
          recordId: sh.shardId,
          description: `Pack shard missing on disk: ${sh.relativePath}`,
          flagReason: 'Shard file declared in packs-manifest.json missing',
        });
        continue;
      }

      const streamRes = await streamJsonlGz(abs, sh, (obj, lineNo) => {
        totalEntries += 1;
        pEntries += 1;

        const id = typeof obj.id === 'string' ? obj.id : '';
        const recordType = typeof obj.recordType === 'string' ? obj.recordType : '';
        const headword = typeof obj.headword === 'string' ? obj.headword : '';
        const normHeadword = typeof obj.normalizedHeadword === 'string' ? obj.normalizedHeadword : '';
        const pos = typeof obj.partOfSpeech === 'string' ? obj.partOfSpeech : obj.partOfSpeech === null ? null : String(obj.partOfSpeech);

        if (recordType === 'attribution_meta') attributionMetaEntries += 1;
        else if (recordType === 'lexical') lexicalEntries += 1;

        if (!id || !headword.trim() || !normHeadword.trim() || !Array.isArray(obj.senses) || !Array.isArray(obj.sourceRefs)) {
          missingEntryRequiredFields += 1;
          samples.record({
            issueType: 'entry_missing_required_fields',
            severity: 'Critical',
            confidence: 'verified_schema_or_data',
            packId: pack.packId,
            shardId: sh.shardId,
            recordKind: 'entry',
            recordId: id || `line:${lineNo}`,
            headword,
            partOfSpeech: pos,
            description: 'Entry missing required schema fields (id, headword, normalizedHeadword, senses, sourceRefs)',
            flagReason: 'Failed core structural validation',
          });
          return;
        }

        if (entryIndex.has(id)) {
          duplicateEntryIds += 1;
          samples.record({
            issueType: 'duplicate_entry_id',
            severity: 'Critical',
            confidence: 'verified_schema_or_data',
            packId: pack.packId,
            shardId: sh.shardId,
            recordKind: 'entry',
            recordId: id,
            headword,
            partOfSpeech: pos,
            description: `Duplicate canonical entry ID "${id}" across shards`,
            flagReason: 'Primary key collision on entry.id',
          });
        } else {
          entryIndex.set(id, {
            norm: normHeadword,
            headword,
            pos,
            packId: pack.packId,
            shardId: sh.shardId,
            recordType,
          });
        }

        const expectedNorm = normalizeQuery(headword);
        if (expectedNorm !== normHeadword) {
          normalizedHeadwordMismatches += 1;
          samples.record({
            issueType: 'normalized_headword_mismatch',
            severity: 'High',
            confidence: 'verified_schema_or_data',
            packId: pack.packId,
            shardId: sh.shardId,
            recordKind: 'entry',
            recordId: id,
            headword,
            partOfSpeech: pos,
            description: `normalizedHeadword "${normHeadword}" != normalizeQuery("${headword}") = "${expectedNorm}"`,
            flagReason: 'Lookup normalization mismatch',
          });
        }

        if (headword !== headword.trim() || /\s{2,}/.test(headword)) {
          multiSpaceOrEdgeSpaceHeadwords += 1;
          nonAsciiOrWhitespaceTrimIssues += 1;
          samples.record({
            issueType: 'headword_irregular_whitespace',
            severity: 'Low',
            confidence: 'verified_schema_or_data',
            packId: pack.packId,
            shardId: sh.shardId,
            recordKind: 'entry',
            recordId: id,
            headword,
            partOfSpeech: pos,
            description: `Headword has leading/trailing or consecutive whitespace: ${JSON.stringify(headword)}`,
            flagReason: 'Whitespace irregularity',
          });
        }
        if (/[’‘“”]/.test(headword)) {
          smartQuoteHeadwords += 1;
        }
        if (/[^\x00-\x7F]/.test(headword)) {
          nonAsciiHeadwords += 1;
        }
        if (recordType === 'lexical' && !/[a-zA-Z]/.test(headword)) {
          punctuationOrSymbolOnlyHeadwords += 1;
        }

        // Cross-entry collision maps (lexical entries)
        if (recordType === 'lexical') {
          const hwIds = normHeadwordToEntryIds.get(normHeadword) ?? [];
          hwIds.push(id);
          normHeadwordToEntryIds.set(normHeadword, hwIds);

          const hwPosKey = `${normHeadword}::${pos ?? 'null'}`;
          const hwPosIds = normHeadwordPosToEntryIds.get(hwPosKey) ?? [];
          hwPosIds.push(id);
          normHeadwordPosToEntryIds.set(hwPosKey, hwPosIds);

          const rk = computeRoutingKey(normHeadword);
          const rkSet = routingKeyToNorms.get(rk) ?? new Set<string>();
          rkSet.add(normHeadword);
          routingKeyToNorms.set(rk, rkSet);
        }

        // POS counts
        const posKey = pos ?? 'null';
        posCounts.set(posKey, (posCounts.get(posKey) ?? 0) + 1);
        if (pos === null) {
          nullPosEntries += 1;
          if (recordType === 'lexical') {
            nullPosLexicalEntries += 1;
            samples.record({
              issueType: 'null_part_of_speech',
              severity: 'Medium',
              confidence: 'verified_schema_or_data',
              packId: pack.packId,
              shardId: sh.shardId,
              recordKind: 'entry',
              recordId: id,
              headword,
              partOfSpeech: null,
              description: `Lexical entry "${headword}" has partOfSpeech = null`,
              flagReason: 'Untagged POS',
            });
          }
        } else if (!VALID_POS.has(pos)) {
          invalidPosValues += 1;
          samples.record({
            issueType: 'invalid_part_of_speech',
            severity: 'High',
            confidence: 'verified_schema_or_data',
            packId: pack.packId,
            shardId: sh.shardId,
            recordKind: 'entry',
            recordId: id,
            headword,
            partOfSpeech: pos,
            description: `Unexpected partOfSpeech value "${pos}"`,
            flagReason: 'POS outside OfflineCanonicalPos enum',
          });
        }

        // Legal hold, license, flags
        if (obj.containsUnresolvedProvenance === true) {
          unresolvedProvenanceEntries += 1;
        }
        const lhs = Array.isArray(obj.legalHoldStatuses) ? (obj.legalHoldStatuses as unknown[]) : [];
        if (lhs.length === 0 || lhs.some((s) => s !== ALLOWED_LEGAL_HOLD)) {
          invalidLegalHoldEntries += 1;
        }
        if (obj.license !== 'CC BY-SA 4.0') {
          invalidLicenseEntries += 1;
        }

        const qFlags = Array.isArray(obj.qualityFlags) ? (obj.qualityFlags as string[]) : [];
        for (const fl of qFlags) {
          entryFlagCounts.set(fl, (entryFlagCounts.get(fl) ?? 0) + 1);
        }
        if (qFlags.includes('THI-05_UNACCENTED_VIETNAMESE')) unaccentedViFlagEntries += 1;
        if (qFlags.includes('MRG-04_CROSS_SOURCE_POS_DISAGREEMENT')) crossSourcePosDisagreementEntries += 1;
        if (qFlags.includes('MRG-01_IPA_DIALECT_OR_VARIANT_CONFLICT')) ipaConflictEntries += 1;

        // Pronunciations
        const prons = Array.isArray(obj.pronunciations) ? (obj.pronunciations as Array<Record<string, unknown>>) : [];
        if (prons.length > 0) entriesWithIpa += 1;
        if (prons.some((p) => p.isSyntheticG2P === true)) entriesWithSyntheticG2p += 1;

        // SourceRefs & Provenance
        const entryRepos = new Set<string>();
        const sRefs = obj.sourceRefs as Array<Record<string, unknown>>;
        if (sRefs.length === 0) {
          missingEntrySourceRefs += 1;
        }
        for (const sr of sRefs) {
          const repo = typeof sr?.sourceRepo === 'string' ? sr.sourceRepo : '';
          if (repo === 'skypediacode-en-vi') skypediacodeLeaks += 1;
          if (!ALLOWED_REPOS.has(repo)) {
            invalidSourceRefRepo += 1;
          } else {
            entryRepos.add(repo);
            reposUsed.add(repo);
          }
        }
        if (entryRepos.has('thichhoc-dict') && entryRepos.has('koreader-en-vi')) sourceBreakdown.bothSources += 1;
        else if (entryRepos.has('thichhoc-dict')) sourceBreakdown.thichhocOnly += 1;
        else if (entryRepos.has('koreader-en-vi')) sourceBreakdown.koreaderOnly += 1;
        else sourceBreakdown.otherOrEmpty += 1;

        for (const p of prons) {
          const pRepos = Array.isArray(p.sourceRepos) ? (p.sourceRepos as string[]) : [];
          for (const pr of pRepos) {
            if (pr === 'skypediacode-en-vi') skypediacodeLeaks += 1;
            if (!ALLOWED_REPOS.has(pr) || !entryRepos.has(pr)) {
              pronRepoMismatch += 1;
            }
          }
        }

        // Senses analysis
        const senses = obj.senses as Array<Record<string, unknown>>;
        if (recordType === 'lexical' && senses.length === 0) {
          zeroSenseLexicalEntries += 1;
          samples.record({
            issueType: 'zero_sense_lexical_entry',
            severity: 'High',
            confidence: 'verified_schema_or_data',
            packId: pack.packId,
            shardId: sh.shardId,
            recordKind: 'entry',
            recordId: id,
            headword,
            partOfSpeech: pos,
            description: `Lexical entry "${headword}" has 0 senses`,
            flagReason: 'senses[] is empty',
          });
        }

        let entryHasUsableMeaning = false;
        let entryHasDefEn = false;
        let entryHasExample = false;
        const senseSignatureMap = new Map<string, number>();

        for (const sense of senses) {
          totalSenses += 1;
          pSenses += 1;

          const sid = typeof sense.id === 'string' ? sense.id : '';
          if (!sid) {
            missingEntryRequiredFields += 1;
          } else if (senseIdSeen.has(sid)) {
            duplicateSenseIds += 1;
            samples.record({
              issueType: 'duplicate_sense_id',
              severity: 'Critical',
              confidence: 'verified_schema_or_data',
              packId: pack.packId,
              shardId: sh.shardId,
              recordKind: 'sense',
              recordId: sid,
              headword,
              partOfSpeech: pos,
              description: `Duplicate sense ID "${sid}"`,
              flagReason: 'Primary key collision on sense.id',
            });
          } else {
            senseIdSeen.add(sid);
          }

          const sFlags = Array.isArray(sense.qualityFlags) ? (sense.qualityFlags as string[]) : [];
          for (const fl of sFlags) {
            senseFlagCounts.set(fl, (senseFlagCounts.get(fl) ?? 0) + 1);
          }
          if (sFlags.includes('THI-05_UNACCENTED_VIETNAMESE')) unaccentedViFlagSenses += 1;

          const meaningVi = typeof sense.meaningVi === 'string' ? sense.meaningVi.trim() : '';
          const defEn =
            typeof sense.definitionEn === 'string' && sense.definitionEn.trim()
              ? sense.definitionEn.trim()
              : Array.isArray(sense.unalignedDefinitionsEn) && typeof sense.unalignedDefinitionsEn[0] === 'string'
              ? String(sense.unalignedDefinitionsEn[0]).trim()
              : '';
          const examples = Array.isArray(sense.examples) ? sense.examples : [];
          if (examples.length > 0) {
            entryHasExample = true;
            totalExamplesCount += examples.length;
          }
          if (defEn) {
            sensesWithDefinitionEn += 1;
            entryHasDefEn = true;
          }
          if (meaningVi || defEn) {
            entryHasUsableMeaning = true;
          }

          if (!meaningVi) {
            emptyMeaningViSenses += 1;
            if (defEn) {
              emptyMeaningViWithDefEnSenses += 1;
              if (recordType === 'lexical') {
                samples.record({
                  issueType: 'empty_meaning_vi_with_def_en',
                  severity: 'Medium',
                  confidence: 'verified_schema_or_data',
                  packId: pack.packId,
                  shardId: sh.shardId,
                  recordKind: 'sense',
                  recordId: sid,
                  headword,
                  partOfSpeech: pos,
                  description: `Sense has empty meaningVi but has English definition "${defEn.slice(0, 80)}"`,
                  flagReason: 'Anh–Việt lookup shows pending translation / EN-only fallback',
                  snippet: { definitionEn: defEn.slice(0, 120) },
                });
              }
            } else {
              emptyMeaningViAndDefEnSenses += 1;
              if (recordType === 'lexical') {
                samples.record({
                  issueType: 'empty_meaning_and_definition',
                  severity: 'High',
                  confidence: 'verified_schema_or_data',
                  packId: pack.packId,
                  shardId: sh.shardId,
                  recordKind: 'sense',
                  recordId: sid,
                  headword,
                  partOfSpeech: pos,
                  description: `Sense on "${headword}" has BOTH empty meaningVi and empty definitionEn`,
                  flagReason: 'Completely empty sense content',
                });
              }
            }
          } else {
            if (meaningVi.length <= 2) {
              shortMeaningViSenses += 1;
              if (recordType === 'lexical') {
                samples.record({
                  issueType: 'very_short_meaning_vi',
                  severity: 'Needs review',
                  confidence: 'heuristic_medium',
                  packId: pack.packId,
                  shardId: sh.shardId,
                  recordKind: 'sense',
                  recordId: sid,
                  headword,
                  partOfSpeech: pos,
                  description: `Unusually short meaningVi (${meaningVi.length} chars): "${meaningVi}"`,
                  flagReason: 'Length <= 2 chars (may be valid symbol/letter or truncated gloss)',
                  snippet: { meaningVi, definitionEn: defEn.slice(0, 100) },
                });
              }
            }

            if (sense.isSelfEchoMeaning === true || normalizeQuery(meaningVi) === normHeadword) {
              selfEchoMeaningSenses += 1;
              if (recordType === 'lexical') {
                samples.record({
                  issueType: 'self_echo_meaning_vi',
                  severity: 'Medium',
                  confidence: 'verified_schema_or_data',
                  packId: pack.packId,
                  shardId: sh.shardId,
                  recordKind: 'sense',
                  recordId: sid,
                  headword,
                  partOfSpeech: pos,
                  description: `meaningVi echoes English headword "${headword}" -> "${meaningVi}"`,
                  flagReason: 'isSelfEchoMeaning or normalized(meaningVi) === normalizedHeadword',
                  snippet: { meaningVi, definitionEn: defEn.slice(0, 100), isSelfEchoMeaning: sense.isSelfEchoMeaning },
                });
              }
            } else if (looksMostlyEnglishInMeaningVi(meaningVi)) {
              englishInMeaningViSenses += 1;
              if (recordType === 'lexical') {
                samples.record({
                  issueType: 'english_text_in_meaning_vi',
                  severity: 'Needs review',
                  confidence: 'heuristic_medium',
                  packId: pack.packId,
                  shardId: sh.shardId,
                  recordKind: 'sense',
                  recordId: sid,
                  headword,
                  partOfSpeech: pos,
                  description: `Possible untranslated English in meaningVi: "${meaningVi.slice(0, 100)}"`,
                  flagReason: '>=3 ASCII-only words and >=80% non-diacritic tokens in meaningVi',
                  snippet: { meaningVi: meaningVi.slice(0, 140), definitionEn: defEn.slice(0, 100) },
                });
              }
            }

            const posMarkerIssue = detectViPosParentheticalMismatch(pos, meaningVi);
            if (posMarkerIssue && recordType === 'lexical') {
              posParentheticalMismatchSenses += 1;
              samples.record({
                issueType: 'pos_parenthetical_mismatch',
                severity: 'Needs review',
                confidence: 'heuristic_high',
                packId: pack.packId,
                shardId: sh.shardId,
                recordKind: 'sense',
                recordId: sid,
                headword,
                partOfSpeech: pos,
                description: `Entry POS "${pos}" conflicts with gloss prefix (${posMarkerIssue}): "${meaningVi.slice(0, 90)}"`,
                flagReason: 'Parenthetical POS tag in meaningVi disagrees with entry.partOfSpeech',
                snippet: { meaningVi: meaningVi.slice(0, 120), partOfSpeech: pos },
              });
            }
          }

          // Duplicate sense check within same entry
          const senseSig = `${meaningVi.toLowerCase()}||${defEn.toLowerCase()}`;
          if (meaningVi || defEn) {
            const prevCount = senseSignatureMap.get(senseSig) ?? 0;
            if (prevCount > 0) {
              duplicateSensesWithinEntry += 1;
              samples.record({
                issueType: 'duplicate_sense_within_entry',
                severity: 'Medium',
                confidence: 'verified_schema_or_data',
                packId: pack.packId,
                shardId: sh.shardId,
                recordKind: 'sense',
                recordId: sid,
                headword,
                partOfSpeech: pos,
                description: `Repeated identical (meaningVi, definitionEn) sense within "${headword}"`,
                flagReason: 'Exact intra-entry sense duplication',
                snippet: { meaningVi: meaningVi.slice(0, 100), definitionEn: defEn.slice(0, 100) },
              });
            }
            senseSignatureMap.set(senseSig, prevCount + 1);
          }

          // Encoding, HTML, Braille, unbalanced parens, truncation checks across meaningVi & defEn
          for (const txt of [meaningVi, defEn]) {
            if (!txt) continue;
            if (HTML_TAG_RE.test(txt)) {
              htmlTagInTextSenses += 1;
              samples.record({
                issueType: 'residual_html_markup',
                severity: 'Medium',
                confidence: 'verified_schema_or_data',
                packId: pack.packId,
                shardId: sh.shardId,
                recordKind: 'sense',
                recordId: sid,
                headword,
                partOfSpeech: pos,
                description: `HTML-like tag found in text: "${txt.slice(0, 100)}"`,
                flagReason: 'Regex <[a-zA-Z/][^>]*> matched',
              });
            }
            if (CONTROL_CHAR_RE.test(txt)) {
              controlCharInTextSenses += 1;
              samples.record({
                issueType: 'control_char_in_text',
                severity: 'Medium',
                confidence: 'verified_schema_or_data',
                packId: pack.packId,
                shardId: sh.shardId,
                recordKind: 'sense',
                recordId: sid,
                headword,
                partOfSpeech: pos,
                description: `ASCII control character found in text on "${headword}"`,
                flagReason: 'Control character U+0000..U+001F/U+007F matched',
              });
            }
            if (MOJIBAKE_RE.test(txt)) {
              mojibakeInTextSenses += 1;
              samples.record({
                issueType: 'suspected_encoding_mojibake',
                severity: 'High',
                confidence: 'heuristic_high',
                packId: pack.packId,
                shardId: sh.shardId,
                recordKind: 'sense',
                recordId: sid,
                headword,
                partOfSpeech: pos,
                description: `Suspected encoding/mojibake sequence in text: "${txt.slice(0, 100)}"`,
                flagReason: 'UTF-8/Latin-1 mojibake or U+FFFD replacement char matched',
              });
            }
            if (BRAILLE_RE.test(txt)) {
              brailleInTextSenses += 1;
            }
          }

          if (meaningVi && hasUnbalancedParens(meaningVi)) {
            unbalancedParensSenses += 1;
            if (recordType === 'lexical') {
              samples.record({
                issueType: 'unbalanced_parens_or_brackets',
                severity: 'Low',
                confidence: 'heuristic_high',
                packId: pack.packId,
                shardId: sh.shardId,
                recordKind: 'sense',
                recordId: sid,
                headword,
                partOfSpeech: pos,
                description: `Unbalanced parentheses/brackets in meaningVi: "${meaningVi.slice(0, 100)}"`,
                flagReason: 'Possible truncation or source formatting artifact',
              });
            }
          }
          if (meaningVi && /(?:\.{3}|…)\s*$/.test(meaningVi)) {
            ellipsisTruncatedSenses += 1;
          }

          // Sense provenance checks
          const sSourceRefs = Array.isArray(sense.sourceRefs) ? (sense.sourceRefs as Array<Record<string, unknown>>) : [];
          if (sSourceRefs.length === 0) {
            missingSenseSourceRefs += 1;
          }
          for (const sr of sSourceRefs) {
            const repo = typeof sr?.sourceRepo === 'string' ? sr.sourceRepo : '';
            if (repo === 'skypediacode-en-vi') skypediacodeLeaks += 1;
            if (!ALLOWED_REPOS.has(repo)) invalidSourceRefRepo += 1;
            else if (!entryRepos.has(repo)) entryVsSenseRepoMismatch += 1;
          }
          if (!Array.isArray(sense.confidenceProvenance) || sense.confidenceProvenance.length === 0) {
            emptyConfidenceProvenance += 1;
          }
        }

        if (recordType === 'lexical' && !entryHasUsableMeaning) {
          entriesWithBothMeaningAndDefEmpty += 1;
        }
        if (entryHasDefEn) entriesWithDefinitionEn += 1;
        if (entryHasExample) entriesWithExamples += 1;

        // Multiword analysis (Group F) on lexical entries
        if (recordType === 'lexical') {
          const wc = countWords(headword);
          if (wc <= 1) {
            singleWordEntries += 1;
            if (headword.includes('-')) multiwordHyphenatedSingleTokens += 1;
          } else {
            multiwordEntries += 1;
            multiwordByWordCount.set(wc, (multiwordByWordCount.get(wc) ?? 0) + 1);
            multiwordByPos.set(posKey, (multiwordByPos.get(posKey) ?? 0) + 1);
            multiwordByPack.set(pack.packId, (multiwordByPack.get(pack.packId) ?? 0) + 1);

            if (pos === 'noun' && TAXONOMIC_PREFIX_RE.test(normHeadword)) {
              multiwordTaxonomicNoun += 1;
            } else if (pos === 'noun' && ENCYCLOPEDIC_NUM_RE.test(normHeadword)) {
              multiwordEncyclopedicNumeric += 1;
            }

            if (pos === 'verb') {
              const tokens = normHeadword.split(/\s+/);
              const lastTok = tokens[tokens.length - 1] ?? '';
              if (PARTICLES_STRICT.has(lastTok)) multiwordPhrasalStrictParticle += 1;
              else multiwordVerbOther += 1;
            }

            if (pack.packId === 'expressions-koreader') {
              if (headword.includes("'") || /\.$/.test(headword) || /^[A-Z0-9.]+$/.test(headword)) {
                koreaderPhraseContractionsOrAbbr += 1;
              } else if (/[?!.]$/.test(headword) || wc >= 5) {
                koreaderPhraseSentenceOrProverb += 1;
              } else {
                koreaderPhraseOther += 1;
              }
            }
          }
        }
      });

      if (!streamRes.gzShaOk || !streamRes.rawShaOk || streamRes.actualRecordCount !== sh.recordCount) {
        shardIntegrityFailures += 1;
      }
      jsonParseErrors += streamRes.jsonErrors;
    }

    packDeclaredStats.set(pack.packId, {
      entries: pEntries,
      senses: pSenses,
      inflections: pInflections,
      shards: pack.shards.length,
    });
  }

  // 3. Evaluate cross-entry Group B collisions (after streaming all entry shards)
  let normHeadwordWithMultipleEntries = 0;
  let normHeadwordCaseCollisions = 0;
  let normHeadwordDistinctPosOnly = 0;
  let normHeadwordSamePosDuplicateGroups = 0;
  let normHeadwordSamePosExtraEntries = 0;

  for (const [norm, ids] of normHeadwordToEntryIds.entries()) {
    if (ids.length <= 1) continue;
    normHeadwordWithMultipleEntries += 1;

    const distinctForms = new Set<string>();
    const distinctPos = new Set<string>();
    const distinctPacks = new Set<string>();
    for (const eid of ids) {
      const ref = entryIndex.get(eid);
      if (!ref) continue;
      distinctForms.add(ref.headword);
      distinctPos.add(ref.pos ?? 'null');
      distinctPacks.add(ref.packId);
    }

    if (distinctPacks.size > 1) {
      crossPackNormalizedHeadwordOverlaps += 1;
    }

    if (distinctForms.size > 1) {
      normHeadwordCaseCollisions += 1;
      if (caseCollisionGroups.length < MAX_SAMPLES_PER_ISSUE) {
        caseCollisionGroups.push({ norm, forms: Array.from(distinctForms) });
      }
    }

    if (distinctPos.size === ids.length && distinctForms.size === 1) {
      normHeadwordDistinctPosOnly += 1;
    }
  }

  for (const [key, ids] of normHeadwordPosToEntryIds.entries()) {
    if (ids.length <= 1) continue;
    normHeadwordSamePosDuplicateGroups += 1;
    normHeadwordSamePosExtraEntries += ids.length - 1;
    if (dupNormHeadwordSamePosGroups.length < MAX_SAMPLES_PER_ISSUE) {
      dupNormHeadwordSamePosGroups.push({ key, ids });
    }
    const firstRef = entryIndex.get(ids[0]);
    const forms = ids.map((i) => entryIndex.get(i)?.headword ?? '');
    const allIdenticalCase = new Set(forms).size === 1;
    samples.record({
      issueType: allIdenticalCase ? 'same_headword_and_pos_duplicate' : 'case_collision_same_pos',
      severity: allIdenticalCase ? 'High' : 'Low',
      confidence: 'verified_schema_or_data',
      packId: firstRef?.packId ?? 'unknown',
      shardId: firstRef?.shardId ?? 'unknown',
      recordKind: 'entry',
      recordId: ids.join(','),
      headword: forms.join(' / '),
      partOfSpeech: firstRef?.pos ?? null,
      description: allIdenticalCase
        ? `Multiple entries share identical headword and POS (${key}): ${ids.join(', ')}`
        : `Case variants under same POS (${key}): ${forms.join(' vs ')}`,
      flagReason: allIdenticalCase
        ? 'Potential unmerged duplicate entries sharing (normalizedHeadword, partOfSpeech)'
        : 'Valid or lexicalized capitalization distinction (e.g., proper noun vs lowercase)',
      snippet: { entryIds: ids, forms },
    });
  }

  let routingKeyCollisionGroups = 0;
  let routingKeyCollidingTerms = 0;
  for (const [rk, normSet] of routingKeyToNorms.entries()) {
    if (normSet.size > 1) {
      routingKeyCollisionGroups += 1;
      routingKeyCollidingTerms += normSet.size;
      const sampleTerms = Array.from(normSet).slice(0, 5);
      const firstEid = normHeadwordToEntryIds.get(sampleTerms[0])?.[0] ?? rk;
      const ref = entryIndex.get(firstEid);
      samples.record({
        issueType: 'routing_key_punctuation_collision',
        severity: 'Low',
        confidence: 'verified_schema_or_data',
        packId: ref?.packId ?? 'core-single-word',
        shardId: ref?.shardId ?? 'unknown',
        recordKind: 'entry',
        recordId: firstEid,
        headword: sampleTerms.join(' | '),
        partOfSpeech: ref?.pos ?? null,
        description: `Distinct normalizedHeadwords collapse to same routingKey "${rk}": ${sampleTerms.join(', ')}`,
        flagReason: 'Punctuation/hyphen/space stripped by computeShardRoutingKey',
      });
    }
  }

  // 4. Stream all inflection shards across base packs (Group D)
  for (const { packId, shard: sh } of inflectionShardTasks) {
    const abs = path.join(DICT_PACK_DIR, sh.relativePath);
    if (!fs.existsSync(abs)) {
      shardIntegrityFailures += 1;
      continue;
    }

    const reposUsed = packActualRepos.get(packId) ?? new Set<string>();
    const streamRes = await streamJsonlGz(abs, sh, (obj, lineNo) => {
      totalInflections += 1;
      const ps = packDeclaredStats.get(packId);
      if (ps) ps.inflections += 1;

      const id = typeof obj.id === 'string' ? obj.id : '';
      const normVar = typeof obj.normalizedVariant === 'string' ? obj.normalizedVariant : '';
      const dispVar = typeof obj.displayVariant === 'string' ? obj.displayVariant : '';
      const normLemma = typeof obj.normalizedLemma === 'string' ? obj.normalizedLemma : '';
      const dispLemma = typeof obj.displayLemma === 'string' ? obj.displayLemma : '';
      const targetId = typeof obj.canonicalEntryId === 'string' ? obj.canonicalEntryId : '';
      const pos = typeof obj.partOfSpeech === 'string' ? obj.partOfSpeech : obj.partOfSpeech === null ? null : String(obj.partOfSpeech);
      const sourceRepo = typeof obj.sourceRepo === 'string' ? obj.sourceRepo : '';
      const tier = typeof obj.qualityTier === 'string' ? obj.qualityTier : '';
      const vType = typeof obj.variantType === 'string' ? obj.variantType : 'unknown';

      inflectionVariantTypeCounts.set(vType, (inflectionVariantTypeCounts.get(vType) ?? 0) + 1);
      if (tier === 'canonical') canonicalInflections += 1;
      else if (tier === 'broad_lookup') broadLookupInflections += 1;

      if (!id || !normVar || !normLemma || !targetId) {
        missingEntryRequiredFields += 1;
        return;
      }

      if (inflectionIdSeen.has(id)) {
        duplicateInflectionIds += 1;
        samples.record({
          issueType: 'duplicate_inflection_id',
          severity: 'Critical',
          confidence: 'verified_schema_or_data',
          packId,
          shardId: sh.shardId,
          recordKind: 'inflection',
          recordId: id,
          headword: dispVar,
          partOfSpeech: pos,
          description: `Duplicate inflection ID "${id}"`,
          flagReason: 'Primary key collision on inflection.id',
        });
      } else {
        inflectionIdSeen.add(id);
      }

      if (sourceRepo === 'skypediacode-en-vi') skypediacodeLeaks += 1;
      if (!ALLOWED_REPOS.has(sourceRepo)) invalidInflectionRepo += 1;
      else reposUsed.add(sourceRepo);

      if (obj.legalHoldStatus !== ALLOWED_LEGAL_HOLD) invalidInflectionLegalHold += 1;
      if (BRAILLE_RE.test(dispVar)) brailleInInflectionVariant += 1;

      if (normalizeQuery(dispVar) !== normVar) {
        mismatchedVariantNorm += 1;
        samples.record({
          issueType: 'inflection_variant_norm_mismatch',
          severity: 'High',
          confidence: 'verified_schema_or_data',
          packId,
          shardId: sh.shardId,
          recordKind: 'inflection',
          recordId: id,
          headword: dispVar,
          partOfSpeech: pos,
          description: `normalizedVariant "${normVar}" != normalizeQuery("${dispVar}")`,
          flagReason: 'Variant normalization drift prevents exact match',
        });
      }
      if (normalizeQuery(dispLemma) !== normLemma) {
        mismatchedLemmaNorm += 1;
      }

      const targetEntry = entryIndex.get(targetId);
      if (!targetEntry) {
        brokenInflectionEntryRefs += 1;
        samples.record({
          issueType: 'broken_inflection_canonical_entry',
          severity: 'Critical',
          confidence: 'verified_schema_or_data',
          packId,
          shardId: sh.shardId,
          recordKind: 'inflection',
          recordId: id,
          headword: dispVar,
          partOfSpeech: pos,
          description: `Inflection "${dispVar}" references missing canonicalEntryId "${targetId}"`,
          flagReason: 'Dangling foreign key canonicalEntryId',
        });
      } else if (targetEntry.norm !== normLemma) {
        mismatchedInflectionLemma += 1;
        samples.record({
          issueType: 'inflection_lemma_entry_mismatch',
          severity: 'High',
          confidence: 'verified_schema_or_data',
          packId,
          shardId: sh.shardId,
          recordKind: 'inflection',
          recordId: id,
          headword: dispVar,
          partOfSpeech: pos,
          description: `Inflection lemma "${normLemma}" != target entry normalizedHeadword "${targetEntry.norm}"`,
          flagReason: 'Target lemma text diverges from referenced entry',
        });
      }

      if (normVar === normLemma) {
        selfMappingInflections += 1;
        if (samples.totalCounts.get('self_mapping_inflection') === undefined || (samples.totalCounts.get('self_mapping_inflection') ?? 0) < MAX_SAMPLES_PER_ISSUE) {
          samples.record({
            issueType: 'self_mapping_inflection',
            severity: 'Low',
            confidence: 'verified_schema_or_data',
            packId,
            shardId: sh.shardId,
            recordKind: 'inflection',
            recordId: id,
            headword: dispVar,
            partOfSpeech: pos,
            description: `Inflection maps "${normVar}" -> "${normLemma}" (identical normalized form)`,
            flagReason: 'Redundant or case-distinct identity mapping',
            snippet: { displayVariant: dispVar, displayLemma: dispLemma, variantType: vType, qualityTier: tier },
          });
        }
      }

      const exactTuple = `${normVar}||${normLemma}||${targetId}||${pos ?? 'null'}`;
      if (inflExactTupleSeen.has(exactTuple)) {
        exactDuplicateInflections += 1;
        samples.record({
          issueType: 'duplicate_inflection_tuple',
          severity: 'Medium',
          confidence: 'verified_schema_or_data',
          packId,
          shardId: sh.shardId,
          recordKind: 'inflection',
          recordId: id,
          headword: dispVar,
          partOfSpeech: pos,
          description: `Duplicate inflection tuple (${normVar} -> ${normLemma}, ${targetId}, ${pos ?? 'null'})`,
          flagReason: 'Duplicate mapping row',
        });
      } else {
        inflExactTupleSeen.add(exactTuple);
      }

      const pairKey = `${normVar}||${targetId}`;
      if (inflPairKeySeen.has(pairKey)) {
        sameVariantSameEntryDuplicates += 1;
      } else {
        inflPairKeySeen.add(pairKey);
      }

      if (tier === 'canonical') {
        const set = variantToLemmasCanonical.get(normVar) ?? new Set<string>();
        set.add(normLemma);
        variantToLemmasCanonical.set(normVar, set);
      } else {
        const set = variantToLemmasBroad.get(normVar) ?? new Set<string>();
        set.add(normLemma);
        variantToLemmasBroad.set(normVar, set);
        if (normVar.length <= 2 && normVar !== normLemma) {
          samples.record({
            issueType: 'broad_lookup_short_variant_noise',
            severity: 'Needs review',
            confidence: 'heuristic_high',
            packId,
            shardId: sh.shardId,
            recordKind: 'inflection',
            recordId: id,
            headword: dispVar,
            partOfSpeech: pos,
            description: `broad_lookup short variant "${dispVar}" -> lemma "${dispLemma}" (${vType})`,
            flagReason: 'Unverified 1-2 char broad_lookup variant may trigger false inflection hints',
            snippet: { qualityTier: tier, variantType: vType, provenanceRule: obj.provenanceRule },
          });
        }
      }

      void lineNo;
    });

    if (!streamRes.gzShaOk || !streamRes.rawShaOk || streamRes.actualRecordCount !== sh.recordCount) {
      shardIntegrityFailures += 1;
    }
    jsonParseErrors += streamRes.jsonErrors;
  }

  // Pack-level attribution verification (Group E)
  const packAttributionAudit: Array<{
    packId: string;
    declaredSources: string[];
    actualReposInShards: string[];
    excessDeclaredSources: string[];
    missingDeclaredSources: string[];
  }> = [];

  for (const pack of basePacks) {
    const declared = pack.attribution.sources.map((s) => s.repo);
    const actual = Array.from(packActualRepos.get(pack.packId) ?? []);
    const excess = declared.filter((r) => !actual.includes(r));
    const missing = actual.filter((r) => !declared.includes(r));
    if (excess.length > 0) packAttributionExcessSources += 1;
    packAttributionAudit.push({
      packId: pack.packId,
      declaredSources: declared,
      actualReposInShards: actual.sort(),
      excessDeclaredSources: excess,
      missingDeclaredSources: missing,
    });
  }

  // Broad lookup fanout & headword shielding stats
  let broadVariantsWithOver5Lemmas = 0;
  let broadVariantsShieldedByExistingHeadword = 0;
  let broadVariantsExposedToInflectionFallback = 0;
  let maxBroadFanoutVariant = '';
  let maxBroadFanoutCount = 0;
  for (const [v, lemmas] of variantToLemmasBroad.entries()) {
    if (normHeadwordToEntryIds.has(v)) broadVariantsShieldedByExistingHeadword += 1;
    else broadVariantsExposedToInflectionFallback += 1;
    if (lemmas.size > 5) broadVariantsWithOver5Lemmas += 1;
    if (lemmas.size > maxBroadFanoutCount) {
      maxBroadFanoutCount = lemmas.size;
      maxBroadFanoutVariant = v;
    }
  }
  let canonicalVariantsWithOver5Lemmas = 0;
  let canonicalVariantsAlsoInHeadwords = 0;
  for (const [v, lemmas] of variantToLemmasCanonical.entries()) {
    if (normHeadwordToEntryIds.has(v)) canonicalVariantsAlsoInHeadwords += 1;
    if (lemmas.size > 5) canonicalVariantsWithOver5Lemmas += 1;
  }

  // Manifest cross-sync verification (packs-manifest.json vs audited vs shard-manifest.json)
  let packManifestStatMismatches = 0;
  const packManifestSyncReport: Record<string, Record<string, unknown>> = {};
  for (const pack of basePacks) {
    const actual = packDeclaredStats.get(pack.packId);
    const matches =
      Boolean(actual) &&
      actual!.entries === pack.entryCount &&
      actual!.senses === pack.senseCount &&
      actual!.inflections === pack.inflectionCount &&
      actual!.shards === pack.shards.length;
    if (!matches) packManifestStatMismatches += 1;
    packManifestSyncReport[pack.packId] = {
      declared: {
        entries: pack.entryCount,
        senses: pack.senseCount,
        inflections: pack.inflectionCount,
        shards: pack.shards.length,
      },
      audited: actual ?? null,
      exactMatch: matches,
    };
  }
  const prefixManifestMatchesPackTotals =
    prefixManifestEntriesTotal === totalEntries &&
    prefixManifestInflectionsTotal === totalInflections;

  const metrics = {
    auditMetadata: {
      auditPhase: 'Phase 4C-1',
      mode: 'read_only',
      auditedAt: startedAt,
      datasetVersion: packsManifest.datasetVersion,
      packVersion: packsManifest.packVersion,
      packsManifestSchemaVersion: packsManifest.schemaVersion,
      shardManifestSchemaVersion: shardManifest.schemaVersion,
      packsManifestSha256: sha256File(PACKS_MANIFEST_PATH),
      shardManifestSha256: sha256File(SHARD_MANIFEST_PATH),
    },
    totals: {
      basePacks: basePacks.length,
      totalPackShards: basePacks.reduce((a, p) => a + p.shards.length, 0),
      prefixManifestShards: shardManifest.entryShards.length + shardManifest.inflectionShards.length,
      totalEntries,
      lexicalEntries,
      attributionMetaEntries,
      uniqueNormalizedHeadwords: normHeadwordToEntryIds.size,
      totalSenses,
      uniqueSenseIds: senseIdSeen.size,
      totalInflections,
      uniqueInflectionIds: inflectionIdSeen.size,
      prefixManifestEntriesTotal,
      prefixManifestInflectionsTotal,
      prefixManifestMatchesPackTotals,
      packManifestStatMismatches,
    },
    groupA_structuralIntegrity: {
      shardIntegrityFailures,
      jsonParseErrors,
      missingEntryRequiredFields,
      duplicateEntryIds,
      duplicateSenseIds,
      duplicateInflectionIds,
      normalizedHeadwordMismatches,
      zeroSenseLexicalEntries,
      entriesWithBothMeaningAndDefEmpty,
      nullPosEntries,
      nullPosLexicalEntries,
      invalidPosValues,
      unresolvedProvenanceEntries,
      invalidLegalHoldEntries,
      invalidLicenseEntries,
      entriesWithDefinitionEn,
      sensesWithDefinitionEn,
      entriesWithIpa,
      entriesWithSyntheticG2p,
      entriesWithExamples,
      totalExamplesCount,
    },
    groupB_duplicatesAndNormalization: {
      normHeadwordWithMultipleEntries,
      normHeadwordCaseCollisions,
      normHeadwordDistinctPosOnly,
      normHeadwordSamePosDuplicateGroups,
      normHeadwordSamePosExtraEntries,
      crossPackNormalizedHeadwordOverlaps,
      routingKeyCollisionGroups,
      routingKeyCollidingTerms,
      multiSpaceOrEdgeSpaceHeadwords,
      nonAsciiOrWhitespaceTrimIssues,
      punctuationOrSymbolOnlyHeadwords,
      smartQuoteHeadwords,
      nonAsciiHeadwords,
      sampleCaseCollisions: caseCollisionGroups,
      sampleSamePosDuplicateGroups: dupNormHeadwordSamePosGroups,
    },
    groupC_meaningAndPosQuality: {
      emptyMeaningViSenses,
      emptyMeaningViWithDefEnSenses,
      emptyMeaningViAndDefEnSenses,
      shortMeaningViSenses,
      selfEchoMeaningSenses,
      duplicateSensesWithinEntry,
      englishInMeaningViSenses,
      unaccentedViFlagEntries,
      unaccentedViFlagSenses,
      posParentheticalMismatchSenses,
      crossSourcePosDisagreementEntries,
      htmlTagInTextSenses,
      controlCharInTextSenses,
      mojibakeInTextSenses,
      brailleInTextSenses,
      unbalancedParensSenses,
      ellipsisTruncatedSenses,
      ipaConflictEntries,
      posDistribution: Object.fromEntries(Array.from(posCounts.entries()).sort((a, b) => b[1] - a[1])),
      entryQualityFlags: Object.fromEntries(Array.from(entryFlagCounts.entries()).sort((a, b) => b[1] - a[1])),
      senseQualityFlags: Object.fromEntries(Array.from(senseFlagCounts.entries()).sort((a, b) => b[1] - a[1])),
    },
    groupD_inflectionQuality: {
      canonicalInflections,
      broadLookupInflections,
      uniqueVariantsCanonical: variantToLemmasCanonical.size,
      uniqueVariantsBroad: variantToLemmasBroad.size,
      brokenInflectionEntryRefs,
      mismatchedInflectionLemma,
      mismatchedVariantNorm,
      mismatchedLemmaNorm,
      selfMappingInflections,
      exactDuplicateInflections,
      sameVariantSameEntryDuplicates,
      invalidInflectionLegalHold,
      invalidInflectionRepo,
      brailleInInflectionVariant,
      canonicalVariantsWithOver5Lemmas,
      canonicalVariantsAlsoInHeadwords,
      broadVariantsWithOver5Lemmas,
      broadVariantsShieldedByExistingHeadword,
      broadVariantsExposedToInflectionFallback,
      maxBroadFanoutVariant,
      maxBroadFanoutCount,
      variantTypeCounts: Object.fromEntries(
        Array.from(inflectionVariantTypeCounts.entries()).sort((a, b) => b[1] - a[1])
      ),
    },
    groupE_sourceAttributionAndProvenance: {
      sourceBreakdown,
      missingEntrySourceRefs,
      missingSenseSourceRefs,
      skypediacodeLeaks,
      invalidSourceRefRepo,
      entryVsSenseRepoMismatch,
      pronRepoMismatch,
      emptyConfidenceProvenance,
      packAttributionExcessSources,
      packAttributionAudit,
    },
    groupF_multiwordEntries: {
      singleWordEntries,
      multiwordEntries,
      multiwordHyphenatedSingleTokens,
      multiwordTaxonomicNoun,
      multiwordEncyclopedicNumeric,
      multiwordPhrasalStrictParticle,
      multiwordVerbOther,
      koreaderPhraseContractionsOrAbbr,
      koreaderPhraseSentenceOrProverb,
      koreaderPhraseOther,
      multiwordByPack: Object.fromEntries(Array.from(multiwordByPack.entries()).sort((a, b) => b[1] - a[1])),
      multiwordByPos: Object.fromEntries(Array.from(multiwordByPos.entries()).sort((a, b) => b[1] - a[1])),
      multiwordByWordCount: Object.fromEntries(
        Array.from(multiwordByWordCount.entries()).sort((a, b) => a[0] - b[0])
      ),
    },
    packDeclaredVsAudited: packManifestSyncReport,
    issueSampleCounts: Object.fromEntries(
      Array.from(samples.totalCounts.entries()).sort((a, b) => b[1] - a[1])
    ),
  };

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(OUT_DIR, 'QUALITY_METRICS.json'),
    JSON.stringify(metrics, null, 2) + '\n',
    'utf8'
  );

  const allSamples = samples.allSamples();
  fs.writeFileSync(
    path.join(OUT_DIR, 'ISSUE_SAMPLES.jsonl'),
    allSamples.map((s) => JSON.stringify(s)).join('\n') + (allSamples.length ? '\n' : ''),
    'utf8'
  );

  console.log('AUDIT_METRICS_AND_SAMPLES_WRITTEN', JSON.stringify({
    datasetVersion: metrics.auditMetadata.datasetVersion,
    totalEntries,
    totalSenses,
    totalInflections,
    samplesWritten: allSamples.length,
    issueTypes: Object.keys(metrics.issueSampleCounts).length,
  }));
}

runAudit().catch((err) => {
  console.error('AUDIT_FAILED:', err);
  process.exit(1);
});
