/**
 * Shared HTTP, validation, and timeout helpers for /api/* routes.
 */

const WORD_REGEX = /^[\p{L}'\- ]+$/u;

export function normalizeWord(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function validateWord(word) {
  if (!word || word.length < 1 || word.length > 60) {
    return false;
  }
  return WORD_REGEX.test(word);
}

export async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
  const signal = AbortSignal.timeout(timeoutMs);
  return fetch(url, {
    ...options,
    signal,
  });
}

export function sendJson(res, status, data, cacheControl) {
  res.status(status);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (cacheControl) {
    res.setHeader('Cache-Control', cacheControl);
  }
  res.json(data);
}

export const DICT_CACHE_HEADER = 's-maxage=604800, stale-while-revalidate=86400';

export function getClientIp(req) {
  const fwd = req.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function fixProtocolUrl(url) {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('//')) {
    return `https:${trimmed}`;
  }
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  return null;
}
