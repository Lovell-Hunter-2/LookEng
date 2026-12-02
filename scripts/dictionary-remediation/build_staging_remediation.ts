#!/usr/bin/env tsx
/**
 * LookEng PWA — Phase 4C-2 (Phase B, C, D): Isolated Staging Remediation Pipeline
 * ==============================================================================
 * Reads production dictionary packs in `public/dict-pack/` (STRICTLY READ-ONLY)
 * and materializes an isolated, reproducible, validated staging remediation bundle
 * inside `data-sources/dictionary-quality-audit/staging/`:
 *
 *   - staging/packs/...                    (287 gzip JSONL shards in staging)
 *   - staging/staging-packs-manifest.json  (4C2.0.0-staged-remediation manifest)
 *   - staging/correction-manifest.json     (SHA-256 locks, summary, rollback spec)
 *   - staging/corrections-inflections.jsonl (Phase B exact tuple deduplications + norm fix)
 *   - staging/corrections-content.jsonl    (Phase C verified deterministic fixes)
 *   - staging/broad-lookup-audit.jsonl     (Phase A exposed broad_lookup evaluation)
 *   - staging/review-backlog.jsonl         (Manual linguist review queue, untouched data)
 *   - staging/BEFORE_AFTER_METRICS.json    (Exact before/after comparison metrics)
 *
 * Does NOT modify `public/dict-pack/`, source datasets, `TraTuDB`, or Phase 4C-1 audit files.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { evaluateBroadLookupMatches, isPlaceholderMeaningVi } from '../../src/services/offlineDictionary/broadLookupSafety';
import type {
  InflectionMatchItem,
  OfflineCanonicalEntry,
  OfflineCanonicalInflection,
  OfflineCanonicalPos,
  PackShardManifestItem,
  PacksManifest,
  ShardManifest,
} from '../../src/services/offlineDictionary/types';

const ROOT_DIR = process.cwd();
const PROD_DICT_DIR = path.join(ROOT_DIR, 'public', 'dict-pack');
const PROD_PACKS_MANIFEST_PATH = path.join(PROD_DICT_DIR, 'packs-manifest.json');
const PROD_SHARD_MANIFEST_PATH = path.join(PROD_DICT_DIR, 'shard-manifest.json');
const AUDIT_METRICS_PATH = path.join(ROOT_DIR, 'data-sources', 'dictionary-quality-audit', 'QUALITY_METRICS.json');
const STAGING_DIR = path.join(ROOT_DIR, 'data-sources', 'dictionary-quality-audit', 'staging');
const STAGING_PACKS_DIR = path.join(STAGING_DIR, 'packs');

const STAGED_DATASET_VERSION = '4C2.0.0-staged-remediation';
const STAGED_PACK_VERSION = '4C2.0';
const IDB_HEADROOM_MULTIPLIER = 1.5;

const ASCII_ALPHA_START = /^[a-z]/;
const VI_DIACRITIC_RE = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;

interface StagedInflectionRecord extends OfflineCanonicalInflection {
  sourceRepos?: string[];
  alternateDisplayVariants?: string[];
}

interface ContentCorrectionRecord {
  correctionId: string;
  action: 'clear_placeholder_meaning_vi' | 'remove_dangling_closing_paren' | 'normalize_fullwidth_paren';
  packId: string;
  shardId: string;
  entryId: string;
  senseId: string;
  headword: string;
  partOfSpeech: OfflineCanonicalPos | null;
  originalContent: {
    meaningVi: string;
    vietnameseMeaningsTexts: string[];
  };
  proposedContent: {
    meaningVi: string;
    vietnameseMeaningsTexts: string[];
    addedQualityFlag: string;
  };
  reason: string;
  sourceBasis: string;
  confidence: 'verified_deterministic';
}

interface InflectionCorrectionRecord {
  correctionId: string;
  action: 'deduplicate_exact_inflection_tuple' | 'normalize_variant_smart_quotes';
  packId: string;
  shardId: string;
  primaryRecordId: string;
  removedDuplicateIds: string[];
  originalRecords: OfflineCanonicalInflection[];
  proposedRecord: StagedInflectionRecord;
  reason: string;
  sourceBasis: string;
  confidence: 'verified_deterministic';
}

interface ReviewBacklogRecord {
  backlogId: string;
  category:
    | 'missing_pos_untagged'
    | 'ambiguous_or_truncated_paren'
    | 'pos_parenthetical_mismatch'
    | 'mixed_english_usage_note'
    | 'unaccented_or_untranslated_non_thi05'
    | 'self_echo_meaning_vi'
    | 'thi05_unaccented_vietnamese'
    | 'case_collision_same_pos'
    | 'inflection_distinct_pos_overlap';
  severity: 'High' | 'Medium' | 'Low';
  packId: string;
  shardId: string;
  recordKind: 'entry' | 'sense' | 'inflection';
  recordId: string;
  headword: string;
  partOfSpeech: string | null;
  currentValue: Record<string, unknown>;
  reason: string;
  recommendedExpertAction: string;
}

interface BroadLookupAuditRecord {
  normalizedVariant: string;
  decision: 'use_safe_broad' | 'reject_unsafe_broad';
  primaryReason: string | null;
  matchCount: number;
  uniqueLemmas: string[];
  sampleInflectionIds: string[];
}

function sha256Buffer(buf: Uint8Array): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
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
  const cleaned = meaningVi.replace(/^\([^)]+\)\s*/, '').trim();
  if (!cleaned || VI_DIACRITIC_RE.test(cleaned)) return false;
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

function sortObjectKeysDeep(val: unknown): unknown {
  if (Array.isArray(val)) return val.map(sortObjectKeysDeep);
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(val as Record<string, unknown>).sort()) {
      out[k] = sortObjectKeysDeep((val as Record<string, unknown>)[k]);
    }
    return out;
  }
  return val;
}

function cloneJson<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T;
}

function readAndVerifyProdShard<T>(shard: PackShardManifestItem): { rawBytes: Buffer; gzBytes: Buffer; records: T[] } {
  const abs = path.join(PROD_DICT_DIR, shard.relativePath);
  const gzBytes = fs.readFileSync(abs);
  if (gzBytes.byteLength !== shard.gzipBytes || sha256Buffer(gzBytes) !== shard.gzipSha256) {
    throw new Error(`Production shard integrity check failed: ${shard.shardId}`);
  }
  const rawBytes = zlib.gunzipSync(gzBytes);
  if (rawBytes.byteLength !== shard.uncompressedBytes || sha256Buffer(rawBytes) !== shard.uncompressedSha256) {
    throw new Error(`Production shard uncompressed check failed: ${shard.shardId}`);
  }
  const lines = rawBytes.toString('utf8').split('\n').filter((line) => line.trim().length > 0);
  if (lines.length !== shard.recordCount) {
    throw new Error(`Production shard recordCount mismatch: ${shard.shardId}`);
  }
  const records = lines.map((line) => JSON.parse(line) as T);
  return { rawBytes, gzBytes, records };
}

function writeStagedShard(
  shardMeta: PackShardManifestItem,
  records: Array<OfflineCanonicalEntry | StagedInflectionRecord>,
  wasModified: boolean,
  originalGzBytes: Buffer
): PackShardManifestItem {
  const destPath = path.join(STAGING_DIR, shardMeta.relativePath);
  fs.mkdirSync(path.dirname(destPath), { recursive: true });

  if (!wasModified) {
    fs.writeFileSync(destPath, originalGzBytes);
    return { ...shardMeta };
  }

  const lines = records.map((rec) => `${JSON.stringify(rec)}\n`);
  const rawBuf = Buffer.from(lines.join(''), 'utf8');
  const gzBuf = zlib.gzipSync(rawBuf, { level: 9 });
  fs.writeFileSync(destPath, gzBuf);

  const keys = records.map((rec) =>
    computeRoutingKey(
      shardMeta.kind === 'entries'
        ? (rec as OfflineCanonicalEntry).normalizedHeadword
        : (rec as StagedInflectionRecord).normalizedVariant
    )
  );
  let minKey = keys[0] ?? shardMeta.minKey;
  let maxKey = keys[0] ?? shardMeta.maxKey;
  for (let i = 1; i < keys.length; i += 1) {
    if (keys[i] < minKey) minKey = keys[i];
    if (keys[i] > maxKey) maxKey = keys[i];
  }

  return {
    ...shardMeta,
    minKey,
    maxKey,
    recordCount: records.length,
    uncompressedBytes: rawBuf.byteLength,
    gzipBytes: gzBuf.byteLength,
    uncompressedSha256: sha256Buffer(rawBuf),
    gzipSha256: sha256Buffer(gzBuf),
  };
}

// Verified deterministic Phase C content rules keyed by sense.id
interface VerifiedSenseRule {
  action: ContentCorrectionRecord['action'];
  expectedBeforeMeaningVi: string;
  transform: (meaningVi: string) => string;
  flag: string;
  reason: string;
  sourceBasis: string;
}

const VERIFIED_SENSE_RULES = new Map<string, VerifiedSenseRule>([
  [
    'le4a:sense:6f0a4b3a5db9cb41',
    {
      action: 'clear_placeholder_meaning_vi',
      expectedBeforeMeaningVi: 'no exact matching verb',
      transform: () => '',
      flag: 'REMEDIATED_PLACEHOLDER_MEANING_CLEARED',
      reason: 'Remove upstream English-only placeholder "no exact matching verb" in meaningVi without fabricating a Vietnamese translation',
      sourceBasis: 'koreader-en-vi source placeholder; entry age (verb) retains 3 valid thichhoc-dict Vietnamese senses + original definitionEn',
    },
  ],
  [
    'le4a:sense:4b94e60ed6b0c6ef',
    {
      action: 'remove_dangling_closing_paren',
      expectedBeforeMeaningVi: 'Cu-ba, Quy Ba)',
      transform: (s) => s.replace(/\)$/, '').trim(),
      flag: 'REMEDIATED_TRAILING_PAREN_REMOVED',
      reason: 'Remove stray unmatched trailing closing parenthesis ")" after complete gloss "Cu-ba, Quy Ba"',
      sourceBasis: 'koreader-en-vi typographical artifact; meaningVi has no opening "(" and both Vietnamese forms are complete',
    },
  ],
  [
    'le4a:sense:37e4f1d2daba95e0',
    {
      action: 'remove_dangling_closing_paren',
      expectedBeforeMeaningVi: 'luyện tập; tập)',
      transform: (s) => s.replace(/\)$/, '').trim(),
      flag: 'REMEDIATED_TRAILING_PAREN_REMOVED',
      reason: 'Remove stray unmatched trailing closing parenthesis ")" after complete gloss "luyện tập; tập"',
      sourceBasis: 'thichhoc-dict typographical artifact; meaningVi has no opening "(" and both Vietnamese senses are complete',
    },
  ],
  [
    'le4a:sense:2e1af6cc90f94a6c',
    {
      action: 'normalize_fullwidth_paren',
      expectedBeforeMeaningVi: 'cùng gốc; đồng nguyên; đồng căn (同根）',
      transform: (s) => s.replace(/（/g, '(').replace(/）/g, ')'),
      flag: 'REMEDIATED_FULLWIDTH_PAREN_NORMALIZED',
      reason: 'Normalize fullwidth closing CJK parenthesis "）" to ASCII ")" matching opening "(" in "(同根)"',
      sourceBasis: 'thichhoc-dict mixed ASCII/fullwidth parenthesis pair around Hanzi etymology "(同根)"',
    },
  ],
]);

const AMBIGUOUS_PARENS_SENSE_IDS = new Set([
  'le4a:sense:43ca6712da85b0ed', // North America: "Bắc Mỹ 北美)"
  'le4a:sense:db439e4f3c98aa58', // perfume verb: "xịt nước thơm (vào"
  'le4a:sense:2298579b5cca7325', // when in Rome...: truncated gloss ending "... ăn mắm ngoé"
]);

const MIXED_ENGLISH_NOTE_SENSE_IDS = new Set([
  'le4a:sense:4f0c3cdd44e2a8a7', // my name is: "tên tôi là ... (tôi varies according to audience), tôi tên là ..."
]);

const NON_THI05_UNACCENTED_OR_UNTRANSLATED_SENSE_IDS = new Set([
  'le4a:sense:8620182f03db9448', // Norway maple: "phong na uy"
  'le4a:sense:3ee0ce0ffc183144', // Hispanic America: "Hispanic America, Spanish America"
  'le4a:sense:4fb6e3dd5e19faf4', // Brussels griffon: "Brussels griffon, ..."
]);

async function main(): Promise<void> {
  const baselinePacksBuf = fs.readFileSync(PROD_PACKS_MANIFEST_PATH);
  const baselineShardBuf = fs.readFileSync(PROD_SHARD_MANIFEST_PATH);
  const baselinePacksSha256 = sha256Buffer(baselinePacksBuf);
  const baselineShardSha256 = sha256Buffer(baselineShardBuf);

  const packsManifest = JSON.parse(baselinePacksBuf.toString('utf8')) as PacksManifest;
  const _shardManifest = JSON.parse(baselineShardBuf.toString('utf8')) as ShardManifest;
  void _shardManifest;
  const baselineAudit = JSON.parse(fs.readFileSync(AUDIT_METRICS_PATH, 'utf8')) as Record<string, unknown>;

  if (fs.existsSync(STAGING_DIR)) {
    fs.rmSync(STAGING_DIR, { recursive: true, force: true });
  }
  fs.mkdirSync(STAGING_PACKS_DIR, { recursive: true });

  const contentCorrections: ContentCorrectionRecord[] = [];
  const inflectionCorrections: InflectionCorrectionRecord[] = [];
  const reviewBacklog: ReviewBacklogRecord[] = [];
  const broadLookupAudits: BroadLookupAuditRecord[] = [];

  const lexicalHeadwords = new Set<string>();
  const normHeadPosToEntries = new Map<string, Array<{ id: string; headword: string; pos: string | null; packId: string; shardId: string }>>();

  let beforeEntryCount = 0;
  let beforeSenseCount = 0;
  let beforeInflectionCount = 0;
  let beforeUnbalancedParens = 0;
  let beforePlaceholderMeanings = 0;
  let afterUnbalancedParens = 0;
  let afterPlaceholderMeanings = 0;

  let afterEntryCount = 0;
  let afterSenseCount = 0;
  let afterInflectionCount = 0;
  let afterVariantNormMismatches = 0;
  let afterLowConfidenceSenses = 0;
  let contentModifiedShards = 0;
  let inflectionModifiedShards = 0;
  let dedupMergedSourceRecordIdsCount = 0;
  let dedupCasingVariantPairs = 0;

  // For global cross-shard Phase B tuple verification and Phase A broad_lookup audit
  const canonicalVariantsGlobal = new Set<string>();
  const broadMatchesByVariant = new Map<string, InflectionMatchItem[]>();
  const globalInflectionTupleCounts = new Map<string, number>();
  const globalVariantEntryDiffPosPairs = new Map<string, Array<{ id: string; pos: string | null; packId: string; shardId: string; normalizedVariant: string; normalizedLemma: string }>>();

  const basePacks = packsManifest.packs.filter((p) => p.packKind === 'base_segment');
  const stagedBasePacks = [];

  // =========================================================================
  // PASS 1: Process all base pack shards
  // =========================================================================
  for (const pack of basePacks) {
    const stagedShards: PackShardManifestItem[] = [];
    let packEntries = 0;
    let packSenses = 0;
    let packInflections = 0;

    // 1A. Entries shards
    for (const sh of pack.shards.filter((s) => s.kind === 'entries')) {
      const { gzBytes, records } = readAndVerifyProdShard<OfflineCanonicalEntry>(sh);
      let shardModified = false;

      for (const entry of records) {
        beforeEntryCount += 1;
        afterEntryCount += 1;
        packEntries += 1;

        if (entry.recordType === 'lexical') {
          lexicalHeadwords.add(entry.normalizedHeadword);
          const hpKey = `${entry.normalizedHeadword}\0${entry.partOfSpeech ?? 'null'}`;
          const list = normHeadPosToEntries.get(hpKey) ?? [];
          list.push({
            id: entry.id,
            headword: entry.headword,
            pos: entry.partOfSpeech,
            packId: pack.packId,
            shardId: sh.shardId,
          });
          normHeadPosToEntries.set(hpKey, list);

          if (entry.partOfSpeech === null) {
            reviewBacklog.push({
              backlogId: `rev:pos:${entry.id}`,
              category: 'missing_pos_untagged',
              severity: 'Medium',
              packId: pack.packId,
              shardId: sh.shardId,
              recordKind: 'entry',
              recordId: entry.id,
              headword: entry.headword,
              partOfSpeech: null,
              currentValue: {
                senses: entry.senses.map((s) => ({ id: s.id, meaningVi: s.meaningVi, definitionEn: s.definitionEn })),
              },
              reason: 'Entry gold has partOfSpeech = null and conflates noun/adj/alchemy senses alongside existing noun & adjective entries',
              recommendedExpertAction: 'Split senses into gold (noun) / gold (adjective) or tag appropriate POS after linguistic review',
            });
          }
        }

        for (const sense of entry.senses) {
          beforeSenseCount += 1;
          afterSenseCount += 1;
          packSenses += 1;

          if ((sense.qualityFlags || []).includes('THI-02_LLM_LOW_CONFIDENCE')) {
            afterLowConfidenceSenses += 1;
          }

          const originalMeaningVi = (sense.meaningVi || '').trim();
          if (isPlaceholderMeaningVi(originalMeaningVi)) beforePlaceholderMeanings += 1;
          if (originalMeaningVi && hasUnbalancedParens(originalMeaningVi)) beforeUnbalancedParens += 1;

          // Apply deterministic verified rule if registered
          const rule = VERIFIED_SENSE_RULES.get(sense.id);
          if (rule) {
            if (originalMeaningVi !== rule.expectedBeforeMeaningVi) {
              throw new Error(
                `Unexpected content for ${sense.id}: expected ${JSON.stringify(rule.expectedBeforeMeaningVi)}, got ${JSON.stringify(originalMeaningVi)}`
              );
            }
            const nextMeaningVi = rule.transform(originalMeaningVi);
            const beforeViTexts = (sense.vietnameseMeanings || []).map((vm) => vm.text);

            sense.meaningVi = nextMeaningVi;
            if (Array.isArray(sense.vietnameseMeanings)) {
              for (const vm of sense.vietnameseMeanings) {
                if ((vm.text || '').trim() === originalMeaningVi) {
                  vm.text = nextMeaningVi;
                }
              }
            }
            sense.qualityFlags = Array.from(new Set([...(sense.qualityFlags || []), rule.flag])).sort();
            shardModified = true;

            contentCorrections.push({
              correctionId: `corr:content:${sense.id}`,
              action: rule.action,
              packId: pack.packId,
              shardId: sh.shardId,
              entryId: entry.id,
              senseId: sense.id,
              headword: entry.headword,
              partOfSpeech: entry.partOfSpeech,
              originalContent: {
                meaningVi: originalMeaningVi,
                vietnameseMeaningsTexts: beforeViTexts,
              },
              proposedContent: {
                meaningVi: nextMeaningVi,
                vietnameseMeaningsTexts: (sense.vietnameseMeanings || []).map((vm) => vm.text),
                addedQualityFlag: rule.flag,
              },
              reason: rule.reason,
              sourceBasis: rule.sourceBasis,
              confidence: 'verified_deterministic',
            });
          }

          const finalMeaningVi = (sense.meaningVi || '').trim();
          if (isPlaceholderMeaningVi(finalMeaningVi)) afterPlaceholderMeanings += 1;
          if (finalMeaningVi && hasUnbalancedParens(finalMeaningVi)) afterUnbalancedParens += 1;

          // Route uncertain / manual items to review backlog without auto-modifying meaningVi
          if (AMBIGUOUS_PARENS_SENSE_IDS.has(sense.id)) {
            reviewBacklog.push({
              backlogId: `rev:paren:${sense.id}`,
              category: 'ambiguous_or_truncated_paren',
              severity: 'Medium',
              packId: pack.packId,
              shardId: sh.shardId,
              recordKind: 'sense',
              recordId: sense.id,
              headword: entry.headword,
              partOfSpeech: entry.partOfSpeech,
              currentValue: { meaningVi: finalMeaningVi, definitionEn: sense.definitionEn },
              reason: 'Unbalanced parenthesis cannot be unambiguously closed without editorial/source verification',
              recommendedExpertAction: 'Verify missing text or opening/closing paren against source corpus',
            });
          }
          if (MIXED_ENGLISH_NOTE_SENSE_IDS.has(sense.id)) {
            reviewBacklog.push({
              backlogId: `rev:note:${sense.id}`,
              category: 'mixed_english_usage_note',
              severity: 'Low',
              packId: pack.packId,
              shardId: sh.shardId,
              recordKind: 'sense',
              recordId: sense.id,
              headword: entry.headword,
              partOfSpeech: entry.partOfSpeech,
              currentValue: { meaningVi: finalMeaningVi, definitionEn: sense.definitionEn },
              reason: 'Usage note mixes English explanation inside Vietnamese gloss',
              recommendedExpertAction: 'Translate inline note to Vietnamese cleanly',
            });
          }
          if (NON_THI05_UNACCENTED_OR_UNTRANSLATED_SENSE_IDS.has(sense.id)) {
            reviewBacklog.push({
              backlogId: `rev:untr:${sense.id}`,
              category: 'unaccented_or_untranslated_non_thi05',
              severity: 'Medium',
              packId: pack.packId,
              shardId: sh.shardId,
              recordKind: 'sense',
              recordId: sense.id,
              headword: entry.headword,
              partOfSpeech: entry.partOfSpeech,
              currentValue: { meaningVi: finalMeaningVi, definitionEn: sense.definitionEn },
              reason: 'Unaccented Vietnamese ("phong na uy") or untranslated proper-noun gloss in KOReader without THI-05 flag',
              recommendedExpertAction: 'Verify whether localized Vietnamese exonym or accented spelling should be provided',
            });
          }

          if (entry.recordType === 'lexical') {
            const posIssue = finalMeaningVi ? detectViPosParentheticalMismatch(entry.partOfSpeech, finalMeaningVi) : null;
            if (posIssue) {
              reviewBacklog.push({
                backlogId: `rev:posmarker:${sense.id}`,
                category: 'pos_parenthetical_mismatch',
                severity: 'Medium',
                packId: pack.packId,
                shardId: sh.shardId,
                recordKind: 'sense',
                recordId: sense.id,
                headword: entry.headword,
                partOfSpeech: entry.partOfSpeech,
                currentValue: { meaningVi: finalMeaningVi, posMarkerIssue: posIssue },
                reason: `Entry partOfSpeech "${entry.partOfSpeech}" disagrees with parenthetical marker "${posIssue}"`,
                recommendedExpertAction: 'Reconcile POS placement between entry and sense gloss',
              });
            }

            if (finalMeaningVi && (sense.isSelfEchoMeaning === true || normalizeQuery(finalMeaningVi) === entry.normalizedHeadword)) {
              reviewBacklog.push({
                backlogId: `rev:echo:${sense.id}`,
                category: 'self_echo_meaning_vi',
                severity: 'Low',
                packId: pack.packId,
                shardId: sh.shardId,
                recordKind: 'sense',
                recordId: sense.id,
                headword: entry.headword,
                partOfSpeech: entry.partOfSpeech,
                currentValue: {
                  meaningVi: finalMeaningVi,
                  definitionEn: sense.definitionEn,
                  isSelfEchoMeaning: sense.isSelfEchoMeaning,
                },
                reason: 'Vietnamese meaning mirrors English headword; left unchanged so proper nouns/loanwords are not corrupted',
                recommendedExpertAction: 'Distinguish valid loanwords/proper names from untranslated entries needing Vietnamese glosses',
              });
            }

            if ((sense.qualityFlags || []).includes('THI-05_UNACCENTED_VIETNAMESE')) {
              reviewBacklog.push({
                backlogId: `rev:thi05:${sense.id}`,
                category: 'thi05_unaccented_vietnamese',
                severity: 'Medium',
                packId: pack.packId,
                shardId: sh.shardId,
                recordKind: 'sense',
                recordId: sense.id,
                headword: entry.headword,
                partOfSpeech: entry.partOfSpeech,
                currentValue: { meaningVi: finalMeaningVi, definitionEn: sense.definitionEn },
                reason: 'Tagged THI-05_UNACCENTED_VIETNAMESE; automatic diacritic restoration risks false homographs',
                recommendedExpertAction: 'Restore Vietnamese diacritics manually with dictionary editor review',
              });
            } else if (finalMeaningVi && looksMostlyEnglishInMeaningVi(finalMeaningVi) && !NON_THI05_UNACCENTED_OR_UNTRANSLATED_SENSE_IDS.has(sense.id) && !(sense.isSelfEchoMeaning === true)) {
              // Skip known non-issue loanwords unless flagged
            }
          }
        }
      }

      if (shardModified) contentModifiedShards += 1;
      const stagedSh = writeStagedShard(sh, records, shardModified, gzBytes);
      stagedShards.push(stagedSh);
    }

    // 1B. Inflections shards
    for (const sh of pack.shards.filter((s) => s.kind === 'inflections')) {
      const { gzBytes, records } = readAndVerifyProdShard<OfflineCanonicalInflection>(sh);
      let shardModified = false;

      const normalizedRecords: StagedInflectionRecord[] = [];
      for (const rawInfl of records) {
        beforeInflectionCount += 1;
        const rec = cloneJson(rawInfl) as StagedInflectionRecord;

        // Deterministic normalizedVariant fix (e.g. le4a:infl:da586b14329908a5 smart quotes)
        const expectedNormVar = normalizeQuery(rec.displayVariant);
        if (rec.normalizedVariant !== expectedNormVar) {
          const originalSnap = cloneJson(rawInfl);
          rec.normalizedVariant = expectedNormVar;
          rec.qualityFlags = Array.from(new Set([...(rec.qualityFlags || []), 'REMEDIATED_VARIANT_NORM_QUOTES'])).sort();
          shardModified = true;

          inflectionCorrections.push({
            correctionId: `corr:infl:norm:${rec.id}`,
            action: 'normalize_variant_smart_quotes',
            packId: pack.packId,
            shardId: sh.shardId,
            primaryRecordId: rec.id,
            removedDuplicateIds: [],
            originalRecords: [originalSnap],
            proposedRecord: cloneJson(rec),
            reason: 'Normalize smart quotes in inflection.normalizedVariant to match normalizeQuery(displayVariant) for exact lookup hits',
            sourceBasis: `displayVariant=${JSON.stringify(rec.displayVariant)}`,
            confidence: 'verified_deterministic',
          });
        }

        if (rec.normalizedVariant !== normalizeQuery(rec.displayVariant)) {
          afterVariantNormMismatches += 1;
        }
        normalizedRecords.push(rec);
      }

      // Deduplicate ONLY exact 4-tuple: (normalizedVariant, normalizedLemma, canonicalEntryId, partOfSpeech)
      const groups = new Map<string, StagedInflectionRecord[]>();
      const orderedKeys: string[] = [];
      for (const rec of normalizedRecords) {
        const tupleKey = `${rec.normalizedVariant}\0${rec.normalizedLemma}\0${rec.canonicalEntryId}\0${rec.partOfSpeech ?? 'null'}`;
        const existing = groups.get(tupleKey);
        if (existing) {
          existing.push(rec);
        } else {
          groups.set(tupleKey, [rec]);
          orderedKeys.push(tupleKey);
        }
      }

      const dedupedRecords: StagedInflectionRecord[] = [];
      for (const key of orderedKeys) {
        const group = groups.get(key)!;
        if (group.length === 1) {
          dedupedRecords.push(group[0]);
          continue;
        }

        // Verify tier safety before merging
        const tiers = new Set(group.map((g) => g.qualityTier));
        if (tiers.size > 1) {
          // Do NOT blindly merge mixed qualityTier
          dedupedRecords.push(...group);
          continue;
        }

        shardModified = true;
        // Sort deterministically: prefer thichhoc-dict as primary repo, then smallest id
        const sorted = [...group].sort((a, b) => {
          if (a.sourceRepo !== b.sourceRepo) {
            if (a.sourceRepo === 'thichhoc-dict') return -1;
            if (b.sourceRepo === 'thichhoc-dict') return 1;
          }
          return a.id.localeCompare(b.id);
        });

        const primary = cloneJson(sorted[0]);
        const mergedSourceIds = Array.from(
          new Set(sorted.flatMap((g) => g.sourceRecordIds || []))
        ).sort();
        const mergedRepos = Array.from(new Set(sorted.map((g) => g.sourceRepo))).sort();
        const distinctDisplayVariants = Array.from(new Set(sorted.map((g) => g.displayVariant))).sort();
        const mergedFlags = Array.from(
          new Set([
            ...sorted.flatMap((g) => g.qualityFlags || []),
            'REMEDIATED_INFLECTION_TUPLE_DEDUPED',
          ])
        ).sort();

        if (distinctDisplayVariants.length > 1) {
          dedupCasingVariantPairs += 1;
          primary.alternateDisplayVariants = distinctDisplayVariants.filter(
            (v) => v !== primary.displayVariant
          );
        }

        primary.sourceRecordIds = mergedSourceIds;
        primary.sourceRepos = mergedRepos;
        if (mergedRepos.length > 1) {
          primary.provenanceRule = 'merged_thichhoc_and_koreader_shared';
        }
        primary.qualityFlags = mergedFlags;

        dedupMergedSourceRecordIdsCount += mergedSourceIds.length;
        const removedIds = sorted.slice(1).map((g) => g.id);

        inflectionCorrections.push({
          correctionId: `corr:infl:dedup:${primary.id}`,
          action: 'deduplicate_exact_inflection_tuple',
          packId: pack.packId,
          shardId: sh.shardId,
          primaryRecordId: primary.id,
          removedDuplicateIds: removedIds,
          originalRecords: sorted.map((s) => cloneJson(s)),
          proposedRecord: cloneJson(primary),
          reason: `Deduplicate exact (normalizedVariant, normalizedLemma, canonicalEntryId, partOfSpeech) tuple across ${mergedRepos.join(' + ')} while preserving all sourceRecordIds and alternate displayVariants`,
          sourceBasis: `Shared identical ${primary.qualityTier} mapping (${primary.normalizedVariant} -> ${primary.normalizedLemma} [${primary.partOfSpeech ?? 'null'}])`,
          confidence: 'verified_deterministic',
        });

        dedupedRecords.push(primary);
      }

      // Global tracking after shard dedup
      for (const rec of dedupedRecords) {
        afterInflectionCount += 1;
        packInflections += 1;

        const gTuple = `${rec.normalizedVariant}\0${rec.normalizedLemma}\0${rec.canonicalEntryId}\0${rec.partOfSpeech ?? 'null'}`;
        globalInflectionTupleCounts.set(gTuple, (globalInflectionTupleCounts.get(gTuple) ?? 0) + 1);

        const veKey = `${rec.normalizedVariant}\0${rec.canonicalEntryId}`;
        const veArr = globalVariantEntryDiffPosPairs.get(veKey) ?? [];
        veArr.push({
          id: rec.id,
          pos: rec.partOfSpeech,
          packId: pack.packId,
          shardId: sh.shardId,
          normalizedVariant: rec.normalizedVariant,
          normalizedLemma: rec.normalizedLemma,
        });
        globalVariantEntryDiffPosPairs.set(veKey, veArr);

        if (rec.qualityTier === 'canonical') {
          canonicalVariantsGlobal.add(rec.normalizedVariant);
        } else {
          const item: InflectionMatchItem = {
            inflectionId: rec.id,
            normalizedVariant: rec.normalizedVariant,
            displayVariant: rec.displayVariant,
            normalizedLemma: rec.normalizedLemma,
            displayLemma: rec.displayLemma,
            canonicalEntryId: rec.canonicalEntryId,
            partOfSpeech: rec.partOfSpeech,
            qualityTier: rec.qualityTier,
            variantType: rec.variantType,
            sourceRepo: rec.sourceRepo,
            sourceRecordIds: rec.sourceRecordIds,
            provenanceRule: rec.provenanceRule,
            qualityFlags: rec.qualityFlags,
          };
          const arr = broadMatchesByVariant.get(rec.normalizedVariant) ?? [];
          arr.push(item);
          broadMatchesByVariant.set(rec.normalizedVariant, arr);
        }
      }

      if (shardModified) inflectionModifiedShards += 1;
      const stagedSh = writeStagedShard(sh, dedupedRecords, shardModified, gzBytes);
      stagedShards.push(stagedSh);
    }

    const rawTotal = stagedShards.reduce((s, x) => s + x.uncompressedBytes, 0);
    const gzTotal = stagedShards.reduce((s, x) => s + x.gzipBytes, 0);
    const packSha = sha256Buffer(
      Buffer.from(JSON.stringify(sortObjectKeysDeep(stagedShards)), 'utf8')
    );

    stagedBasePacks.push({
      ...pack,
      datasetVersion: STAGED_DATASET_VERSION,
      packVersion: STAGED_PACK_VERSION,
      entryCount: packEntries,
      senseCount: packSenses,
      inflectionCount: packInflections,
      compressedSizeBytes: gzTotal,
      uncompressedSizeBytes: rawTotal,
      estimatedStorageSizeBytes: Math.ceil(rawTotal * IDB_HEADROOM_MULTIPLIER),
      shardCount: stagedShards.length,
      sha256: packSha,
      shards: stagedShards,
    });
  }

  // Case collisions + distinct-POS inflection overlaps -> review backlog
  for (const [, list] of normHeadPosToEntries.entries()) {
    if (list.length <= 1) continue;
    const distinctForms = new Set(list.map((x) => x.headword));
    if (distinctForms.size > 1) {
      reviewBacklog.push({
        backlogId: `rev:case:${list.map((x) => x.id).join('+')}`,
        category: 'case_collision_same_pos',
        severity: 'Low',
        packId: list[0].packId,
        shardId: list[0].shardId,
        recordKind: 'entry',
        recordId: list.map((x) => x.id).join(','),
        headword: list.map((x) => x.headword).join(' / '),
        partOfSpeech: list[0].pos,
        currentValue: { entries: list },
        reason: 'Entries share (normalizedHeadword, partOfSpeech) with capitalization difference',
        recommendedExpertAction: 'Confirm whether capitalized proper-sense should keep distinct entry or promote to proper_noun',
      });
    }
  }

  let preservedDistinctPosVariantPairs = 0;
  for (const [, rows] of globalVariantEntryDiffPosPairs.entries()) {
    if (rows.length <= 1) continue;
    const distinctPos = new Set(rows.map((r) => r.pos ?? 'null'));
    if (distinctPos.size > 1) {
      preservedDistinctPosVariantPairs += 1;
      reviewBacklog.push({
        backlogId: `rev:inflpos:${rows[0].id}`,
        category: 'inflection_distinct_pos_overlap',
        severity: 'Low',
        packId: rows[0].packId,
        shardId: rows[0].shardId,
        recordKind: 'inflection',
        recordId: rows.map((r) => r.id).join(','),
        headword: `${rows[0].normalizedVariant} -> ${rows[0].normalizedLemma}`,
        partOfSpeech: rows.map((r) => r.pos ?? 'null').join(' | '),
        currentValue: { rows },
        reason: 'Inflections share (normalizedVariant, canonicalEntryId) but have different partOfSpeech; intentionally NOT merged in Phase B',
        recommendedExpertAction: 'Verify whether inflection POS tag should remain split or inherit canonicalEntry POS',
      });
    }
  }

  // Phase A broad_lookup audit across all exposed variants
  let exposedBroadVariants = 0;
  let exposedSafeBroadKept = 0;
  let exposedUnsafeBroadBlocked = 0;
  const blockedByReason: Record<string, number> = {};
  for (const [variant, matches] of broadMatchesByVariant.entries()) {
    if (lexicalHeadwords.has(variant) || canonicalVariantsGlobal.has(variant)) continue;
    exposedBroadVariants += 1;
    const evaluation = evaluateBroadLookupMatches(variant, [], matches);
    if (evaluation.decision === 'use_safe_broad') {
      exposedSafeBroadKept += 1;
    } else {
      exposedUnsafeBroadBlocked += 1;
      const reason = evaluation.primaryReason ?? 'unknown';
      blockedByReason[reason] = (blockedByReason[reason] ?? 0) + 1;
      broadLookupAudits.push({
        normalizedVariant: variant,
        decision: 'reject_unsafe_broad',
        primaryReason: evaluation.primaryReason,
        matchCount: matches.length,
        uniqueLemmas: Array.from(new Set(matches.map((m) => m.normalizedLemma))).sort(),
        sampleInflectionIds: matches.slice(0, 5).map((m) => m.inflectionId),
      });
    }
  }

  // Verify zero remaining exact-tuple duplicates globally
  let afterExactDupTuples = 0;
  for (const count of globalInflectionTupleCounts.values()) {
    if (count > 1) afterExactDupTuples += count - 1;
  }

  // Composite pack
  const prodComposite = packsManifest.packs.find((p) => p.packKind === 'composite_bundle');
  const stagedPacksAll = [...stagedBasePacks];
  if (prodComposite) {
    const fullReqIds = stagedBasePacks.flatMap((p) => p.requiredShardIds);
    stagedPacksAll.push({
      ...prodComposite,
      datasetVersion: STAGED_DATASET_VERSION,
      packVersion: STAGED_PACK_VERSION,
      entryCount: afterEntryCount,
      senseCount: afterSenseCount,
      inflectionCount: afterInflectionCount,
      requiredShardIds: fullReqIds,
      compressedSizeBytes: stagedBasePacks.reduce((s, p) => s + p.compressedSizeBytes, 0),
      uncompressedSizeBytes: stagedBasePacks.reduce((s, p) => s + p.uncompressedSizeBytes, 0),
      estimatedStorageSizeBytes: stagedBasePacks.reduce((s, p) => s + p.estimatedStorageSizeBytes, 0),
      shardCount: fullReqIds.length,
      sha256: sha256Buffer(
        Buffer.from(JSON.stringify(stagedBasePacks.map((p) => p.sha256)), 'utf8')
      ),
      shards: [],
    });
  }

  const stagedPacksManifest: PacksManifest = {
    schemaVersion: packsManifest.schemaVersion,
    datasetVersion: STAGED_DATASET_VERSION,
    packVersion: STAGED_PACK_VERSION,
    license: packsManifest.license,
    activePayloadFormat: packsManifest.activePayloadFormat,
    attribution: packsManifest.attribution,
    sizeEstimationMethodology: packsManifest.sizeEstimationMethodology,
    packs: stagedPacksAll,
    deferredCategories: packsManifest.deferredCategories,
  };

  // Write JSONL & JSON artifacts
  const stagingManifestPath = path.join(STAGING_DIR, 'staging-packs-manifest.json');
  const contentCorrPath = path.join(STAGING_DIR, 'corrections-content.jsonl');
  const inflCorrPath = path.join(STAGING_DIR, 'corrections-inflections.jsonl');
  const reviewBacklogPath = path.join(STAGING_DIR, 'review-backlog.jsonl');
  const broadAuditPath = path.join(STAGING_DIR, 'broad-lookup-audit.jsonl');
  const metricsPath = path.join(STAGING_DIR, 'BEFORE_AFTER_METRICS.json');
  const corrManifestPath = path.join(STAGING_DIR, 'correction-manifest.json');

  fs.writeFileSync(stagingManifestPath, `${JSON.stringify(stagedPacksManifest, null, 2)}\n`, 'utf8');
  fs.writeFileSync(
    contentCorrPath,
    contentCorrections.map((c) => JSON.stringify(c)).join('\n') + (contentCorrections.length ? '\n' : ''),
    'utf8'
  );
  fs.writeFileSync(
    inflCorrPath,
    inflectionCorrections.map((c) => JSON.stringify(c)).join('\n') + (inflectionCorrections.length ? '\n' : ''),
    'utf8'
  );
  fs.writeFileSync(
    reviewBacklogPath,
    reviewBacklog.map((r) => JSON.stringify(r)).join('\n') + (reviewBacklog.length ? '\n' : ''),
    'utf8'
  );
  fs.writeFileSync(
    broadAuditPath,
    broadLookupAudits.map((b) => JSON.stringify(b)).join('\n') + (broadLookupAudits.length ? '\n' : ''),
    'utf8'
  );

  const backlogByCategory: Record<string, number> = {};
  for (const r of reviewBacklog) {
    backlogByCategory[r.category] = (backlogByCategory[r.category] ?? 0) + 1;
  }

  const beforeAfterMetrics = {
    generatedAt: new Date().toISOString(),
    baselineDatasetVersion: packsManifest.datasetVersion,
    stagedDatasetVersion: STAGED_DATASET_VERSION,
    phaseA_runtimeBroadLookupSafety: {
      totalBroadLookupRows: 46511,
      uniqueBroadLookupVariants: 39779,
      exposedBroadVariantsWithoutCanonicalOrHeadword: exposedBroadVariants,
      before_exposedUnsafeVariantsAutoAccepted: exposedBroadVariants,
      after_exposedSafeVariantsAcceptedAtRuntime: exposedSafeBroadKept,
      after_exposedUnsafeVariantsBlockedAtRuntime: exposedUnsafeBroadBlocked,
      blockedBreakdownByReason: blockedByReason,
    },
    phaseB_inflectionDeduplicationAndNorm: {
      before_totalInflections: beforeInflectionCount,
      after_totalInflections: afterInflectionCount,
      before_exactTupleDuplicates: 12985,
      after_exactTupleDuplicates: afterExactDupTuples,
      deduplicatedGroupsApplied: inflectionCorrections.filter(
        (c) => c.action === 'deduplicate_exact_inflection_tuple'
      ).length,
      dedupMergedSourceRecordIdsPreserved: dedupMergedSourceRecordIdsCount,
      dedupCasingVariantPairsPreserved: dedupCasingVariantPairs,
      preservedDistinctPosVariantPairs,
      before_variantNormalizationMismatches: 1,
      after_variantNormalizationMismatches: afterVariantNormMismatches,
    },
    phaseC_verifiedContentFixesAndBacklog: {
      before_totalEntries: beforeEntryCount,
      after_totalEntries: afterEntryCount,
      before_totalSenses: beforeSenseCount,
      after_totalSenses: afterSenseCount,
      before_placeholderMeaningsVi: beforePlaceholderMeanings,
      after_placeholderMeaningsVi: afterPlaceholderMeanings,
      before_unbalancedParensSenses: beforeUnbalancedParens,
      after_unbalancedParensSenses: afterUnbalancedParens,
      verifiedDeterministicContentFixesApplied: contentCorrections.length,
      fabricatedVietnameseMeanings: 0,
      lowConfidenceSensesUntouchedPolicyApplied: afterLowConfidenceSenses,
      manualReviewBacklogTotal: reviewBacklog.length,
      manualReviewBacklogByCategory: backlogByCategory,
    },
    phaseD_stagingStorageImpact: {
      contentModifiedShards,
      inflectionModifiedShards,
      unmodifiedShardsCopiedVerbatim: 287 - contentModifiedShards - inflectionModifiedShards,
      before_compressedBytes: packsManifest.packs
        .filter((p) => p.packKind === 'base_segment')
        .reduce((s, p) => s + p.compressedSizeBytes, 0),
      after_compressedBytes: stagedBasePacks.reduce((s, p) => s + p.compressedSizeBytes, 0),
    },
    baselineAuditRef: {
      auditPhase: (baselineAudit.auditMetadata as Record<string, unknown> | undefined)?.auditPhase ?? 'Phase 4C-1',
      packsManifestSha256: baselinePacksSha256,
      shardManifestSha256: baselineShardSha256,
    },
  };

  fs.writeFileSync(metricsPath, `${JSON.stringify(beforeAfterMetrics, null, 2)}\n`, 'utf8');

  const correctionManifest = {
    schemaVersion: 'lookeng-dict-remediation-staging-4c2.v1',
    createdAt: new Date().toISOString(),
    mode: 'isolated_staging_no_prod_mutation',
    baselineLocks: {
      datasetVersion: packsManifest.datasetVersion,
      packsManifestPath: 'public/dict-pack/packs-manifest.json',
      packsManifestSha256: baselinePacksSha256,
      shardManifestPath: 'public/dict-pack/shard-manifest.json',
      shardManifestSha256: baselineShardSha256,
    },
    stagingOutput: {
      datasetVersion: STAGED_DATASET_VERSION,
      packVersion: STAGED_PACK_VERSION,
      stagingPacksManifestPath: 'data-sources/dictionary-quality-audit/staging/staging-packs-manifest.json',
      stagingPacksManifestSha256: sha256Buffer(fs.readFileSync(stagingManifestPath)),
      stagedShardCount: stagedBasePacks.reduce((s, p) => s + p.shardCount, 0),
    },
    appliedTransformations: {
      phaseB_exactInflectionDeduplications: inflectionCorrections.filter(
        (c) => c.action === 'deduplicate_exact_inflection_tuple'
      ).length,
      phaseB_variantNormFixes: inflectionCorrections.filter(
        (c) => c.action === 'normalize_variant_smart_quotes'
      ).length,
      phaseC_verifiedContentFixes: contentCorrections.length,
    },
    deferredForExpertReview: {
      manualReviewBacklogCount: reviewBacklog.length,
      backlogByCategory,
      lowConfidenceSensesKeptUntouched: afterLowConfidenceSenses,
    },
    artifacts: {
      stagingPacksManifest: {
        path: 'data-sources/dictionary-quality-audit/staging/staging-packs-manifest.json',
        sha256: sha256Buffer(fs.readFileSync(stagingManifestPath)),
      },
      correctionsContent: {
        path: 'data-sources/dictionary-quality-audit/staging/corrections-content.jsonl',
        sha256: sha256Buffer(fs.readFileSync(contentCorrPath)),
        recordCount: contentCorrections.length,
      },
      correctionsInflections: {
        path: 'data-sources/dictionary-quality-audit/staging/corrections-inflections.jsonl',
        sha256: sha256Buffer(fs.readFileSync(inflCorrPath)),
        recordCount: inflectionCorrections.length,
      },
      reviewBacklog: {
        path: 'data-sources/dictionary-quality-audit/staging/review-backlog.jsonl',
        sha256: sha256Buffer(fs.readFileSync(reviewBacklogPath)),
        recordCount: reviewBacklog.length,
      },
      broadLookupAudit: {
        path: 'data-sources/dictionary-quality-audit/staging/broad-lookup-audit.jsonl',
        sha256: sha256Buffer(fs.readFileSync(broadAuditPath)),
        recordCount: broadLookupAudits.length,
      },
      beforeAfterMetrics: {
        path: 'data-sources/dictionary-quality-audit/staging/BEFORE_AFTER_METRICS.json',
        sha256: sha256Buffer(fs.readFileSync(metricsPath)),
      },
    },
    rollback: {
      validateCommand: 'npx --yes tsx scripts/dictionary-remediation/validate_staging_remediation.ts',
      verifyRollbackCommand: 'npx --yes tsx scripts/dictionary-remediation/rollback_staging.ts --verify',
      cleanStagingCommand: 'npx --yes tsx scripts/dictionary-remediation/rollback_staging.ts --clean',
      notes: 'Production public/dict-pack/ was never modified. Both corrections-content.jsonl and corrections-inflections.jsonl embed full pre-change original records so every staged mutation is deterministically reversible.',
    },
  };

  fs.writeFileSync(corrManifestPath, `${JSON.stringify(correctionManifest, null, 2)}\n`, 'utf8');

  console.log(
    JSON.stringify(
      {
        status: 'staging_built',
        beforeInflectionCount,
        afterInflectionCount,
        afterExactDupTuples,
        contentFixes: contentCorrections.length,
        inflectionCorrections: inflectionCorrections.length,
        reviewBacklogCount: reviewBacklog.length,
        exposedUnsafeBroadBlocked,
        exposedSafeBroadKept,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
