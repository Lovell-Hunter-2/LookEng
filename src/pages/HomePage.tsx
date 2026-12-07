import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  Clock,
  Languages,
  Layers,
  Quote as QuoteIcon,
  Search,
  Star,
  X,
} from 'lucide-react';
import { ClickableEnglishText } from '../components/ClickableEnglishText';
import { DictionaryResult } from '../components/DictionaryResult';
import { LearningHeatmapCard } from '../components/LearningHeatmapCard';
import { OfflineDictionaryHomeHint } from '../components/OfflineDictionaryDiscoverability';
import { STATIC_QUOTES } from '../data/expressions';
import { useMobileSearchViewport } from '../hooks/useMobileSearchViewport';
import { db, markModuleItemLearned } from '../services/db';
import { recordLearningActivity } from '../services/learningActivity';
import {
  OFFLINE_PACKS_UPDATED_EVENT,
  buildHomeDiscoverabilityModel,
  getOfflineDiscoverabilityDismissed,
  offlineDictionaryEngine,
  readOfflineDiscoverabilitySnapshot,
  setOfflineDiscoverabilityDismissed,
  type OfflineDiscoverabilitySnapshot,
} from '../services/offlineDictionary';
import { QUOTE_CATEGORY_VI_MAP, getDailyQuote } from '../services/quotes';
import { detectInputType } from '../services/smartDictionary';
import { buildLocalTranslationMap } from '../services/storyPopoverUtils';
import { computeVocabDashboardStats, getAllVocabEntries } from '../services/vocabFlow';
import { getSuggestions, loadWordIndex } from '../services/wordIndex';
import { useApp } from '../store/useApp';

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Chào buổi sáng!';
  if (hour < 18) return 'Chào buổi chiều!';
  return 'Chào buổi tối!';
}

function getVietnameseDate(): string {
  return new Intl.DateTimeFormat('vi-VN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date());
}

export function HomePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const lastDictTab = useApp((s) => s.lastDictTab);
  const setLastDictTab = useApp((s) => s.setLastDictTab);
  const dictInputDraft = useApp((s) => s.dictInputDraft);
  const setDictInputDraft = useApp((s) => s.setDictInputDraft);
  const translateDirection = useApp((s) => s.translateDirection);
  const handoffToTranslate = useApp((s) => s.handoffToTranslate);

  const queryWord = searchParams.get('q') || '';
  const [inputValue, setInputValue] = useState(queryWord || dictInputDraft);
  const [activeWord, setActiveWord] = useState(queryWord);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(-1);

  const [recentWords, setRecentWords] = useState<string[]>([]);
  const [dueCount, setDueCount] = useState(0);
  const [favCount, setFavCount] = useState(0);
  const [dailyQuoteLearned, setDailyQuoteLearned] = useState(false);
  const isOnline = useApp((s) => s.isOnline);
  const pushToast = useApp((s) => s.pushToast);

  const [discoverabilitySnapshot, setDiscoverabilitySnapshot] =
    useState<OfflineDiscoverabilitySnapshot | null>(null);
  const [discoverabilityDismissed, setDiscoverabilityDismissed] = useState<boolean>(() =>
    getOfflineDiscoverabilityDismissed()
  );
  const [isSearchFocused, setIsSearchFocused] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const blurTimeoutRef = useRef<number | null>(null);

  const mobileViewport = useMobileSearchViewport({
    containerRef: dropdownRef,
    formRef,
    inputRef,
    isFocused: isSearchFocused,
    hasDropdown: showDropdown && suggestions.length > 0,
  });

  const dailyQuote = useMemo(() => getDailyQuote(STATIC_QUOTES), []);
  const dailyQuoteVocabMap = useMemo(() => {
    if (!dailyQuote?.vocab?.length) return undefined;
    return buildLocalTranslationMap(
      dailyQuote.vocab.map((v) => ({
        word: v.word,
        meaningVi: v.vi,
        ipa: v.ipa,
        pos: v.pos,
      }))
    );
  }, [dailyQuote]);

  useEffect(() => {
    void loadWordIndex();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const syncDiscoverability = async () => {
      try {
        const snap = await readOfflineDiscoverabilitySnapshot(offlineDictionaryEngine);
        if (!cancelled) {
          setDiscoverabilitySnapshot(snap);
        }
      } catch {
        // Ignore non-fatal local read errors
      }
      if (!cancelled) {
        setDiscoverabilityDismissed(getOfflineDiscoverabilityDismissed());
      }
    };

    void syncDiscoverability();

    const handleRefresh = () => {
      void syncDiscoverability();
    };
    window.addEventListener('focus', handleRefresh);
    window.addEventListener(OFFLINE_PACKS_UPDATED_EVENT, handleRefresh);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', handleRefresh);
      window.removeEventListener(OFFLINE_PACKS_UPDATED_EVENT, handleRefresh);
    };
  }, [isOnline, activeWord]);

  useEffect(() => {
    const q = searchParams.get('q') || '';
    if (q) {
      setActiveWord(q);
      setInputValue(q);
      setDictInputDraft(q);
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    } else {
      setActiveWord('');
    }
  }, [searchParams, setDictInputDraft]);

  const loadDashboardStats = async () => {
    const [hist, vocabEntries, statsRows, favs, quoteDone] = await Promise.all([
      db.history.orderBy('searchedAt').reverse().limit(30).toArray(),
      getAllVocabEntries(),
      db.stats.toArray(),
      db.favorites.where('type').equals('word').count(),
      dailyQuote ? db.moduleProgress.get(`quote:${dailyQuote.id}`) : Promise.resolve(undefined),
    ]);

    const seen = new Set<string>();
    const words: string[] = [];
    for (const h of hist) {
      if (h.type === 'translate' || h.lang === 'translate') continue;
      if (!seen.has(h.word)) {
        seen.add(h.word);
        words.push(h.word);
        if (words.length >= 10) break;
      }
    }
    setRecentWords(words);

    const activeDays = statsRows.filter((s) => s.reviewed > 0).map((s) => s.day);
    const vocabStats = computeVocabDashboardStats(vocabEntries, activeDays);
    setDueCount(vocabStats.dueCount);
    setFavCount(Math.max(vocabStats.favoriteCount, favs));
    setDailyQuoteLearned(Boolean(quoteDone?.completed));
  };

  useEffect(() => {
    void loadDashboardStats();
  }, [activeWord, dailyQuote?.id]);

  const handleToggleDailyQuoteLearned = async () => {
    if (!dailyQuote) return;
    const nextCompleted = !dailyQuoteLearned;
    await markModuleItemLearned('quote', dailyQuote.id, nextCompleted);
    if (nextCompleted) {
      await recordLearningActivity({
        activityType: 'quote_learn',
        dedupKey: dailyQuote.id,
        label: dailyQuote.en.slice(0, 60),
      });
    }
    setDailyQuoteLearned(nextCompleted);
    pushToast(
      nextCompleted ? 'Đã ghi nhận học Câu nói hôm nay' : 'Đã bỏ đánh dấu câu nói hôm nay',
      nextCompleted ? 'success' : 'info'
    );
  };

  // Global "/" shortcut focuses search on desktop, Esc clears
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

      if (e.key === '/' && !isTyping) {
        e.preventDefault();
        inputRef.current?.focus();
      } else if (e.key === 'Escape' && document.activeElement === inputRef.current) {
        setShowDropdown(false);
        setInputValue('');
        setSuggestions([]);
        setActiveWord('');
        setSearchParams({});
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setSearchParams]);

  // Dismiss suggestion dropdown on outside pointerdown & clean up blur timer on unmount
  useEffect(() => {
    const handleOutsidePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (dropdownRef.current?.contains(target)) return;
      setShowDropdown(false);
    };
    document.addEventListener('pointerdown', handleOutsidePointerDown);
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointerDown);
      if (blurTimeoutRef.current !== null) {
        window.clearTimeout(blurTimeoutRef.current);
      }
    };
  }, []);

  const handleInputChange = (val: string) => {
    setInputValue(val);
    setDictInputDraft(val);
    setSelectedIndex(-1);
    if (val.trim()) {
      const list = getSuggestions(val, 8);
      setSuggestions(list);
      setShowDropdown(list.length > 0);
    } else {
      setSuggestions([]);
      setShowDropdown(false);
    }
  };

  const executeSearch = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    if (blurTimeoutRef.current !== null) {
      window.clearTimeout(blurTimeoutRef.current);
      blurTimeoutRef.current = null;
    }
    setShowDropdown(false);
    setIsSearchFocused(false);
    if (typeof document !== 'undefined' && document.activeElement === inputRef.current) {
      inputRef.current?.blur();
    }

    const detection = detectInputType(trimmed);
    if (detection.inputType === 'sentence' || detection.inputType === 'paragraph') {
      // Preserve original casing/punctuation and redirect to Translation only on submit
      setInputValue(trimmed);
      setDictInputDraft(trimmed);
      handoffToTranslate(trimmed, translateDirection, true);
      navigate('/translate');
      return;
    }

    const clean = detection.normalizedTerm || trimmed.toLowerCase().replace(/\s+/g, ' ');
    setInputValue(clean);
    setDictInputDraft(clean);
    setActiveWord(clean);
    setSearchParams({ q: clean });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedIndex >= 0 && suggestions[selectedIndex]) {
      executeSearch(suggestions[selectedIndex]);
    } else {
      executeSearch(inputValue);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!showDropdown || suggestions.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setShowDropdown(false);
    }
  };

  const handleClear = () => {
    setInputValue('');
    setDictInputDraft('');
    setSuggestions([]);
    setShowDropdown(false);
    setActiveWord('');
    setSearchParams({});
    inputRef.current?.focus();
  };

  const handleSearchFocus = () => {
    if (blurTimeoutRef.current !== null) {
      window.clearTimeout(blurTimeoutRef.current);
      blurTimeoutRef.current = null;
    }
    setIsSearchFocused(true);
    if (suggestions.length > 0) {
      setShowDropdown(true);
    }
  };

  const handleSearchBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    const nextFocused = e.relatedTarget as Node | null;
    if (nextFocused && dropdownRef.current?.contains(nextFocused)) {
      return;
    }
    if (blurTimeoutRef.current !== null) {
      window.clearTimeout(blurTimeoutRef.current);
    }
    // Delay slightly so mobile tap on suggestion button executes before focus state clears
    blurTimeoutRef.current = window.setTimeout(() => {
      blurTimeoutRef.current = null;
      if (document.activeElement !== inputRef.current) {
        setIsSearchFocused(false);
        setShowDropdown(false);
      }
    }, 150);
  };

  return (
    <div
      className="mx-auto w-full max-w-[1100px] space-y-6"
      style={
        mobileViewport.bottomReservePx > 0
          ? { paddingBottom: `${mobileViewport.bottomReservePx}px` }
          : undefined
      }
    >
      {/* Hero / Search Column */}
      <section className="mx-auto w-full max-w-[720px] space-y-4">
        <div className="rounded-[16px] bg-[var(--peach)] border border-[var(--border)] shadow-[var(--shadow-card)] p-5 sm:p-6 home-pattern-card home-pattern-hero">
          <div className="relative z-10 space-y-1.5 text-[var(--text)]">
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold">{getGreeting()}</h1>
            <p className="text-sm font-medium capitalize">{getVietnameseDate()}</p>
            <div className="pt-1">
              <span className="inline-block px-3 py-1 rounded-full bg-[var(--peach-deep)] text-xs font-semibold text-[var(--text)]">
                Tra từ · Nghe phát âm · Học mỗi ngày
              </span>
            </div>
          </div>
        </div>

        {/* Learning Activity Heatmap directly below the greeting banner */}
        <LearningHeatmapCard />

        {/* Search Field + Autocomplete */}
        <div
          className="relative"
          ref={dropdownRef}
          data-testid="home-search-container"
          data-mobile-keyboard-open={mobileViewport.isKeyboardOpen ? 'true' : 'false'}
        >
          <form ref={formRef} onSubmit={handleSubmit} className="relative">
            <Search
              className="w-5 h-5 text-[var(--text-muted)] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={1.75}
            />
            <input
              ref={inputRef}
              type="text"
              value={inputValue}
              onChange={(e) => handleInputChange(e.target.value)}
              onFocus={handleSearchFocus}
              onBlur={handleSearchBlur}
              onKeyDown={handleKeyDown}
              placeholder="Nhập từ, cụm từ, thành ngữ hoặc câu..."
              aria-label="Nhập từ, cụm từ, thành ngữ hoặc câu cần tra"
              aria-autocomplete="list"
              aria-expanded={showDropdown}
              className="w-full h-[56px] rounded-[16px] bg-[var(--surface)] border border-[var(--border)] pl-12 pr-28 text-base shadow-[var(--shadow-card)] focus:outline-none focus:border-[var(--primary-hover)] focus:ring-3 focus:ring-[var(--matcha)]/40"
            />
            <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
              {inputValue && (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleClear}
                  aria-label="Xóa từ khóa"
                  className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-full hover:bg-[var(--surface-2)] text-[var(--text-muted)]"
                >
                  <X className="w-4 h-4" strokeWidth={1.75} />
                </button>
              )}
              <button
                type="submit"
                className="px-4 h-[40px] rounded-full bg-[var(--matcha)] hover:bg-[var(--matcha-hover)] text-[var(--text)] text-sm font-bold transition-colors"
              >
                Tra
              </button>
            </div>
          </form>

          {showDropdown && suggestions.length > 0 && (
            <ul
              role="listbox"
              aria-label="Gợi ý từ vựng"
              data-testid="search-suggestions-listbox"
              style={
                mobileViewport.isMobile && isSearchFocused
                  ? { maxHeight: `${mobileViewport.suggestionMaxHeight}px` }
                  : undefined
              }
              className="absolute left-0 right-0 mt-2 app-card p-1.5 z-40 max-h-72 overflow-y-auto overscroll-contain shadow-[0_12px_28px_rgba(59,50,41,0.14)]"
            >
              {suggestions.map((item, idx) => (
                <li key={item} role="option" aria-selected={idx === selectedIndex}>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => executeSearch(item)}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-[12px] text-left text-sm font-medium transition-colors ${
                      idx === selectedIndex
                        ? 'bg-[var(--matcha)] text-[var(--text)]'
                        : 'hover:bg-[var(--surface-2)]'
                    }`}
                  >
                    <Search
                      className={`w-3.5 h-3.5 shrink-0 ${
                        idx === selectedIndex ? 'text-[var(--text)]' : 'text-[var(--text-muted)]'
                      }`}
                      strokeWidth={1.75}
                    />
                    <span>{item}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Mode Switcher + Dịch đoạn văn button */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Chế độ từ điển"
            className="inline-flex items-center p-1 rounded-full app-surface-2"
          >
            <button
              type="button"
              role="tab"
              aria-selected={lastDictTab === 'en'}
              onClick={() => void setLastDictTab('en')}
              className={`px-4 py-2 rounded-full text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                lastDictTab === 'en'
                  ? 'bg-[var(--matcha)] text-[var(--text)] shadow-[0_1px_2px_rgba(59,50,41,0.08)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              Anh – Anh
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={lastDictTab === 'vi'}
              onClick={() => void setLastDictTab('vi')}
              className={`px-4 py-2 rounded-full text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                lastDictTab === 'vi'
                  ? 'bg-[var(--matcha)] text-[var(--text)] shadow-[0_1px_2px_rgba(59,50,41,0.08)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              Anh – Việt
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              const trimmed = inputValue.trim();
              if (trimmed) {
                handoffToTranslate(trimmed, translateDirection, false);
              }
              navigate('/translate');
            }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full app-surface-2 hover:bg-[var(--peach)] text-[var(--text)] text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
          >
            <Languages className="w-4 h-4" strokeWidth={1.75} />
            Dịch đoạn văn
          </button>
        </div>

        {!activeWord && (
          <OfflineDictionaryHomeHint
            model={buildHomeDiscoverabilityModel({
              snapshot: discoverabilitySnapshot,
              isOnline,
              dismissed: discoverabilityDismissed,
            })}
            isOnline={isOnline}
            onDismiss={() => {
              const next = setOfflineDiscoverabilityDismissed(true);
              setDiscoverabilityDismissed(next);
            }}
          />
        )}
      </section>

      {/* Results or Empty State */}
      {activeWord ? (
        <section className="mx-auto w-full max-w-[720px]">
          <DictionaryResult
            word={activeWord}
            mode={lastDictTab}
            onSearchWord={(w) => executeSearch(w)}
            showOfflineDiscoverability
            onDiscoverabilityDismissChange={setDiscoverabilityDismissed}
          />
        </section>
      ) : (
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2">
          {/* 1. Tra gần đây (--matcha) */}
          <div className="rounded-[16px] bg-[var(--matcha)] border border-[var(--border)] shadow-[var(--shadow-card)] p-5 flex flex-col justify-between gap-3 text-[var(--text)] home-pattern-card home-pattern-recent">
            <div className="relative z-10">
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="text-base font-bold font-display">Tra gần đây</h2>
                <span className="w-8 h-8 rounded-full bg-[var(--matcha-deep)] text-[var(--text)] flex items-center justify-center shrink-0">
                  <Clock className="w-4 h-4" strokeWidth={1.75} />
                </span>
              </div>
              {recentWords.length === 0 ? (
                <p className="text-sm font-medium">
                  Chưa có từ nào. Thử nhập &ldquo;hello&rdquo; hoặc &ldquo;learn&rdquo; phía trên nhé.
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {recentWords.map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => executeSearch(w)}
                      className="px-2.5 py-1 rounded-full bg-[var(--surface)]/90 hover:bg-[var(--lavender)] border border-[var(--border)] text-[var(--text)] text-xs font-semibold transition-colors"
                    >
                      {w}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <Link
              to="/history"
              className="relative z-10 self-start text-xs font-bold text-[var(--text)] hover:underline inline-flex items-center gap-1"
            >
              Xem lịch sử <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
            </Link>
          </div>

          {/* 2. Câu nói hôm nay (--sky) */}
          <div className="rounded-[16px] bg-[var(--sky)] border border-[var(--border)] shadow-[var(--shadow-card)] p-5 flex flex-col justify-between gap-3 text-[var(--text)] home-pattern-card home-pattern-quote">
            <div className="relative z-10">
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="text-base font-bold font-display">Câu nói hôm nay</h2>
                <span className="w-8 h-8 rounded-full bg-[var(--sky-deep)] text-[var(--text)] flex items-center justify-center shrink-0">
                  <QuoteIcon className="w-4 h-4" strokeWidth={1.75} />
                </span>
              </div>
              {dailyQuote ? (
                <div className="space-y-2">
                  <p className="text-sm font-semibold leading-relaxed line-clamp-3">
                    &ldquo;
                    <ClickableEnglishText
                      text={dailyQuote.en}
                      localTranslations={dailyQuoteVocabMap}
                      sourceLabel="Câu nói hôm nay"
                      sourceRef={{
                        kind: 'quote',
                        sourceId: dailyQuote.id,
                        label: `Danh ngôn: ${dailyQuote.author}`,
                        contextSnippet: dailyQuote.en.slice(0, 180),
                        route: `/quotes?tab=quotes&q=${encodeURIComponent(dailyQuote.en.slice(0, 60))}`,
                      }}
                    />
                    &rdquo;
                  </p>
                  <p className="text-xs font-medium">
                    — {dailyQuote.author}
                    {dailyQuote.category ? ` · ${QUOTE_CATEGORY_VI_MAP[dailyQuote.category]}` : ''}
                  </p>
                </div>
              ) : null}
            </div>
            <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
              {dailyQuote && (
                <button
                  type="button"
                  onClick={() => void handleToggleDailyQuoteLearned()}
                  aria-pressed={dailyQuoteLearned}
                  className={`px-3 py-1.5 rounded-full border border-[var(--border)] text-xs font-bold inline-flex items-center gap-1 transition-colors ${
                    dailyQuoteLearned
                      ? 'bg-[var(--matcha)] text-[var(--text)]'
                      : 'bg-[var(--surface)]/90 hover:bg-[var(--matcha)] text-[var(--text)]'
                  }`}
                >
                  <Check className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>{dailyQuoteLearned ? 'Đã học câu này' : 'Đã học'}</span>
                </button>
              )}
              <Link
                to="/quotes"
                className="text-xs font-bold text-[var(--text)] hover:underline inline-flex items-center gap-1"
              >
                Mở Danh ngôn <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
              </Link>
            </div>
          </div>

          {/* 3. Ôn tập hôm nay (--lavender) */}
          <div className="rounded-[16px] bg-[var(--lavender)] border border-[var(--border)] shadow-[var(--shadow-card)] p-5 flex flex-col justify-between gap-3 text-[var(--text)] home-pattern-card home-pattern-review">
            <div className="relative z-10">
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="text-base font-bold font-display">Ôn tập hôm nay</h2>
                <span className="w-8 h-8 rounded-full bg-[var(--lavender-deep)] text-[var(--text)] flex items-center justify-center shrink-0">
                  <Layers className="w-4 h-4" strokeWidth={1.75} />
                </span>
              </div>
              <p className="text-3xl font-extrabold font-display tabular-nums">{dueCount}</p>
              <p className="text-xs font-medium mt-1">Thẻ cần ôn ngay</p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/review')}
              className="relative z-10 w-full py-2 px-4 rounded-full bg-[var(--surface)] hover:bg-[var(--matcha)] border border-[var(--border)] text-[var(--text)] text-xs font-bold transition-colors"
            >
              Bắt đầu
            </button>
          </div>

          {/* 4. Từ yêu thích (--butter) */}
          <div className="rounded-[16px] bg-[var(--butter)] border border-[var(--border)] shadow-[var(--shadow-card)] p-5 flex flex-col justify-between gap-3 text-[var(--text)] home-pattern-card home-pattern-fav">
            <div className="relative z-10">
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="text-base font-bold font-display">Từ yêu thích</h2>
                <span className="w-8 h-8 rounded-full bg-[var(--butter-deep)] text-[var(--text)] flex items-center justify-center shrink-0">
                  <Star className="w-4 h-4" strokeWidth={1.75} />
                </span>
              </div>
              <p className="text-3xl font-extrabold font-display tabular-nums">{favCount}</p>
              <p className="text-xs font-medium mt-1">Từ đã đánh dấu sao</p>
            </div>
            <Link
              to="/favorites"
              className="relative z-10 self-start text-xs font-bold text-[var(--text)] hover:underline inline-flex items-center gap-1"
            >
              Xem tất cả <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
            </Link>
          </div>
        </section>
      )}
    </div>
  );
}
