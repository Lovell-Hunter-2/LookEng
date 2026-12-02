import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  BookOpen,
  BookmarkPlus,
  Check,
  ChevronDown,
  Search,
  Star,
  Volume2,
  X,
} from 'lucide-react';
import { ClickableEnglishText } from '../components/ClickableEnglishText';
import {
  PHRASES_LIBRARY,
  PHRASE_LEVELS,
  PHRASE_TOPICS,
  getPhrasesLibraryStats,
} from '../data/phrases';
import { playPronunciation } from '../services/audio';
import { db, markModuleItemLearned } from '../services/db';
import { recordLearningActivity } from '../services/learningActivity';
import {
  computePhraseLearningProgress,
  filterPhrases,
  formatPhraseTypeLabel,
  normalizePhraseKey,
  type PhraseStatusFilter,
} from '../services/phrasesUtils';
import {
  buildVocabEntryId,
  getAllVocabEntries,
  saveVocabularyEntry,
  toggleVocabFavorite,
  type VocabSourceRefInput,
} from '../services/vocabFlow';
import { useApp } from '../store/useApp';
import type { PhraseEntry, PhraseType, StoryLevel } from '../types';

const PAGE_SIZE = 24;

export function PhrasesPage() {
  const [searchParams] = useSearchParams();
  const pushToast = useApp((s) => s.pushToast);
  const openLookupModal = useApp((s) => s.openLookupModal);

  const stats = useMemo(() => getPhrasesLibraryStats(), []);

  const [query, setQuery] = useState(() => searchParams.get('q') || '');
  const [selectedType, setSelectedType] = useState<'all' | PhraseType>('all');
  const [selectedLevel, setSelectedLevel] = useState<'all' | StoryLevel>('all');
  const [selectedTopic, setSelectedTopic] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<PhraseStatusFilter>('all');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const [learnedIds, setLearnedIds] = useState<Set<string>>(() => new Set());
  const [savedPhraseKeys, setSavedPhraseKeys] = useState<Set<string>>(() => new Set());
  const [savedVocabIds, setSavedVocabIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    const qParam = searchParams.get('q');
    if (qParam !== null) {
      setQuery(qParam);
    }
  }, [searchParams]);

  const loadUserProgress = useCallback(async () => {
    const [progressRows, favRows, vocabEntries] = await Promise.all([
      db.moduleProgress.where('module').equals('phrase').toArray(),
      db.favorites.where('type').equals('word').toArray(),
      getAllVocabEntries(),
    ]);

    const learned = new Set<string>();
    for (const row of progressRows) {
      if (row.completed) {
        learned.add(row.itemId);
      }
    }
    setLearnedIds(learned);

    const saved = new Set<string>();
    for (const fav of favRows) {
      const w = fav.payload.word || fav.id.replace(/^word:/, '');
      const key = normalizePhraseKey(w);
      if (key) saved.add(key);
    }
    for (const entry of vocabEntries) {
      if (entry.isFavorite) {
        const key = normalizePhraseKey(entry.term);
        if (key) saved.add(key);
      }
    }
    setSavedPhraseKeys(saved);
    setSavedVocabIds(new Set(vocabEntries.map((e) => e.id)));
  }, []);

  useEffect(() => {
    void loadUserProgress();
  }, [loadUserProgress]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [query, selectedType, selectedLevel, selectedTopic, statusFilter]);

  const progress = useMemo(
    () => computePhraseLearningProgress(PHRASES_LIBRARY, learnedIds, savedPhraseKeys),
    [learnedIds, savedPhraseKeys]
  );

  const filteredEntries = useMemo(
    () =>
      filterPhrases(PHRASES_LIBRARY, {
        query,
        type: selectedType,
        level: selectedLevel,
        topic: selectedTopic,
        status: statusFilter,
        savedPhraseKeys,
        learnedIds,
      }),
    [query, selectedType, selectedLevel, selectedTopic, statusFilter, savedPhraseKeys, learnedIds]
  );

  const visibleEntries = useMemo(
    () => filteredEntries.slice(0, visibleCount),
    [filteredEntries, visibleCount]
  );

  const getPhraseSourceRef = (entry: PhraseEntry): VocabSourceRefInput => ({
    kind: 'phrase',
    sourceId: entry.id,
    label: `Phrases: ${entry.phrase}`,
    contextSnippet: entry.exampleEn.slice(0, 180),
    route: `/phrases?q=${encodeURIComponent(entry.phrase)}`,
  });

  const handleToggleFavorite = async (entry: PhraseEntry) => {
    const key = normalizePhraseKey(entry.phrase);
    const isSaved = savedPhraseKeys.has(key);
    const { isFavorite, entry: savedEntry } = await toggleVocabFavorite(entry.phrase, !isSaved, {
      type: entry.type,
      meaningVi: entry.meaningVi,
      definitionEn: entry.definitionEn,
      pronunciation: entry.ipa,
      partOfSpeech: entry.partOfSpeech || formatPhraseTypeLabel(entry.type),
      exampleEn: entry.exampleEn,
      exampleVi: entry.exampleVi,
      level: entry.level,
      topic: entry.topic,
      sourceRef: getPhraseSourceRef(entry),
      legacyCardKey: `word:${key}`,
    });

    setSavedPhraseKeys((prev) => {
      const next = new Set(prev);
      if (isFavorite) next.add(key);
      else next.delete(key);
      return next;
    });
    if (savedEntry) {
      setSavedVocabIds((prev) => new Set(prev).add(savedEntry.id));
    }
    pushToast(
      isFavorite
        ? `Đã lưu "${entry.phrase}" vào Yêu thích & Kho từ vựng`
        : `Đã bỏ "${entry.phrase}" khỏi Yêu thích`,
      isFavorite ? 'success' : 'info'
    );
  };

  const handleToggleLearned = async (entry: PhraseEntry) => {
    const nextCompleted = !learnedIds.has(entry.id);
    await markModuleItemLearned('phrase', entry.id, nextCompleted);
    if (nextCompleted) {
      void recordLearningActivity({
        activityType: 'phrase_learn',
        dedupKey: entry.id,
        label: entry.phrase,
      });
    }
    setLearnedIds((prev) => {
      const next = new Set(prev);
      if (nextCompleted) next.add(entry.id);
      else next.delete(entry.id);
      return next;
    });
    pushToast(
      nextCompleted
        ? `Đã đánh dấu đã học "${entry.phrase}"`
        : `Đã bỏ đánh dấu "${entry.phrase}"`,
      nextCompleted ? 'success' : 'info'
    );
  };

  const handleAddToReview = async (entry: PhraseEntry) => {
    const key = normalizePhraseKey(entry.phrase);
    const { entry: savedEntry, action } = await saveVocabularyEntry({
      term: entry.phrase,
      type: entry.type,
      meaningVi: entry.meaningVi,
      definitionEn: entry.definitionEn,
      pronunciation: entry.ipa,
      partOfSpeech: entry.partOfSpeech || formatPhraseTypeLabel(entry.type),
      exampleEn: entry.exampleEn,
      exampleVi: entry.exampleVi,
      level: entry.level,
      topic: entry.topic,
      sourceRef: getPhraseSourceRef(entry),
      legacyCardKey: `word:${key}`,
    });
    setSavedVocabIds((prev) => new Set(prev).add(savedEntry.id));
    pushToast(
      action === 'created'
        ? `Đã lưu "${entry.phrase}" vào Kho từ & Ôn tập`
        : `"${entry.phrase}" đã được cập nhật trong Kho từ & Ôn tập`,
      'success'
    );
  };

  const resetFilters = () => {
    setQuery('');
    setSelectedType('all');
    setSelectedLevel('all');
    setSelectedTopic('all');
    setStatusFilter('all');
  };

  const typeTabs: Array<{ id: 'all' | PhraseType; label: string; count: number }> = [
    { id: 'all', label: 'Tất cả', count: stats.totalPhrases },
    { id: 'phrasal verb', label: 'Phrasal Verbs', count: stats.byType['phrasal verb'] },
    { id: 'collocation', label: 'Collocations', count: stats.byType.collocation },
    { id: 'expression', label: 'Expressions', count: stats.byType.expression },
  ];

  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold">
            Phrases &amp; Collocations
          </h1>
          <p className="text-sm text-[var(--text-muted)]">
            Kho {stats.totalPhrases} cụm động từ, collocation và cách diễn đạt tự nhiên dùng hoàn toàn offline.
          </p>
        </div>

        <p
          data-testid="phrases-progress-summary"
          className="text-xs sm:text-sm font-semibold text-[var(--text-muted)] tabular-nums"
        >
          Đã học {progress.learned}/{progress.total} · {progress.saved} yêu thích
        </p>
      </div>

      {/* Type Filter + Search + Level/Topic/Status Controls */}
      <section className="app-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Phân loại cụm từ">
          {typeTabs.map((tab) => {
            const active = selectedType === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedType(tab.id)}
                className={`px-3.5 py-2 rounded-full text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                    : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                {tab.label} ({tab.count})
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="relative md:col-span-6">
            <Search
              className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={1.75}
            />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tìm cụm từ, nghĩa tiếng Việt, ví dụ hoặc mẫu câu..."
              aria-label="Tìm cụm từ"
              className="app-input w-full pl-10 pr-9 py-2.5 text-sm"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Xóa từ khóa tìm kiếm"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-[var(--text-muted)] hover:text-[var(--text)]"
              >
                <X className="w-4 h-4" strokeWidth={1.75} />
              </button>
            )}
          </div>

          <div className="md:col-span-3">
            <select
              value={selectedTopic}
              onChange={(e) => setSelectedTopic(e.target.value)}
              aria-label="Lọc theo chủ đề"
              className="app-input w-full px-3 py-2.5 text-sm"
            >
              <option value="all">Tất cả chủ đề ({PHRASE_TOPICS.length})</option>
              {PHRASE_TOPICS.map((topic) => (
                <option key={topic} value={topic}>
                  {topic}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as PhraseStatusFilter)}
              aria-label="Lọc theo trạng thái học"
              className="app-input w-full px-3 py-2.5 text-sm"
            >
              <option value="all">Tất cả trạng thái</option>
              <option value="unlearned">Chưa học</option>
              <option value="learned">Đã học ({progress.learned})</option>
              <option value="saved">Đã yêu thích ({progress.saved})</option>
            </select>
          </div>
        </div>

        {/* Level Filter Row */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold text-[var(--text-muted)] mr-1">Trình độ:</span>
            <button
              type="button"
              onClick={() => setSelectedLevel('all')}
              className={`px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                selectedLevel === 'all'
                  ? 'bg-[var(--lavender-deep)] text-[var(--text)]'
                  : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              Tất cả
            </button>
            {PHRASE_LEVELS.map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setSelectedLevel(lvl)}
                className={`px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  selectedLevel === lvl
                    ? 'bg-[var(--lavender-deep)] text-[var(--text)]'
                    : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                {lvl}
              </button>
            ))}
          </div>

          <p className="text-xs font-medium text-[var(--text-muted)] tabular-nums">
            Hiển thị {visibleEntries.length}/{filteredEntries.length} mục
          </p>
        </div>
      </section>

      {/* Results Grid */}
      {filteredEntries.length === 0 ? (
        <div className="app-card p-8 text-center space-y-3">
          <p className="text-sm text-[var(--text-muted)]">
            Không tìm thấy cụm từ nào khớp với bộ lọc hiện tại.
          </p>
          <button
            type="button"
            onClick={resetFilters}
            className="px-4 py-2 rounded-full bg-[var(--primary)] text-[var(--primary-text)] text-xs font-bold"
          >
            Đặt lại bộ lọc
          </button>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {visibleEntries.map((entry) => {
              const normKey = normalizePhraseKey(entry.phrase);
              const isSaved = savedPhraseKeys.has(normKey);
              const isSavedInVocab = savedVocabIds.has(buildVocabEntryId(entry.phrase));
              const isLearned = learnedIds.has(entry.id);
              const phraseSourceRef = getPhraseSourceRef(entry);
              const metaParts = [
                entry.level,
                formatPhraseTypeLabel(entry.type),
                entry.topic,
                entry.separable === true
                  ? 'Tách được'
                  : entry.separable === false
                  ? 'Không tách'
                  : null,
              ].filter(Boolean);

              return (
                <article
                  key={entry.id}
                  data-testid={`phrase-card-${entry.id}`}
                  className="app-card p-5 flex flex-col justify-between gap-3.5"
                >
                  <div className="space-y-2.5">
                    {/* Clean unboxed metadata header line */}
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-[11px] font-semibold text-[var(--text-muted)] leading-snug">
                        {metaParts.join(' · ')}
                      </p>
                      {isLearned && (
                        <span className="text-[11px] font-bold text-[var(--text)] inline-flex items-center gap-1 shrink-0">
                          <Check className="w-3.5 h-3.5 text-[var(--matcha-deep)]" strokeWidth={2.25} />
                          Đã học
                        </span>
                      )}
                    </div>

                    {/* Headword + Pronunciation */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <button
                          type="button"
                          data-word-popover-btn="true"
                          onClick={(e) =>
                            openLookupModal(entry.phrase, e.currentTarget, {
                              localTranslation: {
                                word: entry.phrase,
                                meaningVi: entry.meaningVi,
                                ipa: entry.ipa,
                                pos: formatPhraseTypeLabel(entry.type),
                                note: entry.definitionEn,
                              },
                              sourceLabel: 'Phrases & Collocations',
                              sourceRef: phraseSourceRef,
                            })
                          }
                          className="text-left font-display text-lg font-extrabold text-[var(--text)] hover:underline focus-visible:outline-2 focus-visible:outline-[var(--primary-hover)] rounded"
                        >
                          {entry.phrase}
                        </button>
                        {entry.ipa && (
                          <p className="font-mono text-xs text-[var(--text-muted)]">{entry.ipa}</p>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => void playPronunciation(null, entry.phrase, 'uk')}
                          aria-label={`Phát âm Anh-Anh ${entry.phrase}`}
                          className="px-2 py-1 rounded-full app-surface-2 hover:bg-[var(--sky)] text-[11px] font-bold inline-flex items-center gap-1 transition-colors"
                        >
                          <span>UK</span>
                          <Volume2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void playPronunciation(null, entry.phrase, 'us')}
                          aria-label={`Phát âm Anh-Mỹ ${entry.phrase}`}
                          className="px-2 py-1 rounded-full app-surface-2 hover:bg-[var(--peach)] text-[11px] font-bold inline-flex items-center gap-1 transition-colors"
                        >
                          <span>US</span>
                          <Volume2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                        </button>
                      </div>
                    </div>

                    {/* Meaning & EN Definition */}
                    <div className="space-y-1">
                      <p className="text-sm font-bold text-[var(--text)] leading-snug">
                        {entry.meaningVi}
                      </p>
                      <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                        <ClickableEnglishText
                          text={entry.definitionEn}
                          sourceLabel="Phrases & Collocations"
                          sourceRef={phraseSourceRef}
                        />
                      </p>
                    </div>

                    {/* Bilingual Example */}
                    <div className="p-3 rounded-[12px] app-surface-2 text-xs space-y-1">
                      <p className="font-semibold italic text-[var(--text)] leading-relaxed">
                        <ClickableEnglishText
                          text={entry.exampleEn}
                          sourceLabel="Phrases & Collocations"
                          sourceRef={phraseSourceRef}
                        />
                      </p>
                      <p className="text-[var(--text-muted)] leading-relaxed">{entry.exampleVi}</p>
                    </div>

                    {/* Patterns & Synonyms */}
                    {(entry.patterns?.length || entry.synonyms?.length) ? (
                      <div className="space-y-1 text-xs text-[var(--text-muted)]">
                        {entry.patterns && entry.patterns.length > 0 && (
                          <p>
                            <span className="font-semibold text-[var(--text)]">Mẫu dùng: </span>
                            {entry.patterns.join(' · ')}
                          </p>
                        )}
                        {entry.synonyms && entry.synonyms.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-[var(--text)]">Liên quan:</span>
                            {entry.synonyms.map((syn) => (
                              <button
                                key={syn}
                                type="button"
                                data-word-popover-btn="true"
                                onClick={(e) =>
                                  openLookupModal(syn, e.currentTarget, {
                                    sourceLabel: 'Phrases & Collocations',
                                    sourceRef: phraseSourceRef,
                                  })
                                }
                                className="underline hover:text-[var(--text)] font-medium"
                              >
                                {syn}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : null}
                  </div>

                  {/* Card Actions */}
                  <div className="flex flex-wrap items-center gap-2 pt-2.5 border-t border-[var(--border)]">
                    <button
                      type="button"
                      data-word-popover-btn="true"
                      onClick={(e) =>
                        openLookupModal(entry.phrase, e.currentTarget, {
                          localTranslation: {
                            word: entry.phrase,
                            meaningVi: entry.meaningVi,
                            ipa: entry.ipa,
                            pos: formatPhraseTypeLabel(entry.type),
                            note: entry.definitionEn,
                          },
                          sourceLabel: 'Phrases & Collocations',
                          sourceRef: phraseSourceRef,
                        })
                      }
                      className="px-3 py-1.5 rounded-full app-surface-2 hover:bg-[var(--sky)] text-[var(--text)] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <BookOpen className="w-3.5 h-3.5" strokeWidth={1.75} />
                      <span>Từ điển</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleToggleFavorite(entry)}
                      aria-pressed={isSaved}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                        isSaved
                          ? 'bg-[var(--butter)] text-[var(--text)]'
                          : 'app-surface-2 hover:bg-[var(--butter)]/70 text-[var(--text)]'
                      }`}
                    >
                      <Star
                        className="w-3.5 h-3.5"
                        fill={isSaved ? 'currentColor' : 'none'}
                        strokeWidth={1.75}
                      />
                      <span>{isSaved ? 'Đã thích' : 'Yêu thích'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleToggleLearned(entry)}
                      aria-pressed={isLearned}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                        isLearned
                          ? 'bg-[var(--matcha)] text-[var(--text)]'
                          : 'app-surface-2 hover:bg-[var(--matcha)]/60 text-[var(--text)]'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5" strokeWidth={2} />
                      <span>{isLearned ? 'Đã thuộc' : 'Đánh dấu học'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleAddToReview(entry)}
                      className={`px-3 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                        isSavedInVocab
                          ? 'bg-[var(--matcha)] text-[var(--text)]'
                          : 'bg-[var(--mint)] hover:bg-[var(--matcha)] text-[var(--primary-text)]'
                      }`}
                    >
                      {isSavedInVocab ? (
                        <Check className="w-3.5 h-3.5" strokeWidth={2} />
                      ) : (
                        <BookmarkPlus className="w-3.5 h-3.5" strokeWidth={1.75} />
                      )}
                      <span>{isSavedInVocab ? 'Đã lưu' : 'Lưu & Ôn tập'}</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>

          {visibleEntries.length < filteredEntries.length && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
                className="px-5 py-2.5 rounded-full app-card hover:bg-[var(--surface-2)] text-sm font-bold text-[var(--text)] inline-flex items-center gap-2 transition-colors"
              >
                <ChevronDown className="w-4 h-4" strokeWidth={2} />
                <span>
                  Xem thêm ({filteredEntries.length - visibleEntries.length} mục còn lại)
                </span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
