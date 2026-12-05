import {
  validateOfflineDomainMeta,
  type DomainTaxonomyDocument,
  type OfflineDomainMeta,
} from '../domain-pilot/domainTaxonomy';

export interface Staged6d3SenseCheckInput {
  id: string;
  definitionEn: string | null;
  meaningVi: string;
  isPendingTranslation: boolean;
  vietnameseMeanings: unknown[];
  domainMeta: OfflineDomainMeta;
  sourceRefs: Array<{ sourceRepo: string; license: string; legalHoldStatus: string }>;
  labels?: string[];
  qualityFlags?: string[];
}

const ARCHAIC_OR_VOCAB_SUBDOMAINS = new Set(['archaic_classical_vocabulary']);
const LITERARY_TERM_SUBDOMAINS = new Set([
  'literary_terminology',
  'literary_devices',
  'poetry',
  'prose',
  'drama',
  'narrative_techniques',
  'literary_genres',
  'rhetoric',
]);

export function validate6d3SenseRecord(
  sense: Staged6d3SenseCheckInput,
  taxonomy: DomainTaxonomyDocument,
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (!sense.id || typeof sense.id !== 'string') {
    errors.push('Missing sense id');
  }
  const def = typeof sense.definitionEn === 'string' ? sense.definitionEn.trim() : '';
  if (def.length < 20) {
    errors.push(`Definition too short or empty (${def.length} chars)`);
  }
  if (/<[a-z/][^>]*>|\{\{/.test(def)) {
    errors.push('Definition contains raw HTML or Kuma template markup');
  }
  if (/\s+[,.;:!?]/.test(def)) {
    errors.push('Definition contains stray space before punctuation');
  }
  if (def.endsWith(':')) {
    errors.push('Definition ends with dangling colon');
  }

  const metaRes = validateOfflineDomainMeta(sense.domainMeta, taxonomy);
  if (!metaRes.valid) {
    errors.push(...metaRes.errors);
  }

  // Literature strict separation: Literary Vocabulary vs Literary Terminology (AT10)
  if (sense.domainMeta?.domainId === 'literature') {
    if (
      ARCHAIC_OR_VOCAB_SUBDOMAINS.has(sense.domainMeta.subdomain) &&
      sense.domainMeta.entryKind !== 'literary_vocabulary'
    ) {
      errors.push(
        `Archaic/classical literary vocabulary must use entryKind="literary_vocabulary", got "${sense.domainMeta.entryKind}"`,
      );
    }
    if (
      LITERARY_TERM_SUBDOMAINS.has(sense.domainMeta.subdomain) &&
      sense.domainMeta.entryKind === 'literary_vocabulary'
    ) {
      errors.push(
        `Literary term subdomain "${sense.domainMeta.subdomain}" must not use entryKind="literary_vocabulary"`,
      );
    }
  }

  if (!Array.isArray(sense.sourceRefs) || sense.sourceRefs.length === 0) {
    errors.push('Missing sourceRefs provenance');
  } else {
    for (const ref of sense.sourceRefs) {
      const repo = String(ref.sourceRepo || '').toLowerCase();
      if (
        repo.includes('microsoft') ||
        repo.includes('sil-glossary') ||
        repo.includes('silva-rhetoricae') ||
        repo.includes('news-manual')
      ) {
        errors.push(`Prohibited CONDITIONAL/HOLD sourceRepo leaked: ${ref.sourceRepo}`);
      }
      if (ref.legalHoldStatus !== 'cc_by_sa_4_0_compatible') {
        errors.push(`Unexpected legalHoldStatus: ${ref.legalHoldStatus}`);
      }
    }
  }

  if (sense.isPendingTranslation) {
    if (sense.meaningVi !== '' || sense.vietnameseMeanings.length > 0) {
      errors.push('Pending translation sense must have empty meaningVi and vietnameseMeanings');
    }
  } else if (!sense.meaningVi.trim() || sense.vietnameseMeanings.length === 0) {
    errors.push('Translated sense must have non-empty meaningVi and vietnameseMeanings');
  }

  return { valid: errors.length === 0, errors };
}
