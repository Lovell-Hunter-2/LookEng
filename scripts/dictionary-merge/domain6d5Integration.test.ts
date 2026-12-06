import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  parseManifestJson,
  verifyDecompressAndParseShard,
  type OfflineCanonicalEntry,
  type OfflineCanonicalInflection,
  type ShardManifest,
} from '../../src/services/offlineDictionary';

const ROOT_DIR = process.cwd();
const OUT_6D5_DIR = path.join(ROOT_DIR, 'data-sources', 'offline-dictionary-personal-6d5');
const PKG_6D5_DIR = path.join(OUT_6D5_DIR, 'packages');
const PUBLIC_DICT_PACK_DIR = path.join(ROOT_DIR, 'public', 'dict-pack');

const PROHIBITED_RE = /(?:microsoft|sil-glossary|silva-rhetoricae|news-manual|wipo-pearl|fasb-ifrs|oecd-glossary)/i;

test('1. Phase 6D.5 shard-manifest.json and public/dict-pack isolation verify cleanly', () => {
  const manifestPath = path.join(PKG_6D5_DIR, 'shard-manifest.json');
  assert.equal(fs.existsSync(manifestPath), true);

  const parsed = parseManifestJson(JSON.parse(fs.readFileSync(manifestPath, 'utf8')));
  assert.equal(parsed.datasetVersion, '6D5.1.0-personal-domain-integrated');
  assert.equal(parsed.schemaVersion, 'lookeng-offline-pack-4b0.v1');
  assert.equal(parsed.entryShards.length, 214);
  assert.equal(parsed.inflectionShards.length, 134);
  assert.equal(parsed.benchmarkSummary?.entries && (parsed.benchmarkSummary.entries as { totalRecords: number }).totalRecords, 272134);
  assert.equal(parsed.benchmarkSummary?.inflections && (parsed.benchmarkSummary.inflections as { totalRecords: number }).totalRecords, 223879);

  for (const sh of [...parsed.entryShards, ...parsed.inflectionShards]) {
    const filePath = path.join(PKG_6D5_DIR, sh.relativePath);
    assert.equal(fs.existsSync(filePath), true, `Missing shard file ${sh.relativePath}`);
    assert.equal(fs.statSync(filePath).size, sh.gzipBytes, `Size mismatch on ${sh.shardId}`);
  }

  // Ensure public/dict-pack was NOT modified in Prompt 1
  const prodManifestPath = path.join(PUBLIC_DICT_PACK_DIR, 'shard-manifest.json');
  const prodManifest = JSON.parse(fs.readFileSync(prodManifestPath, 'utf8')) as ShardManifest;
  assert.equal(prodManifest.datasetVersion, '6C.1.0-personal-slanglane');
});

test('2. Phase 6D.5 audits confirm 100% Core preservation, exact 26,319 domain accounting, and zero orphans/prohibited sources', () => {
  const coreAudit = JSON.parse(
    fs.readFileSync(path.join(OUT_6D5_DIR, 'audit', 'core_preservation_audit_6d5.json'), 'utf8')
  );
  assert.equal(coreAudit.preservationVerification.passed, true);
  assert.equal(coreAudit.preservationVerification.preservedCoreEntries, 260151);
  assert.equal(coreAudit.preservationVerification.preservedCoreSenses, 498967);
  assert.equal(coreAudit.preservationVerification.overwrittenCoreSenses, 0);
  assert.equal(coreAudit.preservationVerification.deletedCoreSenses, 0);

  const domAudit = JSON.parse(
    fs.readFileSync(path.join(OUT_6D5_DIR, 'audit', 'domain_accounting_audit_6d5.json'), 'utf8')
  );
  assert.equal(domAudit.integrationAccounting.exactAccountingMatch, true);
  assert.equal(domAudit.integrationAccounting.accountedTotalSenses, 26319);
  assert.equal(domAudit.integrationAccounting.statusCounts.SOURCE_VERIFIED, 4130);
  assert.equal(domAudit.integrationAccounting.statusCounts.MODEL_TRANSLATED, 20792);
  assert.equal(domAudit.integrationAccounting.statusCounts.HUMAN_REVIEW_REQUIRED, 1397);
  assert.equal(Object.keys(domAudit.integrationAccounting.domainSenseCounts).length, 10);

  const codecAudit = JSON.parse(
    fs.readFileSync(path.join(OUT_6D5_DIR, 'audit', 'codec_and_inflection_audit_6d5.json'), 'utf8')
  );
  assert.equal(codecAudit.prohibitedSourcesCount, 0);
  assert.equal(codecAudit.orphanInflectionsCount, 0);
  assert.equal(codecAudit.totalEntriesCount, 272134);
  assert.equal(codecAudit.totalSensesCount, 525286);
  assert.equal(codecAudit.totalInflectionsCount, 223879);

  const polysemy = JSON.parse(
    fs.readFileSync(path.join(OUT_6D5_DIR, 'audit', 'polysemy_verification_6d5.json'), 'utf8')
  ) as Record<
    string,
    { corePrimarySenses: number; domainSenses: number; entries: Array<{ firstSenseIsPrimaryCore: boolean }> }
  >;
  for (const w of ['equity', 'bond', 'token', 'model', 'instrument', 'container', 'algorithm', 'syntax', 'margin', 'class', 'thread']) {
    assert.ok(polysemy[w], `Missing polysemy audit for ${w}`);
    assert.ok(polysemy[w].corePrimarySenses >= 1, `${w} should keep core primary senses`);
    assert.ok(polysemy[w].domainSenses >= 1, `${w} should contain domain senses`);
    assert.equal(polysemy[w].entries[0].firstSenseIsPrimaryCore, true, `${w} first sense must be Core primary`);
  }
});

test('3. Sampled 6D.5 entry and inflection shards decompress cleanly through codec.ts with zero prohibited sources', async () => {
  const manifest = parseManifestJson(
    JSON.parse(fs.readFileSync(path.join(PKG_6D5_DIR, 'shard-manifest.json'), 'utf8'))
  );
  const sampleEntryShards = [
    manifest.entryShards[0],
    manifest.entryShards.find((s) => s.minKey <= 'ancestral' && s.maxKey >= 'ancestral')!,
    manifest.entryShards.find((s) => s.minKey <= 'margin' && s.maxKey >= 'margin')!,
    manifest.entryShards[manifest.entryShards.length - 1],
  ];

  for (const sh of sampleEntryShards) {
    assert.ok(sh);
    const bytes = fs.readFileSync(path.join(PKG_6D5_DIR, sh.relativePath));
    const parsed = await verifyDecompressAndParseShard(bytes, sh);
    assert.equal(parsed.kind, 'entries');
    for (const rec of parsed.records as OfflineCanonicalEntry[]) {
      assert.equal(
        rec.sourceRefs.some((r) => PROHIBITED_RE.test(r.sourceRepo)),
        false,
        `Prohibited source in ${rec.id}`
      );
      for (const s of rec.senses) {
        assert.equal(
          s.sourceRefs.some((r) => PROHIBITED_RE.test(r.sourceRepo)),
          false,
          `Prohibited sense source in ${s.id}`
        );
      }
    }
  }

  const sampleInflShards = [
    manifest.inflectionShards[0],
    manifest.inflectionShards[Math.floor(manifest.inflectionShards.length / 2)],
    manifest.inflectionShards[manifest.inflectionShards.length - 1],
  ];
  for (const sh of sampleInflShards) {
    const bytes = fs.readFileSync(path.join(PKG_6D5_DIR, sh.relativePath));
    const parsed = await verifyDecompressAndParseShard(bytes, sh);
    assert.equal(parsed.kind, 'inflections');
    for (const inf of parsed.records as OfflineCanonicalInflection[]) {
      assert.equal(PROHIBITED_RE.test(inf.sourceRepo), false, `Prohibited inflection repo in ${inf.id}`);
    }
  }
});
