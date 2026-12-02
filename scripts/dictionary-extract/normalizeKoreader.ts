import { inflateRawSync } from 'node:zlib';

export type KoreaderRejectionReason =
  | 'empty_headword_or_body'
  | 'missing_vi_meaning'
  | 'malformed_html_or_control';

export interface StarDictIdxEntry {
  index: number;
  word: string;
  offset: number;
  size: number;
}

export interface StarDictSynEntry {
  form: string;
  idxIndex: number;
}

export interface ParsedKoreaderSense {
  partOfSpeech: string | null;
  labels: string | null;
  meaningVi: string | null;
  definitionEn: string | null;
  exampleEn: string | null;
}

export interface ParsedKoreaderBody {
  ipa: string | null;
  senses: ParsedKoreaderSense[];
}

export interface NormalizedKoreaderSense {
  id: string;
  headword: string;
  normalizedHeadword: string;
  partOfSpeech: string | null;
  meaningVi: string;
  definitionEn: string | null;
  exampleEn: string | null;
  exampleVi: null;
  ipa: string | null;
  variants: string[];
  source: {
    repository: 'koreader-dicts';
    license: string;
  };
}

const CONTROL_CHAR_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ufffd]/;

const POS_NORMALIZE: Record<string, string> = {
  noun: 'noun',
  'n.': 'noun',
  n: 'noun',
  'prop. n.': 'proper_noun',
  verb: 'verb',
  'v.': 'verb',
  v: 'verb',
  adjective: 'adjective',
  'adj.': 'adjective',
  adj: 'adjective',
  adverb: 'adverb',
  'adv.': 'adverb',
  adv: 'adverb',
  pronoun: 'pronoun',
  'pron.': 'pronoun',
  pron: 'pronoun',
  preposition: 'preposition',
  'prep.': 'preposition',
  prep: 'preposition',
  conjunction: 'conjunction',
  'conj.': 'conjunction',
  conj: 'conjunction',
  interjection: 'interjection',
  'interj.': 'interjection',
  intj: 'interjection',
  determiner: 'determiner',
  'det.': 'determiner',
  det: 'determiner',
  article: 'article',
  numeral: 'numeral',
  'num.': 'numeral',
  particle: 'particle',
  'part.': 'particle',
  affix: 'affix',
  prefix: 'prefix',
  'pref.': 'prefix',
  suffix: 'suffix',
  'suf.': 'suffix',
  abbreviation: 'abbreviation',
  phrase: 'phrase',
  'phr.': 'phrase',
};

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/&ldquo;/g, '“')
    .replace(/&rdquo;/g, '”')
    .replace(/&lsquo;/g, '‘')
    .replace(/&rsquo;/g, '’')
    .replace(/&hellip;/g, '…')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16))
    )
    .replace(/&#([0-9]+);/g, (_, dec: string) =>
      String.fromCodePoint(parseInt(dec, 10))
    )
    .replace(/&amp;/g, '&');
}

export function stripHtmlTags(input: string): string {
  return decodeHtmlEntities(input.replace(/<[^>]+>/g, ''))
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeKoreaderHeadword(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(/[’‘]/g, "'")
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function normalizeKoreaderPos(rawPos: string | null | undefined): string | null {
  const key = (rawPos ?? '').trim().toLowerCase();
  if (!key) return null;
  return POS_NORMALIZE[key] ?? key;
}

export function parseIfo(text: string): Record<string, string> {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines.length === 0 || lines[0].trim() !== "StarDict's dict ifo file") {
    throw new Error(`Invalid .ifo magic line: ${JSON.stringify(lines[0] ?? '')}`);
  }
  const out: Record<string, string> = {};
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) {
      throw new Error(`Malformed .ifo line: ${JSON.stringify(line)}`);
    }
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1);
    out[key] = val;
  }
  return out;
}

export function parseIdx(buf: Uint8Array): StarDictIdxEntry[] {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const entries: StarDictIdxEntry[] = [];
  let pos = 0;
  let index = 0;
  while (pos < buf.length) {
    const nul = buf.indexOf(0, pos);
    if (nul < 0) {
      throw new Error(`Truncated .idx headword at byte ${pos}`);
    }
    if (nul + 9 > buf.length) {
      throw new Error(`Truncated .idx offset/size record at byte ${pos}`);
    }
    const word = decoder.decode(buf.subarray(pos, nul));
    const offset = view.getUint32(nul + 1, false);
    const size = view.getUint32(nul + 5, false);
    entries.push({ index, word, offset, size });
    index += 1;
    pos = nul + 9;
  }
  return entries;
}

export function parseSyn(buf: Uint8Array, wordcount?: number): {
  synonyms: StarDictSynEntry[];
  dangling: StarDictSynEntry[];
} {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const synonyms: StarDictSynEntry[] = [];
  const dangling: StarDictSynEntry[] = [];
  let pos = 0;
  while (pos < buf.length) {
    const nul = buf.indexOf(0, pos);
    if (nul < 0) {
      throw new Error(`Truncated .syn form at byte ${pos}`);
    }
    if (nul + 5 > buf.length) {
      throw new Error(`Truncated .syn index record at byte ${pos}`);
    }
    const form = decoder.decode(buf.subarray(pos, nul));
    const idxIndex = view.getUint32(nul + 1, false);
    const rec: StarDictSynEntry = { form, idxIndex };
    if (wordcount !== undefined && idxIndex >= wordcount) {
      dangling.push(rec);
    } else {
      synonyms.push(rec);
    }
    pos = nul + 5;
  }
  return { synonyms, dangling };
}

export interface DictzipIndex {
  chunkLength: number;
  chunkOffsets: number[];
  chunkSizes: number[];
}

export function parseDictzipIndex(blob: Uint8Array): DictzipIndex {
  if (blob.length < 12 || blob[0] !== 0x1f || blob[1] !== 0x8b) {
    throw new Error('Not a valid gzip/dictzip file');
  }
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const flags = blob[3];
  if ((flags & 0x04) === 0) {
    throw new Error('Missing FEXTRA flag in dictzip header');
  }
  const xlen = view.getUint16(10, true);
  let cursor = 12 + xlen;
  const extra = blob.subarray(12, cursor);
  if (flags & 0x08) {
    cursor = blob.indexOf(0, cursor) + 1;
  }
  if (flags & 0x10) {
    cursor = blob.indexOf(0, cursor) + 1;
  }
  if (flags & 0x02) {
    cursor += 2;
  }

  let raPayload: Uint8Array | null = null;
  let pos = 0;
  while (pos + 4 <= extra.length) {
    const si0 = extra[pos];
    const si1 = extra[pos + 1];
    const len = extra[pos + 2] | (extra[pos + 3] << 8);
    if (si0 === 0x52 && si1 === 0x41) {
      // 'R', 'A'
      raPayload = extra.subarray(pos + 4, pos + 4 + len);
      break;
    }
    pos += 4 + len;
  }
  if (!raPayload || raPayload.length < 6) {
    throw new Error('Missing RA subfield in dictzip header');
  }
  const raView = new DataView(raPayload.buffer, raPayload.byteOffset, raPayload.byteLength);
  const chunkLength = raView.getUint16(2, true);
  const chunkCount = raView.getUint16(4, true);
  const chunkSizes: number[] = [];
  const chunkOffsets: number[] = [];
  let offset = cursor;
  for (let i = 0; i < chunkCount; i += 1) {
    const sz = raView.getUint16(6 + i * 2, true);
    chunkOffsets.push(offset);
    chunkSizes.push(sz);
    offset += sz;
  }
  return { chunkLength, chunkOffsets, chunkSizes };
}

export function readDictzipSlice(
  blob: Uint8Array,
  dz: DictzipIndex,
  offset: number,
  size: number,
  chunkCache?: Map<number, Uint8Array>
): Uint8Array {
  const out = new Uint8Array(size);
  let written = 0;
  let curOffset = offset;
  let remaining = size;
  while (remaining > 0) {
    const chunkIndex = Math.floor(curOffset / dz.chunkLength);
    const within = curOffset % dz.chunkLength;
    if (chunkIndex >= dz.chunkOffsets.length) {
      throw new Error(`Dictzip offset ${curOffset} out of range`);
    }
    let chunk = chunkCache?.get(chunkIndex);
    if (!chunk) {
      const start = dz.chunkOffsets[chunkIndex];
      const compressed = blob.subarray(start, start + dz.chunkSizes[chunkIndex]);
      chunk = new Uint8Array(inflateRawSync(compressed));
      chunkCache?.set(chunkIndex, chunk);
    }
    const available = Math.min(remaining, chunk.length - within);
    if (available <= 0) {
      throw new Error(`Dictzip chunk ${chunkIndex} exhausted at offset ${curOffset}`);
    }
    out.set(chunk.subarray(within, within + available), written);
    written += available;
    curOffset += available;
    remaining -= available;
  }
  return out;
}

export function validateKoreaderIpa(rawIpa: string | null | undefined): {
  ipa: string | null;
  wasInvalid: boolean;
} {
  if (!rawIpa) return { ipa: null, wasInvalid: false };
  const trimmed = decodeHtmlEntities(rawIpa).normalize('NFC').trim();
  if (!trimmed) return { ipa: null, wasInvalid: false };
  const slashMatch = trimmed.match(/\/[^/]+\//);
  if (slashMatch && slashMatch[0].slice(1, -1).trim().length > 0) {
    return { ipa: slashMatch[0], wasInvalid: false };
  }
  const bracketMatch = trimmed.match(/\[[^\]]+\]/);
  if (bracketMatch && bracketMatch[0].slice(1, -1).trim().length > 0) {
    return { ipa: bracketMatch[0], wasInvalid: false };
  }
  return { ipa: null, wasInvalid: true };
}

export function parseKoreaderHtmlBody(html: string): ParsedKoreaderBody & {
  invalidIpaDropped: boolean;
} {
  let content = html.trim();
  if (content.startsWith('<div dir="rtl">') && content.endsWith('</div>')) {
    content = content.slice('<div dir="rtl">'.length, -'</div>'.length);
  }

  const divMatches = [...content.matchAll(/<div([^>]*)>([\s\S]*?)<\/div>/g)];
  let ipa: string | null = null;
  let invalidIpaDropped = false;
  const senses: ParsedKoreaderSense[] = [];

  for (const match of divMatches) {
    const attrs = match[1] ?? '';
    const inner = match[2] ?? '';

    if (
      attrs.includes('style="color:') &&
      !inner.includes('<span') &&
      !inner.includes('<b>') &&
      !inner.includes('<i>')
    ) {
      const ipaResult = validateKoreaderIpa(stripHtmlTags(inner));
      if (ipaResult.ipa && !ipa) {
        ipa = ipaResult.ipa;
      } else if (ipaResult.wasInvalid) {
        invalidIpaDropped = true;
      }
      continue;
    }

    let body = inner;
    let partOfSpeech: string | null = null;
    const posMatch = body.match(/^<i>([^<]+)<\/i>\s*/);
    if (posMatch) {
      partOfSpeech = normalizeKoreaderPos(stripHtmlTags(posMatch[1]));
      body = body.slice(posMatch[0].length);
    }

    const senseChunks = body.split(/<br\s*\/?>(?=<span style="color:[^"]+">\d+\.<\/span>)/);
    for (const chunk of senseChunks) {
      let rest = chunk.trim();
      if (!rest) continue;

      // Strip leading sense ordinal "<span ...>1.</span> "
      rest = rest.replace(/^<span style="color:[^"]+">\d+\.<\/span>\s*/, '');

      let labels: string | null = null;
      const labelMatch = rest.match(/^<i style="color:[^"]+">\(([^)]*)\)<\/i>\s*/);
      if (labelMatch) {
        labels = stripHtmlTags(labelMatch[1]) || null;
        rest = rest.slice(labelMatch[0].length);
      }

      // Extract optional example sentences "<br/><i style=...>&ldquo;...&rdquo;</i>"
      const examples: string[] = [];
      const exampleSplit = rest.split(/<br\s*\/?><i style="color:[^"]+">&ldquo;/);
      const mainPart = exampleSplit[0];
      for (const ex of exampleSplit.slice(1)) {
        const cleanedEx = stripHtmlTags(ex.replace(/&rdquo;<\/i>$/, ''));
        if (cleanedEx) examples.push(cleanedEx);
      }

      let meaningVi: string | null = null;
      let definitionEn: string | null = null;

      const boldMatch = mainPart.match(/^<b>([\s\S]*?)<\/b>(?:\s*([\s\S]*))?$/);
      if (boldMatch) {
        meaningVi = stripHtmlTags(boldMatch[1]) || null;
        const tail = (boldMatch[2] ?? '').trim();
        if (tail) {
          const tailText = stripHtmlTags(tail).replace(/^[—–-]\s*/, '').trim();
          definitionEn = tailText || null;
        }
      } else {
        // Gloss-only sense (<span>...</span> without <b>...</b>)
        const glossText = stripHtmlTags(mainPart);
        if (glossText) {
          definitionEn = glossText;
        }
      }

      if (meaningVi || definitionEn) {
        senses.push({
          partOfSpeech,
          labels,
          meaningVi,
          definitionEn,
          exampleEn: examples.length > 0 ? examples[0] : null,
        });
      }
    }
  }

  return { ipa, senses, invalidIpaDropped };
}

export function normalizeKoreaderVariants(
  rawVariants: readonly string[],
  headword: string
): string[] {
  const normHead = normalizeKoreaderHeadword(headword);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of rawVariants) {
    const cleaned = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
    if (!cleaned) continue;
    const lower = cleaned.toLowerCase();
    if (lower === normHead || seen.has(lower)) continue;
    seen.add(lower);
    out.push(cleaned);
  }
  return out;
}

export function buildKoreaderEntryId(
  normalizedHeadword: string,
  partOfSpeech: string | null,
  ordinal: number
): string {
  const slug =
    normalizedHeadword
      .replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-+|-+$/g, '') || 'entry';
  const posPart = partOfSpeech || 'untagged';
  return `koreader-en-vi:${slug}:${posPart}:${String(ordinal).padStart(2, '0')}`;
}

export function normalizeKoreaderEntry(input: {
  headword: string;
  htmlBody: string;
  variants: readonly string[];
  license: string;
}): {
  senses: NormalizedKoreaderSense[];
  rejected: Array<{ reason: KoreaderRejectionReason; detail?: string }>;
  duplicatesRemoved: number;
  ipa: string | null;
} {
  const rawHead = input.headword.normalize('NFC').replace(/\s+/g, ' ').trim();
  const normHead = normalizeKoreaderHeadword(rawHead);
  if (!rawHead || !normHead || !input.htmlBody.trim()) {
    return {
      senses: [],
      rejected: [{ reason: 'empty_headword_or_body' }],
      duplicatesRemoved: 0,
      ipa: null,
    };
  }
  if (CONTROL_CHAR_RE.test(rawHead) || CONTROL_CHAR_RE.test(input.htmlBody)) {
    return {
      senses: [],
      rejected: [{ reason: 'malformed_html_or_control' }],
      duplicatesRemoved: 0,
      ipa: null,
    };
  }

  const parsed = parseKoreaderHtmlBody(input.htmlBody);
  const variants = normalizeKoreaderVariants(input.variants, rawHead);
  const rejected: Array<{ reason: KoreaderRejectionReason; detail?: string }> = [];
  const seenKeys = new Set<string>();
  let duplicatesRemoved = 0;

  const validParsed: ParsedKoreaderSense[] = [];
  for (const s of parsed.senses) {
    if (!s.meaningVi) {
      rejected.push({ reason: 'missing_vi_meaning', detail: s.definitionEn ?? undefined });
      continue;
    }
    const dedupKey = `${s.partOfSpeech ?? ''}::${s.meaningVi.toLowerCase()}::${(s.definitionEn ?? '').toLowerCase()}`;
    if (seenKeys.has(dedupKey)) {
      duplicatesRemoved += 1;
      continue;
    }
    seenKeys.add(dedupKey);
    validParsed.push(s);
  }

  const perPosCounter = new Map<string, number>();
  const senses: NormalizedKoreaderSense[] = validParsed.map((s) => {
    const posKey = s.partOfSpeech ?? 'untagged';
    const nextOrd = (perPosCounter.get(posKey) ?? 0) + 1;
    perPosCounter.set(posKey, nextOrd);
    return {
      id: buildKoreaderEntryId(normHead, s.partOfSpeech, nextOrd),
      headword: rawHead,
      normalizedHeadword: normHead,
      partOfSpeech: s.partOfSpeech,
      meaningVi: s.meaningVi!,
      definitionEn: s.definitionEn,
      exampleEn: s.exampleEn,
      exampleVi: null,
      ipa: parsed.ipa,
      variants,
      source: {
        repository: 'koreader-dicts',
        license: input.license,
      },
    };
  });

  return {
    senses,
    rejected,
    duplicatesRemoved,
    ipa: parsed.ipa,
  };
}
