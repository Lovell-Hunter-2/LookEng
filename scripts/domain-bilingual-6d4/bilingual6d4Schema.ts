import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';

export const DOMAIN_ORDER_6D4 = [
  'tech_it',
  'science_edu',
  'business_econ',
  'finance_banking',
  'marketing_ecom',
  'law',
  'literature',
  'journalism_media',
  'linguistics',
  'academic_english',
] as const;

export type DomainId6d4 = (typeof DOMAIN_ORDER_6D4)[number];

export const ALLOWED_TRANSLATION_STATUSES_6D4 = [
  'SOURCE_VERIFIED',
  'MODEL_TRANSLATED',
  'HUMAN_REVIEW_REQUIRED',
  'PENDING',
] as const;

export type TranslationStatus6d4 = (typeof ALLOWED_TRANSLATION_STATUSES_6D4)[number];

export const POLYSEMY_TEST_WORDS_6D4 = [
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
  'token',
  'kernel',
  'class',
  'thread',
] as const;

export const PROHIBITED_SOURCE_RE_6D4 =
  /(?:microsoft|sil-glossary|silva-rhetoricae|news-manual|wipo-pearl|fasb-ifrs|oecd-glossary)/i;

export interface Bilingual6d4Sense {
  id: string;
  partOfSpeech: string;
  definitionEn: string;
  meaningVi: string;
  vietnameseMeanings?: Array<{
    text: string;
    rawText?: string;
    sourceRepo: string;
    sourceRecordId: string;
    trustTier?: number;
    isPrimary?: boolean;
    isSelfEchoMeaning?: boolean;
  }>;
  isPendingTranslation: boolean;
  translationStatus: TranslationStatus6d4;
  translationProvenance: {
    status: TranslationStatus6d4;
    sourceType: string;
    sourceRepo?: string;
    sourcePhase?: string;
    sourceEntryId?: string;
    sourceSenseId?: string;
    qualityScore?: number;
    reviewReasons?: string[];
  };
  domainMeta: {
    domainId: DomainId6d4;
    domainNameEn: string;
    domainNameVi: string;
    subdomain: string;
    entryKind: string;
  };
  labels?: string[];
  sourceRefs?: Array<{
    sourceRepo: string;
    sourceRecordId?: string;
    sourceLicense?: string;
  }>;
  qualityFlags?: string[];
}

export interface Bilingual6d4Entry {
  id: string;
  headword: string;
  normalizedHeadword: string;
  partOfSpeech: string;
  sourcePhase: '6d2' | '6d3';
  senses: Bilingual6d4Sense[];
}

export async function streamJsonlLines<T>(
  filePath: string,
  onRecord: (record: T, lineNumber: number) => void | Promise<void>,
): Promise<number> {
  const rl = createInterface({
    input: createReadStream(filePath, { encoding: 'utf-8' }),
    crlfDelay: Infinity,
  });

  let lineNumber = 0;
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    lineNumber++;
    await onRecord(JSON.parse(trimmed) as T, lineNumber);
  }
  return lineNumber;
}

export function validate6d4SenseRecord(sense: Bilingual6d4Sense): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!sense.id) errors.push('Missing sense.id');
  if (!sense.definitionEn || !sense.definitionEn.trim()) errors.push('Missing definitionEn');
  if (!ALLOWED_TRANSLATION_STATUSES_6D4.includes(sense.translationStatus)) {
    errors.push(`Invalid translationStatus: ${String(sense.translationStatus)}`);
  }
  if (!sense.translationProvenance || sense.translationProvenance.status !== sense.translationStatus) {
    errors.push('Mismatched translationProvenance.status');
  }

  if (sense.translationStatus === 'PENDING') {
    if (sense.isPendingTranslation !== true) errors.push('PENDING sense must have isPendingTranslation=true');
    if (sense.meaningVi !== '') errors.push('PENDING sense must have empty meaningVi');
  } else {
    if (sense.isPendingTranslation !== false) errors.push('Non-PENDING sense must have isPendingTranslation=false');
    if (!sense.meaningVi || !sense.meaningVi.trim()) errors.push('Non-PENDING sense must have non-empty meaningVi');
    if (!Array.isArray(sense.vietnameseMeanings) || sense.vietnameseMeanings.length === 0) {
      errors.push('Non-PENDING sense must have non-empty vietnameseMeanings');
    }
  }

  const repo = String(sense.translationProvenance?.sourceRepo ?? '');
  if (
    sense.translationStatus === 'SOURCE_VERIFIED' &&
    (/6d4-context-llm/i.test(repo) ||
      sense.translationProvenance?.sourceType === 'llm_context_translation' ||
      sense.translationProvenance?.sourceType === 'core_definition_aligned_llm')
  ) {
    errors.push(`LLM translation cannot be marked SOURCE_VERIFIED (${repo})`);
  }

  if (PROHIBITED_SOURCE_RE_6D4.test(repo)) {
    errors.push(`Prohibited sourceRepo in translationProvenance: ${repo}`);
  }
  for (const sr of sense.sourceRefs ?? []) {
    if (PROHIBITED_SOURCE_RE_6D4.test(String(sr.sourceRepo ?? ''))) {
      errors.push(`Prohibited sourceRepo in sourceRefs: ${sr.sourceRepo}`);
    }
  }

  return { valid: errors.length === 0, errors };
}
