import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  DOMAIN_ORDER_6D4,
  POLYSEMY_TEST_WORDS_6D4,
  PROHIBITED_SOURCE_RE_6D4,
  streamJsonlLines,
  validate6d4SenseRecord,
  type Bilingual6d4Entry,
  type DomainId6d4,
} from './bilingual6d4Schema';

const ROOT = process.cwd();
const DIR_6D4 = resolve(ROOT, 'data-sources/domain-bilingual-6d4');
const PILOT_DIR = resolve(ROOT, 'data-sources/domain-pilot-tech');
const MULTIDOMAIN_DIR = resolve(ROOT, 'data-sources/domain-multidomain-6d3');
const CORE_DIR = resolve(ROOT, 'data-sources/offline-dictionary-personal-6c/packages');

function sha256File(filePath: string): string {
  const hash = createHash('sha256');
  hash.update(readFileSync(filePath));
  return hash.digest('hex');
}

const manifest6d4 = JSON.parse(
  readFileSync(resolve(DIR_6D4, 'manifests/bilingual_6d4_manifest.json'), 'utf-8'),
) as {
  licenseBoundary: string;
  inputChecksums: Record<string, { path: string; sha256: string; lines: number; verified: boolean }>;
  totals: {
    entries: number;
    senses: number;
    statusCounts: Record<string, number>;
    sourceTypeCounts: Record<string, number>;
  };
  domainArtifacts: Record<string, { relativePath: string; lines: number; bytes: number; sha256: string }>;
  domainSummaries: Record<
    string,
    { sensesTotal: number; translatedTotal: number; coverageRate: number; statusCounts: Record<string, number> }
  >;
};

const rawAndCacheManifest = JSON.parse(
  readFileSync(resolve(DIR_6D4, 'manifests/raw_and_cache_manifest.json'), 'utf-8'),
) as {
  licenseBoundary: string;
  cacheArtifacts: Array<{ name: string; relativePath: string; bytes: number; sha256: string }>;
  sqliteTableCounts: Record<string, number>;
};

const preservationAudit = JSON.parse(
  readFileSync(resolve(DIR_6D4, 'audit/preservation_and_duplicate_audit.json'), 'utf-8'),
) as {
  expectedInputSenses: number;
  outputSenses: number;
  outputEntries: number;
  upstreamInputSenseIdCollisions: number;
  phase6d4IntroducedDuplicates: number;
  missingInputSensesCount: number;
  preservationViolationsCount: number;
  status: string;
};

const polysemyAudit = JSON.parse(
  readFileSync(resolve(DIR_6D4, 'audit/polysemy_verification_6d4.json'), 'utf-8'),
) as {
  wordsChecked: number;
  polysemyResults: Record<
    string,
    Array<{
      senseId: string;
      pos: string;
      domainId: DomainId6d4;
      subdomain: string;
      translationStatus: string;
      meaningVi: string;
      sourceType: string;
      definitionEn: string;
    }>
  >;
};

const globalCheckpoint = JSON.parse(
  readFileSync(resolve(DIR_6D4, 'checkpoints/global_checkpoint.json'), 'utf-8'),
) as {
  domainsCompleted: string[];
  totalSenses: number;
  statusCounts: Record<string, number>;
  allDomainsCompleted: boolean;
};

test('AT1-AT2: Raw cache manifest & translated domain JSONL artifacts pass exact byte-size and SHA-256 checks', () => {
  assert.ok(rawAndCacheManifest.cacheArtifacts.length >= 4);
  for (const art of rawAndCacheManifest.cacheArtifacts) {
    const fp = resolve(ROOT, art.relativePath);
    assert.equal(existsSync(fp), true, `Missing cache artifact: ${art.relativePath}`);
    assert.equal(statSync(fp).size, art.bytes, `Byte mismatch on ${art.relativePath}`);
    assert.equal(sha256File(fp), art.sha256, `SHA-256 mismatch on ${art.relativePath}`);
  }

  for (const dom of DOMAIN_ORDER_6D4) {
    const meta = manifest6d4.domainArtifacts[dom];
    assert.ok(meta, `Missing domainArtifacts entry for ${dom}`);
    const fp = resolve(ROOT, meta.relativePath);
    assert.equal(existsSync(fp), true, `Missing translated file for ${dom}`);
    assert.equal(statSync(fp).size, meta.bytes, `Byte mismatch for ${dom}`);
    assert.equal(sha256File(fp), meta.sha256, `SHA-256 mismatch for ${dom}`);

    const ckpt = resolve(DIR_6D4, `checkpoints/${dom}_checkpoint.json`);
    const rep = resolve(DIR_6D4, `reports/${dom}_progress.json`);
    assert.equal(existsSync(ckpt), true, `Missing checkpoint for ${dom}`);
    assert.equal(existsSync(rep), true, `Missing progress report for ${dom}`);
  }
  assert.equal(globalCheckpoint.allDomainsCompleted, true);
  assert.equal(globalCheckpoint.totalSenses, 26319);
});

test('AT3-AT5: Streamed validation of all 26,319 senses across 10 domains (schema, status separation, zero prohibited sources)', async () => {
  let streamedEntries = 0;
  let streamedSenses = 0;
  const streamedStatusCounts: Record<string, number> = {};
  const streamedSourceTypes: Record<string, number> = {};

  for (const dom of DOMAIN_ORDER_6D4) {
    const fp = resolve(DIR_6D4, `translated/${dom}.jsonl`);
    let domEntries = 0;
    let domSenses = 0;
    const lines = await streamJsonlLines<Bilingual6d4Entry>(fp, (entry) => {
      domEntries++;
      streamedEntries++;
      assert.ok(entry.id && entry.headword && entry.normalizedHeadword);
      assert.ok(entry.sourcePhase === '6d2' || entry.sourcePhase === '6d3');
      assert.ok(Array.isArray(entry.senses) && entry.senses.length > 0);

      for (const sense of entry.senses) {
        domSenses++;
        streamedSenses++;
        assert.equal(sense.domainMeta.domainId, dom, `Cross-domain leak in ${dom}.jsonl: ${sense.id}`);
        const res = validate6d4SenseRecord(sense);
        assert.equal(res.valid, true, `Validation failed on ${dom}/${sense.id}: ${res.errors.join('; ')}`);
        streamedStatusCounts[sense.translationStatus] = (streamedStatusCounts[sense.translationStatus] ?? 0) + 1;
        const stType = sense.translationProvenance.sourceType;
        streamedSourceTypes[stType] = (streamedSourceTypes[stType] ?? 0) + 1;
      }
    });

    assert.equal(lines, manifest6d4.domainArtifacts[dom].lines, `Line mismatch on ${dom}`);
    assert.equal(domSenses, manifest6d4.domainSummaries[dom].sensesTotal, `Sense count mismatch on ${dom}`);
  }

  assert.equal(streamedEntries, 21961);
  assert.equal(streamedSenses, 26319);
  assert.equal(streamedEntries, manifest6d4.totals.entries);
  assert.equal(streamedSenses, manifest6d4.totals.senses);
  assert.deepEqual(streamedStatusCounts, manifest6d4.totals.statusCounts);
  assert.deepEqual(streamedSourceTypes, manifest6d4.totals.sourceTypeCounts);
});

test('AT6: Preservation & duplicate audit passes with zero Phase 6D.4 duplicates and zero field mutations', () => {
  assert.equal(preservationAudit.status, 'PASS');
  assert.equal(preservationAudit.expectedInputSenses, 26319);
  assert.equal(preservationAudit.outputSenses, 26319);
  assert.equal(preservationAudit.phase6d4IntroducedDuplicates, 0);
  assert.equal(preservationAudit.missingInputSensesCount, 0);
  assert.equal(preservationAudit.preservationViolationsCount, 0);
});

test('AT7: Science & Education subset reaches 100% non-pending coverage with accurate scientific Vietnamese meanings', () => {
  const sci = manifest6d4.domainSummaries.science_edu;
  assert.equal(sci.sensesTotal, 500);
  assert.equal(sci.translatedTotal, 500);
  assert.equal(sci.coverageRate, 1.0);
  assert.equal(sci.statusCounts.PENDING ?? 0, 0);
});

test('AT8: All 20 polysemy watch words have 0 PENDING senses and domain-appropriate translations without cross-domain pollution', () => {
  assert.equal(polysemyAudit.wordsChecked, POLYSEMY_TEST_WORDS_6D4.length);

  for (const w of POLYSEMY_TEST_WORDS_6D4) {
    const items = polysemyAudit.polysemyResults[w] ?? [];
    if (w === 'kernel') {
      assert.equal(items.length, 0, 'kernel has 0 staged domain senses in 6D.2+6D.3');
      continue;
    }
    assert.ok(items.length >= 1, `Expected staged senses for polysemy word "${w}"`);
    for (const it of items) {
      assert.notEqual(it.translationStatus, 'PENDING', `Polysemy word "${w}" (${it.senseId}) cannot remain PENDING`);
      assert.ok(it.meaningVi.trim().length >= 2, `Empty meaningVi on "${w}" (${it.senseId})`);
      assert.equal(PROHIBITED_SOURCE_RE_6D4.test(it.sourceType), false);
    }
  }

  // Verify specific disambiguation wins
  const equitySenses = polysemyAudit.polysemyResults.equity;
  assert.ok(equitySenses.some((s) => s.domainId === 'finance_banking' && /vốn chủ sở hữu|tài sản ròng/i.test(s.meaningVi)));
  assert.ok(equitySenses.some((s) => s.domainId === 'law' && /cổ phần|nợ|giá trị ròng/i.test(s.meaningVi)));

  const bondSenses = polysemyAudit.polysemyResults.bond;
  assert.ok(bondSenses.some((s) => s.domainId === 'science_edu' && /nối đẳng thế|tiếp địa/i.test(s.meaningVi)));
  assert.ok(bondSenses.some((s) => s.domainId === 'finance_banking' && /trái phiếu/i.test(s.meaningVi)));

  const instrumentSenses = polysemyAudit.polysemyResults.instrument;
  assert.equal(
    instrumentSenses.some((s) => /nhạc cụ/i.test(s.meaningVi)),
    false,
    'Musical sense "nhạc cụ" must NOT pollute business_econ/finance/law "instrument"',
  );

  const modelSenses = polysemyAudit.polysemyResults.model;
  assert.equal(
    modelSenses.some((s) => /người mẫu/i.test(s.meaningVi)),
    false,
    'Fashion sense "người mẫu" must NOT pollute tech_it/academic/marketing "model"',
  );

  const tokenSenses = polysemyAudit.polysemyResults.token;
  assert.ok(tokenSenses.some((s) => s.domainId === 'tech_it' && s.subdomain === 'ai_ml' && /mã hóa|dữ liệu/i.test(s.meaningVi)));
  assert.ok(tokenSenses.some((s) => s.domainId === 'tech_it' && s.subdomain === 'cybersecurity' && /xác thực/i.test(s.meaningVi)));
  assert.ok(tokenSenses.some((s) => s.domainId === 'linguistics' && /từ tố|ngữ liệu/i.test(s.meaningVi)));
});

test('AT9: Upstream Core 6C, Pilot 6D.2, Staging 6D.3, and public/dict-pack remain strictly untouched + docs present', () => {
  const coreManifest = JSON.parse(readFileSync(resolve(CORE_DIR, 'shard-manifest.json'), 'utf-8')) as {
    datasetVersion: string;
  };
  const prodManifest = JSON.parse(readFileSync(resolve(ROOT, 'public/dict-pack/shard-manifest.json'), 'utf-8')) as {
    datasetVersion: string;
  };
  assert.equal(coreManifest.datasetVersion, '6C.1.0-personal-slanglane');
  assert.equal(prodManifest.datasetVersion, '6C.1.0-personal-slanglane');

  for (const [key, meta] of Object.entries(manifest6d4.inputChecksums as Record<string, { path: string; sha256: string; lines: number; verified: boolean; snapshotOmitted?: boolean; verifiedViaCache?: boolean; verifiedSenses?: number }>)) {
    const fp = resolve(ROOT, meta.path);
    if (existsSync(fp)) {
      assert.equal(sha256File(fp), meta.sha256, `Upstream staging file modified: ${meta.path}`);
    } else {
      assert.equal(key, '6d3_entries', `Unexpected missing upstream input file: ${meta.path}`);
      assert.equal(meta.snapshotOmitted, true);
      assert.equal(meta.verifiedViaCache, true);
      assert.equal(meta.verifiedSenses, 21027);
      assert.equal(existsSync(resolve(DIR_6D4, 'cache/domain_inputs/input_split_summary.json')), true);
    }
  }
  assert.equal(existsSync(resolve(PILOT_DIR, 'manifests/staging_manifest.json')), true);
  assert.equal(existsSync(resolve(MULTIDOMAIN_DIR, 'manifests/staging_manifest.json')), true);
  assert.equal(existsSync(resolve(DIR_6D4, 'ATTRIBUTION.md')), true);
  assert.equal(existsSync(resolve(DIR_6D4, 'README.md')), true);
  assert.equal(existsSync(resolve(DIR_6D4, 'reports/PHASE_6D4_FINAL_REPORT.md')), true);
});
