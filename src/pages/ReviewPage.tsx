import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Check, Flame, Layers, RotateCcw, Sparkles, Trophy, Volume2 } from 'lucide-react';
import { speakText } from '../services/audio';
import { db, type CardRecord } from '../services/db';
import { computeStreak, getTodayDayKey, reviewSm2, type Sm2Grade } from '../services/sm2';
import { useApp } from '../store/useApp';

type ReviewMode = 'dashboard' | 'flashcards' | 'quiz';
type QuizDirection = 'en-vi' | 'vi-en';

interface QuizQuestion {
  card: CardRecord;
  prompt: string;
  correct: string;
  options: string[];
}

export function ReviewPage() {
  const pushToast = useApp((s) => s.pushToast);

  const [mode, setMode] = useState<ReviewMode>('dashboard');
  const [allCards, setAllCards] = useState<CardRecord[]>([]);
  const [dueCards, setDueCards] = useState<CardRecord[]>([]);
  const [newCardsCount, setNewCardsCount] = useState(0);
  const [streak, setStreak] = useState(0);
  const [loading, setLoading] = useState(true);

  // Flashcard session
  const [sessionQueue, setSessionQueue] = useState<CardRecord[]>([]);
  const [flipped, setFlipped] = useState(false);

  // Quiz state
  const [quizDirection, setQuizDirection] = useState<QuizDirection>('en-vi');
  const [quizQuestions, setQuizQuestions] = useState<QuizQuestion[]>([]);
  const [quizIdx, setQuizIdx] = useState(0);
  const [quizAnswers, setQuizAnswers] = useState<Array<{ q: QuizQuestion; chosen: string; correct: boolean }>>([]);
  const [quizDone, setQuizDone] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    const cards = await db.cards.toArray();
    const now = Date.now();
    const due = cards.filter((c) => c.dueAt <= now);
    const newCount = cards.filter((c) => c.reps === 0).length;
    const stats = await db.stats.toArray();
    const activeDays = stats.filter((s) => s.reviewed > 0).map((s) => s.day);

    setAllCards(cards);
    setDueCards(due);
    setNewCardsCount(newCount);
    setStreak(computeStreak(activeDays));
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const recordTodayReview = async () => {
    const day = getTodayDayKey();
    const existing = await db.stats.get(day);
    await db.stats.put({
      day,
      reviewed: (existing?.reviewed || 0) + 1,
    });
  };

  const startFlashcards = (customQueue?: CardRecord[]) => {
    const queue = customQueue ?? (dueCards.length > 0 ? [...dueCards] : [...allCards].slice(0, 20));
    if (queue.length === 0) {
      pushToast('Chưa có thẻ nào để ôn tập', 'danger');
      return;
    }
    setSessionQueue(queue);
    setFlipped(false);
    setMode('flashcards');
  };

  const handleGrade = useCallback(
    async (grade: Sm2Grade) => {
      const current = sessionQueue[0];
      if (!current || current.id === undefined) return;

      const updated = reviewSm2(
        {
          ease: current.ease,
          interval: current.interval,
          reps: current.reps,
          lapses: current.lapses,
          dueAt: current.dueAt,
        },
        grade
      );

      await db.cards.update(current.id, updated);
      await recordTodayReview();

      const remaining = sessionQueue.slice(1);
      if (grade === 0) {
        // Re-queue "Lại" inside current session
        remaining.push({ ...current, ...updated });
      }
      setSessionQueue(remaining);
      setFlipped(false);

      if (remaining.length === 0) {
        pushToast('Hoàn thành phiên ôn tập!', 'success');
        setMode('dashboard');
        await loadData();
      }
    },
    [sessionQueue, pushToast, loadData]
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

  const startQuiz = (dir: QuizDirection) => {
    if (allCards.length < 4) {
      pushToast('Cần ít nhất 4 thẻ để tạo bài quiz', 'danger');
      return;
    }
    const shuffled = [...allCards].sort(() => Math.random() - 0.5).slice(0, 10);
    const questions: QuizQuestion[] = shuffled.map((card) => {
      const prompt = dir === 'en-vi' ? card.front : card.back;
      const correct = dir === 'en-vi' ? card.back : card.front;
      const pool = allCards
        .filter((other) => other.id !== card.id)
        .map((other) => (dir === 'en-vi' ? other.back : other.front))
        .filter((val) => val && val !== correct);
      const uniqueDistractors = Array.from(new Set(pool))
        .sort(() => Math.random() - 0.5)
        .slice(0, 3);

      const options = [correct, ...uniqueDistractors].sort(() => Math.random() - 0.5);
      return { card, prompt, correct, options };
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
    await recordTodayReview();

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

  // Flashcards View
  if (mode === 'flashcards' && sessionQueue.length > 0) {
    const current = sessionQueue[0];
    return (
      <div className="mx-auto w-full max-w-[640px] space-y-5">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => {
              setMode('dashboard');
              void loadData();
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full app-surface-2 hover:bg-[var(--primary)]/30 text-xs font-semibold transition-colors"
          >
            <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
            <span>Thoát phiên ôn</span>
          </button>
          <span className="text-sm font-bold tabular-nums text-[var(--text-muted)]">
            Còn {sessionQueue.length} thẻ
          </span>
        </div>

        <div className="app-card p-6 sm:p-8 min-h-[280px] flex flex-col justify-between gap-6">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>{current.source}</span>
            <button
              type="button"
              onClick={() => speakText(current.front, 'us')}
              aria-label="Phát âm mặt trước"
              className="p-2 rounded-full app-surface-2 hover:bg-[var(--sky)]/40"
            >
              <Volume2 className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </div>

          <div className="text-center space-y-4 py-4">
            <h2 className="font-display text-2xl sm:text-3xl font-extrabold">{current.front}</h2>
            {flipped && (
              <div className="pt-4 border-t border-[var(--border)] space-y-2">
                <p className="text-lg font-semibold">{current.back}</p>
                {current.example && (
                  <p className="text-sm italic text-[var(--text-muted)]">{current.example}</p>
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
                onClick={() => setMode('dashboard')}
                className="px-4 py-2 rounded-full app-surface-2 text-xs font-bold"
              >
                Về bảng Ôn tập
              </button>
              {wrongOnes.length > 0 && (
                <button
                  type="button"
                  onClick={() => startFlashcards(wrongOnes.map((w) => w.q.card))}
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
            onClick={() => setMode('dashboard')}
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
          <p className="text-xs font-semibold text-[var(--text-muted)]">
            Chọn đáp án đúng ({quizDirection === 'en-vi' ? 'Anh → Việt' : 'Việt → Anh'})
          </p>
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
      <div className="space-y-1">
        <h1 className="font-display text-2xl sm:text-3xl font-extrabold">Ôn tập (SM-2)</h1>
        <p className="text-sm text-[var(--text-muted)]">
          Lặp lại ngắt quãng giúp ghi nhớ từ vựng và mẫu câu bền vững.
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="app-card p-5 space-y-1">
          <p className="text-xs font-semibold text-[var(--text-muted)]">Hôm nay cần ôn</p>
          <p className="text-3xl font-extrabold font-display tabular-nums">{dueCards.length}</p>
        </div>
        <div className="app-card p-5 space-y-1">
          <p className="text-xs font-semibold text-[var(--text-muted)]">Thẻ mới</p>
          <p className="text-3xl font-extrabold font-display tabular-nums">{newCardsCount}</p>
        </div>
        <div className="app-card p-5 space-y-1">
          <p className="text-xs font-semibold text-[var(--text-muted)]">Tổng số thẻ</p>
          <p className="text-3xl font-extrabold font-display tabular-nums">{allCards.length}</p>
        </div>
        <div className="app-card p-5 space-y-1">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-[var(--text-muted)]">Chuỗi ngày</p>
            <Flame className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.75} />
          </div>
          <p className="text-3xl font-extrabold font-display tabular-nums">{streak}</p>
        </div>
      </div>

      {allCards.length === 0 ? (
        <div className="app-card p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-[16px] bg-[var(--primary)] text-[var(--primary-text)] flex items-center justify-center mx-auto">
            <Layers className="w-6 h-6" strokeWidth={1.75} />
          </div>
          <h2 className="text-xl font-bold font-display">Chưa có thẻ ôn tập nào</h2>
          <p className="text-sm text-[var(--text-muted)] max-w-md mx-auto">
            Bạn có thể thêm thẻ từ nút &ldquo;Thêm vào ôn tập&rdquo; ở trang Tra từ, Động từ bất quy tắc,
            Ngữ pháp, Thành ngữ hoặc từ Danh sách của tôi.
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-2">
            <Link
              to="/"
              className="px-4 py-2 rounded-full bg-[var(--primary)] text-[var(--primary-text)] text-xs font-bold"
            >
              Tra từ mới
            </Link>
            <Link
              to="/vocab"
              className="px-4 py-2 rounded-full app-surface-2 text-xs font-bold"
            >
              Mở Từ vựng
            </Link>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="app-card p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Check className="w-5 h-5" strokeWidth={1.75} />
              <h2 className="text-lg font-bold font-display">Ôn tập Flashcards</h2>
            </div>
            <p className="text-sm text-[var(--text-muted)]">
              {dueCards.length > 0
                ? `Bạn có ${dueCards.length} thẻ đến hạn ôn hôm nay.`
                : 'Hôm nay đã hết thẻ đến hạn, bạn vẫn có thể ôn lại toàn bộ bộ thẻ.'}
            </p>
            <button
              type="button"
              onClick={() => startFlashcards()}
              className="px-5 py-2.5 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)] text-sm font-bold"
            >
              Bắt đầu ôn
            </button>
          </div>

          <div className="app-card p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Sparkles className="w-5 h-5" strokeWidth={1.75} />
              <h2 className="text-lg font-bold font-display">Làm Quiz trắc nghiệm</h2>
            </div>
            {allCards.length < 4 ? (
              <p className="text-sm text-[var(--text-muted)]">
                Cần thêm ít nhất {4 - allCards.length} thẻ nữa (tối thiểu 4 thẻ) để mở chế độ Quiz.
              </p>
            ) : (
              <>
                <p className="text-sm text-[var(--text-muted)]">
                  Kiểm tra nhanh 10 câu hỏi ngẫu nhiên với 4 lựa chọn.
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
    </div>
  );
}
