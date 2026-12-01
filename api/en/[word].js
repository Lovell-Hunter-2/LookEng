import { DICT_CACHE_HEADER, normalizeWord, sendJson, validateWord } from '../../lib/http.js';
import { fetchDictionaryApi } from '../../lib/dictapi.js';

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
    const dictApiResult = await fetchDictionaryApi(word);

    if (dictApiResult.status === 'ok' && dictApiResult.entries.length > 0) {
      return sendJson(
        res,
        200,
        {
          word,
          entries: dictApiResult.entries,
          sources: dictApiResult.source ? [dictApiResult.source] : [],
        },
        DICT_CACHE_HEADER
      );
    }

    if (dictApiResult.status === 'not_found') {
      return sendJson(res, 404, { error: 'not_found', suggestions: [] });
    }

    return sendJson(res, 503, { error: 'upstream_unavailable' });
  } catch {
    return sendJson(res, 503, { error: 'upstream_unavailable' });
  }
}
