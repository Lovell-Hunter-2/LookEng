import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  HelpCircle,
  Layers,
  RotateCcw,
  Search,
  Shuffle,
  Star,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import { ClickableEnglishText } from './ClickableEnglishText';
import { IRREGULAR_VERBS } from '../data/vocab';
import { speakText } from '../services/audio';
import {
  clearWrongExercise,
  db,
  markModuleItemLearned,
  saveWrongExercise,
} from '../services/db';
import { recordLearningActivity } from '../services/learningActivity';
import {
  buildVerbMcQuiz,
  checkVerbFormAnswer,
  filterIrregularVerbs,
  getVerbStartingLetters,
  IRREGULAR_PATTERN_LABELS,
  type VerbMcQuestion,
} from '../services/irregularVerbUtils';
import {
  buildVocabEntryId,
  getAllVocabEntries,
  saveVocabularyEntry,
  toggleVocabFavorite,
  type VocabSourceRefInput,
} from '../services/vocabFlow';
import { useApp } from '../store/useApp';
import type { IrregularVerb, IrregularVerbPattern } from '../types';

type VerbMode = 'table' | 'flashcard' | 'quiz';
type QuizType = 'mc' | 'type';

const ALL_LETTERS = getVerbStartingLetters(IRREGULAR_VERBS);

const PATTERN_BADGE_MAP: Record<
  IrregularVerbPattern,
  { short: string; className: string }
> = {
  all_same: {
    short: 'AAA',
    className: 'bg-[var(--sky)] text-[var(--primary-text)]',
  },
  v2_v3_same: {
    short: 'ABB',
    className: 'bg-[var(--mint)] text-[var(--primary-text)]',
  },
  v1_v3_same: {
    short: 'ABA',
    className: 'bg-[var(--butter)] text-[var(--primary-text)]',
  },
  all_different: {
    short: 'ABC',
    className: 'bg-[var(--peach)] text-[var(--accent-text)]',
  },
  variants: {
    short: '2 dạng',
    className: 'bg-[var(--pink)] text-[var(--accent-text)]',
  },
};

export function IrregularVerbsSection({ initialQuery = '' }: { initialQuery?: string } = {}) {
  const pushToast = useApp((s) => s.pushToast);

  const [verbMode, setVerbMode] = useState<VerbMode>('table');

  // Filter & table state
  const [verbQuery, setVerbQuery] = useState(initialQuery);
  const [verbPattern, setVerbPattern] = useState<'all' | IrregularVerbPattern>('all');
  const [verbLetter, setVerbLetter] = useState<string>('ALL');
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [verbSortAsc, setVerbSortAsc] = useState(true);
  const [hideForms, setHideForms] = useState(false);
  const [revealedVerbs, setRevealedVerbs] = useState<Set<string>>(() => new Set());

  // Dexie-synced user progress
  const [favoriteSet, setFavoriteSet] = useState<Set<string>>(() => new Set());
  const [learnedSet, setLearnedSet] = useState<Set<string>>(() => new Set());
  const [wrongVerbKeys, setWrongVerbKeys] = useState<Set<string>>(() => new Set());
  const [savedVocabIds, setSavedVocabIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (initialQuery) {
      setVerbQuery(initialQuery);
    }
  }, [initialQuery]);

  // Flashcard state
  const [fcDeck, setFcDeck] = useState<IrregularVerb[]>(() => IRREGULAR_VERBS);
  const [fcIndex, setFcIndex] = useState(0);
  const [fcFlipped, setFcFlipped] = useState(false);

  // Quiz state
  const [quizType, setQuizType] = useState<QuizType>('mc');
  const [quizCount, setQuizCount] = useState<number>(10);
  const [mcQuestions, setMcQuestions] = useState<VerbMcQuestion[]>([]);
  const [typeQuestions, setTypeQuestions] = useState<IrregularVerb[]>([]);
  const [quizIdx, setQuizIdx] = useState(0);
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [inputV2, setInputV2] = useState('');
  const [inputV3, setInputV3] = useState('');
  const [typeSubmitted, setTypeSubmitted] = useState(false);
  const [typeV2Correct, setTypeV2Correct] = useState(false);
  const [typeV3Correct, setTypeV3Correct] = useState(false);
  const [quizScore, setQuizScore] = useState(0);
  const [quizDone, setQuizDone] = useState(false);
  const [sessionMissed, setSessionMissed] = useState<IrregularVerb[]>([]);
  const [quizSourceLabel, setQuizSourceLabel] = useState<string>('');

  const loadVerbProgress = useCallback(async () => {
    const [favs, progress, wrongs, vocabEntries] = await Promise.all([
      db.favorites.where('type').equals('word').toArray(),
      db.moduleProgress.where('module').equals('verb').toArray(),
      db.wrongExercises.where('module').equals('verb').toArray(),
      getAllVocabEntries(),
    ]);

    const favKeys = new Set(
      favs
        .map((f) => (f.payload.word || f.id.replace(/^word:/, '')).toLowerCase())
        .filter(Boolean)
    );
    for (const entry of vocabEntries) {
      if (entry.isFavorite) {
        favKeys.add(entry.normalizedTerm);
      }
    }
    setFavoriteSet(favKeys);
    setLearnedSet(new Set(progress.filter((p) => p.completed).map((p) => p.itemId)));
    setWrongVerbKeys(new Set(wrongs.map((w) => w.exerciseId.replace(/^verb:/, ''))));
    setSavedVocabIds(new Set(vocabEntries.map((e) => e.id)));
  }, []);

  useEffect(() => {
    void loadVerbProgress();
  }, [loadVerbProgress]);

  const filteredVerbs = useMemo(
    () =>
      filterIrregularVerbs(IRREGULAR_VERBS, {
        query: verbQuery,
        pattern: verbPattern,
        letter: verbLetter,
        onlyFavorites,
        favoriteSet,
        sortAsc: verbSortAsc,
      }),
    [verbQuery, verbPattern, verbLetter, onlyFavorites, favoriteSet, verbSortAsc]
  );

  // Sync flashcard deck whenever filters change
  useEffect(() => {
    const base = filteredVerbs.length > 0 ? filteredVerbs : IRREGULAR_VERBS;
    setFcDeck(base);
    setFcIndex(0);
    setFcFlipped(false);
  }, [filteredVerbs]);

  const startQuiz = useCallback(
    (customPool?: IrregularVerb[], overrideType?: QuizType, overrideCount?: number, label = '') => {
      const targetType = overrideType ?? quizType;
      const targetCount = overrideCount ?? quizCount;
      const sourcePool =
        customPool && customPool.length > 0
          ? customPool
          : filteredVerbs.length > 0
            ? filteredVerbs
            : IRREGULAR_VERBS;

      setQuizIdx(0);
      setSelectedOption(null);
      setInputV2('');
      setInputV3('');
      setTypeSubmitted(false);
      setTypeV2Correct(false);
      setTypeV3Correct(false);
      setQuizScore(0);
      setQuizDone(false);
      setSessionMissed([]);
      setQuizSourceLabel(label);

      if (targetType === 'mc') {
        const questions = buildVerbMcQuiz(sourcePool, IRREGULAR_VERBS, targetCount);
        setMcQuestions(questions);
        setTypeQuestions([]);
      } else {
        const picked = [...sourcePool]
          .sort(() => Math.random() - 0.5)
          .slice(0, Math.min(targetCount, sourcePool.length));
        setTypeQuestions(picked);
        setMcQuestions([]);
      }
    },
    [filteredVerbs, quizCount, quizType]
  );

  useEffect(() => {
    if (verbMode === 'quiz' && mcQuestions.length === 0 && typeQuestions.length === 0) {
      startQuiz();
    }
  }, [verbMode, mcQuestions.length, typeQuestions.length, startQuiz]);

  useEffect(() => {
    if (verbMode !== 'table' || quizDone) {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    }
  }, [verbMode, quizDone]);

  const getVerbSourceRef = (v: IrregularVerb): VocabSourceRefInput => ({
    kind: 'irregular-verb',
    sourceId: v.v1,
    label: `Động từ bất quy tắc: ${v.v1}`,
    contextSnippet: `${v.v1} – ${v.v2} – ${v.v3}: ${v.meaningVi}`,
    route: `/vocab?tab=irregular&q=${encodeURIComponent(v.v1)}`,
  });

  const handleToggleFavorite = async (v: IrregularVerb) => {
    const key = v.v1.toLowerCase();
    const nextFav = !favoriteSet.has(key);
    const { isFavorite, entry } = await toggleVocabFavorite(v.v1, nextFav, {
      type: 'word',
      meaningVi: v.meaningVi,
      pronunciation: v.ipa,
      partOfSpeech: `động từ (${v.v1} – ${v.v2} – ${v.v3})`,
      exampleEn: v.example?.en,
      exampleVi: v.example?.vi,
      topic: 'Động từ bất quy tắc',
      sourceRef: getVerbSourceRef(v),
      legacyCardKey: `irreg:${v.v1}`,
    });

    setFavoriteSet((prev) => {
      const next = new Set(prev);
      if (isFavorite) next.add(key);
      else next.delete(key);
      return next;
    });
    if (entry) {
      setSavedVocabIds((prev) => new Set(prev).add(entry.id));
    }
    pushToast(
      isFavorite
        ? `Đã lưu "${v.v1}" vào Yêu thích & Kho từ vựng`
        : `Đã bỏ "${v.v1}" khỏi Yêu thích`,
      isFavorite ? 'success' : 'info'
    );
  };

  const handleToggleLearned = async (v: IrregularVerb, nextValue?: boolean) => {
    const target = nextValue ?? !learnedSet.has(v.v1);
    await markModuleItemLearned('verb', v.v1, target);
    if (target) {
      void recordLearningActivity({
        activityType: 'verb_learn',
        dedupKey: v.v1,
        label: v.v1,
      });
    }
    setLearnedSet((prev) => {
      const next = new Set(prev);
      if (target) next.add(v.v1);
      else next.delete(v.v1);
      return next;
    });
  };

  const handleAddVerbCard = async (v: IrregularVerb) => {
    const { entry, action } = await saveVocabularyEntry({
      term: v.v1,
      type: 'word',
      meaningVi: v.meaningVi,
      pronunciation: v.ipa,
      partOfSpeech: `động từ (${v.v1} – ${v.v2} – ${v.v3})`,
      exampleEn: v.example?.en,
      exampleVi: v.example?.vi,
      topic: 'Động từ bất quy tắc',
      sourceRef: getVerbSourceRef(v),
      legacyCardKey: `irreg:${v.v1}`,
    });
    setSavedVocabIds((prev) => new Set(prev).add(entry.id));
    pushToast(
      action === 'created'
        ? `Đã lưu "${v.v1}" vào Kho từ & Ôn tập`
        : `"${v.v1}" đã được cập nhật trong Kho từ & Ôn tập`,
      'success'
    );
  };

  const handleBatchAddToSm2 = async () => {
    const slice = filteredVerbs.slice(0, 25);
    if (slice.length === 0) {
      pushToast('Không có động từ phù hợp để thêm', 'danger');
      return;
    }
    let added = 0;
    const newlySavedIds: string[] = [];
    for (const v of slice) {
      const { entry, action } = await saveVocabularyEntry({
        term: v.v1,
        type: 'word',
        meaningVi: v.meaningVi,
        pronunciation: v.ipa,
        partOfSpeech: `động từ (${v.v1} – ${v.v2} – ${v.v3})`,
        exampleEn: v.example?.en,
        exampleVi: v.example?.vi,
        topic: 'Động từ bất quy tắc',
        sourceRef: getVerbSourceRef(v),
        legacyCardKey: `irreg:${v.v1}`,
      });
      newlySavedIds.push(entry.id);
      if (action === 'created') added += 1;
    }
    setSavedVocabIds((prev) => {
      const next = new Set(prev);
      for (const id of newlySavedIds) next.add(id);
      return next;
    });
    pushToast(
      added > 0
        ? `Đã lưu ${added} động từ mới vào Kho từ & Ôn tập (SM-2)`
        : `${slice.length} động từ đang chọn đã có trong Kho từ & Ôn tập`,
      'success'
    );
  };

  const toggleRevealVerb = (v1: string) => {
    setRevealedVerbs((prev) => {
      const next = new Set(prev);
      if (next.has(v1)) next.delete(v1);
      else next.add(v1);
      return next;
    });
  };

  const resetFilters = () => {
    setVerbQuery('');
    setVerbPattern('all');
    setVerbLetter('ALL');
    setOnlyFavorites(false);
  };

  const hasActiveFilters =
    verbQuery.trim().length > 0 ||
    verbPattern !== 'all' ||
    verbLetter !== 'ALL' ||
    onlyFavorites;

  // Flashcard handlers
  const activeCard = fcDeck[fcIndex] || IRREGULAR_VERBS[0];

  const handleShuffleDeck = () => {
    const base = filteredVerbs.length > 0 ? filteredVerbs : IRREGULAR_VERBS;
    setFcDeck([...base].sort(() => Math.random() - 0.5));
    setFcIndex(0);
    setFcFlipped(false);
    pushToast('Đã xáo trộn bộ flashcard', 'info');
  };

  const handleFcNext = () => {
    setFcFlipped(false);
    setFcIndex((i) => (i + 1) % fcDeck.length);
  };

  const handleFcPrev = () => {
    setFcFlipped(false);
    setFcIndex((i) => (i - 1 + fcDeck.length) % fcDeck.length);
  };

  const handleFcMarkNeedsReview = async () => {
    if (!activeCard) return;
    await handleToggleLearned(activeCard, false);
    setFcFlipped(false);
    if (fcDeck.length > 3) {
      const nextDeck = [...fcDeck];
      const [removed] = nextDeck.splice(fcIndex, 1);
      const insertAt = Math.min(fcIndex + 3, nextDeck.length);
      nextDeck.splice(insertAt, 0, removed);
      setFcDeck(nextDeck);
      setFcIndex((i) => (i >= nextDeck.length ? 0 : i));
    } else {
      setFcIndex((i) => (i + 1) % fcDeck.length);
    }
    pushToast(`Sẽ lặp lại "${activeCard.v1}" sau vài thẻ`, 'info');
  };

  const handleFcMarkKnown = async () => {
    if (!activeCard) return;
    await handleToggleLearned(activeCard, true);
    handleFcNext();
    pushToast(`Đã đánh dấu thuộc "${activeCard.v1}"`, 'success');
  };

  // Quiz handlers
  const totalQuizQuestions = quizType === 'mc' ? mcQuestions.length : typeQuestions.length;
  const currentMc = quizType === 'mc' ? mcQuestions[quizIdx] : undefined;
  const currentTypeVerb = quizType === 'type' ? typeQuestions[quizIdx] : undefined;

  const recordQuizOutcome = async (verb: IrregularVerb, isCorrect: boolean, userAns: string) => {
    const exerciseId = `verb:${verb.v1}`;
    if (isCorrect) {
      setQuizScore((s) => s + 1);
      await clearWrongExercise(exerciseId);
      setWrongVerbKeys((prev) => {
        const next = new Set(prev);
        next.delete(verb.v1);
        return next;
      });
      await handleToggleLearned(verb, true);
    } else {
      setSessionMissed((prev) => (prev.some((x) => x.v1 === verb.v1) ? prev : [...prev, verb]));
      await saveWrongExercise({
        module: 'verb',
        topicId: verb.patternGroup || 'all_different',
        exerciseId,
        question: `${verb.v1} (${verb.meaningVi})`,
        userAnswer: userAns || '(Bỏ trống)',
        correctAnswer: `${verb.v2} · ${verb.v3}`,
        explanation: verb.example ? `${verb.example.en} — ${verb.example.vi}` : verb.meaningVi,
      });
      setWrongVerbKeys((prev) => {
        const next = new Set(prev);
        next.add(verb.v1);
        return next;
      });
    }
  };

  const handleSelectMcOption = async (option: string) => {
    if (!currentMc || selectedOption !== null) return;
    setSelectedOption(option);
    const isCorrect = option === currentMc.correct;
    await recordQuizOutcome(currentMc.verb, isCorrect, option);
  };

  const handleSubmitTypeAnswer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentTypeVerb || typeSubmitted) return;
    const v2Ok = checkVerbFormAnswer(currentTypeVerb.v2, inputV2);
    const v3Ok = checkVerbFormAnswer(currentTypeVerb.v3, inputV3);
    setTypeV2Correct(v2Ok);
    setTypeV3Correct(v3Ok);
    setTypeSubmitted(true);
    await recordQuizOutcome(
      currentTypeVerb,
      v2Ok && v3Ok,
      `${inputV2.trim() || '_'} · ${inputV3.trim() || '_'}`
    );
  };

  const handleQuizNext = () => {
    if (quizIdx + 1 >= totalQuizQuestions) {
      setQuizDone(true);
      return;
    }
    setQuizIdx((i) => i + 1);
    setSelectedOption(null);
    setInputV2('');
    setInputV3('');
    setTypeSubmitted(false);
    setTypeV2Correct(false);
    setTypeV3Correct(false);
  };

  const handlePracticeSavedWrongVerbs = () => {
    const pool = IRREGULAR_VERBS.filter((v) => wrongVerbKeys.has(v.v1));
    if (pool.length === 0) return;
    startQuiz(pool, quizType, Math.max(pool.length, 10), `Ôn ${pool.length} động từ hay sai`);
  };

  return (
    <section className="space-y-4">
      {/* Sub-mode Switcher + Progress Summary */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Chế độ học động từ bất quy tắc"
          className="inline-flex flex-wrap gap-1 p-1 rounded-[16px] sm:rounded-full app-surface-2"
        >
          {[
            { id: 'table' as const, label: `Bảng tra cứu (${IRREGULAR_VERBS.length})`, icon: BookOpen },
            { id: 'flashcard' as const, label: 'Flashcard', icon: Layers },
            { id: 'quiz' as const, label: 'Quiz V1 → V2 → V3', icon: HelpCircle },
          ].map((m) => {
            const Icon = m.icon;
            return (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={verbMode === m.id}
                onClick={() => setVerbMode(m.id)}
                className={`px-3.5 py-1.5 rounded-full text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  verbMode === m.id
                    ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" strokeWidth={1.75} />
                {m.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="px-3 py-1.5 rounded-full bg-[var(--mint)] text-[var(--primary-text)] font-semibold tabular-nums">
            Đã thuộc: {learnedSet.size} / {IRREGULAR_VERBS.length}
          </span>
          <span className="px-3 py-1.5 rounded-full app-surface-2 text-[var(--text-muted)] font-semibold tabular-nums">
            Yêu thích: {favoriteSet.size}
          </span>
        </div>
      </div>

      {/* Shared Search & Filter Panel */}
      <div className="app-card p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[220px]">
            <Search
              className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2"
              strokeWidth={1.75}
            />
            <input
              type="text"
              value={verbQuery}
              onChange={(e) => setVerbQuery(e.target.value)}
              placeholder="Tìm V1, V2, V3, IPA hoặc nghĩa tiếng Việt..."
              aria-label="Tìm động từ bất quy tắc"
              className="app-input w-full pl-10 pr-9 py-2 text-sm"
            />
            {verbQuery && (
              <button
                type="button"
                onClick={() => setVerbQuery('')}
                aria-label="Xóa từ khóa"
                className="p-1 rounded-full hover:bg-[var(--surface-2)] absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
            )}
          </div>

          <select
            value={verbPattern}
            onChange={(e) => setVerbPattern(e.target.value as 'all' | IrregularVerbPattern)}
            aria-label="Lọc theo nhóm biến đổi"
            className="app-input px-3 py-2 text-xs sm:text-sm font-semibold"
          >
            {(Object.keys(IRREGULAR_PATTERN_LABELS) as Array<'all' | IrregularVerbPattern>).map(
              (key) => (
                <option key={key} value={key}>
                  {IRREGULAR_PATTERN_LABELS[key]}
                </option>
              )
            )}
          </select>

          <button
            type="button"
            onClick={() => setOnlyFavorites((v) => !v)}
            aria-pressed={onlyFavorites}
            className={`px-3.5 py-2 rounded-full border text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors ${
              onlyFavorites
                ? 'bg-[var(--butter)] border-[var(--primary-hover)] text-[var(--primary-text)]'
                : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            <Star
              className="w-3.5 h-3.5"
              strokeWidth={1.75}
              fill={onlyFavorites ? 'currentColor' : 'none'}
            />
            Yêu thích
          </button>

          {verbMode === 'table' && (
            <>
              <button
                type="button"
                onClick={() => {
                  setHideForms((v) => !v);
                  setRevealedVerbs(new Set());
                }}
                aria-pressed={hideForms}
                className={`px-3.5 py-2 rounded-full border text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  hideForms
                    ? 'bg-[var(--accent)] border-[var(--primary-hover)] text-[var(--accent-text)]'
                    : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                {hideForms ? (
                  <Eye className="w-3.5 h-3.5" strokeWidth={1.75} />
                ) : (
                  <EyeOff className="w-3.5 h-3.5" strokeWidth={1.75} />
                )}
                {hideForms ? 'Đang ẩn V2/V3' : 'Ẩn V2/V3'}
              </button>

              <button
                type="button"
                onClick={() => setVerbSortAsc((v) => !v)}
                className="px-3.5 py-2 rounded-full app-surface-2 text-xs sm:text-sm font-semibold"
              >
                {verbSortAsc ? 'A → Z' : 'Z → A'}
              </button>
            </>
          )}
        </div>

        {/* A-Z Letter Filter Row */}
        <div className="flex items-center gap-1 flex-wrap pt-1">
          <button
            type="button"
            onClick={() => setVerbLetter('ALL')}
            className={`px-2.5 py-1 rounded-full text-xs font-bold transition-colors ${
              verbLetter === 'ALL'
                ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            Tất cả
          </button>
          {ALL_LETTERS.map((ch) => (
            <button
              key={ch}
              type="button"
              onClick={() => setVerbLetter(ch)}
              className={`min-w-[28px] px-2 py-1 rounded-full text-xs font-bold transition-colors ${
                verbLetter === ch
                  ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                  : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              {ch}
            </button>
          ))}
        </div>

        {/* Result Count & Batch Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border)]/60 text-xs">
          <div className="flex items-center gap-2 text-[var(--text-muted)]">
            <span className="tabular-nums font-semibold">
              Hiển thị {filteredVerbs.length} / {IRREGULAR_VERBS.length} động từ
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="underline font-semibold text-[var(--primary-text)] hover:opacity-80"
              >
                Xóa bộ lọc
              </button>
            )}
          </div>
          {verbMode === 'table' && filteredVerbs.length > 0 && (
            <button
              type="button"
              onClick={() => void handleBatchAddToSm2()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[var(--mint)] hover:bg-[var(--primary)] text-[var(--primary-text)] font-semibold transition-colors"
            >
              <Layers className="w-3.5 h-3.5" strokeWidth={1.75} />
              Lưu {Math.min(25, filteredVerbs.length)} từ vào SM-2
            </button>
          )}
        </div>
      </div>

      {/* MODE 1: TABLE & MOBILE CARDS */}
      {verbMode === 'table' &&
        (filteredVerbs.length === 0 ? (
          <div className="app-card p-8 text-center space-y-3">
            <p className="text-sm text-[var(--text-muted)]">
              Không tìm thấy động từ phù hợp với bộ lọc hiện tại.
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="px-4 py-2 rounded-full bg-[var(--primary)] text-[var(--primary-text)] text-xs font-bold"
              >
                Đặt lại bộ lọc
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block app-card overflow-hidden">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border)] bg-[var(--surface-2)] text-xs font-bold text-[var(--text-muted)]">
                    <th className="py-3 px-4">V1 (Nguyên mẫu)</th>
                    <th className="py-3 px-4">V2 (Quá khứ)</th>
                    <th className="py-3 px-4">V3 (Phân từ)</th>
                    <th className="py-3 px-4">Nghĩa &amp; Ví dụ</th>
                    <th className="py-3 px-4 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredVerbs.map((v) => {
                    const isFav = favoriteSet.has(v.v1.toLowerCase());
                    const isLearned = learnedSet.has(v.v1);
                    const isSavedInVocab = savedVocabIds.has(buildVocabEntryId(v.v1));
                    const isHidden = hideForms && !revealedVerbs.has(v.v1);
                    const badge = v.patternGroup ? PATTERN_BADGE_MAP[v.patternGroup] : null;
                    const verbSourceRef = getVerbSourceRef(v);

                    return (
                      <tr
                        key={v.v1}
                        className="border-b border-[var(--border)]/60 last:border-b-0 hover:bg-[var(--surface-2)]/50 text-sm align-top"
                      >
                        <td className="py-3 px-4">
                          <div className="flex items-start gap-2">
                            <button
                              type="button"
                              onClick={() => speakText(v.v1, 'us')}
                              aria-label={`Phát âm ${v.v1}`}
                              className="p-1.5 rounded-full app-surface-2 hover:bg-[var(--sky)]/60 shrink-0 mt-0.5"
                            >
                              <Volume2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                            </button>
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-bold">{v.v1}</span>
                                {badge && (
                                  <span
                                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${badge.className}`}
                                  >
                                    {badge.short}
                                  </span>
                                )}
                              </div>
                              {v.ipa && (
                                <p className="font-mono text-xs text-[var(--text-muted)]">{v.ipa}</p>
                              )}
                            </div>
                          </div>
                        </td>

                        <td className="py-3 px-4 font-mono text-xs sm:text-sm">
                          {isHidden ? (
                            <button
                              type="button"
                              onClick={() => toggleRevealVerb(v.v1)}
                              className="px-3 py-1 rounded-full app-surface-2 text-xs text-[var(--text-muted)] hover:text-[var(--text)]"
                            >
                              Hiện V2
                            </button>
                          ) : (
                            v.v2
                          )}
                        </td>

                        <td className="py-3 px-4 font-mono text-xs sm:text-sm">
                          {isHidden ? (
                            <button
                              type="button"
                              onClick={() => toggleRevealVerb(v.v1)}
                              className="px-3 py-1 rounded-full app-surface-2 text-xs text-[var(--text-muted)] hover:text-[var(--text)]"
                            >
                              Hiện V3
                            </button>
                          ) : (
                            v.v3
                          )}
                        </td>

                        <td className="py-3 px-4 max-w-[340px]">
                          <p className="font-medium">{v.meaningVi}</p>
                          {v.example && (
                            <div className="mt-1 text-xs text-[var(--text-muted)] flex items-start gap-1.5">
                              <button
                                type="button"
                                onClick={() => speakText(v.example!.en, 'us')}
                                aria-label={`Nghe ví dụ ${v.v1}`}
                                className="p-0.5 rounded hover:text-[var(--text)] shrink-0 mt-0.5"
                              >
                                <Volume2 className="w-3 h-3" strokeWidth={1.75} />
                              </button>
                              <div>
                                <p className="italic">
                                  <ClickableEnglishText
                                    text={v.example.en}
                                    sourceLabel="Động từ bất quy tắc"
                                    sourceRef={verbSourceRef}
                                  />
                                </p>
                                <p>{v.example.vi}</p>
                              </div>
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleToggleLearned(v)}
                              aria-label={isLearned ? `Bỏ đánh dấu đã thuộc ${v.v1}` : `Đánh dấu đã thuộc ${v.v1}`}
                              title={isLearned ? 'Đã thuộc' : 'Đánh dấu đã thuộc'}
                              className={`p-1.5 rounded-full border transition-colors ${
                                isLearned
                                  ? 'bg-[var(--mint)] border-[var(--primary-hover)] text-[var(--primary-text)]'
                                  : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
                              }`}
                            >
                              <Check className="w-3.5 h-3.5" strokeWidth={2} />
                            </button>

                            <button
                              type="button"
                              onClick={() => void handleToggleFavorite(v)}
                              aria-label={isFav ? `Bỏ yêu thích ${v.v1}` : `Yêu thích ${v.v1}`}
                              title={isFav ? 'Bỏ yêu thích' : 'Lưu vào Yêu thích'}
                              className={`p-1.5 rounded-full border transition-colors ${
                                isFav
                                  ? 'bg-[var(--butter)] border-[var(--primary-hover)] text-[var(--primary-text)]'
                                  : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
                              }`}
                            >
                              <Star
                                className="w-3.5 h-3.5"
                                strokeWidth={1.75}
                                fill={isFav ? 'currentColor' : 'none'}
                              />
                            </button>

                            <button
                              type="button"
                              onClick={() => void handleAddVerbCard(v)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-semibold ${
                                isSavedInVocab
                                  ? 'bg-[var(--matcha)] text-[var(--text)]'
                                  : 'app-surface-2 hover:bg-[var(--mint)]'
                              }`}
                            >
                              {isSavedInVocab ? (
                                <Check className="w-3.5 h-3.5" strokeWidth={2} />
                              ) : (
                                <Layers className="w-3.5 h-3.5" strokeWidth={1.75} />
                              )}
                              {isSavedInVocab ? 'Đã lưu' : 'SM-2'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden space-y-3">
              {filteredVerbs.map((v) => {
                const isFav = favoriteSet.has(v.v1.toLowerCase());
                const isLearned = learnedSet.has(v.v1);
                const isSavedInVocab = savedVocabIds.has(buildVocabEntryId(v.v1));
                const isHidden = hideForms && !revealedVerbs.has(v.v1);
                const badge = v.patternGroup ? PATTERN_BADGE_MAP[v.patternGroup] : null;
                const verbSourceRef = getVerbSourceRef(v);

                return (
                  <div key={v.v1} className="app-card p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() => speakText(v.v1, 'us')}
                          aria-label={`Phát âm ${v.v1}`}
                          className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-full app-surface-2"
                        >
                          <Volume2 className="w-4 h-4" strokeWidth={1.75} />
                        </button>
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className="text-lg font-extrabold font-display">{v.v1}</span>
                            {badge && (
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${badge.className}`}
                              >
                                {badge.short}
                              </span>
                            )}
                          </div>
                          {v.ipa && (
                            <p className="font-mono text-xs text-[var(--text-muted)]">{v.ipa}</p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleToggleLearned(v)}
                          aria-label={`Đã thuộc ${v.v1}`}
                          className={`min-w-[34px] min-h-[34px] flex items-center justify-center rounded-full border ${
                            isLearned
                              ? 'bg-[var(--mint)] border-[var(--primary-hover)] text-[var(--primary-text)]'
                              : 'app-surface-2 text-[var(--text-muted)]'
                          }`}
                        >
                          <Check className="w-4 h-4" strokeWidth={2} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleFavorite(v)}
                          aria-label={`Yêu thích ${v.v1}`}
                          className={`min-w-[34px] min-h-[34px] flex items-center justify-center rounded-full border ${
                            isFav
                              ? 'bg-[var(--butter)] border-[var(--primary-hover)] text-[var(--primary-text)]'
                              : 'app-surface-2 text-[var(--text-muted)]'
                          }`}
                        >
                          <Star
                            className="w-4 h-4"
                            strokeWidth={1.75}
                            fill={isFav ? 'currentColor' : 'none'}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleAddVerbCard(v)}
                          className={`px-2.5 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1 ${
                            isSavedInVocab
                              ? 'bg-[var(--matcha)] text-[var(--text)]'
                              : 'app-surface-2'
                          }`}
                        >
                          {isSavedInVocab ? (
                            <Check className="w-3.5 h-3.5" strokeWidth={2} />
                          ) : (
                            <Layers className="w-3.5 h-3.5" strokeWidth={1.75} />
                          )}
                          {isSavedInVocab ? 'Đã lưu' : 'SM-2'}
                        </button>
                      </div>
                    </div>

                    {isHidden ? (
                      <button
                        type="button"
                        onClick={() => toggleRevealVerb(v.v1)}
                        className="px-3.5 py-1.5 rounded-full app-surface-2 text-xs font-semibold text-[var(--text-muted)]"
                      >
                        Nhấn để hiện V2 &amp; V3
                      </button>
                    ) : (
                      <p className="text-xs font-mono text-[var(--text-muted)]">
                        V2: <strong className="text-[var(--text)]">{v.v2}</strong> · V3:{' '}
                        <strong className="text-[var(--text)]">{v.v3}</strong>
                      </p>
                    )}

                    <p className="text-sm font-medium">{v.meaningVi}</p>

                    {v.example && (
                      <div className="p-2.5 rounded-[16px] bg-[var(--surface-2)]/60 text-xs text-[var(--text-muted)] flex items-start gap-2">
                        <button
                          type="button"
                          onClick={() => speakText(v.example!.en, 'us')}
                          aria-label={`Nghe ví dụ ${v.v1}`}
                          className="p-1 rounded-full app-surface-2 shrink-0"
                        >
                          <Volume2 className="w-3 h-3" strokeWidth={1.75} />
                        </button>
                        <div>
                          <p className="italic text-[var(--text)]">
                            <ClickableEnglishText
                              text={v.example.en}
                              sourceLabel="Động từ bất quy tắc"
                              sourceRef={verbSourceRef}
                            />
                          </p>
                          <p className="mt-0.5">{v.example.vi}</p>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        ))}

      {/* MODE 2: IN-TAB FLASHCARD */}
      {verbMode === 'flashcard' && activeCard && (
        <div className="space-y-4">
          {filteredVerbs.length === 0 && (
            <div className="p-3 rounded-[16px] bg-[var(--butter)] text-[var(--primary-text)] text-xs font-medium">
              Bộ lọc hiện tại không có động từ nào, đang hiển thị toàn bộ {IRREGULAR_VERBS.length} động từ.
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-sm font-semibold text-[var(--text-muted)] tabular-nums">
              Thẻ {fcIndex + 1} / {fcDeck.length}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleShuffleDeck}
                className="px-3.5 py-1.5 rounded-full app-surface-2 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Shuffle className="w-3.5 h-3.5" strokeWidth={1.75} />
                Xáo trộn
              </button>
              <button
                type="button"
                onClick={() => void handleToggleFavorite(activeCard)}
                className={`px-3.5 py-1.5 rounded-full border text-xs font-semibold inline-flex items-center gap-1.5 ${
                  favoriteSet.has(activeCard.v1.toLowerCase())
                    ? 'bg-[var(--butter)] border-[var(--primary-hover)] text-[var(--primary-text)]'
                    : 'app-surface-2 text-[var(--text-muted)]'
                }`}
              >
                <Star
                  className="w-3.5 h-3.5"
                  strokeWidth={1.75}
                  fill={favoriteSet.has(activeCard.v1.toLowerCase()) ? 'currentColor' : 'none'}
                />
                {favoriteSet.has(activeCard.v1.toLowerCase()) ? 'Đã thích' : 'Yêu thích'}
              </button>
            </div>
          </div>

          <div
            role="button"
            tabIndex={0}
            onClick={() => setFcFlipped((f) => !f)}
            onKeyDown={(e) => {
              if (e.key === ' ' || e.key === 'Enter') {
                e.preventDefault();
                setFcFlipped((f) => !f);
              }
            }}
            aria-label="Nhấn để lật thẻ động từ bất quy tắc"
            className="app-card p-6 sm:p-10 min-h-[280px] flex flex-col items-center justify-center text-center cursor-pointer select-none transition-colors hover:border-[var(--primary-hover)] space-y-4"
          >
            <div className="flex items-center gap-2">
              {activeCard.patternGroup && (
                <span
                  className={`px-3 py-1 rounded-full text-xs font-bold ${
                    PATTERN_BADGE_MAP[activeCard.patternGroup].className
                  }`}
                >
                  {IRREGULAR_PATTERN_LABELS[activeCard.patternGroup]}
                </span>
              )}
              {learnedSet.has(activeCard.v1) && (
                <span className="px-2.5 py-1 rounded-full bg-[var(--mint)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                  Đã thuộc
                </span>
              )}
            </div>

            {!fcFlipped ? (
              <>
                <div className="flex items-center gap-3">
                  <h2 className="font-display text-3xl sm:text-5xl font-extrabold">
                    {activeCard.v1}
                  </h2>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      speakText(activeCard.v1, 'us');
                    }}
                    aria-label={`Phát âm ${activeCard.v1}`}
                    className="min-w-[40px] min-h-[40px] rounded-full app-surface-2 hover:bg-[var(--sky)] flex items-center justify-center"
                  >
                    <Volume2 className="w-4 h-4" strokeWidth={1.75} />
                  </button>
                </div>
                {activeCard.ipa && (
                  <p className="font-mono text-base text-[var(--text-muted)]">{activeCard.ipa}</p>
                )}
                <p className="text-xs text-[var(--text-muted)] pt-3">
                  Nhấn thẻ hoặc phím Space để xem V2 · V3 · Nghĩa tiếng Việt
                </p>
              </>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-3 sm:gap-5 w-full max-w-[520px]">
                  <div className="p-3 rounded-[16px] app-surface-2">
                    <p className="text-[11px] font-bold text-[var(--text-muted)]">V1</p>
                    <p className="font-mono text-base sm:text-lg font-extrabold mt-0.5">
                      {activeCard.v1}
                    </p>
                  </div>
                  <div className="p-3 rounded-[16px] bg-[var(--matcha)] border border-[#84B68C] text-[var(--text)]">
                    <p className="text-[11px] font-bold">V2</p>
                    <p className="font-mono text-base sm:text-lg font-extrabold mt-0.5">
                      {activeCard.v2}
                    </p>
                  </div>
                  <div className="p-3 rounded-[16px] bg-[var(--sky)] border border-[#92B9DC] text-[var(--text)]">
                    <p className="text-[11px] font-bold">V3</p>
                    <p className="font-mono text-base sm:text-lg font-extrabold mt-0.5">
                      {activeCard.v3}
                    </p>
                  </div>
                </div>

                <p className="text-lg sm:text-xl font-bold pt-1">{activeCard.meaningVi}</p>

                {activeCard.example && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="w-full max-w-[560px] p-3.5 rounded-[16px] app-surface-2 text-left flex items-start justify-between gap-2"
                  >
                    <div className="text-sm space-y-0.5">
                      <p className="font-medium">
                        <ClickableEnglishText
                          text={activeCard.example.en}
                          stopPropagation
                          sourceLabel="Động từ bất quy tắc"
                          sourceRef={getVerbSourceRef(activeCard)}
                        />
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">{activeCard.example.vi}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => speakText(activeCard.example!.en, 'us')}
                      aria-label="Nghe câu ví dụ"
                      className="min-w-[34px] min-h-[34px] rounded-full bg-[var(--surface)] border border-[var(--border)] flex items-center justify-center shrink-0"
                    >
                      <Volume2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    const v2Speak = activeCard.v2.split('/')[0].trim();
                    const v3Speak = activeCard.v3.split('/')[0].trim();
                    speakText(`${activeCard.v1}, ${v2Speak}, ${v3Speak}`, 'us');
                  }}
                  className="px-3.5 py-1.5 rounded-full app-surface-2 hover:bg-[var(--sky)]/50 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Volume2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                  Nghe V1 – V2 – V3
                </button>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={handleFcPrev}
              className="px-4 py-2 rounded-full app-surface-2 text-xs sm:text-sm font-semibold inline-flex items-center gap-1"
            >
              <ChevronLeft className="w-4 h-4" strokeWidth={1.75} />
              Trước
            </button>
            <button
              type="button"
              onClick={() => void handleFcMarkNeedsReview()}
              className="px-4 py-2 rounded-full bg-[var(--accent)] text-[var(--accent-text)] text-xs sm:text-sm font-bold"
            >
              Chưa thuộc (lặp lại)
            </button>
            <button
              type="button"
              onClick={() => void handleFcMarkKnown()}
              className="px-4 py-2 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)] text-xs sm:text-sm font-bold inline-flex items-center gap-1.5"
            >
              <Check className="w-4 h-4" strokeWidth={2} />
              Đã thuộc
            </button>
            <button
              type="button"
              onClick={() => void handleAddVerbCard(activeCard)}
              className="px-4 py-2 rounded-full app-surface-2 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5"
            >
              <Layers className="w-4 h-4" strokeWidth={1.75} />
              Lưu SM-2
            </button>
            <button
              type="button"
              onClick={handleFcNext}
              className="px-4 py-2 rounded-full app-surface-2 text-xs sm:text-sm font-semibold inline-flex items-center gap-1"
            >
              Tiếp
              <ChevronRight className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>
      )}

      {/* MODE 3: IN-TAB QUIZ */}
      {verbMode === 'quiz' && (
        <div className="space-y-4">
          {/* Quiz Controls */}
          <div className="app-card p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex p-1 rounded-full app-surface-2">
                {[
                  { id: 'mc' as const, label: 'Trắc nghiệm (4 lựa chọn)' },
                  { id: 'type' as const, label: 'Tự điền V2 & V3' },
                ].map((qt) => (
                  <button
                    key={qt.id}
                    type="button"
                    onClick={() => {
                      setQuizType(qt.id);
                      startQuiz(undefined, qt.id, quizCount);
                    }}
                    className={`px-3 py-1 rounded-full text-xs font-bold transition-colors ${
                      quizType === qt.id
                        ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {qt.label}
                  </button>
                ))}
              </div>

              <div className="inline-flex p-1 rounded-full app-surface-2">
                {[10, 20].map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => {
                      setQuizCount(cnt);
                      startQuiz(undefined, quizType, cnt);
                    }}
                    className={`px-2.5 py-1 rounded-full text-xs font-bold transition-colors ${
                      quizCount === cnt
                        ? 'bg-[var(--mint)] text-[var(--primary-text)]'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {cnt} câu
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {wrongVerbKeys.size > 0 && (
                <button
                  type="button"
                  onClick={handlePracticeSavedWrongVerbs}
                  className="px-3.5 py-1.5 rounded-full bg-[var(--accent)] text-[var(--accent-text)] text-xs font-bold"
                >
                  Ôn từ hay sai ({wrongVerbKeys.size})
                </button>
              )}
              <button
                type="button"
                onClick={() => startQuiz()}
                className="px-3.5 py-1.5 rounded-full app-surface-2 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />
                Tạo đề mới
              </button>
            </div>
          </div>

          {quizSourceLabel && (
            <div className="px-3.5 py-2 rounded-[16px] bg-[var(--butter)] text-[var(--primary-text)] text-xs font-semibold">
              Đang luyện tập: {quizSourceLabel}
            </div>
          )}

          {quizDone ? (
            <div className="app-card p-6 sm:p-8 space-y-5">
              <div className="text-center space-y-2">
                <p className="text-xs font-bold uppercase tracking-wide text-[var(--text-muted)]">
                  Kết quả bài kiểm tra
                </p>
                <h2 className="font-display text-3xl font-extrabold tabular-nums">
                  {quizScore} / {totalQuizQuestions} câu đúng (
                  {totalQuizQuestions > 0
                    ? Math.round((quizScore / totalQuizQuestions) * 100)
                    : 0}
                  %)
                </h2>
                <p className="text-sm text-[var(--text-muted)]">
                  {sessionMissed.length === 0
                    ? 'Xuất sắc! Bạn đã trả lời chính xác toàn bộ các động từ.'
                    : `Có ${sessionMissed.length} động từ cần xem lại bên dưới (đã lưu vào danh sách ôn câu sai).`}
                </p>
              </div>

              {sessionMissed.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-bold text-[var(--text-muted)]">
                    Động từ đã làm sai:
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {sessionMissed.map((mv) => (
                      <div
                        key={mv.v1}
                        className="p-3 rounded-[16px] app-surface-2 flex items-center justify-between gap-2"
                      >
                        <div>
                          <p className="text-sm font-bold">
                            {mv.v1} → <span className="font-mono">{mv.v2}</span> ·{' '}
                            <span className="font-mono">{mv.v3}</span>
                          </p>
                          <p className="text-xs text-[var(--text-muted)]">{mv.meaningVi}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleAddVerbCard(mv)}
                          className="px-2.5 py-1 rounded-full bg-[var(--surface)] border border-[var(--border)] text-xs font-semibold shrink-0"
                        >
                          + SM-2
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                {sessionMissed.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      startQuiz(
                        sessionMissed,
                        quizType,
                        sessionMissed.length,
                        `Làm lại ${sessionMissed.length} câu vừa sai`
                      )
                    }
                    className="px-5 py-2.5 rounded-full bg-[var(--accent)] text-[var(--accent-text)] text-sm font-bold"
                  >
                    Luyện lại {sessionMissed.length} câu sai
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => startQuiz()}
                  className="px-5 py-2.5 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)] text-sm font-bold inline-flex items-center gap-1.5"
                >
                  <RotateCcw className="w-4 h-4" strokeWidth={1.75} />
                  Làm đề mới
                </button>
              </div>
            </div>
          ) : (
            <div className="app-card p-5 sm:p-7 space-y-5">
              {/* Progress bar */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-muted)] tabular-nums">
                  <span>
                    Câu {quizIdx + 1} / {totalQuizQuestions}
                  </span>
                  <span>Điểm: {quizScore}</span>
                </div>
                <div className="w-full h-2 rounded-full bg-[var(--surface-2)] overflow-hidden">
                  <div
                    className="h-full bg-[var(--primary)] transition-all"
                    style={{
                      width: `${
                        totalQuizQuestions > 0 ? ((quizIdx + 1) / totalQuizQuestions) * 100 : 0
                      }%`,
                    }}
                  />
                </div>
              </div>

              {/* MC Question */}
              {quizType === 'mc' && currentMc && (
                <div className="space-y-4">
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-[var(--text-muted)]">
                      Chọn cặp V2 · V3 đúng cho động từ:
                    </p>
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <h3 className="font-display text-2xl sm:text-3xl font-extrabold">
                        {currentMc.verb.v1}
                      </h3>
                      {currentMc.verb.ipa && (
                        <span className="font-mono text-sm text-[var(--text-muted)]">
                          {currentMc.verb.ipa}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => speakText(currentMc.verb.v1, 'us')}
                        aria-label={`Phát âm ${currentMc.verb.v1}`}
                        className="p-1.5 rounded-full app-surface-2 hover:bg-[var(--sky)]"
                      >
                        <Volume2 className="w-4 h-4" strokeWidth={1.75} />
                      </button>
                    </div>
                    <p className="text-sm text-[var(--text-muted)]">
                      Nghĩa: <strong className="text-[var(--text)]">{currentMc.verb.meaningVi}</strong>
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {currentMc.options.map((opt) => {
                      const isPicked = selectedOption === opt;
                      const isRight = opt === currentMc.correct;
                      let stateClass =
                        'app-surface-2 hover:border-[var(--primary-hover)] text-[var(--text)]';
                      if (selectedOption !== null) {
                        if (isRight) {
                          stateClass =
                            'bg-[var(--mint)] border-[var(--primary-hover)] text-[var(--primary-text)] font-bold';
                        } else if (isPicked) {
                          stateClass =
                            'bg-[var(--danger)] border-[#E2A8A8] text-[var(--danger-text)] font-bold';
                        } else {
                          stateClass = 'app-surface-2 opacity-60';
                        }
                      }

                      return (
                        <button
                          key={opt}
                          type="button"
                          disabled={selectedOption !== null}
                          data-state={selectedOption !== null ? 'revealed' : undefined}
                          onClick={() => void handleSelectMcOption(opt)}
                          className={`p-3.5 rounded-[16px] border text-left font-mono text-sm flex items-center justify-between gap-2 transition-colors ${stateClass}`}
                        >
                          <span>{opt}</span>
                          {selectedOption !== null && isRight && (
                            <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={2} />
                          )}
                          {selectedOption !== null && isPicked && !isRight && (
                            <XCircle className="w-4 h-4 shrink-0" strokeWidth={2} />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {selectedOption !== null && (
                    <div className="p-3.5 rounded-[16px] app-surface-2 space-y-2">
                      <p className="text-xs font-bold">
                        {selectedOption === currentMc.correct
                          ? 'Chính xác!'
                          : `Chưa đúng. Đáp án: ${currentMc.verb.v1} – ${currentMc.correct}`}
                      </p>
                      {currentMc.verb.example && (
                        <div className="text-xs text-[var(--text-muted)]">
                          <p className="italic text-[var(--text)]">{currentMc.verb.example.en}</p>
                          <p>{currentMc.verb.example.vi}</p>
                        </div>
                      )}
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={handleQuizNext}
                          className="px-4 py-2 rounded-full bg-[var(--primary)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center gap-1"
                        >
                          {quizIdx + 1 >= totalQuizQuestions ? 'Xem kết quả' : 'Câu tiếp theo'}
                          <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Typing Question */}
              {quizType === 'type' && currentTypeVerb && (
                <form onSubmit={handleSubmitTypeAnswer} className="space-y-4">
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-[var(--text-muted)]">
                      Điền V2 và V3 cho động từ (nếu có 2 biến thể có thể nhập 1 dạng):
                    </p>
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <h3 className="font-display text-2xl sm:text-3xl font-extrabold">
                        {currentTypeVerb.v1}
                      </h3>
                      {currentTypeVerb.ipa && (
                        <span className="font-mono text-sm text-[var(--text-muted)]">
                          {currentTypeVerb.ipa}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => speakText(currentTypeVerb.v1, 'us')}
                        aria-label={`Phát âm ${currentTypeVerb.v1}`}
                        className="p-1.5 rounded-full app-surface-2 hover:bg-[var(--sky)]"
                      >
                        <Volume2 className="w-4 h-4" strokeWidth={1.75} />
                      </button>
                    </div>
                    <p className="text-sm text-[var(--text-muted)]">
                      Nghĩa:{' '}
                      <strong className="text-[var(--text)]">{currentTypeVerb.meaningVi}</strong>
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="space-y-1 block">
                      <span className="text-xs font-bold text-[var(--text-muted)]">
                        V2 (Quá khứ đơn)
                      </span>
                      <input
                        type="text"
                        value={inputV2}
                        onChange={(e) => setInputV2(e.target.value)}
                        disabled={typeSubmitted}
                        placeholder="Nhập V2..."
                        autoComplete="off"
                        className="app-input w-full px-3.5 py-2.5 font-mono text-sm"
                      />
                    </label>
                    <label className="space-y-1 block">
                      <span className="text-xs font-bold text-[var(--text-muted)]">
                        V3 (Quá khứ phân từ)
                      </span>
                      <input
                        type="text"
                        value={inputV3}
                        onChange={(e) => setInputV3(e.target.value)}
                        disabled={typeSubmitted}
                        placeholder="Nhập V3..."
                        autoComplete="off"
                        className="app-input w-full px-3.5 py-2.5 font-mono text-sm"
                      />
                    </label>
                  </div>

                  {!typeSubmitted ? (
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={!inputV2.trim() && !inputV3.trim()}
                        className="px-5 py-2 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)] text-sm font-bold"
                      >
                        Kiểm tra
                      </button>
                    </div>
                  ) : (
                    <div className="p-3.5 rounded-[16px] app-surface-2 space-y-2">
                      <div className="flex flex-wrap items-center gap-3 text-xs font-bold">
                        <span
                          className={
                            typeV2Correct
                              ? 'text-[var(--primary-text)]'
                              : 'text-[var(--danger-text)]'
                          }
                        >
                          V2: {typeV2Correct ? '✓ Đúng' : `✗ Đáp án: ${currentTypeVerb.v2}`}
                        </span>
                        <span
                          className={
                            typeV3Correct
                              ? 'text-[var(--primary-text)]'
                              : 'text-[var(--danger-text)]'
                          }
                        >
                          V3: {typeV3Correct ? '✓ Đúng' : `✗ Đáp án: ${currentTypeVerb.v3}`}
                        </span>
                      </div>
                      {currentTypeVerb.example && (
                        <div className="text-xs text-[var(--text-muted)]">
                          <p className="italic text-[var(--text)]">
                            {currentTypeVerb.example.en}
                          </p>
                          <p>{currentTypeVerb.example.vi}</p>
                        </div>
                      )}
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={handleQuizNext}
                          className="px-4 py-2 rounded-full bg-[var(--primary)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center gap-1"
                        >
                          {quizIdx + 1 >= totalQuizQuestions ? 'Xem kết quả' : 'Câu tiếp theo'}
                          <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                        </button>
                      </div>
                    </div>
                  )}
                </form>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
