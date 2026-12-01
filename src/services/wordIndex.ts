let wordsList: string[] = [];
let prefixMap = new Map<string, string[]>();
let loadingPromise: Promise<void> | null = null;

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
      // Ignore fetch failure offline if not cached yet
    }
  })();

  return loadingPromise;
}

export function getSuggestions(query: string, limit = 8): string[] {
  const q = query.trim().toLowerCase();
  if (!q || wordsList.length === 0) return [];

  const results: string[] = [];
  const seen = new Set<string>();

  const bucketKey = q.length >= 2 ? q.slice(0, 2) : q.slice(0, 1);
  const candidates = prefixMap.get(bucketKey) || wordsList;

  // 1. Prefix matches first (in list order, which is frequency order)
  for (const w of candidates) {
    if (w.startsWith(q)) {
      results.push(w);
      seen.add(w);
      if (results.length >= limit) return results;
    }
  }

  // 2. Substring matches
  for (const w of wordsList) {
    if (!seen.has(w) && w.includes(q)) {
      results.push(w);
      seen.add(w);
      if (results.length >= limit) return results;
    }
  }

  return results;
}
