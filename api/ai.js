import { getClientIp, sendJson } from '../lib/http.js';
import { runAiTask } from '../lib/ai.js';

const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 30;
const ipBuckets = new Map();

function checkRateLimit(ip) {
  const now = Date.now();
  const bucket = ipBuckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    ipBuckets.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  if (bucket.count >= RATE_LIMIT_MAX) {
    return false;
  }
  bucket.count += 1;
  return true;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'method_not_allowed' });
  }

  const ip = getClientIp(req);
  if (!checkRateLimit(ip)) {
    return sendJson(res, 429, { error: 'rate_limit_exceeded' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      return sendJson(res, 400, { error: 'invalid_json' });
    }
  }

  if (!body || typeof body !== 'object' || typeof body.task !== 'string') {
    return sendJson(res, 400, { error: 'invalid_request' });
  }

  if (body.task === 'translate') {
    const text = String(body.input?.text || '');
    if (!text.trim() || text.length > 2000) {
      return sendJson(res, 400, { error: 'invalid_translate_input' });
    }
  }

  const result = await runAiTask({
    task: body.task,
    input: body.input,
    preferredProvider: typeof body.provider === 'string' ? body.provider : undefined,
    providerOrder: Array.isArray(body.providerOrder) ? body.providerOrder : undefined,
  });

  return sendJson(res, result.status, result.body);
}
