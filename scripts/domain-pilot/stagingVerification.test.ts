import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildDomainBadgeLabel,
  validateOfflineDomainMeta,
  type DomainTaxonomyDocument,
  type OfflineDomainMeta,
} from './domainTaxonomy';

const ROOT = process.cwd();
const PILOT_ROOT = resolve(ROOT, 'data-sources/domain-pilot-tech');

function sha256File(filePath: string): string {
  const hash = createHash('sha256');
  hash.update(readFileSync(filePath));
  return hash.digest('hex');
}

const taxonomyDoc = JSON.parse(
  readFileSync(resolve(PILOT_ROOT, 'manifests/domain_taxonomy.json'), 'utf-8'),
) as DomainTaxonomyDocument;

const rawManifest = JSON.parse(
  readFileSync(resolve(PILOT_ROOT, 'manifests/raw_sources_manifest.json'), 'utf-8'),
) as {
  sources: Array<{
    sourceId: string;
    licenseTier: string;
    files?: Array<{ relativePath: string; bytes: number; sha256: string }>;
  }>;
};

const stagingManifest = JSON.parse(
  readFileSync(resolve(PILOT_ROOT, 'manifests/staging_manifest.json'), 'utf-8'),
) as {
  licenseBoundary: string;
  artifacts: Record<string, { relativePath: string; lines: number; bytes: number; sha256: string }>;
  counts: {
    stagedEntries: number;
    uniqueHeadwords: number;
    stagedSenses: number;
    stagedInflections: number;
    techItSenses: number;
    scienceEduSubsetSenses: number;
  };
};

const qualityAudit = JSON.parse(
  readFileSync(resolve(PILOT_ROOT, 'audit/pilot_quality_audit.json'), 'utf-8'),
) as {
  core6cBaselinePreserved: {
    datasetVersion: string;
    entriesTotal: number;
    sensesTotal: number;
    overwrittenCoreSenses: number;
    deletedCoreSenses: number;
  };
  subdomainCounts: Record<string, number>;
  conditionalIsolationVerified: {
    leakedConditionalRecordsCount: number;
    microsoftTerminologyBenchmark: {
      present: boolean;
      mixedIntoPublicStaging: boolean;
      totalMicrosoftEnglishTerms: number;
    };
  };
};

const polysemyReport = JSON.parse(
  readFileSync(resolve(PILOT_ROOT, 'audit/polysemy_verification.json'), 'utf-8'),
) as Record<
  string,
  {
    coreEntriesCount: number;
    coreSensesTotal: number;
    corePreservedUntouched: boolean;
    pilotStagedEntriesCount: number;
    relatedCompoundHeadwords: string[];
    pilotDomainSenses: Array<{
      domain: string;
      subdomain: string;
      definitionEn: string;
      meaningVi: string;
      isPendingTranslation: boolean;
      coreOverlapAction: string;
    }>;
  }
>;

const stagedEntriesLines = readFileSync(
  resolve(PILOT_ROOT, 'staging/canonical_entries.jsonl'),
  'utf-8',
)
  .trim()
  .split('\n');
const stagedEntries = stagedEntriesLines.map((line) => JSON.parse(line));

const stagedInflectionsLines = readFileSync(
  resolve(PILOT_ROOT, 'staging/canonical_inflections.jsonl'),
  'utf-8',
)
  .trim()
  .split('\n');
const stagedInflections = stagedInflectionsLines.map((line) => JSON.parse(line));

test('AT1-AT2: Raw and staging manifests pass exact byte-size and SHA-256 integrity checks', () => {
  for (const src of rawManifest.sources) {
    for (const fileMeta of src.files ?? []) {
      const fullPath = resolve(PILOT_ROOT, fileMeta.relativePath);
      assert.equal(existsSync(fullPath), true, `Missing raw file: ${fileMeta.relativePath}`);
      assert.equal(statSync(fullPath).size, fileMeta.bytes, `Byte mismatch on ${fileMeta.relativePath}`);
      assert.equal(sha256File(fullPath), fileMeta.sha256, `SHA-256 mismatch on ${fileMeta.relativePath}`);
    }
  }

  for (const [name, meta] of Object.entries(stagingManifest.artifacts)) {
    const fullPath = resolve(PILOT_ROOT, meta.relativePath);
    assert.equal(existsSync(fullPath), true, `Missing staging artifact: ${name}`);
    assert.equal(statSync(fullPath).size, meta.bytes, `Byte mismatch on ${name}`);
    assert.equal(sha256File(fullPath), meta.sha256, `SHA-256 mismatch on ${name}`);
  }

  assert.equal(stagedEntries.length, stagingManifest.counts.stagedEntries);
  assert.equal(stagedInflections.length, stagingManifest.counts.stagedInflections);
});

test('AT3: Group 01 tech_it hits 3,000-5,000 target across all 8 subdomains + Group 06 subset verified', () => {
  assert.ok(
    stagingManifest.counts.techItSenses >= 3000 && stagingManifest.counts.techItSenses <= 5000,
    `Expected tech_it senses in [3000, 5000], got ${stagingManifest.counts.techItSenses}`,
  );
  assert.ok(
    stagingManifest.counts.scienceEduSubsetSenses >= 300,
    `Expected science_edu subset >= 300, got ${stagingManifest.counts.scienceEduSubsetSenses}`,
  );

  const requiredTechSubdomains = [
    'tech_it:programming',
    'tech_it:software_engineering',
    'tech_it:ai_ml',
    'tech_it:data_science',
    'tech_it:cybersecurity',
    'tech_it:computer_networks',
    'tech_it:cloud_computing',
    'tech_it:devops',
  ];
  for (const key of requiredTechSubdomains) {
    assert.ok(
      (qualityAudit.subdomainCounts[key] ?? 0) >= 50,
      `Subdomain ${key} should have substantial coverage (>=50), got ${qualityAudit.subdomainCounts[key]}`,
    );
  }
});

test('AT4-AT5: Zero definitionless stubs, clean formatting, valid domainMeta & provenance on every staged record', () => {
  const entryIds = new Set<string>();

  for (const entry of stagedEntries) {
    assert.ok(entry.id && !entryIds.has(entry.id), `Duplicate or empty entry id: ${entry.id}`);
    entryIds.add(entry.id);
    assert.ok(entry.headword && entry.normalizedHeadword);
    assert.equal(entry.containsUnresolvedProvenance, false);
    assert.ok(Array.isArray(entry.sourceRefs) && entry.sourceRefs.length > 0);
    assert.ok(Array.isArray(entry.senses) && entry.senses.length > 0);

    for (const sense of entry.senses) {
      const def: string = sense.definitionEn;
      assert.ok(typeof def === 'string' && def.length >= 20, `Short definition on ${entry.headword}: ${def}`);
      assert.equal(/<[a-z/][^>]*>|\{\{/.test(def), false, `HTML/Kuma leak on ${entry.headword}: ${def}`);
      assert.equal(/\s+[,.;:!?]/.test(def), false, `Space-before-punctuation on ${entry.headword}: ${def}`);
      assert.equal(def.trimEnd().endsWith(':'), false, `Trailing colon on ${entry.headword}: ${def}`);

      const dm = sense.domainMeta as OfflineDomainMeta;
      const metaCheck = validateOfflineDomainMeta(dm, taxonomyDoc);
      assert.equal(metaCheck.valid, true, `Invalid domainMeta on ${entry.headword}: ${metaCheck.errors.join('; ')}`);
      assert.ok(sense.labels.includes(buildDomainBadgeLabel(dm)));

      if (sense.isPendingTranslation) {
        assert.equal(sense.meaningVi, '');
        assert.equal(sense.vietnameseMeanings.length, 0);
      } else {
        assert.ok(sense.meaningVi.trim().length > 0);
        assert.ok(sense.vietnameseMeanings.length > 0);
      }
    }
  }

  // Verify inflection foreign keys
  for (const infl of stagedInflections) {
    assert.equal(entryIds.has(infl.canonicalEntryId), true, `Dangling inflection target: ${infl.canonicalEntryId}`);
  }
});

test('AT6: Strict CONDITIONAL isolation (Microsoft Terminology excluded from normalized/ and staging/)', () => {
  assert.equal(qualityAudit.conditionalIsolationVerified.leakedConditionalRecordsCount, 0);
  assert.equal(qualityAudit.conditionalIsolationVerified.microsoftTerminologyBenchmark.present, true);
  assert.equal(
    qualityAudit.conditionalIsolationVerified.microsoftTerminologyBenchmark.mixedIntoPublicStaging,
    false,
  );

  for (const entry of stagedEntries) {
    for (const ref of entry.sourceRefs) {
      assert.equal(
        String(ref.sourceRepo).toLowerCase().includes('microsoft'),
        false,
        `Leaked conditional sourceRepo on ${entry.id}`,
      );
    }
  }
});

test('AT7-AT9: Polysemy preservation, negative controls, and Phase 6C/production pack immutability', () => {
  assert.equal(qualityAudit.core6cBaselinePreserved.overwrittenCoreSenses, 0);
  assert.equal(qualityAudit.core6cBaselinePreserved.deletedCoreSenses, 0);

  const expectedWords = [
    'equity',
    'consideration',
    'conversion',
    'container',
    'pipeline',
    'cache',
    'token',
    'margin',
    'injection',
  ];
  for (const w of expectedWords) {
    const rec = polysemyReport[w];
    assert.ok(rec, `Missing polysemy report entry for ${w}`);
    assert.ok(rec.coreEntriesCount >= 1 && rec.coreSensesTotal >= 5, `Core 6C baseline missing for ${w}`);
    assert.equal(rec.corePreservedUntouched, true);
  }

  // Finance/Law negative controls must NOT be misclassified into Tech/IT
  assert.equal(polysemyReport.equity.pilotStagedEntriesCount, 0);
  assert.equal(polysemyReport.consideration.pilotStagedEntriesCount, 0);

  // Polysemous Tech/IT terms must retain clean additive domain senses
  assert.ok(polysemyReport.container.pilotDomainSenses.some((s) => s.subdomain === 'cloud_computing'));
  assert.ok(polysemyReport.pipeline.pilotDomainSenses.some((s) => s.subdomain === 'ai_ml'));
  assert.ok(polysemyReport.cache.pilotDomainSenses.some((s) => s.subdomain === 'computer_networks'));
  assert.ok(polysemyReport.margin.pilotDomainSenses.some((s) => s.subdomain === 'cybersecurity'));
  assert.ok(polysemyReport.injection.relatedCompoundHeadwords.includes('sql injection'));

  // Security token sense must not be falsely tagged with NLP "từ tố"
  const secToken = polysemyReport.token.pilotDomainSenses.find((s) => s.subdomain === 'cybersecurity');
  assert.ok(secToken, 'Expected cybersecurity token sense');
  assert.equal(secToken.meaningVi, '');
  assert.equal(secToken.isPendingTranslation, true);

  // Verify production public/dict-pack and Phase 6C Core remain untouched
  const prodManifest = JSON.parse(
    readFileSync(resolve(ROOT, 'public/dict-pack/shard-manifest.json'), 'utf-8'),
  ) as { datasetVersion: string };
  const coreManifest = JSON.parse(
    readFileSync(resolve(ROOT, 'data-sources/offline-dictionary-personal-6c/packages/shard-manifest.json'), 'utf-8'),
  ) as { datasetVersion: string };
  assert.equal(coreManifest.datasetVersion, '6C.1.0-personal-slanglane');
  assert.equal(prodManifest.datasetVersion, '6C.1.0-personal-slanglane');
  assert.equal(existsSync(resolve(PILOT_ROOT, 'ATTRIBUTION.md')), true);
});
