import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildDomainBadgeLabel,
  type DomainTaxonomyDocument,
  type OfflineDomainMeta,
} from '../domain-pilot/domainTaxonomy';
import { validate6d3SenseRecord, type Staged6d3SenseCheckInput } from './domain6d3Schema';

const ROOT = process.cwd();
const DIR_6D3 = resolve(ROOT, 'data-sources/domain-multidomain-6d3');
const PILOT_DIR = resolve(ROOT, 'data-sources/domain-pilot-tech');
const CORE_DIR = resolve(ROOT, 'data-sources/offline-dictionary-personal-6c/packages');

function sha256File(filePath: string): string {
  const hash = createHash('sha256');
  hash.update(readFileSync(filePath));
  return hash.digest('hex');
}

const taxonomyDoc = JSON.parse(
  readFileSync(resolve(PILOT_DIR, 'manifests/domain_taxonomy.json'), 'utf-8'),
) as DomainTaxonomyDocument;

const rawManifest = JSON.parse(
  readFileSync(resolve(DIR_6D3, 'manifests/raw_sources_manifest.json'), 'utf-8'),
) as {
  sources: Array<{
    sourceId: string;
    wave: number | string;
    licenseTier: string;
    files?: Array<{ relativePath: string; bytes: number; sha256: string }>;
  }>;
};

const stagingManifest = JSON.parse(
  readFileSync(resolve(DIR_6D3, 'manifests/staging_manifest.json'), 'utf-8'),
) as {
  licenseBoundary: string;
  artifacts: Record<string, { relativePath: string; lines: number; bytes: number; sha256: string }>;
  counts: {
    stagedEntries: number;
    uniqueHeadwords: number;
    stagedSenses: number;
    stagedInflections: number;
    domainCounts: Record<string, number>;
    subdomainCounts: Record<string, number>;
  };
};

const qualityAudit = JSON.parse(
  readFileSync(resolve(DIR_6D3, 'audit/multidomain_quality_audit.json'), 'utf-8'),
) as {
  rawManifestFilesVerified: number;
  missingSubdomains: string[];
  hygieneChecks: {
    shortDefinitions: number;
    htmlOrKumaLeaks: number;
    spaceBeforePunct: number;
    trailingColon: number;
    leakedConditionalRecords: number;
    definitionlessWordlistImports: number;
  };
  literatureSeparation: Record<string, number>;
  lawJurisdictionBreakdown: Record<string, number>;
  conditionalIsolationVerified: {
    leakedConditionalRecordsCount: number;
    registryPresent: boolean;
  };
};

const preservationAudit = JSON.parse(
  readFileSync(resolve(DIR_6D3, 'audit/core_and_pilot_preservation_audit.json'), 'utf-8'),
) as {
  core6cBaseline: {
    datasetVersion: string;
    entriesTotal: number;
    sensesTotal: number;
    overwrittenCoreSenses: number;
    deletedCoreSenses: number;
  };
  productionPublicDictPack: {
    datasetVersion: string;
    untouched: boolean;
  };
  pilot6d2Staging: {
    entriesTotal: number;
    sensesTotal: number;
    manifestMatchesDisk: boolean;
    overwrittenPilotSenses: number;
    deletedPilotSenses: number;
  };
};

const polysemyReport = JSON.parse(
  readFileSync(resolve(DIR_6D3, 'audit/polysemy_verification.json'), 'utf-8'),
) as Record<
  string,
  {
    coreEntriesCount: number;
    coreSensesTotal: number;
    corePreservedUntouched: boolean;
    pilotEntriesCount: number;
    staged6d3EntriesCount: number;
    staged6d3SensesCount: number;
    relatedCompoundHeadwords: string[];
    staged6d3DomainSenses: Array<{
      partOfSpeech: string;
      domain: string;
      subdomain: string;
      entryKind: string;
      definitionEn: string;
      meaningVi: string;
      isPendingTranslation: boolean;
      coreOverlapAction: string;
    }>;
  }
>;

const stagedEntries = readFileSync(resolve(DIR_6D3, 'staging/canonical_entries.jsonl'), 'utf-8')
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line));

const stagedInflections = readFileSync(resolve(DIR_6D3, 'staging/canonical_inflections.jsonl'), 'utf-8')
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line));

const stagedByHeadword = new Map<string, typeof stagedEntries>();
for (const e of stagedEntries) {
  const arr = stagedByHeadword.get(e.normalizedHeadword) ?? [];
  arr.push(e);
  stagedByHeadword.set(e.normalizedHeadword, arr);
}

test('AT1-AT2: Raw and staging manifests pass exact byte-size and SHA-256 integrity checks', () => {
  let rawFilesChecked = 0;
  for (const src of rawManifest.sources) {
    assert.equal(src.licenseTier, 'PUBLIC-COMPATIBLE', `Non-public source in raw manifest: ${src.sourceId}`);
    for (const fileMeta of src.files ?? []) {
      const fullPath = resolve(DIR_6D3, fileMeta.relativePath);
      assert.equal(existsSync(fullPath), true, `Missing raw file: ${fileMeta.relativePath}`);
      assert.equal(statSync(fullPath).size, fileMeta.bytes, `Byte mismatch on ${fileMeta.relativePath}`);
      assert.equal(sha256File(fullPath), fileMeta.sha256, `SHA-256 mismatch on ${fileMeta.relativePath}`);
      rawFilesChecked++;
    }
  }
  assert.ok(rawFilesChecked >= 20, `Expected >= 20 verified raw files, got ${rawFilesChecked}`);
  assert.equal(qualityAudit.rawManifestFilesVerified, rawFilesChecked);

  for (const [name, meta] of Object.entries(stagingManifest.artifacts)) {
    const fullPath = resolve(DIR_6D3, meta.relativePath);
    assert.equal(existsSync(fullPath), true, `Missing staging artifact: ${name}`);
    assert.equal(statSync(fullPath).size, meta.bytes, `Byte mismatch on ${name}`);
    assert.equal(sha256File(fullPath), meta.sha256, `SHA-256 mismatch on ${name}`);
  }

  assert.equal(stagedEntries.length, stagingManifest.counts.stagedEntries);
  assert.equal(stagedInflections.length, stagingManifest.counts.stagedInflections);
});

test('AT3: All 8 new domains and all 65 subdomains achieve substantial non-empty coverage', () => {
  const target8Domains = [
    'business_econ',
    'finance_banking',
    'marketing_ecom',
    'law',
    'literature',
    'journalism_media',
    'linguistics',
    'academic_english',
  ];

  assert.equal(qualityAudit.missingSubdomains.length, 0, `Missing subdomains: ${qualityAudit.missingSubdomains.join(', ')}`);

  for (const domId of target8Domains) {
    const cnt = stagingManifest.counts.domainCounts[domId] ?? 0;
    assert.ok(cnt >= 1000, `Domain ${domId} expected >= 1000 senses, got ${cnt}`);
    const domTax = taxonomyDoc.domains.find((d) => d.domainId === domId);
    assert.ok(domTax, `Domain ${domId} missing from taxonomy`);
    for (const sub of domTax.subdomains) {
      const key = `${domId}:${sub.subdomainId}`;
      const subCnt = stagingManifest.counts.subdomainCounts[key] ?? 0;
      assert.ok(subCnt >= 15, `Subdomain ${key} expected >= 15 senses, got ${subCnt}`);
    }
  }
});

test('AT4-AT5: Every staged entry, sense, domainMeta, translation, and inflection passes schema & hygiene validation', () => {
  assert.equal(qualityAudit.hygieneChecks.shortDefinitions, 0);
  assert.equal(qualityAudit.hygieneChecks.htmlOrKumaLeaks, 0);
  assert.equal(qualityAudit.hygieneChecks.spaceBeforePunct, 0);
  assert.equal(qualityAudit.hygieneChecks.trailingColon, 0);

  const entryIds = new Set<string>();
  for (const entry of stagedEntries) {
    assert.ok(entry.id && !entryIds.has(entry.id), `Duplicate or empty entry id: ${entry.id}`);
    entryIds.add(entry.id);
    assert.ok(entry.headword && entry.normalizedHeadword);
    assert.equal(entry.containsUnresolvedProvenance, false);
    assert.ok(Array.isArray(entry.senses) && entry.senses.length > 0);

    for (const sense of entry.senses as Staged6d3SenseCheckInput[]) {
      const check = validate6d3SenseRecord(sense, taxonomyDoc);
      assert.equal(check.valid, true, `Schema validation failed on ${entry.headword} (${sense.id}): ${check.errors.join('; ')}`);
      const dm = sense.domainMeta as OfflineDomainMeta;
      assert.ok(sense.labels?.includes(buildDomainBadgeLabel(dm)));
    }
  }

  for (const infl of stagedInflections) {
    assert.equal(entryIds.has(infl.canonicalEntryId), true, `Dangling inflection target: ${infl.canonicalEntryId}`);
  }
});

test('AT6: Strict CONDITIONAL/HOLD isolation (SIL, Silva Rhetoricae, News Manual, Microsoft, WIPO/IFRS excluded)', () => {
  assert.equal(qualityAudit.hygieneChecks.leakedConditionalRecords, 0);
  assert.equal(qualityAudit.conditionalIsolationVerified.leakedConditionalRecordsCount, 0);
  assert.equal(qualityAudit.conditionalIsolationVerified.registryPresent, true);
  assert.equal(existsSync(resolve(DIR_6D3, 'conditional/conditional_sources_registry.json')), true);

  for (const entry of stagedEntries) {
    for (const ref of entry.sourceRefs) {
      const repo = String(ref.sourceRepo).toLowerCase();
      for (const blocked of ['microsoft', 'sil-glossary', 'silva-rhetoricae', 'news-manual', 'wipo-pearl', 'ifrs']) {
        assert.equal(repo.includes(blocked), false, `Blocked conditional/hold repo leaked: ${ref.sourceRepo}`);
      }
    }
  }
});

test('AT7: Literature strictly separates Literary Terms vs Archaic/Classical Literary Vocabulary', () => {
  const archaicCount = qualityAudit.literatureSeparation['archaic_classical_vocabulary:literary_vocabulary'] ?? 0;
  assert.ok(archaicCount >= 40, `Expected >= 40 archaic/literary vocab entries, got ${archaicCount}`);
  assert.equal(qualityAudit.literatureSeparation['archaic_classical_vocabulary:terminology'] ?? 0, 0);

  for (const archaicWord of ['whence', 'ere', 'beseech', 'tempest', 'visage', 'forsooth']) {
    const recs = stagedByHeadword.get(archaicWord) ?? [];
    const hasVocab = recs.some((e) =>
      e.senses.some(
        (s: { domainMeta: OfflineDomainMeta }) =>
          s.domainMeta.domainId === 'literature' &&
          s.domainMeta.subdomain === 'archaic_classical_vocabulary' &&
          s.domainMeta.entryKind === 'literary_vocabulary',
      ),
    );
    assert.equal(hasVocab, true, `Expected archaic/literary_vocabulary sense for "${archaicWord}"`);
  }
});

test('AT8-AT10: Law jurisdictions, Linguistics terminology/abbreviations, and Academic no-bare-wordlist integrity', () => {
  // AT8 Law Jurisdictions
  assert.ok((qualityAudit.lawJurisdictionBreakdown['Jurisdiction: Common Law'] ?? 0) >= 100);
  assert.ok((qualityAudit.lawJurisdictionBreakdown['Jurisdiction: EU Law'] ?? 0) >= 50);
  assert.ok((qualityAudit.lawJurisdictionBreakdown['Jurisdiction: International Law'] ?? 0) >= 50);
  assert.ok((qualityAudit.lawJurisdictionBreakdown['Jurisdiction: US Federal / Common Law'] ?? 0) >= 200);

  // AT9 Linguistics core terminology & Leipzig Glossing Rules abbreviations
  for (const lingWord of ['allophone', 'deixis', 'telicity', 'morpheme', 'phoneme', 'entailment', 'implicature', 'corpus', 'syntax']) {
    const recs = stagedByHeadword.get(lingWord) ?? [];
    const hasLing = recs.some((e) =>
      e.senses.some((s: { domainMeta: OfflineDomainMeta }) => s.domainMeta.domainId === 'linguistics'),
    );
    assert.equal(hasLing, true, `Expected linguistics sense for "${lingWord}"`);
  }
  const hasLeipzigAbbr = stagedEntries.some((e) =>
    e.senses.some(
      (s: { domainMeta: OfflineDomainMeta; sourceRefs: Array<{ sourceRepo: string }> }) =>
        s.domainMeta.domainId === 'linguistics' &&
        s.domainMeta.entryKind === 'abbreviation' &&
        s.sourceRefs.some((r) => r.sourceRepo === 'leipzig-glossing-rules'),
    ),
  );
  assert.equal(hasLeipzigAbbr, true, 'Expected Leipzig Glossing Rules abbreviations');

  // AT10 Academic English no definitionless wordlist imports
  assert.equal(qualityAudit.hygieneChecks.definitionlessWordlistImports, 0);
});

test('AT11: All 16 polysemy verification words preserve Core 6C and cleanly add multi-domain senses', () => {
  const expectedWords = [
    'equity',
    'consideration',
    'conversion',
    'margin',
    'bond',
    'option',
    'trust',
    'default',
    'corpus',
    'syntax',
    'irony',
    'meter',
    'instrument',
    'remedy',
    'appeal',
    'model',
  ];
  for (const w of expectedWords) {
    const rec = polysemyReport[w];
    assert.ok(rec, `Missing polysemy audit for "${w}"`);
    assert.ok(rec.coreEntriesCount >= 1 && rec.coreSensesTotal >= 1, `Missing Core 6C baseline for "${w}"`);
    assert.equal(rec.corePreservedUntouched, true);
    assert.ok(rec.staged6d3SensesCount >= 1, `Expected >= 1 Phase 6D.3 domain sense for "${w}"`);
  }

  // Spot-check domain accuracy and zero cross-domain pollution
  assert.ok(polysemyReport.equity.staged6d3DomainSenses.some((s) => s.domain === 'finance_banking'));
  assert.ok(polysemyReport.equity.staged6d3DomainSenses.some((s) => s.domain === 'law'));
  assert.ok(polysemyReport.consideration.staged6d3DomainSenses.some((s) => s.domain === 'law' && s.subdomain === 'contract_law'));
  assert.ok(polysemyReport.conversion.staged6d3DomainSenses.some((s) => s.domain === 'marketing_ecom'));
  assert.ok(polysemyReport.conversion.staged6d3DomainSenses.some((s) => s.domain === 'law'));
  assert.ok(polysemyReport.conversion.staged6d3DomainSenses.some((s) => s.domain === 'linguistics'));
  assert.equal(
    polysemyReport.default.staged6d3DomainSenses.some((s) => /software programming/i.test(s.definitionEn)),
    false,
    'Software sense should not pollute business/finance/law "default"',
  );
  assert.equal(
    polysemyReport.corpus.staged6d3DomainSenses.some((s) => /bodily structure/i.test(s.definitionEn)),
    false,
    'Anatomy sense should not pollute linguistics "corpus"',
  );
  assert.equal(
    polysemyReport.meter.staged6d3DomainSenses.some((s) => /measuring instruments/i.test(s.definitionEn)),
    false,
    'Physical meter instrument should not pollute literature/poetry "meter"',
  );
});

test('AT12-AT13: Core 6C, Pilot 6D.2, public/dict-pack immutability and ATTRIBUTION.md verification', () => {
  assert.equal(preservationAudit.core6cBaseline.datasetVersion, '6C.1.0-personal-slanglane');
  assert.equal(preservationAudit.core6cBaseline.entriesTotal, 260150);
  assert.equal(preservationAudit.core6cBaseline.sensesTotal, 498966);
  assert.equal(preservationAudit.core6cBaseline.overwrittenCoreSenses, 0);
  assert.equal(preservationAudit.core6cBaseline.deletedCoreSenses, 0);

  assert.equal(preservationAudit.productionPublicDictPack.untouched, true);
  assert.equal(preservationAudit.pilot6d2Staging.entriesTotal, 4878);
  assert.equal(preservationAudit.pilot6d2Staging.sensesTotal, 5292);
  assert.equal(preservationAudit.pilot6d2Staging.manifestMatchesDisk, true);
  assert.equal(preservationAudit.pilot6d2Staging.overwrittenPilotSenses, 0);

  const prodManifest = JSON.parse(readFileSync(resolve(ROOT, 'public/dict-pack/shard-manifest.json'), 'utf-8')) as {
    datasetVersion: string;
  };
  const coreManifest = JSON.parse(readFileSync(resolve(CORE_DIR, 'shard-manifest.json'), 'utf-8')) as {
    datasetVersion: string;
  };
  const pilotManifest = JSON.parse(readFileSync(resolve(PILOT_DIR, 'manifests/staging_manifest.json'), 'utf-8')) as {
    counts: { stagedEntries: number; stagedSenses: number };
  };
  assert.equal(coreManifest.datasetVersion, '6C.1.0-personal-slanglane');
  assert.equal(prodManifest.datasetVersion, '6C.1.0-personal-slanglane');
  assert.equal(pilotManifest.counts.stagedEntries, 4878);
  assert.equal(pilotManifest.counts.stagedSenses, 5292);
  assert.equal(existsSync(resolve(DIR_6D3, 'ATTRIBUTION.md')), true);
});
