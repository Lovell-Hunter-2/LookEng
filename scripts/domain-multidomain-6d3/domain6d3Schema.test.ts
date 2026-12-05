import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { DomainTaxonomyDocument } from '../domain-pilot/domainTaxonomy';
import { validate6d3SenseRecord } from './domain6d3Schema';

const taxonomy = JSON.parse(
  readFileSync(resolve(process.cwd(), 'data-sources/domain-pilot-tech/manifests/domain_taxonomy.json'), 'utf-8'),
) as DomainTaxonomyDocument;

test('validate6d3SenseRecord enforces Literature entryKind separation (terminology vs archaic vocabulary)', () => {
  const validArchaic = validate6d3SenseRecord(
    {
      id: '6d3_sense:test1',
      definitionEn: 'From what place, source, or cause; used in archaic or poetic English.',
      meaningVi: '',
      isPendingTranslation: true,
      vietnameseMeanings: [],
      domainMeta: {
        domainId: 'literature',
        domainLabelEn: 'Literature',
        domainLabelVi: 'Văn học',
        subdomain: 'archaic_classical_vocabulary',
        subdomainLabelEn: 'Archaic and Classical Vocabulary',
        subdomainLabelVi: 'Từ vựng cổ & văn chương',
        entryKind: 'literary_vocabulary',
        licenseTier: 'PUBLIC-COMPATIBLE',
      },
      sourceRefs: [
        {
          sourceRepo: 'kaikki-en-literature',
          license: 'CC BY-SA 4.0',
          legalHoldStatus: 'cc_by_sa_4_0_compatible',
        },
      ],
    },
    taxonomy,
  );
  assert.equal(validArchaic.valid, true, validArchaic.errors.join('; '));

  const misclassifiedArchaic = validate6d3SenseRecord(
    {
      id: '6d3_sense:test2',
      definitionEn: 'From what place, source, or cause; used in archaic or poetic English.',
      meaningVi: '',
      isPendingTranslation: true,
      vietnameseMeanings: [],
      domainMeta: {
        domainId: 'literature',
        domainLabelEn: 'Literature',
        domainLabelVi: 'Văn học',
        subdomain: 'archaic_classical_vocabulary',
        subdomainLabelEn: 'Archaic and Classical Vocabulary',
        subdomainLabelVi: 'Từ vựng cổ & văn chương',
        entryKind: 'terminology',
        licenseTier: 'PUBLIC-COMPATIBLE',
      },
      sourceRefs: [
        {
          sourceRepo: 'kaikki-en-literature',
          license: 'CC BY-SA 4.0',
          legalHoldStatus: 'cc_by_sa_4_0_compatible',
        },
      ],
    },
    taxonomy,
  );
  assert.equal(misclassifiedArchaic.valid, false);
});

test('validate6d3SenseRecord rejects HOLD sources and dangling definitions', () => {
  const res = validate6d3SenseRecord(
    {
      id: '6d3_sense:test3',
      definitionEn: 'Short:',
      meaningVi: '',
      isPendingTranslation: true,
      vietnameseMeanings: [],
      domainMeta: {
        domainId: 'linguistics',
        domainLabelEn: 'Linguistics',
        domainLabelVi: 'Ngôn ngữ học',
        subdomain: 'phonology',
        subdomainLabelEn: 'Phonology',
        subdomainLabelVi: 'Âm vị học',
        entryKind: 'terminology',
        licenseTier: 'PUBLIC-COMPATIBLE',
      },
      sourceRefs: [
        {
          sourceRepo: 'sil-glossary',
          license: 'All rights reserved',
          legalHoldStatus: 'cc_by_sa_4_0_compatible',
        },
      ],
    },
    taxonomy,
  );
  assert.equal(res.valid, false);
  assert.ok(res.errors.length >= 3);
});
