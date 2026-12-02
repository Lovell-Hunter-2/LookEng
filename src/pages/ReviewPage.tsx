import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  BookOpen,
  Check,
  ExternalLink,
  Flame,
  Layers,
  RotateCcw,
  Sparkles,
  Trophy,
  Volume2,
} from 'lucide-react';
import { VOCAB_STATUS_LABELS, VOCAB_TYPE_LABELS } from '../components/VocabDetailModal';
import { playPronunciation, speakText } from '../services/audio';
import { db } from '../services/db';
import { type Sm2Grade } from '../services/sm2';
import {
  buildReviewQueues,
  computeVocabDashboardStats,
  getAllVocabEntries,
  gradeVocabEntry,
  recordVocabQuizOutcome,
  resolveVocabSourceLink,
} from '../services/vocabFlow';
import { useApp } from '../store/useApp';
import type { VocabEntry } from '../types';

type ReviewViewMode = 'dashboard' | 'flashcards' | 'quiz';
type ReviewQueueKind = 'due' | 'new' | 'learning' | 'all';
type QuizDirection = 'en-vi' | 'vi-en';

interface QuizQuestion {
  entry: VocabEntry;
  prompt: string;
  correct: string;
  options: string[];
}

export function ReviewPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const pushToast = useApp((s) => s.pushToast);

  const [mode, setMode] = useState<ReviewViewMode>('dashboard');
  const [entries, setEntries] = useState<VocabEntry[]>([]);
  const [activeDays, setActiveDays] = useState<string[]>([]);
  const [dynamicStoryIds, setDynamicStoryIds] = useState<Set<string>>(() => new Set());
  const [dynamicQuoteIds, setDynamicQuoteIds] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(true);

  // Flashcard session
  const [sessionQueue, setSessionQueue] = useState<VocabEntry[]>([]);
  const [sessionLabel, setSessionLabel] = useState('');
  const [flipped, setFlipped] = useState(false);

  // Quiz state
  const [quizDirection, setQuizDirection] = useState<QuizDirection>('en-vi');
  const [quizQuestions, setQuizQuestions] = useState<QuizQuestion[]>([]);
  const [quizIdx, setQuizIdx] = useState(0);
  const [quizAnswers, setQuizAnswers] = useState<
    Array<{ q: QuizQuestion; chosen: string; correct: boolean }>
  >([]);
  const [quizDone, setQuizDone] = useState(false);

  const autoLaunchKeyRef = useRef<string>('');

  const loadData = useCallback(async () => {
    setLoading(true);
    const [allEntries, stats, cachedStories, aiQuotes] = await Promise.all([
      getAllVocabEntries(),
      db.stats.toArray(),
      db.storyCache.toArray(),
      db.aiQuotes.toArray(),
    ]);
    setEntries(allEntries);
    setActiveDays(stats.filter((s) => s.reviewed > 0).map((s) => s.day));
    setDynamicStoryIds(new Set(cachedStories.map((s) => s.id)));
    setDynamicQuoteIds(new Set(aiQuotes.map((q) => q.id)));
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const dashboardStats = useMemo(
    () => computeVocabDashboardStats(entries, activeDays),
    [entries, activeDays]
  );

  const queues = useMemo(() => buildReviewQueues(entries), [entries]);

  const startFlashcards = useCallback(
    (customQueue?: VocabEntry[], label?: string) => {
      const queue =
        customQueue ??
        (queues.due.length > 0 ? [...queues.due] : [...entries].slice(0, 20));
      if (queue.length === 0) {
        pushToast('Chưa có mục từ vựng nào để ôn tập', 'danger');
        return;
      }
      setSessionQueue(queue);
      setSessionLabel(label || 'Phiên ôn tập');
      setFlipped(false);
      setMode('flashcards');
    },
    [queues.due, entries, pushToast]
  );

  const startQueueByKind = useCallback(
    (kind: ReviewQueueKind) => {
      if (kind === 'due') {
        startFlashcards([...queues.due], 'Đến hạn hôm nay');
      } else if (kind === 'new') {
        startFlashcards(queues.newEntries.slice(0, 15), 'Từ mới chưa ôn');
      } else if (kind === 'learning') {
        startFlashcards([...queues.missedOrLearning], 'Từ cần củng cố');
      } else {
        startFlashcards([...entries].slice(0, 25), 'Ôn tập tổng hợp');
      }
    },
    [queues, entries, startFlashcards]
  );

  // Handle deep-links: ?entry=<id> or ?mode=due|new|learning|all
  useEffect(() => {
    if (loading || entries.length === 0) return;
    const entryParam = searchParams.get('entry');
    const modeParam = searchParams.get('mode') as ReviewQueueKind | null;
    const launchKey = `${entryParam || ''}|${modeParam || ''}`;
    if (!entryParam && !modeParam) return;
    if (autoLaunchKeyRef.current === launchKey) return;
    autoLaunchKeyRef.current = launchKey;

    if (entryParam) {
      const found = entries.find((e) => e.id === entryParam);
      if (found) {
        startFlashcards([found], `Ôn riêng: ${found.term}`);
        return;
      }
    }

    if (modeParam === 'due' && queues.due.length > 0) {
      startQueueByKind('due');
    } else if (modeParam === 'new' && queues.newEntries.length > 0) {
      startQueueByKind('new');
    } else if (modeParam === 'learning' && queues.missedOrLearning.length > 0) {
      startQueueByKind('learning');
    } else if (modeParam === 'all') {
      startQueueByKind('all');
    }
  }, [loading, entries, searchParams, queues, startFlashcards, startQueueByKind]);

  const handleGrade = useCallback(
    async (grade: Sm2Grade) => {
      const current = sessionQueue[0];
      if (!current) return;

      const updated = await gradeVocabEntry(current.id, grade);
      const nextCard = updated || current;

      const remaining = sessionQueue.slice(1);
      if (grade === 0) {
        // Re-queue "Lại" inside current session
        remaining.push(nextCard);
      }
      setSessionQueue(remaining);
      setFlipped(false);

      if (remaining.length === 0) {
        pushToast('Hoàn thành phiên ôn tập!', 'success');
        setMode('dashboard');
        if (searchParams.get('entry') || searchParams.get('mode')) {
          setSearchParams({}, { replace: true });
        }
        await loadData();
      }
    },
    [sessionQueue, pushToast, loadData, searchParams, setSearchParams]
  );

  // Keyboard shortcuts in flashcards mode: Space to flip, 1-4 to grade
  useEffect(() => {
    if (mode !== 'flashcards') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (flipped) {
        if (e.key === '1') void handleGrade(0);
        else if (e.key === '2') void handleGrade(3);
        else if (e.key === '3') void handleGrade(4);
        else if (e.key === '4') void handleGrade(5);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, flipped, handleGrade]);

  const quizEligibleEntries = useMemo(
    () => entries.filter((e) => Boolean(e.meaningVi?.trim() || e.definitionEn?.trim())),
    [entries]
  );

  const startQuiz = (dir: QuizDirection) => {
    if (quizEligibleEntries.length < 4) {
      pushToast('Cần ít nhất 4 từ vựng có nghĩa để tạo bài quiz', 'danger');
      return;
    }
    const shuffled = [...quizEligibleEntries].sort(() => Math.random() - 0.5).slice(0, 10);
    const questions: QuizQuestion[] = shuffled.map((entry) => {
      const meaning = entry.meaningVi?.trim() || entry.definitionEn?.trim() || entry.term;
      const prompt = dir === 'en-vi' ? entry.term : meaning;
      const correct = dir === 'en-vi' ? meaning : entry.term;
      const pool = quizEligibleEntries
        .filter((other) => other.id !== entry.id)
        .map((other) => {
          const otherMeaning = other.meaningVi?.trim() || other.definitionEn?.trim() || '';
          return dir === 'en-vi' ? otherMeaning : other.term;
        })
        .filter((val) => val && val !== correct);
      const uniqueDistractors = Array.from(new Set(pool))
        .sort(() => Math.random() - 0.5)
        .slice(0, 3);

      const options = [correct, ...uniqueDistractors].sort(() => Math.random() - 0.5);
      return { entry, prompt, correct, options };
    });

    setQuizDirection(dir);
    setQuizQuestions(questions);
    setQuizIdx(0);
    setQuizAnswers([]);
    setQuizDone(false);
    setMode('quiz');
  };

  const handleChooseOption = async (chosen: string) => {
    const q = quizQuestions[quizIdx];
    if (!q) return;
    const isCorrect = chosen === q.correct;
    const nextAnswers = [...quizAnswers, { q, chosen, correct: isCorrect }];
    setQuizAnswers(nextAnswers);
    await recordVocabQuizOutcome(q.entry.id, isCorrect);

    if (quizIdx + 1 >= quizQuestions.length) {
      setQuizDone(true);
      await loadData();
    } else {
      setQuizIdx((i) => i + 1);
    }
  };

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [mode, quizDone]);

  const exitToDashboard = () => {
    setMode('dashboard');
    if (searchParams.get('entry') || searchParams.get('mode')) {
      setSearchParams({}, { replace: true });
    }
    void loadData();
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-[1100px]">
        <div className="app-card p-8 animate-pulse space-y-4">
          <div className="h-8 w-40 rounded bg-[var(--surface-2)]" />
          <div className="h-24 w-full rounded-[16px] bg-[var(--surface-2)]" />
        </div>
      </div>
    );
  }

  // Flashcards View (Zero Answer Leak before flip)
  if (mode === 'flashcards' && sessionQueue.length > 0) {
    const current = sessionQueue[0];
    const frontMetaParts = [
      VOCAB_TYPE_LABELS[current.type],
      current.level,
      current.partOfSpeech,
    ].filter(Boolean);
    const meaningText = current.meaningVi?.trim() || current.definitionEn?.trim() || 'Chưa có nghĩa';
    const primaryRef = current.sourceReferences?.[0];
    const resolvedRef = primaryRef
      ? resolveVocabSourceLink(primaryRef, {
          storyIds: dynamicStoryIds,
          quoteIds: dynamicQuoteIds,
        })
      : null;

    return (
      <div className="mx-auto w-full max-w-[660px] space-y-5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={exitToDashboard}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full app-surface-2 hover:bg-[var(--primary)]/30 text-xs font-semibold transition-colors"
          >
            <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
            <span>Thoát phiên ôn</span>
          </button>
          <div className="text-right">
            <p className="text-xs text-[var(--text-muted)]">{sessionLabel}</p>
            <span className="text-sm font-bold tabular-nums text-[var(--text)]">
              Còn {sessionQueue.length} thẻ
            </span>
          </div>
        </div>

        <div className="app-card p-6 sm:p-8 min-h-[320px] flex flex-col justify-between gap-6">
          {/* Top bar: safe metadata only (no meaning/translation leak) */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
            <span>{frontMetaParts.join(' · ')}</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  void playPronunciation(current.ukPronunciation?.audio, current.term, 'uk')
                }
                aria-label={`Phát âm Anh-Anh ${current.term}`}
                className="px-2.5 py-1 rounded-full app-surface-2 hover:bg-[var(--sky)] text-[11px] font-bold inline-flex items-center gap-1 text-[var(--text)]"
              >
                <span>UK</span>
                <Volume2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={() =>
                  void playPronunciation(current.usPronunciation?.audio, current.term, 'us')
                }
                aria-label={`Phát âm Anh-Mỹ ${current.term}`}
                className="px-2.5 py-1 rounded-full app-surface-2 hover:bg-[var(--peach)] text-[11px] font-bold inline-flex items-center gap-1 text-[var(--text)]"
              >
                <span>US</span>
                <Volume2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
            </div>
          </div>

          {/* Card Body */}
          <div className="text-center space-y-4 py-2">
            <h2 className="font-display text-2xl sm:text-4xl font-extrabold break-words">
              {current.term}
            </h2>
            {current.pronunciation && (
              <p className="font-mono text-sm text-[var(--text-muted)]">{current.pronunciation}</p>
            )}

            {flipped && (
              <div
                data-testid="flashcard-back"
                className="pt-5 border-t border-[var(--border)] space-y-3 text-left"
              >
                <div className="text-center space-y-1">
                  <p className="text-lg sm:text-xl font-bold text-[var(--text)]">{meaningText}</p>
                  {current.definitionEn && current.meaningVi && (
                    <p className="text-sm text-[var(--text-muted)]">{current.definitionEn}</p>
                  )}
                </div>

                {current.exampleEn && (
                  <div className="p-3.5 rounded-[14px] app-surface-2 flex items-start justify-between gap-2 text-sm">
                    <div className="space-y-0.5 min-w-0">
                      <p className="italic font-medium">{current.exampleEn}</p>
                      {current.exampleVi && (
                        <p className="text-xs text-[var(--text-muted)]">{current.exampleVi}</p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => speakText(current.exampleEn!, 'us')}
                      aria-label="Nghe câu ví dụ"
                      className="p-1.5 rounded-full hover:bg-[var(--surface)] shrink-0"
                    >
                      <Volume2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                )}

                {current.notes && (
                  <p className="text-xs text-[var(--text-muted)] bg-[var(--butter)]/45 px-3 py-2 rounded-[12px]">
                    <strong>Ghi chú:</strong> {current.notes}
                  </p>
                )}

                {primaryRef && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)] pt-1">
                    <span className="truncate">Nguồn: {primaryRef.label}</span>
                    {resolvedRef?.valid && resolvedRef.route && (
                      <button
                        type="button"
                        onClick={() => navigate(resolvedRef.route!)}
                        className="font-semibold text-[var(--text)] hover:underline inline-flex items-center gap-1 shrink-0"
                      >
                        Mở nguồn <ExternalLink className="w-3 h-3" strokeWidth={1.75} />
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {!flipped ? (
            <button
              type="button"
              onClick={() => setFlipped(true)}
              className="w-full py-3 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)] font-bold text-sm"
            >
              Lật thẻ (Phím Space)
            </button>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => void handleGrade(0)}
                className="py-2.5 px-3 rounded-full bg-[var(--danger)] text-[var(--danger-text)] border border-[#E2A8A8] text-xs font-bold"
              >
                1 · Lại
              </button>
              <button
                type="button"
                onClick={() => void handleGrade(3)}
                className="py-2.5 px-3 rounded-full bg-[var(--peach)] text-[var(--accent-text)] text-xs font-bold"
              >
                2 · Khó
              </button>
              <button
                type="button"
                onClick={() => void handleGrade(4)}
                className="py-2.5 px-3 rounded-full bg-[var(--mint)] text-[var(--primary-text)] text-xs font-bold"
              >
                3 · Tốt
              </button>
              <button
                type="button"
                onClick={() => void handleGrade(5)}
                className="py-2.5 px-3 rounded-full bg-[var(--sky)] text-[var(--primary-text)] text-xs font-bold"
              >
                4 · Dễ
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Quiz View
  if (mode === 'quiz') {
    if (quizDone) {
      const score = quizAnswers.filter((a) => a.correct).length;
      const wrongOnes = quizAnswers.filter((a) => !a.correct);

      return (
        <div className="mx-auto w-full max-w-[680px] space-y-5">
          <div className="app-card p-6 text-center space-y-3">
            <div className="w-12 h-12 rounded-[16px] bg-[var(--butter)] text-[var(--primary-text)] flex items-center justify-center mx-auto">
              <Trophy className="w-6 h-6" strokeWidth={1.75} />
            </div>
            <h2 className="font-display text-2xl font-extrabold">
              Kết quả Quiz: {score} / {quizQuestions.length}
            </h2>
            <p className="text-sm text-[var(--text-muted)]">
              Chiều kiểm tra: {quizDirection === 'en-vi' ? 'Anh → Việt' : 'Việt → Anh'}
            </p>
            <div className="flex flex-wrap justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={exitToDashboard}
                className="px-4 py-2 rounded-full app-surface-2 text-xs font-bold"
              >
                Về bảng Ôn tập
              </button>
              {wrongOnes.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    startFlashcards(
                      wrongOnes.map((w) => w.q.entry),
                      `Ôn lại ${wrongOnes.length} câu sai`
                    )
                  }
                  className="px-4 py-2 rounded-full bg-[var(--primary)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />
                  Ôn lại câu sai ({wrongOnes.length})
                </button>
              )}
            </div>
          </div>

          {wrongOnes.length > 0 && (
            <div className="app-card p-5 space-y-3">
              <h3 className="text-base font-bold font-display">Các câu trả lời nhầm</h3>
              <div className="space-y-2.5">
                {wrongOnes.map((item, i) => (
                  <div key={i} className="p-3.5 rounded-[16px] app-surface-2 text-sm space-y-1">
                    <p className="font-bold">{item.q.prompt}</p>
                    <p className="text-xs text-[var(--text-muted)]">
                      Bạn chọn: <span className="line-through">{item.chosen}</span>
                    </p>
                    <p className="text-xs font-semibold">Đáp án đúng: {item.q.correct}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      );
    }

    const q = quizQuestions[quizIdx];
    return (
      <div className="mx-auto w-full max-w-[640px] space-y-5">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={exitToDashboard}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full app-surface-2 hover:bg-[var(--primary)]/30 text-xs font-semibold transition-colors"
          >
            <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
            <span>Thoát quiz</span>
          </button>
          <span className="text-sm font-bold tabular-nums text-[var(--text-muted)]">
            Câu {quizIdx + 1} / {quizQuestions.length}
          </span>
        </div>

        <div className="app-card p-6 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[var(--text-muted)]">
              Chọn đáp án đúng ({quizDirection === 'en-vi' ? 'Anh → Việt' : 'Việt → Anh'})
            </p>
            {quizDirection === 'en-vi' && (
              <button
                type="button"
                onClick={() => speakText(q.entry.term, 'us')}
                aria-label={`Phát âm ${q.entry.term}`}
                className="p-2 rounded-full app-surface-2 hover:bg-[var(--sky)]/50"
              >
                <Volume2 className="w-4 h-4" strokeWidth={1.75} />
              </button>
            )}
          </div>
          <h2 className="font-display text-2xl font-extrabold">{q.prompt}</h2>
          <div className="space-y-2.5">
            {q.options.map((opt, idx) => (
              <button
                key={`${opt}-${idx}`}
                type="button"
                onClick={() => void handleChooseOption(opt)}
                className="w-full p-4 rounded-[16px] app-surface-2 hover:bg-[var(--primary)]/35 text-left text-sm font-medium transition-colors"
              >
                {opt}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Dashboard View
  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold">Ôn tập (SM-2)</h1>
          <p className="text-sm text-[var(--text-muted)]">
            Đồng bộ trực tiếp với Kho từ vựng cá nhân: lặp lại ngắt quãng giúp ghi nhớ bền vững hoàn toàn offline.
          </p>
        </div>

        <Link
          to="/vocab?tab=saved"
          className="px-4 py-2 rounded-full app-surface-2 hover:bg-[var(--matcha)] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <BookOpen className="w-3.5 h-3.5" strokeWidth={1.75} />
          Mở Kho từ đã lưu ({dashboardStats.total})
        </Link>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="app-card p-5 space-y-1">
          <p className="text-xs font-semibold text-[var(--text-muted)]">Hôm nay cần ôn</p>
          <p className="text-3xl font-extrabold font-display tabular-nums">
            {dashboardStats.dueCount}
          </p>
        </div>
        <div className="app-card p-5 space-y-1">
          <p className="text-xs font-semibold text-[var(--text-muted)]">Từ mới chưa ôn</p>
          <p className="text-3xl font-extrabold font-display tabular-nums">
            {dashboardStats.newCount}
          </p>
        </div>
        <div className="app-card p-5 space-y-1">
          <p className="text-xs font-semibold text-[var(--text-muted)]">Đã thuộc (Mastered)</p>
          <p className="text-3xl font-extrabold font-display tabular-nums">
            {dashboardStats.masteredCount}
          </p>
        </div>
        <div className="app-card p-5 space-y-1">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-[var(--text-muted)]">Chuỗi ngày</p>
            <Flame className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.75} />
          </div>
          <p className="text-3xl font-extrabold font-display tabular-nums">
            {dashboardStats.streak}
          </p>
        </div>
      </div>

      {entries.length === 0 ? (
        <div className="app-card p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-[16px] bg-[var(--primary)] text-[var(--primary-text)] flex items-center justify-center mx-auto">
            <Layers className="w-6 h-6" strokeWidth={1.75} />
          </div>
          <h2 className="text-xl font-bold font-display">Chưa có từ vựng nào để ôn tập</h2>
          <p className="text-sm text-[var(--text-muted)] max-w-md mx-auto">
            Hãy lưu từ hoặc cụm từ từ Tra từ, Truyện song ngữ, Shadowing, Danh ngôn, Phrases hoặc thêm thủ công trong Kho từ.
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-2">
            <Link
              to="/"
              className="px-4 py-2 rounded-full bg-[var(--primary)] text-[var(--primary-text)] text-xs font-bold"
            >
              Tra từ mới
            </Link>
            <Link
              to="/vocab?tab=saved"
              className="px-4 py-2 rounded-full app-surface-2 text-xs font-bold"
            >
              Mở Kho từ vựng
            </Link>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Flashcards Queue Modes */}
          <div className="app-card p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Check className="w-5 h-5" strokeWidth={1.75} />
              <h2 className="text-lg font-bold font-display">Ôn tập Flashcards (SM-2)</h2>
            </div>
            <p className="text-sm text-[var(--text-muted)]">
              {queues.due.length > 0
                ? `Bạn có ${queues.due.length} mục đến hạn ôn hôm nay.`
                : 'Hôm nay đã hết mục đến hạn, bạn có thể học từ mới hoặc ôn củng cố.'}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={queues.due.length === 0}
                onClick={() => startQueueByKind('due')}
                className="px-4 py-2.5 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] disabled:opacity-45 text-[var(--primary-text)] text-xs font-bold whitespace-nowrap"
              >
                Đến hạn ({queues.due.length})
              </button>
              <button
                type="button"
                disabled={queues.newEntries.length === 0}
                onClick={() => startQueueByKind('new')}
                className="px-4 py-2.5 rounded-full bg-[var(--mint)] hover:bg-[var(--matcha)] disabled:opacity-45 text-[var(--primary-text)] text-xs font-bold whitespace-nowrap"
              >
                Từ mới ({queues.newEntries.length})
              </button>
              <button
                type="button"
                disabled={queues.missedOrLearning.length === 0}
                onClick={() => startQueueByKind('learning')}
                className="px-4 py-2.5 rounded-full bg-[var(--peach)] hover:opacity-90 disabled:opacity-45 text-[var(--accent-text)] text-xs font-bold whitespace-nowrap"
              >
                Cần củng cố ({queues.missedOrLearning.length})
              </button>
              <button
                type="button"
                onClick={() => startQueueByKind('all')}
                className="px-4 py-2.5 rounded-full app-surface-2 hover:bg-[var(--border)] text-xs font-bold whitespace-nowrap"
              >
                Tất cả ({entries.length})
              </button>
            </div>
          </div>

          {/* Quiz Mode */}
          <div className="app-card p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Sparkles className="w-5 h-5" strokeWidth={1.75} />
              <h2 className="text-lg font-bold font-display">Làm Quiz trắc nghiệm</h2>
            </div>
            {quizEligibleEntries.length < 4 ? (
              <p className="text-sm text-[var(--text-muted)]">
                Cần thêm ít nhất {4 - quizEligibleEntries.length} từ có nghĩa tiếng Việt (tối thiểu 4 mục) để mở chế độ Quiz.
              </p>
            ) : (
              <>
                <p className="text-sm text-[var(--text-muted)]">
                  Kiểm tra nhanh 10 câu hỏi ngẫu nhiên từ Kho từ đã lưu ({quizEligibleEntries.length} mục đủ điều kiện).
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => startQuiz('en-vi')}
                    className="px-4 py-2.5 rounded-full bg-[var(--mint)] text-[var(--primary-text)] text-xs sm:text-sm font-bold"
                  >
                    Làm quiz (Anh → Việt)
                  </button>
                  <button
                    type="button"
                    onClick={() => startQuiz('vi-en')}
                    className="px-4 py-2.5 rounded-full bg-[var(--sky)] text-[var(--primary-text)] text-xs sm:text-sm font-bold"
                  >
                    Làm quiz (Việt → Anh)
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Upcoming / Priority preview */}
      {entries.length > 0 && (
        <div className="app-card p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-bold">Danh sách ưu tiên ôn tập</h2>
            <span className="text-xs text-[var(--text-muted)]">
              Hiển thị tối đa 6 mục cần chú ý nhất
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {(queues.due.length > 0 ? queues.due : entries).slice(0, 6).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => startFlashcards([item], `Ôn riêng: ${item.term}`)}
                className="p-3 rounded-[14px] app-surface-2 hover:bg-[var(--matcha)]/45 text-left space-y-1 transition-colors"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-sm truncate">{item.term}</span>
                  <span className="text-[11px] font-semibold text-[var(--text-muted)] shrink-0">
                    {VOCAB_STATUS_LABELS[item.learningStatus]}
                  </span>
                </div>
                <p className="text-xs text-[var(--text-muted)] truncate">
                  {item.meaningVi || item.definitionEn || 'Nhấn để ôn ngay'}
                </p>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
