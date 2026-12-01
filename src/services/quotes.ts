import type { QuoteItem } from '../types';

export function hashDateString(dateStr: string): number {
  let hash = 2166136261;
  for (let i = 0; i < dateStr.length; i++) {
    hash ^= dateStr.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function getDailyQuote(quotes: QuoteItem[], date = new Date()): QuoteItem | null {
  if (!quotes || quotes.length === 0) return null;
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const idx = hashDateString(`${y}-${m}-${d}`) % quotes.length;
  return quotes[idx];
}
