export type ClickableTextSegment =
  | {
      type: 'text';
      value: string;
      startOffset: number;
    }
  | {
      type: 'word';
      value: string;
      normalized: string;
      trailingPunct: string;
      startOffset: number;
    };

const VALID_ENGLISH_WORD_RE = /^[A-Za-z]+(?:['’-][A-Za-z]+)*$/;
const SINGLE_LETTER_ALLOWED = new Set(['a', 'A', 'I']);

// Matches URLs, slash-wrapped IPA (/.../), dotted abbreviations/domains (e.g., i.e., example.com),
// or contiguous lexical clusters of Unicode letters/digits plus internal apostrophes/hyphens.
const TOKEN_SCAN_RE =
  /https?:\/\/\S+|www\.\S+|\/[^\s/]+\/|(?:[A-Za-z0-9]+\.)+[A-Za-z0-9]+\.?|[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;

const TRAILING_PUNCT_RE = /^[^\s\p{L}\p{N}/]+/u;
const IPA_OR_NON_ASCII_RE = /[^\x00-\x7F]/;
const HAS_DIGIT_RE = /\d/;

/**
 * Checks whether a raw lexical token is a valid clickable English word.
 * Rejects numbers, mixed alphanumeric tokens (1st, B1, V2), Vietnamese diacritics,
 * IPA tokens, URLs, dotted abbreviations (e.g., i.e.), and random single-letter tokens.
 */
export function isValidClickableEnglishWord(token: string): boolean {
  if (!token) return false;
  if (IPA_OR_NON_ASCII_RE.test(token)) return false;
  if (HAS_DIGIT_RE.test(token)) return false;
  if (!VALID_ENGLISH_WORD_RE.test(token)) return false;
  if (token.length === 1 && !SINGLE_LETTER_ALLOWED.has(token)) return false;
  return true;
}

/**
 * Splits English text into plain-text segments and valid clickable English word tokens.
 * Adjacent punctuation (e.g. `(example),`) stays plain text; only the clean English word
 * is marked clickable, and immediate trailing punctuation is attached in `trailingPunct`
 * so wrappers can keep `word,` from line-breaking awkwardly before the comma.
 */
export function tokenizeClickableEnglishText(text: string): ClickableTextSegment[] {
  if (!text) return [];

  const segments: ClickableTextSegment[] = [];
  let cursor = 0;

  for (const match of text.matchAll(TOKEN_SCAN_RE)) {
    const raw = match[0];
    const matchIndex = match.index ?? 0;

    if (matchIndex > cursor) {
      segments.push({
        type: 'text',
        value: text.slice(cursor, matchIndex),
        startOffset: cursor,
      });
    }

    // Check if slash-wrapped token is plain ASCII pair like "and/or" or IPA like "/ˈæp.əl/"
    if (raw.startsWith('/') && raw.endsWith('/') && raw.length > 2) {
      const inner = raw.slice(1, -1);
      // Only treat as clickable ASCII words if strictly ASCII letters separated by '/' (e.g., "and/or", "he/she")
      // Skip anything containing IPA/non-ASCII chars, stress marks, or single-token "/word/" phonetic lookalikes.
      if (/^[A-Za-z]{2,}\/[A-Za-z]{2,}$/.test(inner)) {
        const [left, right] = inner.split('/');
        segments.push({
          type: 'text',
          value: '/',
          startOffset: matchIndex,
        });
        segments.push({
          type: 'word',
          value: left,
          normalized: left.toLowerCase(),
          trailingPunct: '',
          startOffset: matchIndex + 1,
        });
        segments.push({
          type: 'text',
          value: '/',
          startOffset: matchIndex + 1 + left.length,
        });
        segments.push({
          type: 'word',
          value: right,
          normalized: right.toLowerCase(),
          trailingPunct: '',
          startOffset: matchIndex + 2 + left.length,
        });
        segments.push({
          type: 'text',
          value: '/',
          startOffset: matchIndex + raw.length - 1,
        });
        cursor = matchIndex + raw.length;
        continue;
      }

      segments.push({
        type: 'text',
        value: raw,
        startOffset: matchIndex,
      });
      cursor = matchIndex + raw.length;
      continue;
    }

    if (isValidClickableEnglishWord(raw)) {
      const afterToken = text.slice(matchIndex + raw.length);
      const punctMatch = afterToken.match(TRAILING_PUNCT_RE);
      const trailingPunct = punctMatch ? punctMatch[0] : '';

      segments.push({
        type: 'word',
        value: raw,
        normalized: raw.replace(/’/g, "'").toLowerCase(),
        trailingPunct,
        startOffset: matchIndex,
      });
      cursor = matchIndex + raw.length + trailingPunct.length;
    } else {
      segments.push({
        type: 'text',
        value: raw,
        startOffset: matchIndex,
      });
      cursor = matchIndex + raw.length;
    }
  }

  if (cursor < text.length) {
    segments.push({
      type: 'text',
      value: text.slice(cursor),
      startOffset: cursor,
    });
  }

  return segments;
}
