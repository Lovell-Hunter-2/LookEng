import { fetchWithTimeout } from './http.js';

export function splitParagraphs(text) {
  return String(text || '')
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 40);
}

/**
 * Splits a paragraph into <= maxLen character chunks along sentence or word boundaries
 * so public GET translation requests stay within URL/query limits.
 */
export function chunkTextForMyMemory(paragraph, maxLen = 450) {
  const clean = String(paragraph || '').trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const sentences = clean.split(/(?<=[.!?。;])\s+/);
  const chunks = [];
  let current = '';

  const pushWordSplit = (longPart) => {
    const words = longPart.split(/\s+/);
    let buf = '';
    for (const w of words) {
      if (!buf) {
        buf = w.slice(0, maxLen);
      } else if (buf.length + 1 + w.length <= maxLen) {
        buf += ` ${w}`;
      } else {
        chunks.push(buf);
        buf = w.slice(0, maxLen);
      }
    }
    if (buf) chunks.push(buf);
  };

  for (const s of sentences) {
    if (s.length > maxLen) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      pushWordSplit(s);
    } else if (!current) {
      current = s;
    } else if (current.length + 1 + s.length <= maxLen) {
      current += ` ${s}`;
    } else {
      chunks.push(current);
      current = s;
    }
  }

  if (current) chunks.push(current);
  return chunks;
}

export function extractMyMemoryText(payload) {
  if (!payload || typeof payload !== 'object') return null;
  if (payload.quotaFinished === true) return null;
  if (typeof payload.responseStatus === 'number' && payload.responseStatus >= 400) {
    return null;
  }
  const translated = payload?.responseData?.translatedText;
  if (typeof translated === 'string' && translated.trim()) {
    return translated.trim();
  }
  return null;
}

/**
 * Translates paragraphs using the free, key-less MyMemory API.
 */
export async function translateStandard(text, direction = 'en-vi') {
  const paragraphs = splitParagraphs(text);
  if (paragraphs.length === 0) {
    return { status: 400, body: { error: 'invalid_translate_input' } };
  }

  const langpair = direction === 'vi-en' ? 'vi|en' : 'en|vi';
  const results = new Array(paragraphs.length);
  let fatalError = null;
  let nextIndex = 0;
  const CONCURRENCY = Math.min(4, paragraphs.length);

  const worker = async () => {
    while (!fatalError) {
      const idx = nextIndex;
      nextIndex += 1;
      if (idx >= paragraphs.length) break;

      const para = paragraphs[idx];
      const chunks = chunkTextForMyMemory(para, 450);
      const translatedChunks = [];

      for (const chunk of chunks) {
        if (fatalError) return;
        const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
          chunk
        )}&langpair=${encodeURIComponent(langpair)}`;

        try {
          const res = await fetchWithTimeout(url, {
            headers: {
              Accept: 'application/json',
              'User-Agent': 'LookEngApp/1.0',
            },
          });
          if (!res.ok) {
            fatalError = { status: 503, body: { error: 'translate_upstream_unavailable' } };
            return;
          }
          const json = await res.json().catch(() => null);
          const out = extractMyMemoryText(json);
          if (!out) {
            fatalError = { status: 502, body: { error: 'translate_bad_output' } };
            return;
          }
          translatedChunks.push(out);
        } catch {
          fatalError = { status: 503, body: { error: 'translate_upstream_unavailable' } };
          return;
        }
      }

      results[idx] = {
        source: para,
        target: translatedChunks.join(' '),
      };
    }
  };

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  if (fatalError) {
    return fatalError;
  }

  return {
    status: 200,
    body: {
      paragraphs: results,
      provider: 'mymemory',
    },
  };
}
