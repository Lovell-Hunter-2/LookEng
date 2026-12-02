export type SkypediaRejectionReason =
  | 'empty_headword_or_meaning'
  | 'malformed_or_markup'
  | 'cross_reference_only'
  | 'missing_vi_translation'
  | 'self_echo_no_translation';

export interface RawSkypediaPronunciation {
  ipa: string;
  region: string | null;
}

export interface NormalizedDictionaryEntry {
  id: string;
  headword: string;
  normalizedHeadword: string;
  partOfSpeech: string | null;
  level: string | null;
  meaningVi: string;
  definitionEn: string | null;
  exampleEn: string | null;
  exampleVi: string | null;
  ipa: string | null;
  variants: string[];
  source: {
    repository: string;
    license: string;
  };
}

const EXCLUDED_PRON_REGIONS = new Set([
  'Hà-Nội',
  'Huế',
  'Saigon',
  'Vinh',
  'Hà-Tĩnh',
  'obsolete',
  'nonstandard',
  'dialectal',
]);

const REGION_PRIORITY: Record<string, number> = {
  BrE: 1,
  UK: 2,
  uk: 3,
  'Received-Pronunciation': 4,
  '': 5,
  NAmE: 6,
  US: 7,
  'General-American': 8,
};

const POS_MAP: Record<string, string> = {
  N: 'noun',
  noun: 'noun',
  n: 'noun',
  V: 'verb',
  verb: 'verb',
  A: 'adjective',
  adj: 'adjective',
  D: 'adverb',
  adv: 'adverb',
  E: 'preposition',
  C: 'conjunction',
  P: 'pronoun',
  pron: 'pronoun',
  O: 'interjection',
  M: 'numeral',
  Z: 'affix',
  prefix: 'prefix',
  abbrev: 'abbreviation',
  idiom: 'idiom',
  phrase: 'phrase',
  name: 'proper_noun',
  X: 'other',
};

const VI_DIACRITIC_RE =
  /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ]/;
const HTML_TAG_RE = /<[a-zA-Z/][^>]*>/;
const WIKI_ERROR_RE = /\{\{#switch:|\|lang=|Mục từ này cần một định nghĩa/i;
const PUNCT_ONLY_RE = /^[.,;:!?…\-–—()[\]"'`~@#$%^&*+=/\\|<>\s]+$/;
const CROSS_REF_ONLY_RE =
  /^(?:\((?:như|xem)\)|xem(?:\s+thêm)?)\s+[a-z0-9À-ỹ\-'.\s,()/]{1,60}\.?$/i;
const EN_STOPWORD_RE =
  /\b(?:the|a|an|of|in|to|is|are|was|were|be|been|being|means|something|someone|someone's|different|without|very|little|good|chance|much|his|her|their|on|at)\b/i;
const VI_ASCII_HINT_RE =
  /\b(?:xem|con|chim|cay|hoa|qua|thu|nguoi|nha|nuoc|dat|troi|bien|song|nui|lam|an|uong|di|dung|ngoi|nam|chay|noi|nghe|nhin|doc|viet|hoc|choi|yeu|ghet|vui|buon|tot|xau|sach|co|khong|la|va|hay|hoac|nhung|thi|nen|phai|duoc|cho|cua|voi|theo|trong|ngoai|tren|duoi|su|viec|cach|tinh|chat|mon|nganh|tu|chu|cau|sai|quang|rung|rinh|tham|lam|hoang|hocmon|vi|tuoc)\b/i;

export function normalizeHeadword(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(/[’‘]/g, "'")
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function normalizePartOfSpeech(
  rawPos: string | null | undefined,
  headword: string
): string | null {
  const key = (rawPos ?? '').trim();
  if (!key) {
    return headword.includes(' ') ? 'phrase' : null;
  }
  if (key === 'S') {
    return headword.includes(' ') ? 'idiom' : 'phrase';
  }
  return POS_MAP[key] ?? 'other';
}

export function selectEnglishIpa(
  prons: readonly RawSkypediaPronunciation[]
): string | null {
  const valid = prons
    .map((p) => ({
      ipa: (p.ipa ?? '').trim(),
      region: (p.region ?? '').trim(),
    }))
    .filter((p) => {
      if (!p.ipa || p.ipa.length < 2) return false;
      if (EXCLUDED_PRON_REGIONS.has(p.region)) return false;
      const wrapped =
        (p.ipa.startsWith('/') && p.ipa.endsWith('/')) ||
        (p.ipa.startsWith('[') && p.ipa.endsWith(']'));
      return wrapped && p.ipa.replace(/^[/[\]]|[/[\]]$/g, '').trim().length > 0;
    });

  if (valid.length === 0) return null;
  valid.sort((a, b) => {
    const pa = REGION_PRIORITY[a.region] ?? 99;
    const pb = REGION_PRIORITY[b.region] ?? 99;
    return pa - pb;
  });
  return valid[0].ipa;
}

export function sanitizeAndValidateMeaningVi(
  rawDef: string | null | undefined,
  headword: string
): { valid: true; meaningVi: string } | { valid: false; reason: SkypediaRejectionReason } {
  if (!rawDef || !headword || !headword.trim()) {
    return { valid: false, reason: 'empty_headword_or_meaning' };
  }

  let cleaned = rawDef
    .normalize('NFC')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    return { valid: false, reason: 'empty_headword_or_meaning' };
  }

  if (WIKI_ERROR_RE.test(cleaned) || HTML_TAG_RE.test(cleaned) || cleaned.includes('%%')) {
    return { valid: false, reason: 'malformed_or_markup' };
  }

  // Strip stray leading punctuation/hash artifacts preserved from dictionary dumps
  cleaned = cleaned.replace(/^#\s*/, '').replace(/^,\s+/, '').trim();

  if (
    !cleaned ||
    cleaned.length <= 1 ||
    PUNCT_ONLY_RE.test(cleaned) ||
    cleaned.startsWith(')')
  ) {
    return { valid: false, reason: 'malformed_or_markup' };
  }

  if (CROSS_REF_ONLY_RE.test(cleaned)) {
    return { valid: false, reason: 'cross_reference_only' };
  }

  const normalizedHead = normalizeHeadword(headword);
  const bareMeaning = cleaned.replace(/[.\s]+$/g, '').toLowerCase();
  if (bareMeaning === normalizedHead) {
    return { valid: false, reason: 'self_echo_no_translation' };
  }

  if (
    !VI_DIACRITIC_RE.test(cleaned) &&
    EN_STOPWORD_RE.test(cleaned) &&
    !VI_ASCII_HINT_RE.test(cleaned)
  ) {
    return { valid: false, reason: 'missing_vi_translation' };
  }

  return { valid: true, meaningVi: cleaned };
}

export function buildStableEntryId(
  normalizedHeadword: string,
  partOfSpeech: string | null,
  senseOrdinal: number
): string {
  const slug = normalizedHeadword
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '') || 'entry';
  const posPart = partOfSpeech || 'untagged';
  return `skypedia-en-vi:${slug}:${posPart}:${String(senseOrdinal).padStart(2, '0')}`;
}
