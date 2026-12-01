import idiomsJson from '../idioms.json';
import phrasalVerbsJson from '../phrasalVerbs.json';
import proverbsJson from '../proverbs.json';
import quotesJson from '../quotes.json';
import type { IdiomItem, PhrasalVerbItem, ProverbItem, QuoteItem } from '../../types';

export const ALL_IDIOMS: IdiomItem[] = idiomsJson as IdiomItem[];
export const EN_IDIOMS: IdiomItem[] = ALL_IDIOMS.filter((item) => item.type === 'en');
export const VI_IDIOMS: IdiomItem[] = ALL_IDIOMS.filter((item) => item.type === 'vi');
export const PHRASAL_VERBS: PhrasalVerbItem[] = phrasalVerbsJson as PhrasalVerbItem[];

export const STATIC_PROVERBS: ProverbItem[] = proverbsJson as ProverbItem[];
export const STATIC_QUOTES: QuoteItem[] = quotesJson as QuoteItem[];

export function getExpressionsLibraryStats() {
  return {
    idiomsTotal: ALL_IDIOMS.length,
    idiomsEnTotal: EN_IDIOMS.length,
    idiomsViTotal: VI_IDIOMS.length,
    phrasalVerbsTotal: PHRASAL_VERBS.length,
    proverbsTotal: STATIC_PROVERBS.length,
    quotesTotal: STATIC_QUOTES.length,
    quotesWithVocab: STATIC_QUOTES.filter((q) => Array.isArray(q.vocab) && q.vocab.length > 0).length,
  };
}
