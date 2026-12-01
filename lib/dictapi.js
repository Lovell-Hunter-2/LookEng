import { fetchWithTimeout, fixProtocolUrl } from './http.js';

const USER_AGENT = 'LookEngApp/1.0 (personal learning app)';

export function normalizeDictionaryApiPayload(raw) {
  if (!Array.isArray(raw) || raw.length === 0) {
    return [];
  }

  const entries = [];
  let globalUkIpa = null;
  let globalUkAudio = null;
  let globalUsIpa = null;
  let globalUsAudio = null;

  for (const item of raw) {
    if (Array.isArray(item.phonetics)) {
      for (const p of item.phonetics) {
        const audio = fixProtocolUrl(p.audio);
        const text = typeof p.text === 'string' ? p.text.trim() : null;
        if (audio) {
          if (audio.includes('-uk') || audio.includes('/uk')) {
            if (!globalUkAudio) globalUkAudio = audio;
            if (text && !globalUkIpa) globalUkIpa = text;
          } else if (audio.includes('-us') || audio.includes('/us')) {
            if (!globalUsAudio) globalUsAudio = audio;
            if (text && !globalUsIpa) globalUsIpa = text;
          } else {
            if (!globalUsAudio) globalUsAudio = audio;
            if (!globalUkAudio) globalUkAudio = audio;
          }
        }
        if (text) {
          if (!globalUkIpa) globalUkIpa = text;
          if (!globalUsIpa) globalUsIpa = text;
        }
      }
    }
    if (typeof item.phonetic === 'string' && item.phonetic.trim()) {
      if (!globalUkIpa) globalUkIpa = item.phonetic.trim();
      if (!globalUsIpa) globalUsIpa = item.phonetic.trim();
    }
  }

  for (const item of raw) {
    if (!Array.isArray(item.meanings)) continue;
    for (const meaning of item.meanings) {
      const partOfSpeech =
        typeof meaning.partOfSpeech === 'string' ? meaning.partOfSpeech.toLowerCase() : 'other';
      const senses = [];
      const meaningSynonyms = Array.isArray(meaning.synonyms)
        ? meaning.synonyms.filter((s) => typeof s === 'string').slice(0, 8)
        : [];

      if (Array.isArray(meaning.definitions)) {
        for (const def of meaning.definitions) {
          if (typeof def.definition !== 'string' || !def.definition.trim()) continue;
          const examples = [];
          if (typeof def.example === 'string' && def.example.trim()) {
            examples.push({ en: def.example.trim(), vi: null });
          }
          const defSyns = Array.isArray(def.synonyms)
            ? def.synonyms.filter((s) => typeof s === 'string')
            : [];
          const combinedSyns = Array.from(new Set([...defSyns, ...meaningSynonyms])).slice(0, 6);
          senses.push({
            definition: def.definition.trim(),
            examples,
            synonyms: combinedSyns,
            labels: [],
          });
        }
      }

      if (senses.length > 0) {
        entries.push({
          partOfSpeech,
          pronunciations: {
            uk: { ipa: globalUkIpa, audio: globalUkAudio },
            us: { ipa: globalUsIpa, audio: globalUsAudio },
          },
          senses,
        });
      }
    }
  }

  return entries;
}

/**
 * Fetch and normalize entries from Free Dictionary API (dictionaryapi.dev).
 */
export async function fetchDictionaryApi(word) {
  const url = `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`;
  try {
    const res = await fetchWithTimeout(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
      },
    });
    if (res.status === 404) {
      return { status: 'not_found', entries: [], source: null };
    }
    if (!res.ok) {
      return { status: 'error', entries: [], source: null };
    }
    const raw = await res.json();
    const entries = normalizeDictionaryApiPayload(raw);

    if (entries.length === 0) {
      return { status: 'not_found', entries: [], source: null };
    }

    return {
      status: 'ok',
      entries,
      source: {
        name: 'Free Dictionary API',
        url: 'https://dictionaryapi.dev',
        license: 'CC BY-SA 3.0 / Wiktionary',
      },
    };
  } catch {
    return { status: 'error', entries: [], source: null };
  }
}

function stripWiktionaryHtml(html) {
  return String(html || '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .trim();
}

/**
 * Fallback English dictionary via Wikimedia REST API (en.wiktionary.org).
 * Reliable from cloud/Vercel serverless IPs when dictionaryapi.dev rate-limits shared IPs.
 */
export async function fetchEnglishWiktionary(word) {
  const url = `https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word)}`;
  try {
    const res = await fetchWithTimeout(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
      },
    });
    if (res.status === 404) {
      return { status: 'not_found', entries: [], source: null };
    }
    if (!res.ok) {
      return { status: 'error', entries: [], source: null };
    }

    const data = await res.json().catch(() => null);
    const enSections = Array.isArray(data?.en) ? data.en : [];
    if (enSections.length === 0) {
      return { status: 'not_found', entries: [], source: null };
    }

    const entries = [];
    for (const sec of enSections) {
      const partOfSpeech =
        typeof sec?.partOfSpeech === 'string' && sec.partOfSpeech.trim()
          ? sec.partOfSpeech.trim().toLowerCase()
          : 'other';

      const senses = [];
      if (Array.isArray(sec?.definitions)) {
        for (const defItem of sec.definitions) {
          const defText = stripWiktionaryHtml(defItem?.definition);
          if (!defText) continue;

          const examples = [];
          const rawExamples = Array.isArray(defItem?.examples) ? defItem.examples : [];
          for (const rawEx of rawExamples.slice(0, 2)) {
            const cleanEx = stripWiktionaryHtml(rawEx);
            if (cleanEx) {
              examples.push({ en: cleanEx, vi: null });
            }
          }

          senses.push({
            definition: defText,
            examples,
            synonyms: [],
            labels: [],
          });
        }
      }

      if (senses.length > 0) {
        entries.push({
          partOfSpeech,
          pronunciations: {
            uk: { ipa: null, audio: null },
            us: { ipa: null, audio: null },
          },
          senses,
        });
      }
    }

    if (entries.length === 0) {
      return { status: 'not_found', entries: [], source: null };
    }

    return {
      status: 'ok',
      entries,
      source: {
        name: 'Wiktionary (EN)',
        url: `https://en.wiktionary.org/wiki/${encodeURIComponent(word)}`,
        license: 'CC BY-SA 4.0',
      },
    };
  } catch {
    return { status: 'error', entries: [], source: null };
  }
}
