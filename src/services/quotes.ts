import type {
  ProverbItem,
  QuoteAttributionStatus,
  QuoteCategory,
  QuoteItem,
  QuoteType,
  StoryLevel,
} from '../types';

export const QUOTE_CATEGORIES: readonly QuoteCategory[] = [
  'Wisdom & Life',
  'Learning & Growth',
  'Courage & Resilience',
  'Friendship & Kindness',
  'Love & Relationships',
  'Time & Patience',
  'Creativity & Thinking',
  'Work & Success',
  'Happiness & Gratitude',
  'Nature & Simplicity',
] as const;

export const QUOTE_CATEGORY_VI_MAP: Record<QuoteCategory, string> = {
  'Wisdom & Life': 'Triết lý sống',
  'Learning & Growth': 'Học tập và phát triển',
  'Courage & Resilience': 'Dũng khí và nghị lực',
  'Friendship & Kindness': 'Tình bạn và lòng tốt',
  'Love & Relationships': 'Tình yêu và các mối quan hệ',
  'Time & Patience': 'Thời gian và sự kiên nhẫn',
  'Creativity & Thinking': 'Sáng tạo và tư duy',
  'Work & Success': 'Công việc và thành công',
  'Happiness & Gratitude': 'Hạnh phúc và lòng biết ơn',
  'Nature & Simplicity': 'Thiên nhiên và sự giản dị',
};

export const QUOTE_LEVELS: readonly StoryLevel[] = ['A2', 'A2+', 'B1', 'B2', 'C1'] as const;

export const QUOTE_TYPE_VI_MAP: Record<QuoteType, string> = {
  direct: 'Nguyên văn / Dịch trực tiếp',
  proverb: 'Châm ngôn dân gian',
  paraphrase: 'Diễn giải tư tưởng',
  adapted: 'Biên soạn mở rộng',
  original: 'Biên soạn LookEng',
};

export const QUOTE_ATTRIBUTION_VI_MAP: Record<QuoteAttributionStatus, string> = {
  verified: 'Đã xác minh nguồn',
  adapted: 'Phỏng theo / Mở rộng',
  paraphrase: 'Diễn giải lại',
  proverb: 'Châm ngôn truyền thống',
  unverified: 'Nguồn chưa xác minh',
  original: 'Biên soạn LookEng',
};

export function hashDateString(dateStr: string): number {
  let hash = 2166136261;
  for (let i = 0; i < dateStr.length; i++) {
    hash ^= dateStr.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function isValidDailyQuote(q: QuoteItem | null | undefined): q is QuoteItem {
  if (!q || q.isAi) return false;
  return q.en.trim().length > 0 && q.vi.trim().length > 0 && q.author.trim().length > 0;
}

export function getDailyQuote(quotes: QuoteItem[], date = new Date()): QuoteItem | null {
  if (!quotes || quotes.length === 0) return null;
  const pool = quotes.filter(isValidDailyQuote);
  if (pool.length === 0) return null;
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const idx = hashDateString(`${y}-${m}-${d}`) % pool.length;
  return pool[idx];
}

export interface FilterQuotesOptions {
  query?: string;
  category?: QuoteCategory | 'all';
  level?: StoryLevel | 'all';
  favoritesOnly?: boolean;
  favoriteIds?: Set<string>;
}

export function filterQuotes(quotes: QuoteItem[], options: FilterQuotesOptions = {}): QuoteItem[] {
  const { query = '', category = 'all', level = 'all', favoritesOnly = false, favoriteIds } = options;
  const normalizedQuery = query.trim().toLowerCase();

  return quotes.filter((item) => {
    if (category !== 'all' && item.category !== category) {
      return false;
    }
    if (level !== 'all' && item.level !== level) {
      return false;
    }
    if (favoritesOnly && favoriteIds && !favoriteIds.has(item.id)) {
      return false;
    }
    if (!normalizedQuery) return true;

    const categoryVi = item.category ? QUOTE_CATEGORY_VI_MAP[item.category].toLowerCase() : '';
    const categoryEn = item.category ? item.category.toLowerCase() : '';
    const tagsStr = Array.isArray(item.tags) ? item.tags.join(' ').toLowerCase() : '';

    return (
      item.en.toLowerCase().includes(normalizedQuery) ||
      item.vi.toLowerCase().includes(normalizedQuery) ||
      item.author.toLowerCase().includes(normalizedQuery) ||
      (item.source || '').toLowerCase().includes(normalizedQuery) ||
      (item.explanationVi || '').toLowerCase().includes(normalizedQuery) ||
      (item.usefulExpression || '').toLowerCase().includes(normalizedQuery) ||
      categoryEn.includes(normalizedQuery) ||
      categoryVi.includes(normalizedQuery) ||
      tagsStr.includes(normalizedQuery)
    );
  });
}

export interface FilterProverbsOptions {
  query?: string;
  category?: QuoteCategory | 'all';
  level?: StoryLevel | 'all';
}

export function filterProverbs(
  proverbs: ProverbItem[],
  options: FilterProverbsOptions = {}
): ProverbItem[] {
  const { query = '', category = 'all', level = 'all' } = options;
  const normalizedQuery = query.trim().toLowerCase();

  return proverbs.filter((pv) => {
    if (category !== 'all' && pv.category !== category) {
      return false;
    }
    if (level !== 'all' && pv.level !== level) {
      return false;
    }
    if (!normalizedQuery) return true;

    const categoryVi = pv.category ? QUOTE_CATEGORY_VI_MAP[pv.category].toLowerCase() : '';
    return (
      pv.en.toLowerCase().includes(normalizedQuery) ||
      pv.vi.toLowerCase().includes(normalizedQuery) ||
      pv.meaning.toLowerCase().includes(normalizedQuery) ||
      pv.example.en.toLowerCase().includes(normalizedQuery) ||
      pv.example.vi.toLowerCase().includes(normalizedQuery) ||
      categoryVi.includes(normalizedQuery)
    );
  });
}

export function getQuoteLibraryStats(quotes: QuoteItem[], proverbs: ProverbItem[] = []) {
  const byCategory: Record<QuoteCategory, number> = {
    'Wisdom & Life': 0,
    'Learning & Growth': 0,
    'Courage & Resilience': 0,
    'Friendship & Kindness': 0,
    'Love & Relationships': 0,
    'Time & Patience': 0,
    'Creativity & Thinking': 0,
    'Work & Success': 0,
    'Happiness & Gratitude': 0,
    'Nature & Simplicity': 0,
  };
  const byLevel: Record<StoryLevel, number> = {
    A2: 0,
    'A2+': 0,
    B1: 0,
    B2: 0,
    C1: 0,
  };
  const byAttribution: Record<QuoteAttributionStatus, number> = {
    verified: 0,
    adapted: 0,
    paraphrase: 0,
    proverb: 0,
    unverified: 0,
    original: 0,
  };

  for (const q of quotes) {
    if (q.category && q.category in byCategory) {
      byCategory[q.category] += 1;
    }
    if (q.level && q.level in byLevel) {
      byLevel[q.level] += 1;
    }
    if (q.attributionStatus && q.attributionStatus in byAttribution) {
      byAttribution[q.attributionStatus] += 1;
    }
  }

  return {
    totalQuotes: quotes.length,
    totalProverbs: proverbs.length,
    totalCombined: quotes.length + proverbs.length,
    byCategory,
    byLevel,
    byAttribution,
  };
}
