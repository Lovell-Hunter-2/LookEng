import { DICT_CACHE_HEADER, normalizeWord, sendJson, validateWord } from '../../lib/http.js';
import { fetchTracau } from '../../lib/tracau.js';
import { fetchWiktionaryVi } from '../../lib/wiktionary.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return sendJson(res, 405, { error: 'method_not_allowed' });
  }

  const rawWord = Array.isArray(req.query?.word) ? req.query.word[0] : req.query?.word;
  const word = normalizeWord(rawWord);

  if (!validateWord(word)) {
    return sendJson(res, 400, { error: 'invalid_word' });
  }

  try {
    // 1. Tra Câu
    const tracau = await fetchTracau(word);
    if (tracau && tracau.senses?.length > 0) {
      return sendJson(
        res,
        200,
        {
          word,
          senses: tracau.senses,
          sources: [tracau.source],
        },
        DICT_CACHE_HEADER
      );
    }

    // 2. Wiktionary tiếng Việt
    const wikt = await fetchWiktionaryVi(word);
    if (wikt && wikt.senses?.length > 0) {
      return sendJson(
        res,
        200,
        {
          word,
          senses: wikt.senses,
          sources: [wikt.source],
        },
        DICT_CACHE_HEADER
      );
    }

    return sendJson(res, 404, { error: 'not_found', suggestions: [] });
  } catch {
    return sendJson(res, 503, { error: 'upstream_unavailable' });
  }
}
