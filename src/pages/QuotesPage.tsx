import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Languages,
  Search,
  Sparkles,
  Star,
  Volume2,
} from 'lucide-react';
import { ClickableEnglishText } from '../components/ClickableEnglishText';
import { STATIC_PROVERBS, STATIC_QUOTES } from '../data/expressions';
import { aiGenerateQuote, aiQuoteVocab } from '../services/api';
import { speakText } from '../services/audio';
import { db } from '../services/db';
import { buildLocalTranslationMap } from '../services/storyPopoverUtils';
import { useApp } from '../store/useApp';
import type { QuoteItem, QuoteVocabEntry } from '../types';

const PAGE_SIZE = 6;

export function QuotesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const isOnline = useApp((s) => s.isOnline);
  const aiOrder = useApp((s) => s.aiOrder);
  const pushToast = useApp((s) => s.pushToast);
  const openLookupModal = useApp((s) => s.openLookupModal);

  const initialTab = searchParams.get('tab') === 'proverbs' ? 'proverbs' : 'quotes';
  const [tab, setTab] = useState<'quotes' | 'proverbs'>(initialTab);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [jumpInput, setJumpInput] = useState('1');

  const [aiQuotes, setAiQuotes] = useState<QuoteItem[]>([]);
  const [vocabCache, setVocabCache] = useState<Record<string, QuoteVocabEntry[]>>({});
  const [vocabLoading, setVocabLoading] = useState<Record<string, boolean>>({});
  const [favQuoteIds, setFavQuoteIds] = useState<Set<string>>(new Set());
  const [openViIds, setOpenViIds] = useState<Set<string>>(new Set());
  const [generatingQuote, setGeneratingQuote] = useState(false);

  useEffect(() => {
    const t = searchParams.get('tab');
    if (t === 'proverbs') setTab('proverbs');
  }, [searchParams]);

  const loadLocalState = useCallback(async () => {
    const savedAi = await db.aiQuotes.orderBy('createdAt').reverse().toArray();
    setAiQuotes(savedAi.map((r) => r.quote));

    const vCache = await db.quoteVocabCache.toArray();
    const map: Record<string, QuoteVocabEntry[]> = {};
    for (const v of vCache) {
      map[v.quoteId] = v.vocab;
    }
    setVocabCache(map);

    const favs = await db.favorites.where('type').equals('quote').toArray();
    setFavQuoteIds(new Set(favs.map((f) => f.id.replace(/^quote:/, ''))));
  }, []);

  useEffect(() => {
    void loadLocalState();
  }, [loadLocalState]);

  const combinedQuotes = useMemo(() => [...aiQuotes, ...STATIC_QUOTES], [aiQuotes]);

  const filteredQuotes = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return combinedQuotes;
    return combinedQuotes.filter(
      (item) =>
        item.en.toLowerCase().includes(q) ||
        item.vi.toLowerCase().includes(q) ||
        item.author.toLowerCase().includes(q)
    );
  }, [combinedQuotes, query]);

  const totalPages = Math.max(1, Math.ceil(filteredQuotes.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedQuotes = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredQuotes.slice(start, start + PAGE_SIZE);
  }, [filteredQuotes, safePage]);

  useEffect(() => {
    setPage(1);
    setJumpInput('1');
  }, [query]);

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

  const filteredProverbs = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return STATIC_PROVERBS;
    return STATIC_PROVERBS.filter(
      (p) =>
        p.en.toLowerCase().includes(q) ||
        p.vi.toLowerCase().includes(q) ||
        p.meaning.toLowerCase().includes(q)
    );
  }, [query]);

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

  const handleToggleVi = (id: string) => {
    setOpenViIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleGenerateQuote = async () => {
    if (!isOnline) {
      pushToast('Cần kết nối mạng để tạo câu nói bằng AI', 'danger');
      return;
    }
    setGeneratingQuote(true);
    const res = await aiGenerateQuote('learning, patience, and daily growth', aiOrder);
    setGeneratingQuote(false);

    if (res.ok && res.data.en) {
      const id = `ai-q-${Date.now()}`;
      const newQuote: QuoteItem = {
        id,
        en: res.data.en,
        author: 'Câu do AI tạo, không phải câu nói gốc',
        vi: res.data.vi || '',
        vocab: Array.isArray(res.data.vocab) ? res.data.vocab : [],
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

  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display text-2xl sm:text-3xl font-extrabold">Danh ngôn &amp; Châm ngôn</h1>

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

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search
            className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2"
            strokeWidth={1.75}
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tab === 'quotes' ? 'Tìm danh ngôn hoặc tác giả...' : 'Tìm châm ngôn...'}
            aria-label="Tìm kiếm câu nói"
            className="app-input w-full pl-10 pr-4 py-2.5 text-sm"
          />
        </div>

        {tab === 'quotes' && (
          <button
            type="button"
            onClick={() => void handleGenerateQuote()}
            disabled={generatingQuote || !isOnline}
            data-loading={generatingQuote ? 'true' : undefined}
            className={`px-4 py-2.5 rounded-full text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 transition-colors ${
              generatingQuote
                ? 'bg-[var(--accent)] text-[var(--accent-text)]'
                : 'bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)]'
            }`}
          >
            <Sparkles className="w-4 h-4" strokeWidth={1.75} />
            {generatingQuote ? 'Đang tạo...' : 'Tạo thêm câu nói'}
          </button>
        )}
      </div>

      {tab === 'quotes' ? (
        <>
          {pagedQuotes.length === 0 ? (
            <div className="app-card p-8 text-center text-sm text-[var(--text-muted)]">
              Không tìm thấy câu nói phù hợp.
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

                return (
                  <article key={q.id} className="app-card p-5 flex flex-col justify-between gap-4">
                    <div className="space-y-3">
                      {/* 1. English quote with bolded vocab words */}
                      <p className="text-lg font-medium leading-relaxed font-display">
                        &ldquo;
                        <ClickableEnglishText
                          text={q.en}
                          boldWords={vocab.map((v) => v.word)}
                          localTranslations={localTranslations}
                          sourceLabel="Danh ngôn"
                        />
                        &rdquo;
                      </p>

                      {/* 2. Author name (or AI label) */}
                      <p className="text-xs font-semibold text-[var(--text-muted)]">
                        {q.isAi ? 'Câu do AI tạo, không phải câu nói gốc' : `— ${q.author}`}
                      </p>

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
                            {vocab.slice(0, 8).map((v, i) => (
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
                                <button
                                  type="button"
                                  onClick={() => speakText(v.word, 'us')}
                                  aria-label={`Phát âm ${v.word}`}
                                  className="p-1.5 rounded-full hover:bg-[var(--surface)] shrink-0"
                                >
                                  <Volume2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                                </button>
                              </li>
                            ))}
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
                      <button
                        type="button"
                        onClick={() => handleToggleVi(q.id)}
                        className="px-3.5 py-1.5 rounded-full app-surface-2 hover:bg-[var(--mint)]/50 text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        <Languages className="w-3.5 h-3.5" strokeWidth={1.75} />
                        {showVi ? 'Ẩn dịch' : 'Dịch'}
                      </button>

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
                className="px-3.5 py-2 rounded-full app-surface-2 text-xs font-bold inline-flex items-center gap-1"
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
                className="px-3.5 py-2 rounded-full app-surface-2 text-xs font-bold inline-flex items-center gap-1"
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
      ) : (
        /* Châm ngôn hay (30 items) */
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredProverbs.map((pv, idx) => (
            <article key={pv.id} className="app-card p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-bold text-[var(--text-muted)] tabular-nums">
                  #{idx + 1}
                </span>
                <button
                  type="button"
                  onClick={() => speakText(pv.en, 'us')}
                  aria-label={`Đọc ${pv.en}`}
                  className="p-1.5 rounded-full app-surface-2 hover:bg-[var(--sky)]/50"
                >
                  <Volume2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
              </div>
              <p className="text-lg font-bold font-display">
                <ClickableEnglishText text={pv.en} sourceLabel="Châm ngôn hay" />
              </p>
              <p className="text-sm font-semibold">{pv.vi}</p>
              <p className="text-sm text-[var(--text-muted)]">{pv.meaning}</p>
              <div className="p-3 rounded-[16px] app-surface-2 text-xs space-y-1">
                <p className="font-semibold italic">
                  <ClickableEnglishText text={pv.example.en} sourceLabel="Châm ngôn hay" />
                </p>
                <p className="text-[var(--text-muted)]">{pv.example.vi}</p>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
