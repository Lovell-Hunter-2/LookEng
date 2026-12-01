import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Pause,
  Play,
  RotateCcw,
  Square,
  Volume2,
} from 'lucide-react';
import { ClickableEnglishText } from './ClickableEnglishText';
import {
  SHADOWING_CATEGORY_VI_MAP,
  type ShadowingAccent,
  type ShadowingScript,
} from '../data/shadowing';
import { playPronunciation } from '../services/audio';
import {
  SHADOWING_SPEEDS,
  buildShadowingVocabMap,
  countScriptWords,
  getSegmentTextForAccent,
  isSpeechSynthesisSupported,
  selectVoiceForAccent,
  type ShadowingSpeed,
} from '../services/shadowingUtils';
import { useApp } from '../store/useApp';

interface ShadowingScriptPlayerProps {
  script: ShadowingScript;
  isCompleted: boolean;
  onToggleCompleted: (scriptId: string, nextValue: boolean) => void;
  onBack: () => void;
}

export function ShadowingScriptPlayer({
  script,
  isCompleted,
  onToggleCompleted,
  onBack,
}: ShadowingScriptPlayerProps) {
  const openLookupModal = useApp((s) => s.openLookupModal);
  const [accent, setAccent] = useState<ShadowingAccent>('us');
  const [speed, setSpeed] = useState<ShadowingSpeed>(1);
  const [showTranslation, setShowTranslation] = useState(true);
  const [stepShadowingMode, setStepShadowingMode] = useState(false);
  const [activeSegmentIndex, setActiveSegmentIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playMode, setPlayMode] = useState<'idle' | 'all' | 'single'>('idle');
  const [waitingUserRepeat, setWaitingUserRepeat] = useState(false);
  const [availableVoices, setAvailableVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [speechNotice, setSpeechNotice] = useState<string | null>(null);

  const playbackTokenRef = useRef(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const speechSupported = isSpeechSynthesisSupported();

  const vocabMap = useMemo(
    () => buildShadowingVocabMap(script.keyVocab),
    [script.keyVocab]
  );

  const wordCount = useMemo(
    () => countScriptWords(script, accent),
    [script, accent]
  );

  const hasStaticAudioForAccent = Boolean(script.audio[accent]);
  const selectedVoice = useMemo(
    () => selectVoiceForAccent(availableVoices, accent),
    [availableVoices, accent]
  );

  const stopAllAudio = useCallback(() => {
    playbackTokenRef.current += 1;
    setIsPlaying(false);
    setPlayMode('idle');

    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      } catch {
        // Ignore cleanup errors
      }
      audioRef.current = null;
    }

    if (isSpeechSynthesisSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore browser cancel restrictions
      }
    }
  }, []);

  useEffect(() => {
    setActiveSegmentIndex(0);
    setWaitingUserRepeat(false);
    setSpeechNotice(null);
    stopAllAudio();
    return () => {
      stopAllAudio();
    };
  }, [script.id, stopAllAudio]);

  useEffect(() => {
    if (!isSpeechSynthesisSupported()) return;
    const loadVoices = () => {
      try {
        const list = window.speechSynthesis.getVoices?.() ?? [];
        if (list.length > 0) setAvailableVoices(list);
      } catch {
        // Ignore voice lookup issues
      }
    };
    loadVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
    };
  }, []);

  const speakSingleSegment = useCallback(
    (
      segIndex: number,
      mode: 'all' | 'single',
      token: number,
      currentAccent: ShadowingAccent,
      currentRate: ShadowingSpeed,
      isStepMode: boolean
    ) => {
      if (token !== playbackTokenRef.current) return;
      const seg = script.segments[segIndex];
      if (!seg) {
        setIsPlaying(false);
        setPlayMode('idle');
        return;
      }

      setActiveSegmentIndex(segIndex);
      setWaitingUserRepeat(false);

      if (!isSpeechSynthesisSupported()) {
        setIsPlaying(false);
        setPlayMode('idle');
        setSpeechNotice(
          'Trình duyệt hiện tại không hỗ trợ Web Speech Synthesis nên không thể phát giọng đọc tự động. Bạn vẫn có thể đọc lời thoại, tra từ trực tiếp và tự luyện Shadowing.'
        );
        return;
      }

      try {
        window.speechSynthesis.cancel();
        const textToSpeak = getSegmentTextForAccent(seg, currentAccent);
        const utterance = new SpeechSynthesisUtterance(textToSpeak);
        utterance.lang = currentAccent === 'uk' ? 'en-GB' : 'en-US';
        utterance.rate = currentRate;

        const voices = window.speechSynthesis.getVoices?.() ?? availableVoices;
        const matched = selectVoiceForAccent(voices, currentAccent);
        if (matched) {
          utterance.voice = matched as SpeechSynthesisVoice;
        }

        utterance.onend = () => {
          if (token !== playbackTokenRef.current) return;
          if (mode === 'all' && !isStepMode && segIndex + 1 < script.segments.length) {
            speakSingleSegment(
              segIndex + 1,
              'all',
              token,
              currentAccent,
              currentRate,
              isStepMode
            );
            return;
          }
          setIsPlaying(false);
          setPlayMode('idle');
          if (isStepMode) {
            setWaitingUserRepeat(true);
          }
        };

        utterance.onerror = (event) => {
          if (token !== playbackTokenRef.current) return;
          const errCode = (event as SpeechSynthesisErrorEvent | undefined)?.error;
          setIsPlaying(false);
          setPlayMode('idle');
          if (errCode !== 'interrupted' && errCode !== 'canceled') {
            setSpeechNotice(
              'Không thể phát âm thanh trên trình duyệt lúc này. Bạn có thể bấm Nghe lại hoặc tự đọc nhại theo đoạn đang chọn.'
            );
          }
        };

        setSpeechNotice(null);
        setIsPlaying(true);
        setPlayMode(mode);
        window.speechSynthesis.speak(utterance);
      } catch {
        setIsPlaying(false);
        setPlayMode('idle');
        setSpeechNotice('Trình duyệt không thể khởi chạy phát âm thanh lúc này.');
      }
    },
    [availableVoices, script.segments]
  );

  const handlePlayAll = () => {
    if (isPlaying && playMode === 'all') {
      stopAllAudio();
      return;
    }
    stopAllAudio();
    const token = playbackTokenRef.current;

    const staticUrl = script.audio[accent];
    if (staticUrl && typeof Audio !== 'undefined') {
      try {
        const audio = new Audio(staticUrl);
        audio.playbackRate = speed;
        audioRef.current = audio;
        audio.onended = () => {
          if (token === playbackTokenRef.current) {
            setIsPlaying(false);
            setPlayMode('idle');
          }
        };
        audio.onerror = () => {
          if (token === playbackTokenRef.current) {
            speakSingleSegment(
              activeSegmentIndex,
              'all',
              token,
              accent,
              speed,
              stepShadowingMode
            );
          }
        };
        setIsPlaying(true);
        setPlayMode('all');
        void audio.play();
        return;
      } catch {
        // Fall through to Web Speech synthesis
      }
    }

    speakSingleSegment(
      activeSegmentIndex,
      'all',
      token,
      accent,
      speed,
      stepShadowingMode
    );
  };

  const handlePlaySegment = (index: number) => {
    stopAllAudio();
    const token = playbackTokenRef.current;
    speakSingleSegment(index, 'single', token, accent, speed, stepShadowingMode);
  };

  const handleReplayCurrent = () => {
    handlePlaySegment(activeSegmentIndex);
  };

  const handleSelectAccent = (nextAccent: ShadowingAccent) => {
    if (nextAccent === accent) return;
    stopAllAudio();
    setWaitingUserRepeat(false);
    setAccent(nextAccent);
  };

  const handleStepSegment = (delta: number) => {
    const nextIdx = Math.max(0, Math.min(script.segments.length - 1, activeSegmentIndex + delta));
    stopAllAudio();
    setWaitingUserRepeat(false);
    setActiveSegmentIndex(nextIdx);
    if (stepShadowingMode) {
      const token = playbackTokenRef.current;
      speakSingleSegment(nextIdx, 'single', token, accent, speed, true);
    }
  };

  const activeSegment = script.segments[activeSegmentIndex] ?? script.segments[0];
  const ukVariantCount = useMemo(
    () => script.segments.filter((s) => Boolean(s.enUk)).length,
    [script.segments]
  );

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Top Bar: Back + Completion */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <button
          type="button"
          onClick={() => {
            stopAllAudio();
            onBack();
          }}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-full app-surface-2 hover:bg-[var(--sky)] text-[var(--text)] text-xs sm:text-sm font-bold transition-colors whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="w-4 h-4 shrink-0" strokeWidth={1.75} />
          <span>Quay lại thư viện</span>
        </button>

        <button
          type="button"
          onClick={() => onToggleCompleted(script.id, !isCompleted)}
          aria-pressed={isCompleted}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs sm:text-sm font-bold transition-colors whitespace-nowrap shrink-0 ${
            isCompleted
              ? 'bg-[var(--matcha)] text-[var(--text)]'
              : 'app-surface-2 hover:bg-[var(--matcha)]/60 text-[var(--text)]'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.85} />
          <span>{isCompleted ? 'Đã hoàn thành' : 'Đánh dấu hoàn thành'}</span>
        </button>
      </div>

      {/* Script Header & Unboxed Metadata */}
      <section className="app-card p-5 sm:p-6 space-y-3">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold text-[var(--text-muted)]">
          <span className="font-extrabold text-[var(--text)]">{script.level}</span>
          <span aria-hidden="true">·</span>
          <span>{script.category}</span>
          <span className="hidden sm:inline text-[var(--text-subtle)]">
            ({SHADOWING_CATEGORY_VI_MAP[script.category]})
          </span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{script.durationLabel}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{script.segments.length} đoạn</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{wordCount} từ</span>
        </div>

        <div className="space-y-1">
          <h2 className="font-display text-xl sm:text-2xl font-extrabold text-[var(--text)]">
            {script.title}
          </h2>
          <p className="text-sm sm:text-base font-semibold text-[var(--text-muted)]">
            {script.titleVi}
          </p>
        </div>

        <p className="text-xs sm:text-sm text-[var(--text-muted)] leading-relaxed">
          {script.summary}
        </p>

        <div className="pt-2 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
          <span>
            <strong className="text-[var(--text)]">Mục tiêu luyện:</strong> {script.purpose}
          </span>
          {ukVariantCount > 0 && (
            <span className="tabular-nums">
              Khác biệt từ vựng UK/US: {ukVariantCount} câu
            </span>
          )}
        </div>
      </section>

      {/* Player Control Deck */}
      <section className="app-card p-4 sm:p-5 space-y-4" aria-label="Điều khiển luyện nghe và nhại">
        {/* Row 1: Accent + Speed + Translation + Step Mode */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--border)]">
          {/* UK / US Accent Toggle */}
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-[var(--text-muted)] whitespace-nowrap">
              Giọng đọc:
            </span>
            <div
              className="inline-flex items-center p-1 rounded-full app-surface-2"
              role="group"
              aria-label="Chọn giọng Anh-Mỹ hoặc Anh-Anh"
            >
              <button
                type="button"
                aria-pressed={accent === 'us'}
                onClick={() => handleSelectAccent('us')}
                className={`px-3 py-1.5 rounded-full text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                  accent === 'us'
                    ? 'bg-[var(--matcha)] text-[var(--text)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                US · Mỹ
              </button>
              <button
                type="button"
                aria-pressed={accent === 'uk'}
                onClick={() => handleSelectAccent('uk')}
                className={`px-3 py-1.5 rounded-full text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                  accent === 'uk'
                    ? 'bg-[var(--sky)] text-[var(--text)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                UK · Anh
              </button>
            </div>
          </div>

          {/* Speed Selector */}
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-[var(--text-muted)] whitespace-nowrap">
              Tốc độ:
            </span>
            <div className="inline-flex items-center gap-1" role="group" aria-label="Tốc độ phát">
              {SHADOWING_SPEEDS.map((rate) => {
                const active = speed === rate;
                return (
                  <button
                    key={rate}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSpeed(rate)}
                    className={`min-h-[34px] px-3 py-1 rounded-full text-xs font-bold tabular-nums transition-colors whitespace-nowrap shrink-0 ${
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

          {/* Translation & Step Mode Toggles */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setStepShadowingMode((prev) => !prev)}
              aria-pressed={stepShadowingMode}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                stepShadowingMode
                  ? 'bg-[var(--butter)] text-[var(--text)]'
                  : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              <Pause className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
              <span>Nhại từng câu: {stepShadowingMode ? 'Bật' : 'Tắt'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowTranslation((prev) => !prev)}
              aria-expanded={showTranslation}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full app-surface-2 hover:bg-[var(--lavender)] text-[var(--text)] text-xs font-bold transition-colors whitespace-nowrap shrink-0"
            >
              {showTranslation ? (
                <>
                  <EyeOff className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                  <span>Ẩn bản dịch</span>
                </>
              ) : (
                <>
                  <Eye className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                  <span>Hiện bản dịch</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Row 2: Primary Playback Buttons */}
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handlePlayAll}
            disabled={!speechSupported && !hasStaticAudioForAccent}
            data-loading={isPlaying && playMode === 'all' ? 'true' : undefined}
            className={`min-h-[44px] px-5 py-2.5 rounded-full text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
              isPlaying && playMode === 'all'
                ? 'bg-[var(--peach)] text-[var(--text)]'
                : 'bg-[var(--matcha)] hover:bg-[var(--matcha-hover)] text-[var(--text)]'
            }`}
          >
            {isPlaying && playMode === 'all' ? (
              <>
                <Square className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                <span>Dừng phát</span>
              </>
            ) : (
              <>
                <Play className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                <span>Nghe toàn bài</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => handlePlaySegment(activeSegmentIndex)}
            disabled={!speechSupported}
            className="min-h-[44px] px-4 py-2.5 rounded-full bg-[var(--sky)] hover:bg-[var(--sky-deep)] text-[var(--text)] text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0"
          >
            <Volume2 className="w-4 h-4 shrink-0" strokeWidth={1.75} />
            <span>Nghe câu {activeSegmentIndex + 1}</span>
          </button>

          <button
            type="button"
            onClick={handleReplayCurrent}
            disabled={!speechSupported}
            className="min-h-[44px] px-4 py-2.5 rounded-full app-surface-2 hover:bg-[var(--lavender)] text-[var(--text)] text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-4 h-4 shrink-0" strokeWidth={1.75} />
            <span>Lặp lại câu</span>
          </button>

          <div className="sm:ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleStepSegment(-1)}
              disabled={activeSegmentIndex <= 0}
              aria-label="Câu trước"
              className="min-h-[42px] px-3.5 py-2 rounded-full app-surface-2 hover:bg-[var(--sky)] text-[var(--text)] text-xs font-bold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
            >
              <ChevronLeft className="w-4 h-4 shrink-0" strokeWidth={1.75} />
              <span>Câu trước</span>
            </button>
            <span className="text-xs font-bold text-[var(--text-muted)] tabular-nums px-1">
              {activeSegmentIndex + 1}/{script.segments.length}
            </span>
            <button
              type="button"
              onClick={() => handleStepSegment(1)}
              disabled={activeSegmentIndex >= script.segments.length - 1}
              aria-label="Câu sau"
              className="min-h-[42px] px-3.5 py-2 rounded-full app-surface-2 hover:bg-[var(--sky)] text-[var(--text)] text-xs font-bold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
            >
              <span>Câu sau</span>
              <ChevronRight className="w-4 h-4 shrink-0" strokeWidth={1.75} />
            </button>
          </div>
        </div>

        {/* Step-by-step Shadowing Prompt */}
        {waitingUserRepeat && activeSegment && (
          <div
            role="status"
            className="rounded-[12px] bg-[var(--butter)]/70 border border-[#E2C56B] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm text-[var(--text)]"
          >
            <span className="font-semibold">
              Lượt của bạn: đọc nhại lại câu {activeSegmentIndex + 1} theo giọng{' '}
              {accent === 'uk' ? 'Anh (en-GB)' : 'Mỹ (en-US)'}, rồi nghe lại hoặc chuyển câu tiếp theo.
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleReplayCurrent}
                className="px-3 py-1.5 rounded-full bg-[var(--surface)] border border-[#E2C56B] text-xs font-bold hover:bg-[var(--bg)] whitespace-nowrap shrink-0"
              >
                Nghe lại câu này
              </button>
              {activeSegmentIndex + 1 < script.segments.length && (
                <button
                  type="button"
                  onClick={() => handleStepSegment(1)}
                  className="px-3 py-1.5 rounded-full bg-[var(--matcha)] text-xs font-bold hover:bg-[var(--matcha-hover)] whitespace-nowrap shrink-0"
                >
                  Qua câu {activeSegmentIndex + 2}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Honest Audio Mode Info / Browser Fallback Notice */}
        {speechNotice ? (
          <div
            role="status"
            className="rounded-[12px] bg-[var(--butter)] border border-[#E2C56B] p-3.5 flex items-start gap-2.5 text-xs sm:text-sm text-[var(--text)]"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} />
            <p className="font-medium leading-relaxed">{speechNotice}</p>
          </div>
        ) : (
          <p className="text-xs text-[var(--text-muted)] leading-relaxed">
            {hasStaticAudioForAccent
              ? `Đang phát tệp âm thanh thu sẵn cho giọng ${accent.toUpperCase()}.`
              : speechSupported
                ? `Đang dùng giọng đọc tổng hợp trình duyệt (${accent === 'uk' ? 'en-GB' : 'en-US'}${
                    selectedVoice ? ` · ${selectedVoice.name}` : ''
                  }) vì chưa đính kèm tệp thu âm tĩnh.`
                : 'Trình duyệt không hỗ trợ đọc giọng nói tự động; bạn vẫn có thể bấm vào từng từ tiếng Anh để tra nghĩa và đọc nhại theo bản chép lời.'}
          </p>
        )}
      </section>

      {/* Segments Transcript List */}
      <section className="space-y-3" aria-label="Bản chép lời theo từng đoạn">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <h3 className="font-display text-base sm:text-lg font-bold text-[var(--text)]">
            Nội dung luyện tập ({script.segments.length} câu)
          </h3>
          <span className="text-xs text-[var(--text-muted)]">
            Bấm trực tiếp vào bất kỳ từ tiếng Anh nào để tra nghĩa nhanh tại chỗ
          </span>
        </div>

        <div className="space-y-2.5">
          {script.segments.map((seg, idx) => {
            const isActive = idx === activeSegmentIndex;
            const isSegmentSpeaking = isPlaying && isActive;
            const displayEn = getSegmentTextForAccent(seg, accent);
            const hasAccentVariant = Boolean(seg.enUk && seg.enUk !== seg.en);

            return (
              <article
                key={seg.id}
                className={`rounded-[16px] border p-4 sm:p-5 transition-colors space-y-2.5 ${
                  isActive
                    ? 'bg-[var(--surface)] border-[#9ACBAE] shadow-[0_2px_0_#B9E0CA]'
                    : 'bg-[var(--surface)] border-[var(--border)] shadow-[var(--shadow-card)]'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs font-bold text-[var(--text-muted)] tabular-nums">
                    <span className="text-[var(--text)]">
                      Câu {String(idx + 1).padStart(2, '0')}
                    </span>
                    {hasAccentVariant && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          {accent === 'uk' ? 'Phiên bản UK' : 'Phiên bản US'}
                        </span>
                      </>
                    )}
                    {isSegmentSpeaking && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[var(--text)]">Đang phát</span>
                      </>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => handlePlaySegment(idx)}
                    disabled={!speechSupported}
                    aria-label={`Nghe câu ${idx + 1}`}
                    className={`min-h-[36px] px-3 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                      isSegmentSpeaking
                        ? 'bg-[var(--peach)] text-[var(--text)]'
                        : isActive
                          ? 'bg-[var(--matcha)] text-[var(--text)] hover:bg-[var(--matcha-hover)]'
                          : 'app-surface-2 text-[var(--text)] hover:bg-[var(--sky)]'
                    }`}
                  >
                    <Volume2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                    <span>{isSegmentSpeaking ? 'Đang phát' : 'Nghe'}</span>
                  </button>
                </div>

                <p className="text-base sm:text-lg font-semibold leading-relaxed text-[var(--text)]">
                  <ClickableEnglishText
                    text={displayEn}
                    localTranslations={vocabMap}
                    sourceLabel="Shadowing"
                  />
                </p>

                {showTranslation && (
                  <p className="text-sm text-[var(--text-muted)] leading-relaxed pt-1 border-t border-[var(--border)]/70">
                    {seg.vi}
                  </p>
                )}

                {seg.focusNote && (
                  <p className="text-xs text-[var(--text-subtle)] leading-relaxed">
                    <strong className="font-semibold text-[var(--text-muted)]">
                      Gợi ý ngữ điệu:
                    </strong>{' '}
                    {seg.focusNote}
                  </p>
                )}
              </article>
            );
          })}
        </div>
      </section>

      {/* Key Vocabulary Section */}
      {script.keyVocab.length > 0 && (
        <section className="app-card p-5 sm:p-6 space-y-3.5" aria-label="Từ vựng trọng tâm">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.75} />
            <h3 className="font-display text-base font-bold text-[var(--text)]">
              Từ vựng nổi bật ({script.keyVocab.length})
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {script.keyVocab.map((item) => (
              <div
                key={item.word}
                className="rounded-[12px] bg-[var(--bg)] border border-[var(--border)] px-3.5 py-3 flex items-start justify-between gap-2.5"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <button
                      type="button"
                      data-word-popover-btn="true"
                      onClick={(e) =>
                        openLookupModal(item.word, e.currentTarget, {
                          localTranslation: {
                            word: item.word,
                            meaningVi: item.vi,
                            ipa: item.ipa,
                            pos: item.pos,
                          },
                          sourceLabel: 'Shadowing',
                        })
                      }
                      className="font-display font-bold text-sm text-[var(--text)] hover:underline cursor-pointer text-left"
                    >
                      {item.word}
                    </button>
                    <span className="text-xs text-[var(--text-subtle)] font-mono">
                      {item.ipa}
                    </span>
                    <span className="text-xs text-[var(--text-muted)] italic">
                      {item.pos}
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm text-[var(--text-muted)]">{item.vi}</p>
                </div>

                <button
                  type="button"
                  onClick={() => void playPronunciation(null, item.word, accent)}
                  aria-label={`Phát âm ${item.word}`}
                  className="w-9 h-9 rounded-full app-surface-2 hover:bg-[var(--sky)] text-[var(--text)] flex items-center justify-center shrink-0 transition-colors"
                >
                  <Volume2 className="w-4 h-4" strokeWidth={1.75} />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
