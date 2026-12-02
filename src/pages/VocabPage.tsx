import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  BookmarkPlus,
  ChevronDown,
  Edit3,
  Eye,
  Flame,
  FolderPlus,
  Layers,
  Plus,
  Search,
  Star,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { ClickableEnglishText } from '../components/ClickableEnglishText';
import { IrregularVerbsSection } from '../components/IrregularVerbsSection';
import {
  VOCAB_STATUS_LABELS,
  VOCAB_TYPE_LABELS,
  VocabDetailModal,
  formatNextReviewLabel,
} from '../components/VocabDetailModal';
import { PARTS_OF_SPEECH, PRONUNCIATION_DATA } from '../data/vocab';
import { playPronunciation, speakText } from '../services/audio';
import { db, type ListRecord, type ListWordRecord } from '../services/db';
import {
  computeVocabDashboardStats,
  filterAndSortVocabEntries,
  getAllVocabEntries,
  saveVocabularyEntry,
  toggleVocabFavorite,
  type VocabFilterOptions,
} from '../services/vocabFlow';
import { useApp } from '../store/useApp';
import type {
  ReferenceItem,
  StoryLevel,
  VocabEntry,
  VocabEntryType,
  VocabSourceKind,
} from '../types';

type VocabTab = 'saved' | 'irregular' | 'pos' | 'pronunciation' | 'lists';

const POS_ITEMS: ReferenceItem[] = PARTS_OF_SPEECH;
const PAGE_SIZE = 30;

const SOURCE_KIND_LABELS: Record<VocabSourceKind, string> = {
  dictionary: 'Từ điển',
  reading: 'Truyện song ngữ',
  shadowing: 'Shadowing',
  quote: 'Danh ngôn',
  phrase: 'Phrases & Collocations',
  idiom: 'Thành ngữ',
  proverb: 'Châm ngôn',
  grammar: 'Ngữ pháp',
  'irregular-verb': 'Động từ bất quy tắc',
  list: 'Danh sách của tôi',
  favorite: 'Yêu thích',
  manual: 'Thêm thủ công',
};

export function VocabPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const pushToast = useApp((s) => s.pushToast);

  const rawTabParam = searchParams.get('tab');
  const initialTab: VocabTab =
    rawTabParam === 'irregular' ||
    rawTabParam === 'pos' ||
    rawTabParam === 'pronunciation' ||
    rawTabParam === 'lists'
      ? rawTabParam
      : 'saved';
  const urlQuery = searchParams.get('q') || '';
  const urlEntryId = searchParams.get('entry') || '';

  const [tab, setTab] = useState<VocabTab>(initialTab);

  // Unified Saved Vocabulary state
  const [vocabEntries, setVocabEntries] = useState<VocabEntry[]>([]);
  const [activeDays, setActiveDays] = useState<string[]>([]);
  const [dynamicStoryIds, setDynamicStoryIds] = useState<Set<string>>(() => new Set());
  const [dynamicQuoteIds, setDynamicQuoteIds] = useState<Set<string>>(() => new Set());
  const [loadingVocab, setLoadingVocab] = useState(true);

  const [savedQuery, setSavedQuery] = useState(() =>
    initialTab === 'saved' ? urlQuery : ''
  );
  const [filterType, setFilterType] = useState<'all' | VocabEntryType>('all');
  const [filterLevel, setFilterLevel] = useState<'all' | StoryLevel>('all');
  const [filterStatus, setFilterStatus] = useState<NonNullable<VocabFilterOptions['status']>>('all');
  const [filterSource, setFilterSource] = useState<'all' | VocabSourceKind>('all');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [sortBy, setSortBy] = useState<NonNullable<VocabFilterOptions['sort']>>('createdAt-desc');
  const [visibleSavedCount, setVisibleSavedCount] = useState(PAGE_SIZE);
  const [selectedEntry, setSelectedEntry] = useState<VocabEntry | null>(null);

  // Quick manual add inside Saved tab
  const [showManualAdd, setShowManualAdd] = useState(false);
  const [manualTerm, setManualTerm] = useState('');
  const [manualMeaning, setManualMeaning] = useState('');
  const [manualExample, setManualExample] = useState('');
  const [manualType, setManualType] = useState<VocabEntryType>('word');

  // My Lists state
  const [lists, setLists] = useState<ListRecord[]>([]);
  const [selectedListId, setSelectedListId] = useState<number | null>(null);
  const [listWords, setListWords] = useState<ListWordRecord[]>([]);
  const [newListName, setNewListName] = useState('');
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameText, setRenameText] = useState('');

  // Manual word form inside Lists tab
  const [newWord, setNewWord] = useState('');
  const [newMeaning, setNewMeaning] = useState('');
  const [newNotes, setNewNotes] = useState('');

  useEffect(() => {
    const t = searchParams.get('tab');
    if (
      t === 'saved' ||
      t === 'irregular' ||
      t === 'pos' ||
      t === 'pronunciation' ||
      t === 'lists'
    ) {
      setTab(t);
    }
    const q = searchParams.get('q');
    if (q !== null && (t === 'saved' || !t)) {
      setSavedQuery(q);
    }
  }, [searchParams]);

  const loadUnifiedVocab = useCallback(async () => {
    setLoadingVocab(true);
    const [entries, statsRows, cachedStories, aiQuotes] = await Promise.all([
      getAllVocabEntries(),
      db.stats.toArray(),
      db.storyCache.toArray(),
      db.aiQuotes.toArray(),
    ]);
    setVocabEntries(entries);
    setActiveDays(statsRows.filter((s) => s.reviewed > 0).map((s) => s.day));
    setDynamicStoryIds(new Set(cachedStories.map((s) => s.id)));
    setDynamicQuoteIds(new Set(aiQuotes.map((q) => q.id)));
    setLoadingVocab(false);
  }, []);

  useEffect(() => {
    void loadUnifiedVocab();
  }, [loadUnifiedVocab]);

  useEffect(() => {
    if (!urlEntryId || vocabEntries.length === 0) return;
    const match = vocabEntries.find((e) => e.id === urlEntryId);
    if (match) {
      setSelectedEntry(match);
    }
  }, [urlEntryId, vocabEntries]);

  useEffect(() => {
    setVisibleSavedCount(PAGE_SIZE);
  }, [savedQuery, filterType, filterLevel, filterStatus, filterSource, favoritesOnly, sortBy]);

  const dashboardStats = useMemo(
    () => computeVocabDashboardStats(vocabEntries, activeDays),
    [vocabEntries, activeDays]
  );

  const filteredSavedEntries = useMemo(
    () =>
      filterAndSortVocabEntries(vocabEntries, {
        query: savedQuery,
        type: filterType,
        level: filterLevel,
        status: filterStatus,
        sourceKind: filterSource,
        favoritesOnly,
        sort: sortBy,
      }),
    [vocabEntries, savedQuery, filterType, filterLevel, filterStatus, filterSource, favoritesOnly, sortBy]
  );

  const visibleSavedEntries = useMemo(
    () => filteredSavedEntries.slice(0, visibleSavedCount),
    [filteredSavedEntries, visibleSavedCount]
  );

  const loadLists = async () => {
    const all = await db.lists.orderBy('createdAt').reverse().toArray();
    setLists(all);
    if (all.length > 0 && selectedListId === null && all[0].id !== undefined) {
      setSelectedListId(all[0].id);
    }
  };

  const loadListWords = async (listId: number | null) => {
    if (listId === null) {
      setListWords([]);
      return;
    }
    const words = await db.listWords.where('listId').equals(listId).reverse().toArray();
    setListWords(words);
  };

  useEffect(() => {
    if (tab === 'lists') {
      void loadLists();
    }
  }, [tab]);

  useEffect(() => {
    void loadListWords(selectedListId);
  }, [selectedListId]);

  const handleSelectTab = (nextTab: VocabTab) => {
    setTab(nextTab);
    setSearchParams({ tab: nextTab }, { replace: true });
  };

  const handleManualAddSaved = async (e: React.FormEvent) => {
    e.preventDefault();
    const term = manualTerm.trim();
    if (!term) return;
    const { entry, action } = await saveVocabularyEntry({
      term,
      type: manualType,
      meaningVi: manualMeaning.trim() || undefined,
      exampleEn: manualExample.trim() || undefined,
      sourceRef: {
        kind: 'manual',
        label: 'Thêm thủ công từ Kho từ',
        route: '/vocab?tab=saved',
      },
    });
    setVocabEntries((prev) => {
      const idx = prev.findIndex((item) => item.id === entry.id);
      if (idx === -1) return [entry, ...prev];
      const next = [...prev];
      next[idx] = entry;
      return next;
    });
    setManualTerm('');
    setManualMeaning('');
    setManualExample('');
    setShowManualAdd(false);
    pushToast(
      action === 'created'
        ? `Đã lưu "${entry.term}" vào Kho từ vựng`
        : `Đã cập nhật "${entry.term}" trong Kho từ vựng`,
      'success'
    );
  };

  const handleQuickToggleFavorite = async (entry: VocabEntry) => {
    const res = await toggleVocabFavorite(entry.id);
    if (res.entry) {
      setVocabEntries((prev) =>
        prev.map((item) => (item.id === res.entry!.id ? res.entry! : item))
      );
      pushToast(
        res.isFavorite
          ? `Đã đánh dấu yêu thích "${entry.term}"`
          : `Đã bỏ yêu thích "${entry.term}"`,
        res.isFavorite ? 'success' : 'info'
      );
    }
  };

  const handleRecommendationAction = () => {
    const kind = dashboardStats.recommendation.actionKind;
    if (kind === 'review-due') navigate('/review?mode=due');
    else if (kind === 'study-new') navigate('/review?mode=new');
    else if (kind === 'practice-quiz') navigate('/review?mode=all');
    else navigate('/');
  };

  const resetSavedFilters = () => {
    setSavedQuery('');
    setFilterType('all');
    setFilterLevel('all');
    setFilterStatus('all');
    setFilterSource('all');
    setFavoritesOnly(false);
    setSortBy('createdAt-desc');
  };

  const hasSavedFilters =
    savedQuery.trim().length > 0 ||
    filterType !== 'all' ||
    filterLevel !== 'all' ||
    filterStatus !== 'all' ||
    filterSource !== 'all' ||
    favoritesOnly;

  const handleCreateList = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newListName.trim();
    if (!name) return;
    const id = await db.lists.add({ name, createdAt: Date.now() });
    setNewListName('');
    await loadLists();
    setSelectedListId(id);
    pushToast(`Đã tạo danh sách "${name}"`, 'success');
  };

  const handleRenameList = async (id: number) => {
    const name = renameText.trim();
    if (!name) return;
    await db.lists.update(id, { name });
    setRenamingId(null);
    setRenameText('');
    await loadLists();
    pushToast('Đã đổi tên danh sách', 'success');
  };

  const handleDeleteList = async (id: number, name: string) => {
    await db.listWords.where('listId').equals(id).delete();
    await db.lists.delete(id);
    if (selectedListId === id) setSelectedListId(null);
    await loadLists();
    pushToast(`Đã xóa danh sách "${name}"`);
  };

  const handleAddManualWord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedListId === null) return;
    const word = newWord.trim();
    if (!word) return;
    const listName = lists.find((l) => l.id === selectedListId)?.name || 'Danh sách của tôi';
    await db.listWords.add({
      listId: selectedListId,
      word,
      meaningVi: newMeaning.trim(),
      notes: newNotes.trim(),
      addedAt: Date.now(),
    });
    await saveVocabularyEntry({
      term: word,
      meaningVi: newMeaning.trim() || undefined,
      notes: newNotes.trim() || undefined,
      sourceRef: {
        kind: 'list',
        sourceId: String(selectedListId),
        label: `Danh sách: ${listName}`,
        route: '/vocab?tab=lists',
      },
    });
    setNewWord('');
    setNewMeaning('');
    setNewNotes('');
    await loadListWords(selectedListId);
    await loadUnifiedVocab();
    pushToast(`Đã thêm "${word}" vào danh sách & Kho từ vựng`, 'success');
  };

  const handleDeleteWord = async (id?: number) => {
    if (id === undefined) return;
    await db.listWords.delete(id);
    await loadListWords(selectedListId);
  };

  const handleAddWholeListToReview = async () => {
    if (listWords.length === 0) {
      pushToast('Danh sách đang trống', 'danger');
      return;
    }
    const listName = lists.find((l) => l.id === selectedListId)?.name || 'Danh sách của tôi';
    let added = 0;
    for (const w of listWords) {
      const { action } = await saveVocabularyEntry({
        term: w.word,
        meaningVi: w.meaningVi || undefined,
        notes: w.notes || undefined,
        sourceRef: {
          kind: 'list',
          sourceId: selectedListId !== null ? String(selectedListId) : undefined,
          label: `Danh sách: ${listName}`,
          route: '/vocab?tab=lists',
        },
        legacyCardKey: `listword:${w.word.toLowerCase()}`,
      });
      if (action === 'created') added += 1;
    }
    await loadUnifiedVocab();
    pushToast(
      added > 0
        ? `Đã lưu ${added} mục mới vào Kho từ & Ôn tập`
        : 'Tất cả từ trong danh sách đã có trong Kho từ & Ôn tập',
      'success'
    );
  };

  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-6">
      <div className="space-y-3">
        <h1 className="font-display text-2xl sm:text-3xl font-extrabold">Từ vựng</h1>
        <div
          role="tablist"
          aria-label="Mục từ vựng"
          className="inline-flex flex-wrap gap-1 p-1 rounded-[16px] sm:rounded-full app-surface-2"
        >
          {[
            { id: 'saved' as const, label: `Kho từ đã lưu (${vocabEntries.length})` },
            { id: 'irregular' as const, label: 'Động từ bất quy tắc' },
            { id: 'pos' as const, label: 'Từ loại' },
            { id: 'pronunciation' as const, label: 'Phát âm' },
            { id: 'lists' as const, label: 'Danh sách của tôi' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => handleSelectTab(item.id)}
              className={`px-4 py-2 rounded-full text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                tab === item.id
                  ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: Unified Saved Vocabulary Library */}
      {tab === 'saved' && (
        <section className="space-y-5">
          {/* Learning Dashboard Summary */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="app-card p-4 space-y-1">
              <p className="text-xs font-semibold text-[var(--text-muted)]">Tổng mục đã lưu</p>
              <p className="text-2xl sm:text-3xl font-extrabold font-display tabular-nums">
                {dashboardStats.total}
              </p>
              <p className="text-[11px] text-[var(--text-muted)]">
                {dashboardStats.favoriteCount} yêu thích
              </p>
            </div>
            <div className="app-card p-4 space-y-1 bg-[var(--lavender)]/45">
              <p className="text-xs font-semibold text-[var(--text-muted)]">Đến hạn hôm nay</p>
              <p className="text-2xl sm:text-3xl font-extrabold font-display tabular-nums">
                {dashboardStats.dueCount}
              </p>
              <p className="text-[11px] text-[var(--text-muted)]">
                {dashboardStats.newCount} từ mới chưa ôn
              </p>
            </div>
            <div className="app-card p-4 space-y-1 bg-[var(--sky)]/45">
              <p className="text-xs font-semibold text-[var(--text-muted)]">Đang học &amp; ôn</p>
              <p className="text-2xl sm:text-3xl font-extrabold font-display tabular-nums">
                {dashboardStats.learningCount + dashboardStats.reviewingCount}
              </p>
              <p className="text-[11px] text-[var(--text-muted)]">
                {dashboardStats.learningCount} cần củng cố · {dashboardStats.reviewingCount} đang ôn
              </p>
            </div>
            <div className="app-card p-4 space-y-1 bg-[var(--matcha)]/45">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-[var(--text-muted)]">Đã thuộc &amp; Chuỗi</p>
                <Flame className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.75} />
              </div>
              <p className="text-2xl sm:text-3xl font-extrabold font-display tabular-nums">
                {dashboardStats.masteredCount}
              </p>
              <p className="text-[11px] text-[var(--text-muted)]">
                Chuỗi {dashboardStats.streak} ngày liên tiếp
              </p>
            </div>
          </div>

          {/* Smart Recommendation Bar */}
          <div className="app-card p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 bg-[var(--surface)]">
            <div className="space-y-1 min-w-0">
              <h2 className="font-display text-base sm:text-lg font-extrabold">
                {dashboardStats.recommendation.title}
              </h2>
              <p className="text-xs sm:text-sm text-[var(--text-muted)]">
                {dashboardStats.recommendation.description}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowManualAdd((v) => !v)}
                className="px-3.5 py-2 rounded-full app-surface-2 hover:bg-[var(--border)] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <BookmarkPlus className="w-3.5 h-3.5" strokeWidth={1.75} />
                {showManualAdd ? 'Đóng form' : 'Thêm từ mới'}
              </button>
              <button
                type="button"
                onClick={handleRecommendationAction}
                className="px-4 py-2 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)] text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Layers className="w-4 h-4" strokeWidth={1.75} />
                {dashboardStats.recommendation.ctaLabel}
              </button>
            </div>
          </div>

          {/* Optional Inline Manual Add Form */}
          {showManualAdd && (
            <form onSubmit={handleManualAddSaved} className="app-card p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-bold">Thêm từ / cụm từ thủ công (Offline)</h3>
                <button
                  type="button"
                  onClick={() => setShowManualAdd(false)}
                  aria-label="Đóng"
                  className="p-1 rounded-full hover:bg-[var(--surface-2)] text-[var(--text-muted)]"
                >
                  <X className="w-4 h-4" strokeWidth={1.75} />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <input
                  type="text"
                  value={manualTerm}
                  onChange={(e) => setManualTerm(e.target.value)}
                  placeholder="Từ hoặc cụm từ tiếng Anh *"
                  aria-label="Từ hoặc cụm từ tiếng Anh"
                  className="app-input sm:col-span-4 px-3 py-2 text-sm"
                />
                <select
                  value={manualType}
                  onChange={(e) => setManualType(e.target.value as VocabEntryType)}
                  aria-label="Loại từ"
                  className="app-input sm:col-span-2 px-3 py-2 text-sm"
                >
                  <option value="word">Từ đơn</option>
                  <option value="phrasal verb">Phrasal Verb</option>
                  <option value="collocation">Collocation</option>
                  <option value="expression">Cụm / Thành ngữ</option>
                </select>
                <input
                  type="text"
                  value={manualMeaning}
                  onChange={(e) => setManualMeaning(e.target.value)}
                  placeholder="Nghĩa tiếng Việt"
                  aria-label="Nghĩa tiếng Việt"
                  className="app-input sm:col-span-3 px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  value={manualExample}
                  onChange={(e) => setManualExample(e.target.value)}
                  placeholder="Ví dụ tiếng Anh (tùy chọn)"
                  aria-label="Ví dụ tiếng Anh"
                  className="app-input sm:col-span-3 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={!manualTerm.trim()}
                  className="px-4 py-2 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] disabled:opacity-50 text-[var(--primary-text)] text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
                  Lưu vào Kho từ
                </button>
              </div>
            </form>
          )}

          {/* Search, Filter & Sort Controls */}
          <div className="app-card p-4 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
              <div className="relative md:col-span-5">
                <Search
                  className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  strokeWidth={1.75}
                />
                <input
                  type="text"
                  value={savedQuery}
                  onChange={(e) => setSavedQuery(e.target.value)}
                  placeholder="Tìm từ, cụm từ, nghĩa, ghi chú hoặc nguồn..."
                  aria-label="Tìm trong kho từ đã lưu"
                  className="app-input w-full pl-10 pr-9 py-2 text-sm"
                />
                {savedQuery && (
                  <button
                    type="button"
                    onClick={() => setSavedQuery('')}
                    aria-label="Xóa từ khóa"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-[var(--text-muted)] hover:text-[var(--text)]"
                  >
                    <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </button>
                )}
              </div>

              <div className="md:col-span-2">
                <select
                  value={filterType}
                  onChange={(e) => setFilterType(e.target.value as 'all' | VocabEntryType)}
                  aria-label="Lọc theo loại"
                  className="app-input w-full px-3 py-2 text-xs sm:text-sm"
                >
                  <option value="all">Mọi loại</option>
                  <option value="word">Từ đơn</option>
                  <option value="phrasal verb">Phrasal Verb</option>
                  <option value="collocation">Collocation</option>
                  <option value="expression">Cụm / Thành ngữ</option>
                </select>
              </div>

              <div className="md:col-span-2">
                <select
                  value={filterStatus}
                  onChange={(e) =>
                    setFilterStatus(e.target.value as NonNullable<VocabFilterOptions['status']>)
                  }
                  aria-label="Lọc theo trạng thái học"
                  className="app-input w-full px-3 py-2 text-xs sm:text-sm"
                >
                  <option value="all">Mọi trạng thái</option>
                  <option value="due">Đến hạn ôn ({dashboardStats.dueCount})</option>
                  <option value="new">Mới lưu ({dashboardStats.newCount})</option>
                  <option value="learning">Đang học ({dashboardStats.learningCount})</option>
                  <option value="reviewing">Đang ôn ({dashboardStats.reviewingCount})</option>
                  <option value="mastered">Đã thuộc ({dashboardStats.masteredCount})</option>
                </select>
              </div>

              <div className="md:col-span-3">
                <select
                  value={sortBy}
                  onChange={(e) =>
                    setSortBy(e.target.value as NonNullable<VocabFilterOptions['sort']>)
                  }
                  aria-label="Sắp xếp từ vựng"
                  className="app-input w-full px-3 py-2 text-xs sm:text-sm"
                >
                  <option value="createdAt-desc">Mới lưu nhất</option>
                  <option value="nextReviewAt-asc">Ưu tiên đến hạn ôn</option>
                  <option value="alphabet-asc">A → Z</option>
                  <option value="alphabet-desc">Z → A</option>
                  <option value="createdAt-asc">Lưu lâu nhất</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border)]/60">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={filterLevel}
                  onChange={(e) => setFilterLevel(e.target.value as 'all' | StoryLevel)}
                  aria-label="Lọc theo trình độ"
                  className="app-input px-3 py-1.5 text-xs font-semibold"
                >
                  <option value="all">Mọi trình độ</option>
                  {(['A2', 'A2+', 'B1', 'B2', 'C1'] as StoryLevel[]).map((lvl) => (
                    <option key={lvl} value={lvl}>
                      Trình độ {lvl}
                    </option>
                  ))}
                </select>

                <select
                  value={filterSource}
                  onChange={(e) => setFilterSource(e.target.value as 'all' | VocabSourceKind)}
                  aria-label="Lọc theo nguồn học"
                  className="app-input px-3 py-1.5 text-xs font-semibold"
                >
                  <option value="all">Mọi nguồn</option>
                  {(Object.keys(SOURCE_KIND_LABELS) as VocabSourceKind[]).map((kind) => (
                    <option key={kind} value={kind}>
                      {SOURCE_KIND_LABELS[kind]}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => setFavoritesOnly((v) => !v)}
                  aria-pressed={favoritesOnly}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                    favoritesOnly
                      ? 'bg-[var(--butter)] text-[var(--text)]'
                      : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  <Star
                    className="w-3.5 h-3.5"
                    fill={favoritesOnly ? 'currentColor' : 'none'}
                    strokeWidth={1.75}
                  />
                  Yêu thích
                </button>
              </div>

              <div className="flex items-center gap-3 text-xs text-[var(--text-muted)]">
                <span className="tabular-nums">
                  Hiển thị <strong className="text-[var(--text)]">{filteredSavedEntries.length}</strong> /{' '}
                  {vocabEntries.length}
                </span>
                {hasSavedFilters && (
                  <button
                    type="button"
                    onClick={resetSavedFilters}
                    className="font-bold text-[var(--text)] hover:underline whitespace-nowrap"
                  >
                    Đặt lại
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Saved Vocabulary Grid */}
          {loadingVocab ? (
            <div className="app-card p-6 animate-pulse space-y-3">
              <div className="h-5 w-48 rounded bg-[var(--surface-2)]" />
              <div className="h-20 w-full rounded-[16px] bg-[var(--surface-2)]" />
            </div>
          ) : filteredSavedEntries.length === 0 ? (
            <div className="app-card p-8 text-center space-y-3">
              <p className="text-sm text-[var(--text-muted)]">
                {vocabEntries.length === 0
                  ? 'Kho từ vựng cá nhân chưa có mục nào. Hãy bấm "Lưu vào Kho" khi tra từ, đọc truyện, luyện Shadowing, Danh ngôn hoặc Phrases.'
                  : 'Không có mục từ vựng nào khớp với bộ lọc hiện tại.'}
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                {hasSavedFilters ? (
                  <button
                    type="button"
                    onClick={resetSavedFilters}
                    className="px-4 py-2 rounded-full bg-[var(--primary)] text-[var(--primary-text)] text-xs font-bold"
                  >
                    Đặt lại bộ lọc
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => navigate('/')}
                    className="px-4 py-2 rounded-full bg-[var(--primary)] text-[var(--primary-text)] text-xs font-bold"
                  >
                    Mở Tra từ ngay
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {visibleSavedEntries.map((entry) => {
                  const metaParts = [
                    VOCAB_TYPE_LABELS[entry.type],
                    entry.level,
                    entry.topic,
                    VOCAB_STATUS_LABELS[entry.learningStatus],
                  ].filter(Boolean);
                  const primaryRef = entry.sourceReferences?.[0];

                  return (
                    <article
                      key={entry.id}
                      className="app-card p-4 sm:p-5 flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-[11px] font-semibold text-[var(--text-muted)] leading-snug">
                            {metaParts.join(' · ')}
                          </p>
                          <button
                            type="button"
                            onClick={() => void handleQuickToggleFavorite(entry)}
                            aria-label={entry.isFavorite ? `Bỏ yêu thích ${entry.term}` : `Yêu thích ${entry.term}`}
                            className={`p-1.5 rounded-full shrink-0 transition-colors ${
                              entry.isFavorite
                                ? 'bg-[var(--butter)] text-[var(--text)]'
                                : 'text-[var(--text-muted)] hover:bg-[var(--surface-2)]'
                            }`}
                          >
                            <Star
                              className="w-3.5 h-3.5"
                              fill={entry.isFavorite ? 'currentColor' : 'none'}
                              strokeWidth={1.75}
                            />
                          </button>
                        </div>

                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => setSelectedEntry(entry)}
                              className="text-left font-display text-lg font-extrabold hover:underline break-words"
                            >
                              {entry.term}
                            </button>
                            {(entry.pronunciation || entry.partOfSpeech) && (
                              <p className="text-xs text-[var(--text-muted)]">
                                {entry.pronunciation && (
                                  <span className="font-mono mr-1.5">{entry.pronunciation}</span>
                                )}
                                {entry.partOfSpeech && <span className="italic">{entry.partOfSpeech}</span>}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                void playPronunciation(entry.ukPronunciation?.audio, entry.term, 'uk')
                              }
                              aria-label={`Phát âm Anh-Anh ${entry.term}`}
                              className="px-2 py-1 rounded-full app-surface-2 hover:bg-[var(--sky)] text-[11px] font-bold inline-flex items-center gap-1"
                            >
                              <span>UK</span>
                              <Volume2 className="w-3 h-3" strokeWidth={1.75} />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void playPronunciation(entry.usPronunciation?.audio, entry.term, 'us')
                              }
                              aria-label={`Phát âm Anh-Mỹ ${entry.term}`}
                              className="px-2 py-1 rounded-full app-surface-2 hover:bg-[var(--peach)] text-[11px] font-bold inline-flex items-center gap-1"
                            >
                              <span>US</span>
                              <Volume2 className="w-3 h-3" strokeWidth={1.75} />
                            </button>
                          </div>
                        </div>

                        <p className="text-sm font-bold text-[var(--text)] leading-snug">
                          {entry.meaningVi || entry.definitionEn || 'Chưa có nghĩa tiếng Việt'}
                        </p>

                        {entry.exampleEn && (
                          <div className="p-2.5 rounded-[12px] app-surface-2 text-xs space-y-0.5">
                            <p className="italic font-medium line-clamp-2">{entry.exampleEn}</p>
                            {entry.exampleVi && (
                              <p className="text-[var(--text-muted)] line-clamp-1">{entry.exampleVi}</p>
                            )}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                          <span className="truncate max-w-[260px]">
                            {primaryRef ? `Nguồn: ${primaryRef.label}` : 'Kho từ cá nhân'}
                            {entry.sourceReferences.length > 1
                              ? ` (+${entry.sourceReferences.length - 1})`
                              : ''}
                          </span>
                          <span className="font-semibold">{formatNextReviewLabel(entry.nextReviewAt)}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-2.5 border-t border-[var(--border)]">
                        <button
                          type="button"
                          onClick={() => setSelectedEntry(entry)}
                          className="px-3 py-1.5 rounded-full app-surface-2 hover:bg-[var(--sky)] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Eye className="w-3.5 h-3.5" strokeWidth={1.75} />
                          Chi tiết
                        </button>
                        <button
                          type="button"
                          onClick={() => navigate(`/review?entry=${encodeURIComponent(entry.id)}`)}
                          className="px-3 py-1.5 rounded-full bg-[var(--mint)] hover:bg-[var(--matcha)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Layers className="w-3.5 h-3.5" strokeWidth={1.75} />
                          Ôn ngay
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>

              {visibleSavedEntries.length < filteredSavedEntries.length && (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    onClick={() => setVisibleSavedCount((prev) => prev + PAGE_SIZE)}
                    className="px-5 py-2.5 rounded-full app-card hover:bg-[var(--surface-2)] text-sm font-bold inline-flex items-center gap-2"
                  >
                    <ChevronDown className="w-4 h-4" strokeWidth={2} />
                    <span>
                      Xem thêm ({filteredSavedEntries.length - visibleSavedEntries.length} mục)
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* TAB 2: Irregular Verbs */}
      {tab === 'irregular' && (
        <IrregularVerbsSection initialQuery={tab === 'irregular' ? urlQuery : ''} />
      )}

      {/* TAB 3: Parts of Speech (10 reference items in exact order) */}
      {tab === 'pos' && (
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {POS_ITEMS.map((item) => (
            <article key={item.id} className="app-card p-5 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="text-xs font-bold text-[var(--text-muted)] tabular-nums">
                    Mục {item.order}
                  </span>
                  <h2 className="text-lg font-bold font-display">{item.title}</h2>
                  {item.subtitle && (
                    <p className="text-xs text-[var(--text-muted)]">{item.subtitle}</p>
                  )}
                </div>
                {item.linkToIrregular && (
                  <button
                    type="button"
                    onClick={() => handleSelectTab('irregular')}
                    className="px-3.5 py-1.5 rounded-full bg-[var(--primary)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center gap-1 shrink-0"
                  >
                    Mở bảng <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </button>
                )}
              </div>

              <p className="text-sm leading-relaxed">{item.explanation}</p>

              {item.patterns && item.patterns.length > 0 && (
                <div className="space-y-1.5 p-3.5 rounded-[16px] app-surface-2">
                  {item.patterns.map((p, idx) => (
                    <div key={idx} className="text-xs space-y-1">
                      <p className="font-semibold">{p.rule}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {p.examples.map((exWord) => (
                          <button
                            key={exWord}
                            type="button"
                            onClick={() => speakText(exWord.replace(/'/g, ''), 'us')}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--sky)]/40 font-mono"
                            title="Nhấn để nghe phát âm"
                          >
                            <span>{exWord}</span>
                            <Volume2 className="w-3 h-3" strokeWidth={1.75} />
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-2 pt-1">
                <p className="text-xs font-semibold text-[var(--text-muted)]">Ví dụ minh họa:</p>
                {item.examples.map((ex, i) => (
                  <div
                    key={i}
                    className="p-3 rounded-[16px] bg-[var(--surface-2)]/60 border border-[var(--border)]/60 text-sm flex items-start justify-between gap-2"
                  >
                    <div>
                      <p className="font-medium">
                        <ClickableEnglishText
                          text={ex.en}
                          boldWords={ex.focusWord ? [ex.focusWord] : undefined}
                          sourceLabel="Từ loại"
                        />
                      </p>
                      <p className="text-xs text-[var(--text-muted)] mt-0.5">{ex.vi}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => speakText(ex.focusWord || ex.en, 'us')}
                      aria-label={`Nghe ví dụ ${ex.focusWord || i + 1}`}
                      className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-full app-surface-2 hover:bg-[var(--sky)]/50 shrink-0"
                    >
                      <Volume2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                ))}
              </div>
            </article>
          ))}
        </section>
      )}

      {/* TAB 4: Pronunciation */}
      {tab === 'pronunciation' && (
        <section className="space-y-6">
          {/* Stress Rules */}
          <div className="app-card p-5 space-y-4">
            <h2 className="text-xl font-bold font-display">
              Quy tắc trọng âm ({PRONUNCIATION_DATA.stressRules.length} quy tắc chính)
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {PRONUNCIATION_DATA.stressRules.map((r) => (
                <div key={r.id} className="p-3.5 rounded-[16px] app-surface-2 space-y-2">
                  <p className="text-sm font-semibold">
                    {r.id}. {r.rule}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {r.examples.map((w) => (
                      <button
                        key={w}
                        type="button"
                        onClick={() => speakText(w.replace(/'/g, ''), 'us')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--surface)] border border-[var(--border)] text-xs font-mono hover:bg-[var(--primary)]/30"
                      >
                        <span>{w}</span>
                        <Volume2 className="w-3 h-3" strokeWidth={1.75} />
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* s/es and ed rules */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="app-card p-5 space-y-3">
              <h2 className="text-lg font-bold font-display">Phát âm đuôi &ldquo;s / es&rdquo;</h2>
              {PRONUNCIATION_DATA.sEsRules.map((group) => (
                <div key={group.sound} className="p-3.5 rounded-[16px] app-surface-2 space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-full bg-[var(--mint)] text-[var(--primary-text)] font-mono text-xs font-bold">
                      {group.sound}
                    </span>
                    <span className="text-xs font-medium">{group.condition}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {group.examples.map((ex) => (
                      <button
                        key={ex.word}
                        type="button"
                        onClick={() => speakText(ex.word, 'us')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--surface)] border border-[var(--border)] text-xs hover:bg-[var(--sky)]/40"
                      >
                        <span className="font-semibold">{ex.word}</span>
                        <span className="text-[var(--text-muted)] font-mono">{ex.ipa}</span>
                        <Volume2 className="w-3 h-3" strokeWidth={1.75} />
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="app-card p-5 space-y-3">
              <h2 className="text-lg font-bold font-display">Phát âm đuôi &ldquo;ed&rdquo;</h2>
              {PRONUNCIATION_DATA.edRules.map((group) => (
                <div key={group.sound} className="p-3.5 rounded-[16px] app-surface-2 space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-full bg-[var(--peach)] text-[var(--accent-text)] font-mono text-xs font-bold">
                      {group.sound}
                    </span>
                    <span className="text-xs font-medium">{group.condition}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {group.examples.map((ex) => (
                      <button
                        key={ex.word}
                        type="button"
                        onClick={() => speakText(ex.word, 'us')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--surface)] border border-[var(--border)] text-xs hover:bg-[var(--sky)]/40"
                      >
                        <span className="font-semibold">{ex.word}</span>
                        <span className="text-[var(--text-muted)] font-mono">{ex.ipa}</span>
                        <Volume2 className="w-3 h-3" strokeWidth={1.75} />
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* IPA Key Chart */}
          <div className="app-card p-5 space-y-4">
            <h2 className="text-xl font-bold font-display">Bảng phiên âm IPA cơ bản</h2>
            <div className="space-y-4">
              <div>
                <h3 className="text-sm font-bold text-[var(--text-muted)] mb-2">Nguyên âm (Vowels)</h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                  {PRONUNCIATION_DATA.ipaChart.vowels.map((v) => (
                    <button
                      key={v.symbol}
                      type="button"
                      onClick={() => speakText(v.example, 'uk')}
                      className="p-3 rounded-[16px] app-surface-2 hover:bg-[var(--primary)]/30 text-left space-y-1 transition-colors"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-bold text-base">{v.symbol}</span>
                        <Volume2 className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.75} />
                      </div>
                      <p className="text-xs font-semibold">{v.example}</p>
                      <p className="text-[11px] text-[var(--text-muted)]">{v.vi}</p>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <h3 className="text-sm font-bold text-[var(--text-muted)] mb-2">Phụ âm (Consonants)</h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                  {PRONUNCIATION_DATA.ipaChart.consonants.map((c) => (
                    <button
                      key={c.symbol}
                      type="button"
                      onClick={() => speakText(c.example, 'uk')}
                      className="p-3 rounded-[16px] app-surface-2 hover:bg-[var(--mint)]/40 text-left space-y-1 transition-colors"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-bold text-base">{c.symbol}</span>
                        <Volume2 className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.75} />
                      </div>
                      <p className="text-xs font-semibold">{c.example}</p>
                      <p className="text-[11px] text-[var(--text-muted)]">{c.vi}</p>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* TAB 5: My Lists */}
      {tab === 'lists' && (
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Lists Column */}
          <div className="app-card p-5 space-y-4">
            <h2 className="text-lg font-bold font-display">Danh sách từ của tôi</h2>
            <form onSubmit={handleCreateList} className="flex gap-2">
              <input
                type="text"
                value={newListName}
                onChange={(e) => setNewListName(e.target.value)}
                placeholder="Tên danh sách mới..."
                aria-label="Tên danh sách mới"
                className="app-input flex-1 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={!newListName.trim()}
                aria-label="Tạo danh sách"
                className="px-4 py-2 rounded-full bg-[var(--primary)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center gap-1"
              >
                <FolderPlus className="w-4 h-4" strokeWidth={1.75} />
                Tạo
              </button>
            </form>

            {lists.length === 0 ? (
              <p className="text-sm text-[var(--text-muted)]">
                Chưa có danh sách nào. Tạo danh sách để gom từ vựng theo chủ đề.
              </p>
            ) : (
              <div className="space-y-2">
                {lists.map((l) => (
                  <div
                    key={l.id}
                    className={`p-3 rounded-[16px] border transition-colors ${
                      selectedListId === l.id
                        ? 'bg-[var(--primary)]/30 border-[var(--primary-hover)]'
                        : 'app-surface-2 border-[var(--border)]'
                    }`}
                  >
                    {renamingId === l.id ? (
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={renameText}
                          onChange={(e) => setRenameText(e.target.value)}
                          className="app-input flex-1 px-2.5 py-1 text-sm"
                        />
                        <button
                          type="button"
                          onClick={() => l.id !== undefined && void handleRenameList(l.id)}
                          className="px-3 py-1 rounded-full bg-[var(--mint)] text-[var(--primary-text)] text-xs font-bold"
                        >
                          Lưu
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => l.id !== undefined && setSelectedListId(l.id)}
                          className="flex-1 text-left text-sm font-semibold truncate"
                        >
                          {l.name}
                        </button>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setRenamingId(l.id ?? null);
                              setRenameText(l.name);
                            }}
                            aria-label={`Đổi tên ${l.name}`}
                            className="p-1.5 rounded-full hover:bg-[var(--surface)]"
                          >
                            <Edit3 className="w-3.5 h-3.5" strokeWidth={1.75} />
                          </button>
                          <button
                            type="button"
                            onClick={() => l.id !== undefined && void handleDeleteList(l.id, l.name)}
                            aria-label={`Xóa danh sách ${l.name}`}
                            className="p-1.5 rounded-full hover:bg-[var(--danger)]/40"
                          >
                            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Words inside selected list */}
          <div className="lg:col-span-2 app-card p-5 space-y-4">
            {selectedListId === null ? (
              <div className="py-12 text-center text-sm text-[var(--text-muted)]">
                Chọn hoặc tạo một danh sách bên trái để xem và thêm từ vựng.
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-lg font-bold font-display">
                    {lists.find((l) => l.id === selectedListId)?.name || 'Từ trong danh sách'} (
                    {listWords.length})
                  </h2>
                  <button
                    type="button"
                    onClick={() => void handleAddWholeListToReview()}
                    className="px-4 py-2 rounded-full bg-[var(--mint)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Layers className="w-3.5 h-3.5" strokeWidth={1.75} />
                    Đồng bộ vào Kho &amp; Ôn tập
                  </button>
                </div>

                <form onSubmit={handleAddManualWord} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={newWord}
                    onChange={(e) => setNewWord(e.target.value)}
                    placeholder="Từ tiếng Anh *"
                    aria-label="Từ tiếng Anh"
                    className="app-input px-3 py-2 text-sm"
                  />
                  <input
                    type="text"
                    value={newMeaning}
                    onChange={(e) => setNewMeaning(e.target.value)}
                    placeholder="Nghĩa tiếng Việt"
                    aria-label="Nghĩa tiếng Việt"
                    className="app-input px-3 py-2 text-sm"
                  />
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newNotes}
                      onChange={(e) => setNewNotes(e.target.value)}
                      placeholder="Ghi chú"
                      aria-label="Ghi chú"
                      className="app-input flex-1 px-3 py-2 text-sm min-w-0"
                    />
                    <button
                      type="submit"
                      disabled={!newWord.trim()}
                      aria-label="Thêm từ"
                      className="px-4 py-2 rounded-full bg-[var(--primary)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center gap-1 shrink-0"
                    >
                      <Plus className="w-4 h-4" strokeWidth={1.75} />
                      Thêm
                    </button>
                  </div>
                </form>

                {listWords.length === 0 ? (
                  <p className="text-sm text-[var(--text-muted)] py-6 text-center">
                    Danh sách chưa có từ nào. Thêm từ ở trên hoặc từ trang Tra từ.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {listWords.map((item) => (
                      <div
                        key={item.id}
                        className="p-3.5 rounded-[16px] app-surface-2 flex items-center justify-between gap-3"
                      >
                        <button
                          type="button"
                          onClick={() => navigate(`/?q=${encodeURIComponent(item.word)}`)}
                          className="flex-1 text-left"
                        >
                          <p className="font-bold text-base">{item.word}</p>
                          {item.meaningVi && (
                            <p className="text-sm text-[var(--text-muted)]">{item.meaningVi}</p>
                          )}
                          {item.notes && (
                            <p className="text-xs text-[var(--text-muted)] italic mt-0.5">{item.notes}</p>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteWord(item.id)}
                          aria-label={`Xóa từ ${item.word}`}
                          className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-full hover:bg-[var(--danger)]/40"
                        >
                          <Trash2 className="w-4 h-4" strokeWidth={1.75} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      )}

      {/* Vocabulary Detail Modal */}
      <VocabDetailModal
        entry={selectedEntry}
        dynamicStoryIds={dynamicStoryIds}
        dynamicQuoteIds={dynamicQuoteIds}
        onClose={() => {
          setSelectedEntry(null);
          if (searchParams.get('entry')) {
            const next = new URLSearchParams(searchParams);
            next.delete('entry');
            setSearchParams(next, { replace: true });
          }
        }}
        onUpdated={(updated) => {
          setVocabEntries((prev) =>
            prev.map((item) => (item.id === updated.id ? updated : item))
          );
          setSelectedEntry(updated);
        }}
        onDeleted={(deletedId) => {
          setVocabEntries((prev) => prev.filter((item) => item.id !== deletedId));
          setSelectedEntry(null);
        }}
      />
    </div>
  );
}
