import { fetchWithTimeout } from './http.js';

const MEANING_KEYS = ['meaning', 'nghia', 'nghĩa', 'definition', 'vi', 'translation', 'dich', 'mean'];
const POS_KEYS = ['partOfSpeech', 'pos', 'type', 'loai', 'loại', 'wordType'];
const EXAMPLE_KEYS = ['example', 'examples', 'vidu', 'ví dụ', 'sentences'];

function stripHtml(text) {
  return String(text || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractVietnameseSenses(node, results = [], depth = 0) {
  if (!node || depth > 8) return results;

  if (Array.isArray(node)) {
    for (const item of node) {
      extractVietnameseSenses(item, results, depth + 1);
    }
    return results;
  }

  if (typeof node === 'object') {
    let meaning = '';
    for (const k of MEANING_KEYS) {
      if (typeof node[k] === 'string' && node[k].trim()) {
        meaning = stripHtml(node[k]);
        break;
      }
    }

    if (meaning) {
      let pos = '';
      for (const k of POS_KEYS) {
        if (typeof node[k] === 'string' && node[k].trim()) {
          pos = stripHtml(node[k]);
          break;
        }
      }

      const examples = [];
      for (const ek of EXAMPLE_KEYS) {
        const val = node[ek];
        if (Array.isArray(val)) {
          for (const ex of val) {
            if (ex && typeof ex === 'object') {
              const enText = stripHtml(ex.en || ex.english || ex.text || '');
              const viText = stripHtml(ex.vi || ex.vietnamese || ex.meaning || '');
              if (enText || viText) {
                examples.push({ en: enText, vi: viText });
              }
            } else if (typeof ex === 'string' && ex.trim()) {
              examples.push({ en: stripHtml(ex), vi: '' });
            }
          }
        } else if (typeof val === 'string' && val.trim()) {
          examples.push({ en: stripHtml(val), vi: '' });
        }
      }

      if (typeof node.en === 'string' && node.en.trim() && typeof node.vi === 'string' && node.vi.trim()) {
        // Sentence pair shape (e.g. { en: "...", vi: "..." })
        if (meaning === stripHtml(node.vi)) {
          results.push({
            partOfSpeech: pos,
            meaningVi: meaning,
            examples: [{ en: stripHtml(node.en), vi: meaning }],
          });
          return results;
        }
      }

      results.push({
        partOfSpeech: pos,
        meaningVi: meaning,
        examples: examples.slice(0, 4),
      });
      return results;
    }

    for (const value of Object.values(node)) {
      if (value && typeof value === 'object') {
        extractVietnameseSenses(value, results, depth + 1);
      }
    }
  }

  return results;
}

/**
 * Query Tra Câu API when TRACAU_KEY is configured.
 */
export async function fetchTracau(word) {
  const key = process.env.TRACAU_KEY?.trim();
  if (!key) return null;

  const lang = 'en';
  const url = `https://api.tracau.vn/${encodeURIComponent(key)}/s/${encodeURIComponent(word)}/${lang}`;

  try {
    const res = await fetchWithTimeout(url, {
      headers: { Accept: 'application/json, text/plain, */*' },
    });
    if (!res.ok) return null;

    const text = await res.text();
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      const cleaned = stripHtml(text);
      if (!cleaned) return null;
      return null;
    }

    const senses = extractVietnameseSenses(parsed);
    if (!senses || senses.length === 0) return null;

    // Deduplicate identical meaningVi entries
    const seen = new Set();
    const deduped = [];
    for (const s of senses) {
      const keyNorm = s.meaningVi.toLowerCase();
      if (!seen.has(keyNorm)) {
        seen.add(keyNorm);
        deduped.push(s);
      }
    }

    return {
      senses: deduped.slice(0, 15),
      source: {
        name: 'Tra Câu (tracau.vn)',
        url: 'https://tracau.vn',
        license: 'Used with permission',
      },
    };
  } catch {
    return null;
  }
}
