import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildDomainBadgeLabel,
  EXPECTED_DOMAIN_IDS,
  validateDomainTaxonomy,
  validateOfflineDomainMeta,
  type DomainTaxonomyDocument,
} from './domainTaxonomy';

const taxonomyPath = resolve(
  process.cwd(),
  'data-sources/domain-pilot-tech/manifests/domain_taxonomy.json',
);
const taxonomyDoc = JSON.parse(readFileSync(taxonomyPath, 'utf-8')) as DomainTaxonomyDocument;

test('domain_taxonomy.json defines all 10 required domains and 80 unique subdomains', () => {
  const result = validateDomainTaxonomy(taxonomyDoc);
  assert.equal(result.valid, true, `Validation errors: ${result.errors.join('; ')}`);
  assert.equal(result.domainCount, EXPECTED_DOMAIN_IDS.length);
  assert.equal(result.subdomainCount, 80);
});

test('validateOfflineDomainMeta accepts valid public-compatible tech_it metadata', () => {
  const check = validateOfflineDomainMeta(
    {
      domainId: 'tech_it',
      domainLabelEn: 'Technology & IT',
      domainLabelVi: 'Công nghệ & CNTT',
      subdomain: 'cybersecurity',
      subdomainLabelEn: 'Cybersecurity',
      subdomainLabelVi: 'An ninh mạng',
      entryKind: 'terminology',
      licenseTier: 'PUBLIC-COMPATIBLE',
    },
    taxonomyDoc,
  );
  assert.equal(check.valid, true);
  assert.equal(
    buildDomainBadgeLabel({
      domainId: 'tech_it',
      domainLabelEn: 'Technology & IT',
      domainLabelVi: 'Công nghệ & CNTT',
      subdomain: 'cybersecurity',
      subdomainLabelEn: 'Cybersecurity',
      subdomainLabelVi: 'An ninh mạng',
      entryKind: 'terminology',
      licenseTier: 'PUBLIC-COMPATIBLE',
    }),
    'Chuyên ngành · Công nghệ & CNTT · An ninh mạng',
  );
});

test('validateOfflineDomainMeta rejects CONDITIONAL or cross-domain mismatched subdomain', () => {
  const mismatch = validateOfflineDomainMeta(
    {
      domainId: 'tech_it',
      domainLabelEn: 'Technology & IT',
      domainLabelVi: 'Công nghệ & CNTT',
      subdomain: 'chemistry',
      subdomainLabelEn: 'Chemistry',
      subdomainLabelVi: 'Hóa học',
      entryKind: 'terminology',
      licenseTier: 'PUBLIC-COMPATIBLE',
    },
    taxonomyDoc,
  );
  assert.equal(mismatch.valid, false);

  const conditional = validateOfflineDomainMeta(
    {
      domainId: 'tech_it',
      domainLabelEn: 'Technology & IT',
      domainLabelVi: 'Công nghệ & CNTT',
      subdomain: 'programming',
      subdomainLabelEn: 'Programming',
      subdomainLabelVi: 'Lập trình',
      entryKind: 'terminology',
      licenseTier: 'CONDITIONAL',
    },
    taxonomyDoc,
  );
  assert.equal(conditional.valid, false);
});
