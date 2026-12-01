import { fetchWithTimeout, fixProtocolUrl } from './http.js';

/**
 * Fetch and normalize entries from Free Dictionary API (dictionaryapi.dev).
 */
export async function fetchDictionaryApi(word) {
  const url = `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`;
  try {
    const res = await fetchWithTimeout(url, {
      headers: { Accept: 'application/json' },
    });
    if (res.status === 404) {
      return { status: 'not_found', entries: [], source: null };
    }
    if (!res.ok) {
      return { status: 'error', entries: [], source: null };
    }
    const raw = await res.json();
    if (!Array.isArray(raw) || raw.length === 0) {
      return { status: 'not_found', entries: [], source: null };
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
