export type DomainId =
  | 'tech_it'
  | 'business_econ'
  | 'finance_banking'
  | 'marketing_ecom'
  | 'law'
  | 'science_edu'
  | 'literature'
  | 'journalism_media'
  | 'linguistics'
  | 'academic_english';

export type DomainEntryKind =
  | 'terminology'
  | 'abbreviation'
  | 'literary_vocabulary'
  | 'academic_vocabulary';

export type SourceLicenseTier = 'PUBLIC-COMPATIBLE' | 'CONDITIONAL' | 'HOLD';

export interface OfflineDomainMeta {
  domainId: DomainId;
  domainLabelEn: string;
  domainLabelVi: string;
  subdomain: string;
  subdomainLabelEn: string;
  subdomainLabelVi: string;
  entryKind: DomainEntryKind;
  licenseTier: SourceLicenseTier;
  abbreviationFor?: string | null;
  sourceReliability?: string | null;
  notationOrFormula?: string | null;
}

export interface SubdomainSpec {
  subdomainId: string;
  nameEn: string;
  nameVi: string;
}

export interface DomainSpec {
  domainId: DomainId;
  groupNumber: number;
  nameEn: string;
  nameVi: string;
  pilotStatus: 'full_pilot' | 'subset_pilot' | 'taxonomy_defined_only';
  subdomains: SubdomainSpec[];
}

export interface DomainTaxonomyDocument {
  schemaVersion: string;
  domains: DomainSpec[];
}

export interface TaxonomyValidationResult {
  valid: boolean;
  domainCount: number;
  subdomainCount: number;
  errors: string[];
}

export const EXPECTED_DOMAIN_IDS: readonly DomainId[] = [
  'tech_it',
  'business_econ',
  'finance_banking',
  'marketing_ecom',
  'law',
  'science_edu',
  'literature',
  'journalism_media',
  'linguistics',
  'academic_english',
] as const;

export function validateDomainTaxonomy(doc: DomainTaxonomyDocument): TaxonomyValidationResult {
  const errors: string[] = [];
  const seenDomains = new Set<string>();
  const seenSubdomains = new Set<string>();

  if (!doc || !Array.isArray(doc.domains)) {
    return {
      valid: false,
      domainCount: 0,
      subdomainCount: 0,
      errors: ['Missing domains array'],
    };
  }

  for (const domain of doc.domains) {
    if (!domain.domainId || seenDomains.has(domain.domainId)) {
      errors.push(`Duplicate or empty domainId: ${domain.domainId}`);
    }
    seenDomains.add(domain.domainId);
    if (!domain.nameEn?.trim() || !domain.nameVi?.trim()) {
      errors.push(`Missing bilingual labels for domain: ${domain.domainId}`);
    }
    if (!Array.isArray(domain.subdomains) || domain.subdomains.length === 0) {
      errors.push(`Domain has no subdomains: ${domain.domainId}`);
      continue;
    }
    for (const sub of domain.subdomains) {
      if (!sub.subdomainId || seenSubdomains.has(sub.subdomainId)) {
        errors.push(`Duplicate or empty subdomainId: ${sub.subdomainId} (in ${domain.domainId})`);
      }
      seenSubdomains.add(sub.subdomainId);
      if (!sub.nameEn?.trim() || !sub.nameVi?.trim()) {
        errors.push(`Missing bilingual labels for subdomain: ${sub.subdomainId}`);
      }
    }
  }

  for (const expected of EXPECTED_DOMAIN_IDS) {
    if (!seenDomains.has(expected)) {
      errors.push(`Missing required domainId: ${expected}`);
    }
  }

  return {
    valid: errors.length === 0,
    domainCount: seenDomains.size,
    subdomainCount: seenSubdomains.size,
    errors,
  };
}

export function validateOfflineDomainMeta(
  meta: OfflineDomainMeta,
  doc: DomainTaxonomyDocument,
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const domain = doc.domains.find((d) => d.domainId === meta.domainId);
  if (!domain) {
    errors.push(`Unknown domainId: ${meta.domainId}`);
  } else {
    const sub = domain.subdomains.find((s) => s.subdomainId === meta.subdomain);
    if (!sub) {
      errors.push(`Unknown subdomain "${meta.subdomain}" for domain "${meta.domainId}"`);
    }
  }
  if (meta.licenseTier !== 'PUBLIC-COMPATIBLE') {
    errors.push(`Non-public licenseTier "${meta.licenseTier}" must not enter public staging`);
  }
  return { valid: errors.length === 0, errors };
}

export function buildDomainBadgeLabel(meta: OfflineDomainMeta): string {
  return `Chuyên ngành · ${meta.domainLabelVi} · ${meta.subdomainLabelVi}`;
}
