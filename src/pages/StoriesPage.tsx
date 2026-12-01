import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Search,
  Sparkles,
  Square,
  Star,
  Volume2,
  X,
} from 'lucide-react';
import { StoryBookFlip, type StoryBookFlipHandle } from '../components/StoryBookFlip';
import { StoryWordPopover } from '../components/StoryWordPopover';
import { STATIC_PROVERBS } from '../data/expressions';
import { STATIC_STORIES, STORY_CATEGORIES } from '../data/stories';
import { aiGenerateStory } from '../services/api';
import { db, type ProgressRecord } from '../services/db';
import {
  estimateReadingMinutes,
  filterStories,
  findPageForParagraph,
  getPageEnglishSpeechText,
  getStoryLevel,
  paginateStoryParagraphs,
  type StoryDisplayMode,
  type StoryFontSize,
} from '../services/storyUtils';
import {
  buildLocalTranslationMap,
  lookupLocalWordTranslation,
} from '../services/storyPopoverUtils';
import { useApp } from '../store/useApp';
import type { LocalWordTranslation, StoryCategory, StoryItem, StoryLevel } from '../types';

const DISPLAY_MODES: Array<{ id: StoryDisplayMode; label: string }> = [
  { id: 'both', label: 'Song ngữ' },
  { id: 'en', label: 'English' },
  { id: 'vi', label: 'Tiếng Việt' },
];

const LEVEL_FILTERS: Array<{ id: 'all' | StoryLevel; label: string }> = [
  { id: 'all', label: 'Tất cả' },
  { id: 'A2', label: 'A2' },
  { id: 'A2+', label: 'A2+' },
  { id: 'B1', label: 'B1' },
  { id: 'B2', label: 'B2' },
  { id: 'C1', label: 'C1' },
];

const FONT_ORDER: StoryFontSize[] = ['sm', 'md', 'lg'];
const FONT_LABELS: Record<StoryFontSize, string> = { sm: 'Nhỏ', md: 'Vừa', lg: 'Lớn' };

export function StoriesPage() {
  const navigate = useNavigate();
  const isOnline = useApp((s) => s.isOnline);
  const aiOrder = useApp((s) => s.aiOrder);
  const reduceMotion = useApp((s) => s.reduceMotion);
  const lookupModalWord = useApp((s) => s.lookupModalWord);
  const pushToast = useApp((s) => s.pushToast);

  const [selectedCategory, setSelectedCategory] = useState<StoryCategory>('Truyện ngắn');
  const [levelFilter, setLevelFilter] = useState<'all' | StoryLevel>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyFavorites, setOnlyFavorites] = useState(false);

  const [aiStories, setAiStories] = useState<StoryItem[]>([]);
  const [progressRecords, setProgressRecords] = useState<ProgressRecord[]>([]);
  const [favoriteStoryIds, setFavoriteStoryIds] = useState<Set<string>>(() => new Set());

  const [activeStory, setActiveStory] = useState<StoryItem | null>(null);
  const [displayLang, setDisplayLang] = useState<StoryDisplayMode>('both');
  const [readerScale, setReaderScale] = useState<StoryFontSize>('md');
  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [isSpreadMode, setIsSpreadMode] = useState(false);

  const [voiceAccent, setVoiceAccent] = useState<'us' | 'uk'>('us');
  const [isSpeaking, setIsSpeaking] = useState(false);

  const [generating, setGenerating] = useState(false);
  const [themeInput, setThemeInput] = useState('');

  const [activeWordLookup, setActiveWordLookup] = useState<{
    word: string;
    anchorEl: HTMLButtonElement;
    detectedLocal?: LocalWordTranslation | null;
  } | null>(null);

  const bookRef = useRef<StoryBookFlipHandle | null>(null);

  const loadCached = useCallback(async () => {
    const [cached, prog, favs] = await Promise.all([
      db.storyCache.toArray(),
      db.progress.orderBy('updatedAt').reverse().toArray(),
      db.favorites.where('type').equals('story').toArray(),
    ]);
    setAiStories(cached.map((c) => c.story));
    setProgressRecords(prog);
    setFavoriteStoryIds(
      new Set(favs.map((f) => f.payload.storyId || f.id.replace(/^story:/, '')))
    );
  }, []);

  useEffect(() => {
    void loadCached();
  }, [loadCached]);

  const allStories = useMemo(() => [...STATIC_STORIES, ...aiStories], [aiStories]);

  const progressMap = useMemo(() => {
    const map: Record<string, ProgressRecord> = {};
    for (const p of progressRecords) {
      map[p.storyId] = p;
    }
    return map;
  }, [progressRecords]);

  const continueReadingItems = useMemo(() => {
    const byId = new Map(allStories.map((s) => [s.id, s]));
    const items: Array<{ story: StoryItem; record: ProgressRecord }> = [];
    for (const rec of progressRecords) {
      const story = byId.get(rec.storyId);
      if (story && rec.paragraphIndex > 0) {
        items.push({ story, record: rec });
      }
      if (items.length >= 3) break;
    }
    return items;
  }, [allStories, progressRecords]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const cat of STORY_CATEGORIES) {
      counts[cat] = allStories.filter((s) => s.category === cat).length;
    }
    return counts;
  }, [allStories]);

  const storiesInSelected = useMemo(
    () =>
      filterStories(allStories, {
        category: selectedCategory,
        level: levelFilter,
        query: searchQuery,
        onlyFavorites,
        favoriteIds: favoriteStoryIds,
      }),
    [allStories, selectedCategory, levelFilter, searchQuery, onlyFavorites, favoriteStoryIds]
  );

  const pages = useMemo(() => {
    if (!activeStory) return [];
    return paginateStoryParagraphs(activeStory.paragraphs, displayLang, readerScale);
  }, [activeStory, displayLang, readerScale]);

  const activeStoryVocabMap = useMemo(() => {
    if (!activeStory?.keyVocab?.length) return null;
    return buildLocalTranslationMap(
      activeStory.keyVocab.map((kv) => ({ word: kv.word, meaningVi: kv.vi }))
    );
  }, [activeStory]);

  const stopSpeech = useCallback(() => {
    setIsSpeaking(false);
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore restricted browser errors
      }
    }
  }, []);

  useEffect(() => {
    return () => {
      stopSpeech();
    };
  }, [stopSpeech]);

  const persistProgress = useCallback(
    async (storyId: string, paragraphIdx: number, showToastMsg = false) => {
      const updatedAt = Date.now();
      await db.progress.put({
        storyId,
        paragraphIndex: paragraphIdx,
        updatedAt,
      });
      setProgressRecords((prev) => {
        const filtered = prev.filter((r) => r.storyId !== storyId);
        return [{ storyId, paragraphIndex: paragraphIdx, updatedAt }, ...filtered];
      });
      if (showToastMsg) {
        pushToast(`Đã lưu tiến độ ở đoạn ${paragraphIdx + 1}`, 'success');
      }
    },
    [pushToast]
  );

  const handleOpenStory = async (story: StoryItem) => {
    stopSpeech();
    setActiveWordLookup(null);
    const initialPages = paginateStoryParagraphs(story.paragraphs, displayLang, readerScale);
    const saved = await db.progress.get(story.id);
    const startIdx = saved ? findPageForParagraph(initialPages, saved.paragraphIndex) : 0;
    setCurrentPageIndex(startIdx);
    setActiveStory(story);
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  };

  const handleCloseStory = () => {
    stopSpeech();
    setActiveWordLookup(null);
    setActiveStory(null);
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  };

  const handleToggleFavorite = async (story: StoryItem) => {
    const favId = `story:${story.id}`;
    const alreadyFav = favoriteStoryIds.has(story.id);
    if (alreadyFav) {
      await db.favorites.delete(favId);
      setFavoriteStoryIds((prev) => {
        const next = new Set(prev);
        next.delete(story.id);
        return next;
      });
      pushToast('Đã bỏ khỏi truyện yêu thích', 'info');
    } else {
      await db.favorites.put({
        id: favId,
        type: 'story',
        payload: {
          storyId: story.id,
          title: story.title,
          titleVi: story.titleVi,
          category: story.category,
        },
        addedAt: Date.now(),
      });
      setFavoriteStoryIds((prev) => {
        const next = new Set(prev);
        next.add(story.id);
        return next;
      });
      pushToast('Đã lưu vào truyện yêu thích', 'success');
    }
  };

  const handleChangeDisplayLang = (nextMode: StoryDisplayMode) => {
    if (!activeStory || nextMode === displayLang) return;
    stopSpeech();
    setActiveWordLookup(null);
    const currentAnchorPara = pages[currentPageIndex]?.startParagraphIndex ?? 0;
    const nextPages = paginateStoryParagraphs(activeStory.paragraphs, nextMode, readerScale);
    const nextIdx = findPageForParagraph(nextPages, currentAnchorPara);
    setDisplayLang(nextMode);
    setCurrentPageIndex(nextIdx);
  };

  const handleChangeFontSize = (nextSize: StoryFontSize) => {
    if (!activeStory || nextSize === readerScale) return;
    setActiveWordLookup(null);
    const currentAnchorPara = pages[currentPageIndex]?.startParagraphIndex ?? 0;
    const nextPages = paginateStoryParagraphs(activeStory.paragraphs, displayLang, nextSize);
    const nextIdx = findPageForParagraph(nextPages, currentAnchorPara);
    setReaderScale(nextSize);
    setCurrentPageIndex(nextIdx);
  };

  const stepFontSize = (delta: -1 | 1) => {
    const idx = FONT_ORDER.indexOf(readerScale);
    const nextIdx = Math.max(0, Math.min(FONT_ORDER.length - 1, idx + delta));
    handleChangeFontSize(FONT_ORDER[nextIdx]);
  };

  const speakTextValue = useCallback(
    (text: string) => {
      if (!text.trim()) return;
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        pushToast('Trình duyệt này không hỗ trợ phát giọng nói', 'info');
        return;
      }
      try {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = voiceAccent === 'uk' ? 'en-GB' : 'en-US';
        utterance.rate = 0.92;
        utterance.onstart = () => setIsSpeaking(true);
        utterance.onend = () => setIsSpeaking(false);
        utterance.onerror = () => setIsSpeaking(false);
        setIsSpeaking(true);
        window.speechSynthesis.speak(utterance);
      } catch {
        setIsSpeaking(false);
        pushToast('Không thể phát âm thanh lúc này', 'danger');
      }
    },
    [pushToast, voiceAccent]
  );

  const handleToggleSpeakPage = () => {
    if (isSpeaking) {
      stopSpeech();
      return;
    }
    const leftPage = pages[currentPageIndex];
    const rightPage = isSpreadMode ? pages[currentPageIndex + 1] : undefined;
    const combined = [getPageEnglishSpeechText(leftPage), getPageEnglishSpeechText(rightPage)]
      .filter(Boolean)
      .join(' ');
    if (!combined) {
      pushToast('Trang hiện tại không có nội dung tiếng Anh để đọc', 'info');
      return;
    }
    speakTextValue(combined);
  };

  const handleBookPageChange = useCallback(
    (nextPageIdx: number, spreadActive: boolean) => {
      stopSpeech();
      setActiveWordLookup(null);
      setCurrentPageIndex(nextPageIdx);
      setIsSpreadMode(spreadActive);
      if (activeStory && pages[nextPageIdx]) {
        void persistProgress(activeStory.id, pages[nextPageIdx].startParagraphIndex, false);
      }
    },
    [activeStory, pages, persistProgress, stopSpeech]
  );

  // Desktop keyboard navigation (ArrowLeft / ArrowRight)
  useEffect(() => {
    if (!activeStory) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (lookupModalWord) return;
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (isTyping) return;

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        bookRef.current?.flipNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        bookRef.current?.flipPrev();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeStory, lookupModalWord]);

  const handleSelectCategory = (cat: StoryCategory) => {
    if (cat === 'Châm ngôn hay') {
      navigate('/quotes?tab=proverbs');
      return;
    }
    setSelectedCategory(cat);
  };

  const handleGenerateAiStory = async () => {
    if (!isOnline) {
      pushToast('Cần kết nối mạng để tạo nội dung bằng AI', 'danger');
      return;
    }
    setGenerating(true);
    const res = await aiGenerateStory(selectedCategory, themeInput.trim() || undefined, aiOrder);
    setGenerating(false);

    if (res.ok && res.data.title && Array.isArray(res.data.paragraphs)) {
      const id = `ai-story-${Date.now()}`;
      const newStory: StoryItem = {
        id,
        category: selectedCategory,
        title: res.data.title,
        author: `AI (${res.data.provider || 'AI'})`,
        paragraphs: res.data.paragraphs,
        isAi: true,
        createdAt: Date.now(),
      };
      await db.storyCache.put({
        id,
        category: selectedCategory,
        story: newStory,
        cachedAt: Date.now(),
      });
      setThemeInput('');
      await loadCached();
      await handleOpenStory(newStory);
      pushToast('Đã tạo và lưu nội dung song ngữ mới', 'success');
    } else {
      pushToast('Không thể tạo nội dung lúc này, vui lòng thử lại', 'danger');
    }
  };

  if (activeStory) {
    const totalContentPages = Math.max(1, pages.length);
    const hasEndingSlot = isSpreadMode && pages.length > 0 && pages.length % 2 === 1;
    const totalBookSlots = hasEndingSlot ? pages.length + 1 : pages.length;

    const currentProgressIdx = progressMap[activeStory.id]?.paragraphIndex ?? -1;
    const isFav = favoriteStoryIds.has(activeStory.id);

    const visibleEndPage = isSpreadMode
      ? Math.min(totalContentPages, currentPageIndex + 2)
      : Math.min(totalContentPages, currentPageIndex + 1);
    const visibleStartPage = Math.min(totalContentPages, currentPageIndex + 1);
    const pageLabel =
      isSpreadMode && visibleEndPage > visibleStartPage
        ? `Trang ${visibleStartPage}–${visibleEndPage} / ${totalContentPages}`
        : `Trang ${visibleStartPage} / ${totalContentPages}`;

    const readingPercent = Math.min(
      100,
      Math.round((visibleEndPage / totalContentPages) * 100)
    );

    const canFlipPrev = currentPageIndex > 0;
    const canFlipNext = isSpreadMode
      ? currentPageIndex + 2 < totalBookSlots
      : currentPageIndex < totalBookSlots - 1;

    return (
      <div className="mx-auto w-full max-w-[980px] space-y-2.5 sm:space-y-4">
        {/* Compact Reader Toolbar (2 compact rows on mobile, 1 row on desktop) */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--surface)] border border-[var(--border)] rounded-[16px] shadow-[var(--shadow-card)] p-2 sm:px-4 sm:py-2.5">
          <button
            type="button"
            onClick={handleCloseStory}
            className="order-1 min-h-[36px] sm:min-h-[40px] inline-flex items-center gap-1 px-2.5 sm:px-3.5 py-1 rounded-full app-surface-2 hover:bg-[var(--border)]/60 text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
            <span>Danh sách</span>
          </button>

          {/* Reading Mode Switcher */}
          <div
            role="tablist"
            aria-label="Chế độ đọc"
            className="order-3 md:order-2 w-full md:w-auto grid grid-cols-3 md:inline-flex items-center p-0.5 sm:p-1 rounded-full app-surface-2"
          >
            {DISPLAY_MODES.map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={displayLang === opt.id}
                onClick={() => handleChangeDisplayLang(opt.id)}
                className={`min-h-[32px] sm:min-h-[34px] px-2.5 sm:px-3 py-1 rounded-full text-xs font-bold whitespace-nowrap transition-colors ${
                  displayLang === opt.id
                    ? 'bg-[var(--matcha)] text-[var(--text)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Font Size, Voice & Favorite */}
          <div className="order-2 md:order-3 flex items-center gap-1 sm:gap-1.5">
            <div
              className="inline-flex items-center rounded-full app-surface-2 p-0.5"
              role="group"
              aria-label="Cỡ chữ đọc"
            >
              <button
                type="button"
                onClick={() => stepFontSize(-1)}
                disabled={readerScale === 'sm'}
                aria-label="Giảm cỡ chữ"
                className="min-w-[30px] sm:min-w-[34px] min-h-[32px] sm:min-h-[34px] px-1.5 sm:px-2 rounded-full text-xs font-bold hover:bg-[var(--surface)] transition-colors"
              >
                A-
              </button>
              <span className="hidden sm:inline px-1.5 text-[11px] font-bold text-[var(--text-muted)] whitespace-nowrap">
                {FONT_LABELS[readerScale]}
              </span>
              <button
                type="button"
                onClick={() => stepFontSize(1)}
                disabled={readerScale === 'lg'}
                aria-label="Tăng cỡ chữ"
                className="min-w-[30px] sm:min-w-[34px] min-h-[32px] sm:min-h-[34px] px-1.5 sm:px-2 rounded-full text-xs font-bold hover:bg-[var(--surface)] transition-colors"
              >
                A+
              </button>
            </div>

            {displayLang !== 'vi' && (
              <div className="inline-flex items-center rounded-full app-surface-2 p-0.5">
                <button
                  type="button"
                  onClick={() => setVoiceAccent((v) => (v === 'us' ? 'uk' : 'us'))}
                  aria-label={`Đổi giọng đọc (hiện tại ${voiceAccent.toUpperCase()})`}
                  title="Đổi giọng đọc US / UK"
                  className="min-h-[32px] sm:min-h-[34px] px-2 sm:px-2.5 rounded-full text-[11px] font-extrabold hover:bg-[var(--surface)] transition-colors uppercase"
                >
                  {voiceAccent}
                </button>
                <button
                  type="button"
                  onClick={handleToggleSpeakPage}
                  aria-label={isSpeaking ? 'Dừng đọc' : 'Nghe trang hiện tại'}
                  className={`min-h-[32px] sm:min-h-[34px] px-2.5 sm:px-3 rounded-full text-xs font-bold inline-flex items-center gap-1 whitespace-nowrap transition-colors ${
                    isSpeaking
                      ? 'bg-[var(--peach)] text-[var(--text)]'
                      : 'hover:bg-[var(--sky)] text-[var(--text)]'
                  }`}
                >
                  {isSpeaking ? (
                    <>
                      <Square className="w-3.5 h-3.5" strokeWidth={2} />
                      <span>Dừng</span>
                    </>
                  ) : (
                    <>
                      <Volume2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      <span>Nghe</span>
                    </>
                  )}
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleToggleFavorite(activeStory)}
              aria-label={isFav ? 'Bỏ yêu thích truyện này' : 'Đánh dấu truyện yêu thích'}
              aria-pressed={isFav}
              className={`min-w-[34px] sm:min-w-[38px] min-h-[34px] sm:min-h-[38px] px-2 rounded-full border border-[var(--border)] inline-flex items-center justify-center transition-colors ${
                isFav
                  ? 'bg-[var(--butter)] text-[var(--text)]'
                  : 'bg-[var(--surface-alt)] hover:bg-[var(--butter)]/60 text-[var(--text-muted)]'
              }`}
            >
              <Star
                className="w-4 h-4"
                strokeWidth={1.75}
                fill={isFav ? 'currentColor' : 'none'}
              />
            </button>
          </div>
        </div>

        {/* E-Book Page Flip Stage */}
        <StoryBookFlip
          ref={bookRef}
          story={activeStory}
          pages={pages}
          currentPageIndex={currentPageIndex}
          onPageChange={handleBookPageChange}
          displayLang={displayLang}
          fontSize={readerScale}
          savedParagraphIndex={currentProgressIdx}
          onSaveParagraphProgress={(pIdx) => void persistProgress(activeStory.id, pIdx, true)}
          onSpeakParagraph={(text) => speakTextValue(text)}
          reduceMotion={reduceMotion}
          isFavorite={isFav}
          onToggleFavorite={() => void handleToggleFavorite(activeStory)}
          onRestartStory={() => {
            setActiveWordLookup(null);
            setCurrentPageIndex(0);
            bookRef.current?.turnToPage(0);
          }}
          onBackToList={handleCloseStory}
          onWordClick={(word, anchorEl, detectedLocal) =>
            setActiveWordLookup({ word, anchorEl, detectedLocal: detectedLocal ?? null })
          }
        />

        {/* Bottom Thumb-Zone Navigation & Progress Bar */}
        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-[16px] shadow-[var(--shadow-card)] p-3 sm:px-5 sm:py-3 space-y-2">
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => bookRef.current?.flipPrev()}
              disabled={!canFlipPrev}
              className="min-h-[44px] px-4 sm:px-5 py-2 rounded-full bg-[var(--surface-alt)] hover:bg-[var(--sky)] text-[var(--text)] text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <ChevronLeft className="w-4 h-4" strokeWidth={2} />
              <span>Trang trước</span>
            </button>

            <div className="text-center min-w-0">
              <p className="text-xs sm:text-sm font-extrabold tabular-nums text-[var(--text)]">
                {pageLabel}
              </p>
              <p className="text-[11px] font-medium text-[var(--text-muted)] tabular-nums">
                Tiến độ {readingPercent}%
                <span className="hidden sm:inline"> · Kéo chuột, vuốt hoặc dùng phím ← →</span>
              </p>
            </div>

            <button
              type="button"
              onClick={() => bookRef.current?.flipNext()}
              disabled={!canFlipNext}
              className="min-h-[44px] px-4 sm:px-5 py-2 rounded-full bg-[var(--matcha)] hover:bg-[var(--matcha-hover)] text-[var(--text)] text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <span>Trang sau</span>
              <ChevronRight className="w-4 h-4" strokeWidth={2} />
            </button>
          </div>

          <div
            role="progressbar"
            aria-valuenow={readingPercent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Tiến độ đọc truyện"
            className="w-full h-1.5 rounded-full bg-[var(--surface-alt)] overflow-hidden"
          >
            <div
              className="h-full rounded-full bg-[var(--matcha-deep)] transition-all duration-300"
              style={{ width: `${readingPercent}%` }}
            />
          </div>
        </div>

        {activeWordLookup && (
          <StoryWordPopover
            word={activeWordLookup.word}
            anchorEl={activeWordLookup.anchorEl}
            localTranslation={
              lookupLocalWordTranslation(activeStoryVocabMap, activeWordLookup.word) ??
              activeWordLookup.detectedLocal ??
              null
            }
            sourceLabel="Truyện song ngữ"
            onSelectWord={(nextWord) =>
              setActiveWordLookup((prev) =>
                prev ? { ...prev, word: nextWord, detectedLocal: null } : null
              )
            }
            onClose={() => setActiveWordLookup(null)}
          />
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold">Truyện song ngữ</h1>
          <p className="text-sm text-[var(--text-muted)]">
            Đọc sách điện tử song ngữ Anh–Việt offline theo từng trang lật. Chạm vào từ tiếng Anh để tra ngay.
          </p>
        </div>
        <p className="text-xs font-semibold text-[var(--text-muted)] tabular-nums">
          {allStories.length} bài đọc offline
        </p>
      </div>

      {/* Continue Reading Section */}
      {continueReadingItems.length > 0 && (
        <section className="space-y-2.5" aria-label="Tiếp tục đọc">
          <h2 className="font-display text-base font-bold text-[var(--text)]">Tiếp tục đọc</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {continueReadingItems.map(({ story, record }) => {
              const totalParas = Math.max(1, story.paragraphs.length);
              const pct = Math.min(100, Math.round(((record.paragraphIndex + 1) / totalParas) * 100));
              return (
                <button
                  key={story.id}
                  type="button"
                  onClick={() => void handleOpenStory(story)}
                  className="text-left rounded-[16px] bg-[var(--peach)]/55 hover:bg-[var(--peach)]/75 border border-[var(--border)] shadow-[var(--shadow-card)] p-4 space-y-2 transition-colors"
                >
                  <p className="text-[11px] font-semibold text-[var(--text-muted)]">
                    {story.category} · {getStoryLevel(story)} · Đoạn {record.paragraphIndex + 1}/{totalParas}
                  </p>
                  <p className="font-display font-bold text-base leading-snug text-[var(--text)] line-clamp-1">
                    {story.title}
                  </p>
                  <div className="w-full h-1.5 rounded-full bg-[var(--surface)]/80 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[var(--matcha-deep)]"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Search & Level / Favorite Filters */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search
            className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            strokeWidth={1.75}
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Tìm theo tên truyện..."
            aria-label="Tìm theo tên truyện"
            className="app-input w-full min-h-[44px] pl-10 pr-9 text-sm"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Xóa từ khóa tìm truyện"
              className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full hover:bg-[var(--surface-alt)] flex items-center justify-center text-[var(--text-muted)]"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex items-center p-1 rounded-full app-surface-2"
            role="group"
            aria-label="Lọc theo trình độ"
          >
            {LEVEL_FILTERS.map((lv) => (
              <button
                key={lv.id}
                type="button"
                aria-pressed={levelFilter === lv.id}
                onClick={() => setLevelFilter(lv.id)}
                className={`min-h-[34px] px-3 py-1 rounded-full text-xs font-bold whitespace-nowrap transition-colors ${
                  levelFilter === lv.id
                    ? 'bg-[var(--sky)] text-[var(--text)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                {lv.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            aria-pressed={onlyFavorites}
            onClick={() => setOnlyFavorites((prev) => !prev)}
            className={`min-h-[40px] px-3.5 py-1.5 rounded-full border border-[var(--border)] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              onlyFavorites
                ? 'bg-[var(--butter)] text-[var(--text)]'
                : 'bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            <Star
              className="w-3.5 h-3.5"
              strokeWidth={1.75}
              fill={onlyFavorites ? 'currentColor' : 'none'}
            />
            <span>Yêu thích</span>
          </button>
        </div>
      </div>

      {/* 7 Categories */}
      <div className="flex flex-wrap gap-2">
        {STORY_CATEGORIES.map((cat) => {
          const isProverbs = cat === 'Châm ngôn hay';
          const count = isProverbs ? STATIC_PROVERBS.length : categoryCounts[cat] || 0;
          const active = selectedCategory === cat;
          return (
            <button
              key={cat}
              type="button"
              onClick={() => handleSelectCategory(cat)}
              className={`min-h-[40px] px-4 py-2 rounded-full text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[var(--matcha)] text-[var(--text)] font-bold'
                  : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              <span>{cat}</span>
              <span className="text-xs opacity-80 tabular-nums">({count})</span>
              {isProverbs && <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />}
            </button>
          );
        })}
      </div>

      {/* Stories Grid */}
      {storiesInSelected.length === 0 ? (
        <div className="app-card p-6 text-center space-y-4">
          <p className="text-sm text-[var(--text-muted)]">
            {searchQuery || levelFilter !== 'all' || onlyFavorites
              ? 'Không tìm thấy truyện phù hợp với bộ lọc hiện tại.'
              : `Chưa có bài viết nào trong mục "${selectedCategory}".`}
          </p>
          {(searchQuery || levelFilter !== 'all' || onlyFavorites) && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setLevelFilter('all');
                setOnlyFavorites(false);
              }}
              className="px-4 py-2 rounded-full bg-[var(--matcha)] text-[var(--text)] text-xs font-bold"
            >
              Xóa bộ lọc
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {storiesInSelected.map((story) => {
            const savedRecord = progressMap[story.id];
            const savedIdx = savedRecord?.paragraphIndex;
            const hasProgress = savedIdx !== undefined && savedIdx > 0;
            const isFav = favoriteStoryIds.has(story.id);
            const level = getStoryLevel(story);
            const minutes = estimateReadingMinutes(story.paragraphs);

            return (
              <article key={story.id} className="app-card p-5 flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-xs font-semibold text-[var(--text-muted)]">
                      {level} · ~{minutes} phút đọc · {story.paragraphs.length} đoạn
                      {story.isAi ? ' · AI tạo' : ''}
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleToggleFavorite(story)}
                      aria-label={isFav ? `Bỏ yêu thích ${story.title}` : `Yêu thích ${story.title}`}
                      aria-pressed={isFav}
                      className={`min-w-[36px] min-h-[36px] -mt-1 -mr-1 rounded-full inline-flex items-center justify-center transition-colors shrink-0 ${
                        isFav
                          ? 'bg-[var(--butter)] text-[var(--text)]'
                          : 'hover:bg-[var(--surface-alt)] text-[var(--text-muted)]'
                      }`}
                    >
                      <Star
                        className="w-4 h-4"
                        strokeWidth={1.75}
                        fill={isFav ? 'currentColor' : 'none'}
                      />
                    </button>
                  </div>

                  <div>
                    <h2 className="font-display text-lg sm:text-xl font-bold leading-snug text-[var(--text)]">
                      {story.title}
                    </h2>
                    {story.titleVi && (
                      <p className="text-sm font-medium text-[#5A4E42] mt-0.5">{story.titleVi}</p>
                    )}
                  </div>

                  {story.summary && (
                    <p className="text-xs sm:text-sm text-[var(--text-muted)] line-clamp-2">
                      {story.summary}
                    </p>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 pt-3 border-t border-[var(--border)]">
                  <span className="text-xs text-[var(--text-muted)] tabular-nums truncate">
                    {hasProgress
                      ? `Đã đọc đến đoạn ${savedIdx + 1}/${story.paragraphs.length}`
                      : story.author || story.category}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleOpenStory(story)}
                    className="min-h-[40px] px-4 py-2 rounded-full bg-[var(--matcha)] hover:bg-[var(--matcha-hover)] text-[var(--text)] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <BookOpen className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>{hasProgress ? 'Tiếp tục đọc' : 'Đọc sách'}</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* AI Story Generator */}
      <div className="app-card p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex-1 min-w-[240px]">
          <p className="text-sm font-bold font-display">
            Tạo thêm nội dung mới cho &ldquo;{selectedCategory}&rdquo;
          </p>
          <p className="text-xs text-[var(--text-muted)]">
            AI sẽ viết bài song ngữ mới và lưu vào bộ nhớ offline trên máy.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={themeInput}
            onChange={(e) => setThemeInput(e.target.value)}
            placeholder="Chủ đề gợi ý (tuỳ chọn)..."
            aria-label="Chủ đề gợi ý"
            className="app-input px-3.5 py-2 text-sm w-52"
          />
          <button
            type="button"
            onClick={() => void handleGenerateAiStory()}
            disabled={generating || !isOnline}
            data-loading={generating ? 'true' : undefined}
            className={`min-h-[40px] px-4 py-2 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
              generating
                ? 'bg-[var(--accent)] text-[var(--accent-text)]'
                : 'bg-[var(--matcha)] hover:bg-[var(--matcha-hover)] text-[var(--text)]'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
            {generating ? 'Đang tạo...' : 'Tạo nội dung mới bằng AI'}
          </button>
        </div>
      </div>
    </div>
  );
}
