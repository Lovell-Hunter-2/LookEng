import type { IrregularVerb, IrregularVerbPattern } from '../types';

export const IRREGULAR_PATTERN_LABELS: Record<'all' | IrregularVerbPattern, string> = {
  all: 'Tất cả nhóm',
  all_same: 'AAA (V1 = V2 = V3)',
  v2_v3_same: 'ABB (V2 = V3)',
  v1_v3_same: 'ABA (V1 = V3)',
  all_different: 'ABC (Khác nhau)',
  variants: 'Biến thể (2 dạng)',
};

export function getVerbStartingLetters(verbs: IrregularVerb[]): string[] {
  const letters = new Set<string>();
  for (const v of verbs) {
    const ch = v.v1.trim().charAt(0).toUpperCase();
    if (ch) letters.add(ch);
  }
  return Array.from(letters).sort((a, b) => a.localeCompare(b));
}

export function filterIrregularVerbs(
  verbs: IrregularVerb[],
  options: {
    query?: string;
    pattern?: 'all' | IrregularVerbPattern;
    letter?: string;
    onlyFavorites?: boolean;
    favoriteSet?: Set<string>;
    sortAsc?: boolean;
  }
): IrregularVerb[] {
  const q = (options.query || '').trim().toLowerCase();
  const pattern = options.pattern || 'all';
  const letter = (options.letter || 'ALL').toUpperCase();
  const sortAsc = options.sortAsc ?? true;

  const list = verbs.filter((v) => {
    if (pattern !== 'all' && v.patternGroup !== pattern) return false;
    if (letter !== 'ALL' && v.v1.charAt(0).toUpperCase() !== letter) return false;
    if (options.onlyFavorites && options.favoriteSet && !options.favoriteSet.has(v.v1.toLowerCase())) {
      return false;
    }
    if (!q) return true;
    return (
      v.v1.toLowerCase().includes(q) ||
      v.v2.toLowerCase().includes(q) ||
      v.v3.toLowerCase().includes(q) ||
      v.meaningVi.toLowerCase().includes(q) ||
      (v.ipa || '').toLowerCase().includes(q)
    );
  });

  list.sort((a, b) => (sortAsc ? a.v1.localeCompare(b.v1) : b.v1.localeCompare(a.v1)));
  return list;
}

export function normalizeVerbForm(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function checkVerbFormAnswer(expectedRaw: string, userInput: string): boolean {
  const cleanUser = normalizeVerbForm(userInput);
  if (!cleanUser) return false;
  const cleanExpected = normalizeVerbForm(expectedRaw);
  if (cleanUser === cleanExpected) return true;

  const variants = cleanExpected
    .split('/')
    .map((part) => part.trim())
    .filter(Boolean);
  return variants.includes(cleanUser);
}

export interface VerbMcQuestion {
  verb: IrregularVerb;
  correct: string;
  options: string[];
}

export function buildVerbMcQuiz(
  pool: IrregularVerb[],
  fallbackPool: IrregularVerb[],
  count = 10
): VerbMcQuestion[] {
  const source = pool.length >= 4 ? pool : fallbackPool;
  const picked = [...source].sort(() => Math.random() - 0.5).slice(0, Math.min(count, source.length));

  return picked.map((verb) => {
    const correct = `${verb.v2} · ${verb.v3}`;
    const distractorsPool = fallbackPool
      .filter((other) => other.v1 !== verb.v1)
      .map((other) => `${other.v2} · ${other.v3}`)
      .filter((label) => label !== correct);

    const uniqueDistractors = Array.from(new Set(distractorsPool))
      .sort(() => Math.random() - 0.5)
      .slice(0, 3);

    const options = [correct, ...uniqueDistractors].sort(() => Math.random() - 0.5);
    return { verb, correct, options };
  });
}
