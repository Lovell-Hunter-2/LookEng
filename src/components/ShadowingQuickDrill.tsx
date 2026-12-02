import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  RotateCcw,
  Volume2,
} from 'lucide-react';
import { ClickableEnglishText } from './ClickableEnglishText';
import {
  SHADOWING_SENTENCES,
  SHADOWING_TOPICS,
} from '../data/shadowing';
import { db, markModuleItemLearned } from '../services/db';
import { recordLearningActivity } from '../services/learningActivity';
import {
  SHADOWING_SPEEDS,
  computeShadowingProgress,
  countEnglishWords,
  filterShadowingSentences,
  isSpeechSynthesisSupported,
  selectVoiceForAccent,
  type ShadowingLevelFilter,
  type ShadowingSpeed,
  type ShadowingTopicFilter,
} from '../services/shadowingUtils';

const TOPIC_OPTIONS: ShadowingTopicFilter[] = ['Tất cả', ...SHADOWING_TOPICS];

const LEVEL_OPTIONS: Array<{ value: ShadowingLevelFilter; label: string }> = [
  { value: 'all', label: 'Tất cả cấp độ' },
  { value: 'short', label: 'Ngắn (< 10 từ)' },
  { value: 'medium', label: 'Vừa (10–15 từ)' },
];

export function ShadowingQuickDrill() {
  const [topicFilter, setTopicFilter] = useState<ShadowingTopicFilter>('Tất cả');
  const [levelFilter, setLevelFilter] = useState<ShadowingLevelFilter>('all');
  const [currentIndex, setCurrentIndex] = useState(0);
  const [showTranslation, setShowTranslation] = useState(true);
  const [speed, setSpeed] = useState<ShadowingSpeed>(1);
  const [practicedIds, setPracticedIds] = useState<Set<string>>(() => new Set());
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(() => isSpeechSynthesisSupported());
  const [speechNotice, setSpeechNotice] = useState<string | null>(() =>
    isSpeechSynthesisSupported()
      ? null
      : 'Trình duyệt hiện tại không hỗ trợ phát giọng nói (Web Speech Synthesis). Bạn vẫn có thể đọc câu tiếng Anh, xem bản dịch và chuyển câu bình thường.'
  );

  const activeUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  const filteredSentences = useMemo(
    () => filterShadowingSentences(SHADOWING_SENTENCES, topicFilter, levelFilter),
    [topicFilter, levelFilter]
  );

  const safeIndex =
    filteredSentences.length > 0 ? currentIndex % filteredSentences.length : 0;
  const currentSentence = filteredSentences[safeIndex] ?? null;

  const overallProgress = useMemo(
    () => computeShadowingProgress(SHADOWING_SENTENCES, practicedIds),
    [practicedIds]
  );

  const filteredProgress = useMemo(
    () => computeShadowingProgress(filteredSentences, practicedIds),
    [filteredSentences, practicedIds]
  );

  const stopSpeech = useCallback(() => {
    activeUtteranceRef.current = null;
    setIsSpeaking(false);
    if (isSpeechSynthesisSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore cancellation errors in restricted browsers
      }
    }
  }, []);

  useEffect(() => {
    let active = true;
    void db.moduleProgress
      .where('module')
      .equals('shadowing')
      .toArray()
      .then((rows) => {
        if (!active) return;
        const next = new Set<string>();
        for (const r of rows) {
          if (r.completed && r.itemId.startsWith('drill:')) {
            next.add(r.itemId.slice('drill:'.length));
          }
        }
        setPracticedIds(next);
      })
      .catch(() => {
        // Ignore storage unavailable errors
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const supported = isSpeechSynthesisSupported();
    setSpeechSupported(supported);
    if (!supported) {
      setSpeechNotice(
        'Trình duyệt hiện tại không hỗ trợ phát giọng nói (Web Speech Synthesis). Bạn vẫn có thể đọc câu tiếng Anh, xem bản dịch và tự đánh dấu "Đã luyện xong".'
      );
    }
    return () => {
      stopSpeech();
    };
  }, [stopSpeech]);

  const markPracticed = useCallback((id: string) => {
    setPracticedIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    void markModuleItemLearned('shadowing', `drill:${id}`, true).catch(() => {});
    const sentence = SHADOWING_SENTENCES.find((s) => s.id === id);
    void recordLearningActivity({
      activityType: 'shadowing_sentence',
      dedupKey: `drill:${id}`,
      label: sentence?.en.slice(0, 60) || id,
    });
  }, []);

  const speakCurrentSentence = useCallback(
    (overrideRate?: ShadowingSpeed) => {
      if (!currentSentence) return;

      if (!isSpeechSynthesisSupported()) {
        setSpeechSupported(false);
        setSpeechNotice(
          'Trình duyệt này không hỗ trợ phát giọng nói (speechSynthesis). Hãy thử mở trên Chrome, Edge hoặc Safari phiên bản mới.'
        );
        return;
      }

      setSpeechSupported(true);
      setSpeechNotice(null);

      try {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(currentSentence.en);
        utterance.lang = 'en-US';
        const voices = window.speechSynthesis.getVoices?.() ?? [];
        const matchedVoice = selectVoiceForAccent(voices, 'us');
        if (matchedVoice) utterance.voice = matchedVoice as SpeechSynthesisVoice;
        utterance.rate = overrideRate ?? speed;
        activeUtteranceRef.current = utterance;

        utterance.onstart = () => {
          if (activeUtteranceRef.current === utterance) {
            setIsSpeaking(true);
          }
        };
        utterance.onend = () => {
          if (activeUtteranceRef.current === utterance) {
            activeUtteranceRef.current = null;
            setIsSpeaking(false);
            markPracticed(currentSentence.id);
          }
        };
        utterance.onerror = (event) => {
          if (activeUtteranceRef.current !== utterance) return;
          activeUtteranceRef.current = null;
          setIsSpeaking(false);
          const errCode = (event as SpeechSynthesisErrorEvent | undefined)?.error;
          if (errCode !== 'interrupted' && errCode !== 'canceled') {
            setSpeechNotice(
              'Không thể phát âm thanh trên trình duyệt lúc này. Bạn có thể bấm Nghe lại hoặc tự đọc nhại theo câu.'
            );
          }
        };

        setIsSpeaking(true);
        window.speechSynthesis.speak(utterance);
      } catch {
        activeUtteranceRef.current = null;
        setIsSpeaking(false);
        setSpeechNotice(
          'Trình duyệt không thể khởi chạy tính năng phát giọng nói lúc này.'
        );
      }
    },
    [currentSentence, markPracticed, speed]
  );

  const handleSelectTopic = (topic: ShadowingTopicFilter) => {
    stopSpeech();
    setTopicFilter(topic);
    setCurrentIndex(0);
  };

  const handleSelectLevel = (level: ShadowingLevelFilter) => {
    stopSpeech();
    setLevelFilter(level);
    setCurrentIndex(0);
  };

  const handleNextSentence = () => {
    if (!currentSentence || filteredSentences.length === 0) return;
    stopSpeech();
    setCurrentIndex((prev) => (prev + 1) % filteredSentences.length);
  };

  const wordCount = currentSentence ? countEnglishWords(currentSentence.en) : 0;
  const isCurrentPracticed = currentSentence ? practicedIds.has(currentSentence.id) : false;

  return (
    <div className="space-y-4 sm:space-y-5">
      {(!speechSupported || speechNotice) && (
        <div
          role="status"
          className="rounded-[16px] bg-[var(--butter)] border border-[#E2C56B] shadow-[var(--shadow-card)] p-4 flex items-start gap-3 text-[var(--text)]"
        >
          <span className="w-8 h-8 rounded-full bg-[var(--butter-deep)] text-[var(--text)] flex items-center justify-center shrink-0">
            <AlertCircle className="w-4 h-4" strokeWidth={1.75} />
          </span>
          <p className="text-xs sm:text-sm font-medium leading-relaxed">{speechNotice}</p>
        </div>
      )}

      {currentSentence ? (
        <article className="app-card p-4 sm:p-6 space-y-4 sm:space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
            <div className="flex flex-wrap items-center gap-2 font-semibold">
              <span className="text-[var(--text)]">{currentSentence.topic}</span>
              <span aria-hidden="true">·</span>
              <span>
                {currentSentence.level === 'short' ? 'Ngắn' : 'Vừa'} ({wordCount} từ)
              </span>
              {isCurrentPracticed && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-[var(--text)] font-bold">
                    <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={2} />
                    Đã luyện
                  </span>
                </>
              )}
            </div>

            <span className="font-bold tabular-nums">
              Câu {safeIndex + 1} / {filteredSentences.length}
            </span>
          </div>

          <div className="p-4 sm:p-5 rounded-[16px] bg-[var(--bg)] border border-[var(--border)]">
            <p className="font-display text-lg sm:text-2xl font-extrabold leading-snug text-[var(--text)]">
              <ClickableEnglishText text={currentSentence.en} sourceLabel="Shadowing" />
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[var(--text-muted)]">
                Bản dịch tiếng Việt
              </span>
              <button
                type="button"
                onClick={() => setShowTranslation((prev) => !prev)}
                aria-expanded={showTranslation}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full app-surface-2 hover:bg-[var(--lavender)] text-[var(--text)] text-xs font-bold transition-colors whitespace-nowrap shrink-0"
              >
                {showTranslation ? (
                  <>
                    <EyeOff className="w-3.5 h-3.5" strokeWidth={1.75} />
                    Ẩn bản dịch
                  </>
                ) : (
                  <>
                    <Eye className="w-3.5 h-3.5" strokeWidth={1.75} />
                    Hiện bản dịch
                  </>
                )}
              </button>
            </div>

            {showTranslation ? (
              <div className="p-3 sm:p-3.5 rounded-[16px] app-surface-2 text-sm sm:text-base font-medium text-[var(--text)] leading-relaxed">
                {currentSentence.vi}
              </div>
            ) : (
              <div className="p-3 rounded-[16px] border border-dashed border-[var(--border)] text-xs sm:text-sm text-[var(--text-muted)]">
                Bản dịch đang ẩn — hãy nghe và nhại lại trước khi mở kiểm tra nghĩa nhé.
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-[var(--border)]">
            <span className="text-xs sm:text-sm font-bold text-[var(--text-muted)]">
              Tốc độ đọc (en-US)
            </span>
            <div className="inline-flex items-center gap-1.5" role="group" aria-label="Tốc độ đọc">
              {SHADOWING_SPEEDS.map((rate) => {
                const active = speed === rate;
                return (
                  <button
                    key={rate}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSpeed(rate)}
                    className={`min-h-[38px] px-3.5 py-1.5 rounded-full text-xs sm:text-sm font-bold tabular-nums transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-[var(--matcha)] text-[var(--text)]'
                        : 'app-surface-2 hover:bg-[var(--sky)] text-[var(--text)]'
                    }`}
                  >
                    {rate}x
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2.5 pt-0.5">
            <button
              type="button"
              onClick={() => speakCurrentSentence()}
              disabled={!speechSupported}
              data-loading={isSpeaking ? 'true' : undefined}
              className={`min-h-[46px] px-5 py-2.5 rounded-full text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
                isSpeaking
                  ? 'bg-[var(--peach)] text-[var(--text)]'
                  : 'bg-[var(--matcha)] hover:bg-[var(--matcha-hover)] text-[var(--text)]'
              }`}
            >
              <Volume2 className="w-4 h-4 shrink-0" strokeWidth={1.75} />
              <span>{isSpeaking ? 'Đang phát...' : 'Nghe'}</span>
            </button>

            <button
              type="button"
              onClick={() => speakCurrentSentence()}
              disabled={!speechSupported}
              className="min-h-[46px] px-5 py-2.5 rounded-full bg-[var(--sky)] hover:bg-[var(--sky-deep)] text-[var(--text)] text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-4 h-4 shrink-0" strokeWidth={1.75} />
              <span>Nghe lại</span>
            </button>

            <button
              type="button"
              onClick={() => markPracticed(currentSentence.id)}
              aria-pressed={isCurrentPracticed}
              className={`min-h-[46px] px-4 py-2.5 rounded-full text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
                isCurrentPracticed
                  ? 'bg-[var(--matcha)] text-[var(--text)]'
                  : 'app-surface-2 hover:bg-[var(--matcha)]/60 text-[var(--text)]'
              }`}
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.75} />
              <span>{isCurrentPracticed ? 'Đã luyện xong' : 'Xác nhận đã luyện'}</span>
            </button>

            <button
              type="button"
              onClick={handleNextSentence}
              className="col-span-2 sm:col-span-1 sm:ml-auto min-h-[46px] px-5 py-2.5 rounded-full bg-[var(--peach)] hover:bg-[var(--peach-hover)] text-[var(--text)] text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              <span>Câu tiếp theo</span>
              <ArrowRight className="w-4 h-4 shrink-0" strokeWidth={1.75} />
            </button>
          </div>
        </article>
      ) : (
        <div className="app-card p-6 text-center text-sm text-[var(--text-muted)]">
          Chưa có câu phù hợp với bộ lọc hiện tại.
        </div>
      )}

      <section className="app-card p-4 sm:p-5 space-y-3.5" aria-label="Bộ lọc câu luyện tập">
        <div className="space-y-1.5">
          <p className="text-xs font-bold text-[var(--text-muted)]">Chủ đề giao tiếp</p>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Chọn chủ đề">
            {TOPIC_OPTIONS.map((topic) => {
              const active = topicFilter === topic;
              return (
                <button
                  key={topic}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleSelectTopic(topic)}
                  className={`px-3.5 py-2 rounded-full text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[var(--matcha)] text-[var(--text)]'
                      : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {topic}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-1.5">
          <p className="text-xs font-bold text-[var(--text-muted)]">Cấp độ độ dài câu</p>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Chọn cấp độ">
            {LEVEL_OPTIONS.map((opt) => {
              const active = levelFilter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleSelectLevel(opt.value)}
                  className={`px-3.5 py-2 rounded-full text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[var(--sky)] text-[var(--text)]'
                      : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <section className="rounded-[16px] bg-[var(--lavender)] border border-[#AE9BD6] shadow-[var(--shadow-card)] p-4 sm:p-5 text-[var(--text)] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.75} />
            <h2 className="font-display text-sm sm:text-base font-bold">
              Tiến độ câu lẻ phiên này
            </h2>
          </div>
          <span className="text-xs sm:text-sm font-extrabold tabular-nums">
            Đã luyện {overallProgress.practicedCount} / {overallProgress.totalCount} câu (
            {overallProgress.percent}%)
          </span>
        </div>

        <div
          role="progressbar"
          aria-valuenow={overallProgress.percent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Tiến độ luyện Shadowing câu lẻ"
          className="w-full h-2.5 rounded-full bg-[var(--surface)]/85 overflow-hidden border border-[#AE9BD6]"
        >
          <div
            className="h-full rounded-full bg-[var(--matcha)] transition-all duration-300"
            style={{ width: `${overallProgress.percent}%` }}
          />
        </div>

        <p className="text-xs font-medium">
          Bộ lọc hiện tại: đã luyện {filteredProgress.practicedCount} / {filteredProgress.totalCount}{' '}
          câu
        </p>
      </section>
    </div>
  );
}
