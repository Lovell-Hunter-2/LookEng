import { sendJson } from '../lib/http.js';
import { getConfiguredAiProviders } from '../lib/ai.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return sendJson(res, 405, { error: 'method_not_allowed' });
  }

  return sendJson(res, 200, {
    ok: true,
    sources: {
      tracau: Boolean(process.env.TRACAU_KEY?.trim()),
      dictionaryapi: true,
      wiktionary: true,
      mymemory: true,
    },
    ai: getConfiguredAiProviders(),
  });
}
