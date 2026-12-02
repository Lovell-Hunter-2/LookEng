export type ThichHocRejectionReason =
  | 'empty_headword_or_meaning'
  | 'malformed_or_markup'
  | 'invalid_json_row';

export interface RawThichHocEntry {
  id?: string;
  lang?: string;
  headword?: string;
  pos?: string;
  pron?: string | null;
  inflections?: string[];
  gloss_en?: string[];
  senses_vi?: string[];
  senses_en?: string[];
  freq_tier?: number;
  freq?: number;
  source?: string;
  extra?: Record<string, unknown>;
}

export interface NormalizedThichHocSense {
  id: string;
  headword: string;
  normalizedHeadword: string;
  partOfSpeech: string | null;
  meaningVi: string;
  definitionEn: string | null;
  exampleEn: null;
  exampleVi: null;
  ipa: string | null;
  variants: string[];
  source: {
    repository: string;
    license: string;
  };
}

const POS_MAP: Record<string, string> = {
  n: 'noun',
  v: 'verb',
  adj: 'adjective',
  adv: 'adverb',
  prep: 'preposition',
  conj: 'conjunction',
  pron: 'pronoun',
  det: 'determiner',
  intj: 'interjection',
  abbr: 'abbreviation',
  phr: 'phrase',
};

const HTML_TAG_RE = /<[a-zA-Z/][^>]*>/;
const CONTROL_CHAR_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ufffd]/;

export function normalizeThichHocHeadword(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(/[’‘]/g, "'")
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function normalizeThichHocPos(rawPos: string | null | undefined): string | null {
  const key = (rawPos ?? '').trim().toLowerCase();
  if (!key) return null;
  return POS_MAP[key] ?? key;
}

export function validateThichHocIpa(rawPron: string | null | undefined): {
  ipa: string | null;
  wasInvalid: boolean;
} {
  if (!rawPron || !rawPron.trim()) {
    return { ipa: null, wasInvalid: false };
  }
  const trimmed = rawPron.normalize('NFC').trim();
  const isWrapped =
    (trimmed.startsWith('/') && trimmed.endsWith('/')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'));
  if (!isWrapped || trimmed.slice(1, -1).trim().length === 0) {
    return { ipa: null, wasInvalid: true };
  }
  return { ipa: trimmed, wasInvalid: false };
}

export function normalizeThichHocVariants(
  inflections: readonly string[] | undefined,
  headword: string
): string[] {
  if (!inflections || inflections.length === 0) return [];
  const normHead = normalizeThichHocHeadword(headword);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of inflections) {
    if (typeof raw !== 'string') continue;
    const cleaned = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
    if (!cleaned) continue;
    const norm = cleaned.toLowerCase();
    if (norm === normHead || seen.has(norm)) continue;
    seen.add(norm);
    out.push(cleaned);
  }
  return out;
}

export function resolveAlignedDefinitionEn(
  sensesViCount: number,
  senseIndex: number,
  glossEn: readonly string[] | undefined,
  sensesEn: readonly string[] | undefined
): string | null {
  const glossList = (glossEn ?? []).map((g) => g.trim()).filter(Boolean);
  const sensesEnList = (sensesEn ?? []).map((s) => s.trim()).filter(Boolean);

  if (glossList.length === sensesViCount && glossList[senseIndex]) {
    return glossList[senseIndex];
  }
  if (sensesEnList.length === sensesViCount && sensesEnList[senseIndex]) {
    return sensesEnList[senseIndex];
  }
  if (glossList.length === 1) {
    return glossList[0];
  }
  return null;
}

export function normalizeThichHocEntry(raw: RawThichHocEntry): {
  senses: NormalizedThichHocSense[];
  rejected: Array<{ reason: ThichHocRejectionReason; rawMeaning?: string }>;
  duplicatesRemoved: number;
  invalidIpaDropped: boolean;
} {
  const rawHead = (raw.headword ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
  const normHead = normalizeThichHocHeadword(rawHead);
  const sensesVi = Array.isArray(raw.senses_vi) ? raw.senses_vi : [];

  if (!rawHead || !normHead || sensesVi.length === 0) {
    return {
      senses: [],
      rejected: [{ reason: 'empty_headword_or_meaning' }],
      duplicatesRemoved: 0,
      invalidIpaDropped: false,
    };
  }

  const baseId = (raw.id ?? '').trim() || `en:${normHead.replace(/\s+/g, '_')}:${raw.pos || 'meta'}`;
  const partOfSpeech = normalizeThichHocPos(raw.pos);
  const { ipa, wasInvalid } = validateThichHocIpa(raw.pron);
  const variants = normalizeThichHocVariants(raw.inflections, rawHead);

  const validItems: Array<{ meaningVi: string; definitionEn: string | null }> = [];
  const rejected: Array<{ reason: ThichHocRejectionReason; rawMeaning?: string }> = [];
  const seenExact = new Set<string>();
  let duplicatesRemoved = 0;

  sensesVi.forEach((rawMeaning, idx) => {
    if (typeof rawMeaning !== 'string') {
      rejected.push({ reason: 'empty_headword_or_meaning' });
      return;
    }
    const cleaned = rawMeaning.normalize('NFC').replace(/\r?\n+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleaned) {
      rejected.push({ reason: 'empty_headword_or_meaning', rawMeaning });
      return;
    }
    if (HTML_TAG_RE.test(cleaned) || CONTROL_CHAR_RE.test(cleaned) || cleaned.includes('%%')) {
      rejected.push({ reason: 'malformed_or_markup', rawMeaning });
      return;
    }

    const definitionEn = resolveAlignedDefinitionEn(
      sensesVi.length,
      idx,
      raw.gloss_en,
      raw.senses_en
    );
    const dedupKey = `${cleaned}::${(definitionEn ?? '').toLowerCase()}`;
    if (seenExact.has(dedupKey)) {
      duplicatesRemoved += 1;
      return;
    }
    seenExact.add(dedupKey);
    validItems.push({ meaningVi: cleaned, definitionEn });
  });

  const senses: NormalizedThichHocSense[] = validItems.map((item, idx) => ({
    id: validItems.length === 1 ? baseId : `${baseId}:${String(idx + 1).padStart(2, '0')}`,
    headword: rawHead,
    normalizedHeadword: normHead,
    partOfSpeech,
    meaningVi: item.meaningVi,
    definitionEn: item.definitionEn,
    exampleEn: null,
    exampleVi: null,
    ipa,
    variants,
    source: {
      repository: 'thichhoc-dict',
      license: 'CC BY-SA 4.0',
    },
  }));

  return {
    senses,
    rejected,
    duplicatesRemoved,
    invalidIpaDropped: wasInvalid,
  };
}
