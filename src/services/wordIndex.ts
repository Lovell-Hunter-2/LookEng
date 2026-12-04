import { PHRASES_LIBRARY } from '../data/phrases';
import { getEnglishCueSuggestionTerms } from './englishcue/enrichment';

const PHRASE_SUGGESTIONS: string[] = Array.from(
  new Set([
    ...PHRASES_LIBRARY.map((p) => p.phrase.trim().toLowerCase()).filter(Boolean),
    ...getEnglishCueSuggestionTerms(),
  ])
);

let wordsList: string[] = [];
let prefixMap = new Map<string, string[]>();
let loadingPromise: Promise<void> | null = null;
let phrasesIndexEnabled = false;

export function buildWordIndex(words: string[]): void {
  const unique = Array.from(
    new Set(words.map((w) => w.trim().toLowerCase()).filter((w) => w.length > 0))
  );
  // Keep original frequency order in wordsList, while building fast 1-2 char prefix buckets
  wordsList = unique;
  const map = new Map<string, string[]>();

  for (const w of wordsList) {
    const p1 = w.slice(0, 1);
    if (!map.has(p1)) map.set(p1, []);
    map.get(p1)!.push(w);

    if (w.length >= 2) {
      const p2 = w.slice(0, 2);
      if (!map.has(p2)) map.set(p2, []);
      map.get(p2)!.push(w);
    }
  }
  prefixMap = map;
}

export async function loadWordIndex(): Promise<void> {
  phrasesIndexEnabled = true;
  if (wordsList.length > 0) return;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    try {
      const res = await fetch('/data/wordlist.json');
      if (!res.ok) return;
      const data = (await res.json()) as unknown;
      if (Array.isArray(data)) {
        buildWordIndex(data.filter((item): item is string => typeof item === 'string'));
      }
    } catch {
      // Ignore fetch failure offline if not cached yet; PHRASE_SUGGESTIONS remain available
    }
  })();

  return loadingPromise;
}

export function getSuggestions(
  query: string,
  limit = 8,
  options?: { includePhrases?: boolean }
): string[] {
  const q = query.trim().toLowerCase();
  const includePhrases = options?.includePhrases ?? phrasesIndexEnabled;
  if (!q || (wordsList.length === 0 && !includePhrases)) return [];

  const results: string[] = [];
  const seen = new Set<string>();

  const pushUnique = (item: string): boolean => {
    if (seen.has(item)) return false;
    seen.add(item);
    results.push(item);
    return results.length >= limit;
  };

  // Multi-word queries prioritize phrase/collocation/phrasal-verb matches first
  if (includePhrases && q.includes(' ')) {
    for (const p of PHRASE_SUGGESTIONS) {
      if (p.startsWith(q) && pushUnique(p)) return results;
    }
    for (const p of PHRASE_SUGGESTIONS) {
      if (p.includes(q) && pushUnique(p)) return results;
    }
  }

  if (wordsList.length > 0) {
    const bucketKey = q.length >= 2 ? q.slice(0, 2) : q.slice(0, 1);
    const candidates = prefixMap.get(bucketKey) || wordsList;

    // 1. Word prefix matches first (in list order, which is frequency order)
    for (const w of candidates) {
      if (w.startsWith(q) && pushUnique(w)) return results;
    }

    // 2. Single-token prefix matches from phrases library (if space remains)
    if (includePhrases && !q.includes(' ')) {
      for (const p of PHRASE_SUGGESTIONS) {
        if (p.startsWith(q) && pushUnique(p)) return results;
      }
    }

    // 3. Word substring matches
    for (const w of wordsList) {
      if (w.includes(q) && pushUnique(w)) return results;
    }
  }

  if (includePhrases) {
    for (const p of PHRASE_SUGGESTIONS) {
      if (p.startsWith(q) && pushUnique(p)) return results;
    }
    for (const p of PHRASE_SUGGESTIONS) {
      if (p.includes(q) && pushUnique(p)) return results;
    }
  }

  return results;
}
