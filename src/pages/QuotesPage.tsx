import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  BookmarkPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Languages,
  Search,
  Sparkles,
  Star,
  Volume2,
  X,
} from 'lucide-react';
import { ClickableEnglishText } from '../components/ClickableEnglishText';
import { STATIC_PROVERBS, STATIC_QUOTES } from '../data/expressions';
import { aiGenerateQuote, aiQuoteVocab } from '../services/api';
import { speakText } from '../services/audio';
import { db, markModuleItemLearned } from '../services/db';
import { recordLearningActivity } from '../services/learningActivity';
import {
  QUOTE_ATTRIBUTION_VI_MAP,
  QUOTE_CATEGORIES,
  QUOTE_CATEGORY_VI_MAP,
  QUOTE_LEVELS,
  filterProverbs,
  filterQuotes,
} from '../services/quotes';
import { buildLocalTranslationMap } from '../services/storyPopoverUtils';
import {
  buildVocabEntryId,
  getAllVocabEntries,
  saveVocabularyEntry,
  type VocabSourceRefInput,
} from '../services/vocabFlow';
import { useApp } from '../store/useApp';
import type {
  QuoteCategory,
  QuoteItem,
  QuoteVocabEntry,
  StoryLevel,
} from '../types';

const PAGE_SIZE = 6;

export function QuotesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const isOnline = useApp((s) => s.isOnline);
  const aiOrder = useApp((s) => s.aiOrder);
  const pushToast = useApp((s) => s.pushToast);
  const openLookupModal = useApp((s) => s.openLookupModal);

  const initialTab = searchParams.get('tab') === 'proverbs' ? 'proverbs' : 'quotes';
  const initialQuery = searchParams.get('q') || '';
  const [tab, setTab] = useState<'quotes' | 'proverbs'>(initialTab);
  const [query, setQuery] = useState(initialQuery);
  const [selectedCategory, setSelectedCategory] = useState<QuoteCategory | 'all'>('all');
  const [selectedLevel, setSelectedLevel] = useState<StoryLevel | 'all'>('all');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [jumpInput, setJumpInput] = useState('1');

  const [aiQuotes, setAiQuotes] = useState<QuoteItem[]>([]);
  const [vocabCache, setVocabCache] = useState<Record<string, QuoteVocabEntry[]>>({});
  const [vocabLoading, setVocabLoading] = useState<Record<string, boolean>>({});
  const [favQuoteIds, setFavQuoteIds] = useState<Set<string>>(new Set());
  const [learnedQuoteIds, setLearnedQuoteIds] = useState<Set<string>>(new Set());
  const [savedVocabIds, setSavedVocabIds] = useState<Set<string>>(new Set());
  const [openViIds, setOpenViIds] = useState<Set<string>>(new Set());
  const [generatingQuote, setGeneratingQuote] = useState(false);

  useEffect(() => {
    const t = searchParams.get('tab');
    if (t === 'proverbs') setTab('proverbs');
    else if (t === 'quotes') setTab('quotes');
    const qParam = searchParams.get('q');
    if (qParam !== null) {
      setQuery(qParam);
    }
  }, [searchParams]);

  const loadLocalState = useCallback(async () => {
    const [savedAi, vCache, favs, vocabEntries, quoteProgress] = await Promise.all([
      db.aiQuotes.orderBy('createdAt').reverse().toArray(),
      db.quoteVocabCache.toArray(),
      db.favorites.where('type').equals('quote').toArray(),
      getAllVocabEntries(),
      db.moduleProgress.where('module').equals('quote').toArray(),
    ]);
    setAiQuotes(savedAi.map((r) => r.quote));

    const map: Record<string, QuoteVocabEntry[]> = {};
    for (const v of vCache) {
      map[v.quoteId] = v.vocab;
    }
    setVocabCache(map);

    setFavQuoteIds(new Set(favs.map((f) => f.id.replace(/^quote:/, ''))));
    setLearnedQuoteIds(
      new Set(quoteProgress.filter((r) => r.completed).map((r) => r.itemId))
    );
    setSavedVocabIds(new Set(vocabEntries.map((e) => e.id)));
  }, []);

  useEffect(() => {
    void loadLocalState();
  }, [loadLocalState]);

  const combinedQuotes = useMemo(() => [...aiQuotes, ...STATIC_QUOTES], [aiQuotes]);

  const categoryCounts = useMemo(() => {
    const sourceList = tab === 'quotes' ? combinedQuotes : STATIC_PROVERBS;
    const counts: Record<QuoteCategory, number> = {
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
    for (const item of sourceList) {
      if (item.category && item.category in counts) {
        counts[item.category] += 1;
      }
    }
    return counts;
  }, [tab, combinedQuotes]);

  const filteredQuotes = useMemo(
    () =>
      filterQuotes(combinedQuotes, {
        query,
        category: selectedCategory,
        level: selectedLevel,
        favoritesOnly,
        favoriteIds: favQuoteIds,
      }),
    [combinedQuotes, query, selectedCategory, selectedLevel, favoritesOnly, favQuoteIds]
  );

  const totalPages = Math.max(1, Math.ceil(filteredQuotes.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedQuotes = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredQuotes.slice(start, start + PAGE_SIZE);
  }, [filteredQuotes, safePage]);

  useEffect(() => {
    setPage(1);
    setJumpInput('1');
  }, [query, selectedCategory, selectedLevel, favoritesOnly, tab]);

  // If any visible quote has no vocab entries, call /api/ai task quote_vocab and cache in Dexie
  useEffect(() => {
    if (tab !== 'quotes' || !isOnline) return;
    for (const q of pagedQuotes) {
      const existingVocab = q.vocab?.length > 0 ? q.vocab : vocabCache[q.id];
      if ((!existingVocab || existingVocab.length === 0) && !vocabLoading[q.id]) {
        setVocabLoading((prev) => ({ ...prev, [q.id]: true }));
        void (async () => {
          const res = await aiQuoteVocab(q.en, aiOrder);
          setVocabLoading((prev) => ({ ...prev, [q.id]: false }));
          if (res.ok && Array.isArray(res.data.vocab)) {
            await db.quoteVocabCache.put({
              quoteId: q.id,
              vocab: res.data.vocab,
              cachedAt: Date.now(),
            });
            setVocabCache((prev) => ({ ...prev, [q.id]: res.data.vocab }));
          }
        })();
      }
    }
  }, [tab, pagedQuotes, isOnline, aiOrder, vocabCache, vocabLoading]);

  const filteredProverbs = useMemo(
    () =>
      filterProverbs(STATIC_PROVERBS, {
        query,
        category: selectedCategory,
        level: selectedLevel,
      }),
    [query, selectedCategory, selectedLevel]
  );

  const handleToggleFavorite = async (q: QuoteItem) => {
    const favId = `quote:${q.id}`;
    if (favQuoteIds.has(q.id)) {
      await db.favorites.delete(favId);
      setFavQuoteIds((prev) => {
        const next = new Set(prev);
        next.delete(q.id);
        return next;
      });
      pushToast('Đã bỏ khỏi Yêu thích');
    } else {
      await db.favorites.put({
        id: favId,
        type: 'quote',
        payload: { quote: q },
        addedAt: Date.now(),
      });
      setFavQuoteIds((prev) => new Set(prev).add(q.id));
      pushToast('Đã lưu danh ngôn vào Yêu thích', 'success');
    }
  };

  const handleCopyQuote = async (q: QuoteItem) => {
    try {
      await navigator.clipboard.writeText(`"${q.en}" — ${q.author}\n${q.vi}`);
      pushToast('Đã sao chép câu nói', 'success');
    } catch {
      pushToast('Không thể sao chép', 'danger');
    }
  };

  const handleCopyProverb = async (en: string, vi: string) => {
    try {
      await navigator.clipboard.writeText(`${en}\n${vi}`);
      pushToast('Đã sao chép châm ngôn', 'success');
    } catch {
      pushToast('Không thể sao chép', 'danger');
    }
  };

  const handleToggleVi = (id: string) => {
    setOpenViIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const getQuoteSourceRef = (q: QuoteItem): VocabSourceRefInput => ({
    kind: 'quote',
    sourceId: q.id,
    label: `Danh ngôn: ${q.isAi ? 'AI' : q.author}`,
    contextSnippet: q.en.slice(0, 180),
    route: `/quotes?tab=quotes&q=${encodeURIComponent(q.en.slice(0, 60))}`,
  });

  const handleSaveQuoteVocab = async (q: QuoteItem, v: QuoteVocabEntry) => {
    const { entry, action } = await saveVocabularyEntry({
      term: v.word,
      meaningVi: v.vi,
      pronunciation: v.ipa,
      partOfSpeech: v.pos,
      exampleEn: q.en,
      exampleVi: q.vi,
      level: q.level,
      topic: q.category ? QUOTE_CATEGORY_VI_MAP[q.category] : undefined,
      sourceRef: getQuoteSourceRef(q),
    });
    setSavedVocabIds((prev) => new Set(prev).add(entry.id));
    pushToast(
      action === 'created'
        ? `Đã lưu "${v.word}" vào Kho từ vựng`
        : `Đã cập nhật nguồn học cho "${v.word}"`,
      'success'
    );
  };

  const handleToggleLearned = async (itemId: string, label: string) => {
    const nextCompleted = !learnedQuoteIds.has(itemId);
    await markModuleItemLearned('quote', itemId, nextCompleted);
    if (nextCompleted) {
      void recordLearningActivity({
        activityType: 'quote_learn',
        dedupKey: itemId,
        label,
      });
    }
    setLearnedQuoteIds((prev) => {
      const next = new Set(prev);
      if (nextCompleted) next.add(itemId);
      else next.delete(itemId);
      return next;
    });
    pushToast(
      nextCompleted ? 'Đã đánh dấu đã học câu này' : 'Đã bỏ đánh dấu đã học',
      nextCompleted ? 'success' : 'info'
    );
  };

  const handleSaveProverb = async (pv: (typeof STATIC_PROVERBS)[number]) => {
    const { entry, action } = await saveVocabularyEntry(
      {
        term: pv.en,
        type: 'expression',
        meaningVi: pv.vi,
        definitionEn: pv.meaning,
        exampleEn: pv.example.en,
        exampleVi: pv.example.vi,
        level: pv.level,
        topic: pv.category ? QUOTE_CATEGORY_VI_MAP[pv.category] : 'Châm ngôn',
        sourceRef: {
          kind: 'proverb',
          sourceId: pv.id,
          label: `Châm ngôn: ${pv.en.slice(0, 40)}`,
          contextSnippet: pv.example.en.slice(0, 180),
          route: `/quotes?tab=proverbs&q=${encodeURIComponent(pv.en.slice(0, 60))}`,
        },
      },
      { skipActivityLog: true }
    );
    void recordLearningActivity({
      activityType: 'quote_learn',
      dedupKey: pv.id,
      label: pv.en.slice(0, 60),
    });
    setSavedVocabIds((prev) => new Set(prev).add(entry.id));
    pushToast(
      action === 'created'
        ? `Đã lưu châm ngôn vào Kho từ vựng`
        : `Đã cập nhật nguồn học cho châm ngôn`,
      'success'
    );
  };

  const handleGenerateQuote = async () => {
    if (!isOnline) {
      pushToast('Cần kết nối mạng để tạo câu nói bằng AI', 'danger');
      return;
    }
    setGeneratingQuote(true);
    const topicHint =
      selectedCategory !== 'all'
        ? `${selectedCategory.toLowerCase()}, reflection, and English learning`
        : 'learning, patience, and daily growth';
    const res = await aiGenerateQuote(topicHint, aiOrder);
    setGeneratingQuote(false);

    if (res.ok && res.data.en) {
      const id = `ai-q-${Date.now()}`;
      const newQuote: QuoteItem = {
        id,
        en: res.data.en,
        author: 'Câu do AI tạo, không phải câu nói gốc',
        vi: res.data.vi || '',
        vocab: Array.isArray(res.data.vocab) ? res.data.vocab : [],
        category: selectedCategory !== 'all' ? selectedCategory : 'Learning & Growth',
        isAi: true,
      };
      await db.aiQuotes.put({ id, quote: newQuote, createdAt: Date.now() });
      await loadLocalState();
      setPage(1);
      setJumpInput('1');
      pushToast('Đã tạo câu nói mới', 'success');
    } else {
      pushToast('Không thể tạo câu nói lúc này', 'danger');
    }
  };

  const handleJumpPage = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(jumpInput);
    if (!Number.isNaN(num)) {
      const clamped = Math.max(1, Math.min(totalPages, Math.floor(num)));
      setPage(clamped);
      setJumpInput(String(clamped));
    }
  };

  const hasActiveFilters =
    query.trim().length > 0 ||
    selectedCategory !== 'all' ||
    selectedLevel !== 'all' ||
    (tab === 'quotes' && favoritesOnly);

  const resetFilters = () => {
    setQuery('');
    setSelectedCategory('all');
    setSelectedLevel('all');
    setFavoritesOnly(false);
  };

  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-5">
      {/* Header + Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold">Danh ngôn &amp; Châm ngôn</h1>
          <p className="text-xs sm:text-sm text-[var(--text-muted)] mt-0.5">
            {combinedQuotes.length} danh ngôn song ngữ kèm từ vựng &middot; {STATIC_PROVERBS.length} châm ngôn hay &middot; 10 chủ đề chuẩn hóa
          </p>
        </div>

        <div role="tablist" aria-label="Loại câu nói" className="inline-flex p-1 rounded-full app-surface-2">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'quotes'}
            onClick={() => {
              setTab('quotes');
              setSearchParams({});
            }}
            className={`px-4 py-2 rounded-full text-xs sm:text-sm font-semibold whitespace-nowrap ${
              tab === 'quotes'
                ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                : 'text-[var(--text-muted)]'
            }`}
          >
            Danh ngôn ({combinedQuotes.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'proverbs'}
            onClick={() => {
              setTab('proverbs');
              setSearchParams({ tab: 'proverbs' });
            }}
            className={`px-4 py-2 rounded-full text-xs sm:text-sm font-semibold whitespace-nowrap ${
              tab === 'proverbs'
                ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                : 'text-[var(--text-muted)]'
            }`}
          >
            Châm ngôn hay ({STATIC_PROVERBS.length})
          </button>
        </div>
      </div>

      {/* Search + Level + Favorites + AI action */}
      <div className="app-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search
              className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={1.75}
            />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                tab === 'quotes'
                  ? 'Tìm danh ngôn, tác giả, nguồn hoặc chủ đề...'
                  : 'Tìm châm ngôn, nghĩa tiếng Việt hoặc ví dụ...'
              }
              aria-label="Tìm kiếm câu nói"
              className="app-input w-full pl-10 pr-9 py-2.5 text-sm"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Xóa từ khóa tìm kiếm"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full hover:bg-[var(--surface-2)] text-[var(--text-muted)]"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {tab === 'quotes' && (
              <button
                type="button"
                onClick={() => setFavoritesOnly((prev) => !prev)}
                aria-pressed={favoritesOnly}
                className={`px-3.5 py-2 rounded-full text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  favoritesOnly
                    ? 'bg-[var(--butter)] text-[var(--primary-text)]'
                    : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                <Star
                  className="w-3.5 h-3.5"
                  fill={favoritesOnly ? 'currentColor' : 'none'}
                  strokeWidth={1.75}
                />
                Yêu thích ({favQuoteIds.size})
              </button>
            )}

            {tab === 'quotes' && (
              <button
                type="button"
                onClick={() => void handleGenerateQuote()}
                disabled={generatingQuote || !isOnline}
                data-loading={generatingQuote ? 'true' : undefined}
                className={`px-4 py-2 rounded-full text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  generatingQuote
                    ? 'bg-[var(--accent)] text-[var(--accent-text)]'
                    : 'bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)]'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
                {generatingQuote ? 'Đang tạo...' : 'Tạo thêm câu nói'}
              </button>
            )}
          </div>
        </div>

        {/* Category filter bar */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setSelectedCategory('all')}
            aria-pressed={selectedCategory === 'all'}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
              selectedCategory === 'all'
                ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            Tất cả chủ đề
          </button>
          {QUOTE_CATEGORIES.map((cat) => {
            const count = categoryCounts[cat];
            if (tab === 'proverbs' && count === 0) return null;
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(active ? 'all' : cat)}
                aria-pressed={active}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                    : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                {QUOTE_CATEGORY_VI_MAP[cat]} ({count})
              </button>
            );
          })}
        </div>

        {/* Level filter + result count */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border)]">
          <div className="flex items-center gap-1.5 overflow-x-auto">
            <span className="text-xs font-semibold text-[var(--text-muted)] whitespace-nowrap mr-1">
              Trình độ:
            </span>
            <button
              type="button"
              onClick={() => setSelectedLevel('all')}
              aria-pressed={selectedLevel === 'all'}
              className={`px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${
                selectedLevel === 'all'
                  ? 'bg-[var(--matcha)] text-[var(--text)]'
                  : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              Tất cả
            </button>
            {QUOTE_LEVELS.map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setSelectedLevel(selectedLevel === lvl ? 'all' : lvl)}
                aria-pressed={selectedLevel === lvl}
                className={`px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${
                  selectedLevel === lvl
                    ? 'bg-[var(--matcha)] text-[var(--text)]'
                    : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                {lvl}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3 text-xs text-[var(--text-muted)]">
            <span className="tabular-nums">
              Hiển thị{' '}
              <strong className="text-[var(--text)]">
                {tab === 'quotes' ? filteredQuotes.length : filteredProverbs.length}
              </strong>{' '}
              / {tab === 'quotes' ? combinedQuotes.length : STATIC_PROVERBS.length}
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="font-bold text-[var(--text)] hover:underline whitespace-nowrap"
              >
                Đặt lại bộ lọc
              </button>
            )}
          </div>
        </div>
      </div>

      {tab === 'quotes' ? (
        <>
          {pagedQuotes.length === 0 ? (
            <div className="app-card p-8 text-center space-y-3">
              <p className="text-sm text-[var(--text-muted)]">
                Không tìm thấy câu nói phù hợp với bộ lọc hiện tại.
              </p>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="px-4 py-2 rounded-full bg-[var(--primary)] text-[var(--primary-text)] text-xs font-bold"
                >
                  Xem toàn bộ danh ngôn
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {pagedQuotes.map((q) => {
                const vocab = q.vocab?.length > 0 ? q.vocab : vocabCache[q.id] || [];
                const localTranslations = buildLocalTranslationMap(
                  vocab.map((v) => ({
                    word: v.word,
                    meaningVi: v.vi,
                    ipa: v.ipa,
                    pos: v.pos,
                  }))
                );
                const showVi = openViIds.has(q.id);
                const isFav = favQuoteIds.has(q.id);
                const categoryVi = q.category ? QUOTE_CATEGORY_VI_MAP[q.category] : undefined;
                const attributionLabel = q.isAi
                  ? 'AI tạo'
                  : q.attributionStatus
                    ? QUOTE_ATTRIBUTION_VI_MAP[q.attributionStatus]
                    : undefined;
                const metaParts = [categoryVi, q.level, attributionLabel].filter(Boolean);
                const quoteSourceRef = getQuoteSourceRef(q);

                return (
                  <article key={q.id} className="app-card p-5 flex flex-col justify-between gap-4">
                    <div className="space-y-3">
                      {metaParts.length > 0 && (
                        <p className="text-xs font-semibold text-[var(--text-muted)]">
                          {metaParts.join(' · ')}
                        </p>
                      )}

                      {/* 1. English quote with bolded vocab words */}
                      <p className="text-lg font-medium leading-relaxed font-display">
                        &ldquo;
                        <ClickableEnglishText
                          text={q.en}
                          boldWords={vocab.map((v) => v.word)}
                          localTranslations={localTranslations}
                          sourceLabel="Danh ngôn"
                          sourceRef={quoteSourceRef}
                        />
                        &rdquo;
                      </p>

                      {/* 2. Author & honest source / attribution note */}
                      <div className="space-y-1">
                        <p className="text-xs font-semibold text-[var(--text-muted)]">
                          {q.isAi ? 'Câu do AI tạo, không phải câu nói gốc' : `— ${q.author}`}
                          {!q.isAi && q.source ? ` · ${q.source}` : ''}
                        </p>
                        {!q.isAi && q.attributionNote && (
                          <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                            {q.attributionNote}
                          </p>
                        )}
                      </div>

                      {/* Optional learning note / useful expression */}
                      {(q.usefulExpression || q.explanationVi) && (
                        <div className="text-xs leading-relaxed text-[var(--text-muted)] border-l-2 border-[var(--primary)] pl-3 space-y-1">
                          {q.explanationVi && <p>{q.explanationVi}</p>}
                          {q.usefulExpression && (
                            <p className="font-semibold text-[var(--text)]">
                              Cấu trúc đáng nhớ: {q.usefulExpression}
                            </p>
                          )}
                        </div>
                      )}

                      {/* 3. Từ vựng trong câu */}
                      <div className="p-3.5 rounded-[16px] app-surface-2 space-y-2">
                        <p className="text-xs font-bold text-[var(--text-muted)]">Từ vựng trong câu</p>
                        {vocabLoading[q.id] ? (
                          <p className="text-xs font-medium px-2.5 py-1 rounded-[16px] bg-[var(--accent)] text-[var(--accent-text)] inline-block">
                            Đang phân tích từ vựng...
                          </p>
                        ) : vocab.length === 0 ? (
                          <p className="text-xs text-[var(--text-muted)]">Chưa có danh sách từ vựng.</p>
                        ) : (
                          <ul className="space-y-1.5">
                            {vocab.slice(0, 8).map((v, i) => {
                              const isVocabSaved = savedVocabIds.has(buildVocabEntryId(v.word));
                              return (
                                <li key={`${v.word}-${i}`} className="flex items-center justify-between gap-2 text-xs">
                                  <div className="min-w-0">
                                    <button
                                      type="button"
                                      data-word-popover-btn="true"
                                      onClick={(e) =>
                                        openLookupModal(v.word, e.currentTarget, {
                                          localTranslation: {
                                            word: v.word,
                                            meaningVi: v.vi,
                                            ipa: v.ipa,
                                            pos: v.pos,
                                          },
                                          sourceLabel: 'Danh ngôn',
                                          sourceRef: quoteSourceRef,
                                        })
                                      }
                                      className="font-bold hover:underline cursor-pointer text-left"
                                    >
                                      {v.word}
                                    </button>{' '}
                                    <span className="font-mono text-[var(--text-muted)]">{v.ipa}</span>{' '}
                                    <span className="italic text-[var(--text-muted)]">({v.pos})</span>
                                    <span>: {v.vi}</span>
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => void handleSaveQuoteVocab(q, v)}
                                      aria-label={isVocabSaved ? `Đã lưu ${v.word}` : `Lưu ${v.word} vào Kho từ vựng`}
                                      title={isVocabSaved ? 'Đã lưu trong Kho từ vựng' : 'Lưu vào Kho từ vựng'}
                                      className={`p-1.5 rounded-full transition-colors ${
                                        isVocabSaved
                                          ? 'bg-[var(--matcha)] text-[var(--text)]'
                                          : 'hover:bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)]'
                                      }`}
                                    >
                                      {isVocabSaved ? (
                                        <Check className="w-3.5 h-3.5" strokeWidth={2} />
                                      ) : (
                                        <BookmarkPlus className="w-3.5 h-3.5" strokeWidth={1.75} />
                                      )}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => speakText(v.word, 'us')}
                                      aria-label={`Phát âm ${v.word}`}
                                      className="p-1.5 rounded-full hover:bg-[var(--surface)] shrink-0"
                                    >
                                      <Volume2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                                    </button>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>

                      {/* 4. Dịch toggle */}
                      {showVi && (
                        <p className="text-sm p-3 rounded-[16px] bg-[var(--mint)]/45 border border-[var(--border)]">
                          {q.vi}
                        </p>
                      )}
                    </div>

                    {/* 5. Action buttons */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border)]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleToggleVi(q.id)}
                          className="px-3.5 py-1.5 rounded-full app-surface-2 hover:bg-[var(--mint)]/50 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Languages className="w-3.5 h-3.5" strokeWidth={1.75} />
                          {showVi ? 'Ẩn dịch' : 'Dịch'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleLearned(q.id, q.en.slice(0, 60))}
                          aria-pressed={learnedQuoteIds.has(q.id)}
                          className={`px-3 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                            learnedQuoteIds.has(q.id)
                              ? 'bg-[var(--matcha)] text-[var(--text)]'
                              : 'app-surface-2 hover:bg-[var(--matcha)]/60 text-[var(--text)]'
                          }`}
                        >
                          <Check className="w-3.5 h-3.5" strokeWidth={2} />
                          {learnedQuoteIds.has(q.id) ? 'Đã học' : 'Đánh dấu học'}
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleCopyQuote(q)}
                          aria-label="Sao chép câu nói"
                          className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-full app-surface-2 hover:bg-[var(--border)]"
                        >
                          <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleFavorite(q)}
                          aria-label={isFav ? 'Bỏ yêu thích' : 'Yêu thích câu nói'}
                          className={`min-w-[36px] min-h-[36px] flex items-center justify-center rounded-full ${
                            isFav
                              ? 'bg-[var(--butter)] text-[var(--primary-text)]'
                              : 'app-surface-2 hover:bg-[var(--border)]'
                          }`}
                        >
                          <Star
                            className="w-3.5 h-3.5"
                            fill={isFav ? 'currentColor' : 'none'}
                            strokeWidth={1.75}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => speakText(q.en, 'us')}
                          aria-label="Đọc to câu nói"
                          className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-full app-surface-2 hover:bg-[var(--sky)]/50"
                        >
                          <Volume2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {/* Pagination */}
          <div className="app-card p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => {
                  const next = Math.max(1, safePage - 1);
                  setPage(next);
                  setJumpInput(String(next));
                  window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
                }}
                aria-label="Trang trước"
                className="px-3.5 py-2 rounded-full app-surface-2 text-xs font-bold inline-flex items-center gap-1 whitespace-nowrap"
              >
                <ChevronLeft className="w-4 h-4" strokeWidth={1.75} />
                Trước
              </button>
              <span className="text-sm font-bold tabular-nums px-2">
                Trang {safePage}/{totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => {
                  const next = Math.min(totalPages, safePage + 1);
                  setPage(next);
                  setJumpInput(String(next));
                  window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
                }}
                aria-label="Trang sau"
                className="px-3.5 py-2 rounded-full app-surface-2 text-xs font-bold inline-flex items-center gap-1 whitespace-nowrap"
              >
                Sau
                <ChevronRight className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                handleJumpPage(e);
                window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
              }}
              className="flex items-center gap-2"
            >
              <label htmlFor="quote-page-jump" className="text-xs text-[var(--text-muted)]">
                Tới trang:
              </label>
              <input
                id="quote-page-jump"
                type="number"
                min={1}
                max={totalPages}
                value={jumpInput}
                onChange={(e) => setJumpInput(e.target.value)}
                className="app-input w-16 px-2.5 py-1.5 text-xs text-center tabular-nums"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-full bg-[var(--primary)] text-[var(--primary-text)] text-xs font-bold"
              >
                Đi
              </button>
            </form>
          </div>
        </>
      ) : filteredProverbs.length === 0 ? (
        <div className="app-card p-8 text-center space-y-3">
          <p className="text-sm text-[var(--text-muted)]">
            Không tìm thấy châm ngôn phù hợp với bộ lọc hiện tại.
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="px-4 py-2 rounded-full bg-[var(--primary)] text-[var(--primary-text)] text-xs font-bold"
            >
              Xem toàn bộ châm ngôn
            </button>
          )}
        </div>
      ) : (
        /* Châm ngôn hay (30 items) */
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredProverbs.map((pv, idx) => {
            const categoryVi = pv.category ? QUOTE_CATEGORY_VI_MAP[pv.category] : undefined;
            const metaParts = [`#${idx + 1}`, categoryVi, pv.level].filter(Boolean);
            const isProverbSaved = savedVocabIds.has(buildVocabEntryId(pv.en));
            const proverbSourceRef: VocabSourceRefInput = {
              kind: 'proverb',
              sourceId: pv.id,
              label: `Châm ngôn: ${pv.en.slice(0, 40)}`,
              contextSnippet: pv.example.en.slice(0, 180),
              route: `/quotes?tab=proverbs&q=${encodeURIComponent(pv.en.slice(0, 60))}`,
            };
            return (
              <article key={pv.id} className="app-card p-5 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--text-muted)] tabular-nums">
                    {metaParts.join(' · ')}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleSaveProverb(pv)}
                      aria-label={isProverbSaved ? `Đã lưu ${pv.en}` : `Lưu ${pv.en} vào Kho từ vựng`}
                      title={isProverbSaved ? 'Đã lưu trong Kho từ vựng' : 'Lưu vào Kho từ vựng'}
                      className={`p-1.5 rounded-full transition-colors ${
                        isProverbSaved
                          ? 'bg-[var(--matcha)] text-[var(--text)]'
                          : 'app-surface-2 hover:bg-[var(--border)]'
                      }`}
                    >
                      {isProverbSaved ? (
                        <Check className="w-3.5 h-3.5" strokeWidth={2} />
                      ) : (
                        <BookmarkPlus className="w-3.5 h-3.5" strokeWidth={1.75} />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyProverb(pv.en, pv.vi)}
                      aria-label={`Sao chép ${pv.en}`}
                      className="p-1.5 rounded-full app-surface-2 hover:bg-[var(--border)]"
                    >
                      <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      onClick={() => speakText(pv.en, 'us')}
                      aria-label={`Đọc ${pv.en}`}
                      className="p-1.5 rounded-full app-surface-2 hover:bg-[var(--sky)]/50"
                    >
                      <Volume2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                </div>
                <p className="text-lg font-bold font-display">
                  <ClickableEnglishText
                    text={pv.en}
                    sourceLabel="Châm ngôn hay"
                    sourceRef={proverbSourceRef}
                  />
                </p>
                <p className="text-sm font-semibold">{pv.vi}</p>
                <p className="text-sm text-[var(--text-muted)]">{pv.meaning}</p>
                <div className="p-3 rounded-[16px] app-surface-2 text-xs space-y-1">
                  <p className="font-semibold italic">
                    <ClickableEnglishText
                      text={pv.example.en}
                      sourceLabel="Châm ngôn hay"
                      sourceRef={proverbSourceRef}
                    />
                  </p>
                  <p className="text-[var(--text-muted)]">{pv.example.vi}</p>
                </div>
                <div className="pt-1 flex justify-end">
                  <button
                    type="button"
                    onClick={() => void handleToggleLearned(pv.id, pv.en.slice(0, 60))}
                    aria-pressed={learnedQuoteIds.has(pv.id)}
                    className={`px-3 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                      learnedQuoteIds.has(pv.id)
                        ? 'bg-[var(--matcha)] text-[var(--text)]'
                        : 'app-surface-2 hover:bg-[var(--matcha)]/60 text-[var(--text)]'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5" strokeWidth={2} />
                    {learnedQuoteIds.has(pv.id) ? 'Đã học' : 'Đánh dấu học'}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
