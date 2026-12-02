import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  Bookmark,
  BookmarkPlus,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Headphones,
  Layers,
  Mic,
  Pause,
  Play,
  RotateCcw,
  Square,
  Volume2,
} from 'lucide-react';
import { ClickableEnglishText } from './ClickableEnglishText';
import { PHRASES_LIBRARY } from '../data/phrases';
import {
  SHADOWING_CATEGORY_VI_MAP,
  type ShadowingAccent,
  type ShadowingScript,
} from '../data/shadowing';
import { playPronunciation } from '../services/audio';
import { recordLearningActivity } from '../services/learningActivity';
import {
  SHADOWING_SPEEDS,
  buildShadowingVocabMap,
  countScriptWords,
  findPhrasesInScript,
  getReviewStorageKey,
  getSegmentTextForAccent,
  inspectVoiceForAccent,
  isSpeechSynthesisSupported,
  resolveResumeSegmentIndex,
  type ShadowingLearningMode,
  type ShadowingSpeed,
} from '../services/shadowingUtils';
import {
  buildVocabEntryId,
  getAllVocabEntries,
  saveVocabularyEntry,
  type VocabSourceRefInput,
} from '../services/vocabFlow';
import { useApp } from '../store/useApp';

interface ShadowingScriptPlayerProps {
  script: ShadowingScript;
  isCompleted: boolean;
  initialMode?: ShadowingLearningMode;
  onToggleCompleted: (scriptId: string, nextValue: boolean) => void;
  onBack: () => void;
}

const LEARNING_MODES: Array<{
  id: ShadowingLearningMode;
  label: string;
  hint: string;
}> = [
  { id: 'listen', label: 'Nghe', hint: 'Nghe liền mạch' },
  { id: 'read', label: 'Đọc', hint: 'Song ngữ & tra từ' },
  { id: 'shadow', label: 'Nhại theo', hint: 'Dừng từng câu' },
  { id: 'review', label: 'Ôn lại', hint: 'Câu khó & cụm từ' },
];

function loadMarkedSegmentIds(scriptId: string): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(getReviewStorageKey(scriptId));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((x) => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function saveMarkedSegmentIds(scriptId: string, ids: ReadonlySet<string>): void {
  if (typeof window === 'undefined') return;
  try {
    if (ids.size === 0) {
      window.localStorage.removeItem(getReviewStorageKey(scriptId));
    } else {
      window.localStorage.setItem(getReviewStorageKey(scriptId), JSON.stringify(Array.from(ids)));
    }
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function ShadowingScriptPlayer({
  script,
  isCompleted,
  initialMode = 'listen',
  onToggleCompleted,
  onBack,
}: ShadowingScriptPlayerProps) {
  const openLookupModal = useApp((s) => s.openLookupModal);
  const pushToast = useApp((s) => s.pushToast);
  const [savedVocabIds, setSavedVocabIds] = useState<Set<string>>(() => new Set());
  const [learningMode, setLearningMode] = useState<ShadowingLearningMode>(initialMode);
  const [accent, setAccent] = useState<ShadowingAccent>('us');
  const [speed, setSpeed] = useState<ShadowingSpeed>(1);
  const [showTranslation, setShowTranslation] = useState(true);
  const [hideTranscriptInListen, setHideTranscriptInListen] = useState(false);
  const [stepShadowingMode, setStepShadowingMode] = useState(initialMode === 'shadow');
  const [activeSegmentIndex, setActiveSegmentIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [playMode, setPlayMode] = useState<'idle' | 'all' | 'single'>('idle');
  const [waitingUserRepeat, setWaitingUserRepeat] = useState(false);
  const [availableVoices, setAvailableVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [speechNotice, setSpeechNotice] = useState<string | null>(null);
  const [markedSegmentIds, setMarkedSegmentIds] = useState<Set<string>>(() =>
    loadMarkedSegmentIds(script.id)
  );
  const [showMarkedOnly, setShowMarkedOnly] = useState(false);

  const playbackTokenRef = useRef(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const speechSupported = isSpeechSynthesisSupported();

  const scriptSourceRef = useMemo<VocabSourceRefInput>(
    () => ({
      kind: 'shadowing',
      sourceId: script.id,
      label: `Shadowing: ${script.title}`,
      route: `/shadowing?script=${encodeURIComponent(script.id)}`,
    }),
    [script.id, script.title]
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const list = await getAllVocabEntries();
        if (!cancelled) setSavedVocabIds(new Set(list.map((e) => e.id)));
      } catch {
        // Ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [script.id]);

  const vocabMap = useMemo(
    () => buildShadowingVocabMap(script.keyVocab),
    [script.keyVocab]
  );

  const matchedPhrases = useMemo(
    () => findPhrasesInScript(script, PHRASES_LIBRARY, accent),
    [script, accent]
  );

  const wordCount = useMemo(
    () => countScriptWords(script, accent),
    [script, accent]
  );

  const hasStaticAudioForAccent = Boolean(script.audio[accent]);
  const voiceInspection = useMemo(
    () => inspectVoiceForAccent(availableVoices, accent),
    [availableVoices, accent]
  );

  const stopAllAudio = useCallback((resetPause = true) => {
    playbackTokenRef.current += 1;
    setIsPlaying(false);
    setPlayMode('idle');
    if (resetPause) {
      setIsPaused(false);
    }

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
    setLearningMode(initialMode);
    setStepShadowingMode(initialMode === 'shadow');
    setHideTranscriptInListen(false);
    setShowMarkedOnly(false);
    setMarkedSegmentIds(loadMarkedSegmentIds(script.id));
    setActiveSegmentIndex(0);
    setWaitingUserRepeat(false);
    setSpeechNotice(null);
    stopAllAudio(true);
    return () => {
      stopAllAudio(true);
    };
  }, [script.id, initialMode, stopAllAudio]);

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
        setIsPaused(false);
        setPlayMode('idle');
        return;
      }

      setActiveSegmentIndex(segIndex);
      setWaitingUserRepeat(false);
      setIsPaused(false);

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
        const matched = inspectVoiceForAccent(voices, currentAccent).voice;
        if (matched) {
          utterance.voice = matched as SpeechSynthesisVoice;
        }

        utterance.onend = () => {
          if (token !== playbackTokenRef.current) return;
          void recordLearningActivity({
            activityType: 'shadowing_sentence',
            dedupKey: `${script.id}:${seg.id}`,
            label: script.title,
          });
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
          setIsPaused(false);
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

  const startPlaybackFromIndex = useCallback(
    (startIdx: number, mode: 'all' | 'single', rateOverride?: ShadowingSpeed, stepOverride?: boolean) => {
      stopAllAudio(true);
      const token = playbackTokenRef.current;
      const effectiveRate = rateOverride ?? speed;
      const effectiveStep = stepOverride ?? stepShadowingMode;
      const safeIndex = resolveResumeSegmentIndex(startIdx, script.segments.length);

      const staticUrl = script.audio[accent];
      if (mode === 'all' && staticUrl && typeof Audio !== 'undefined') {
        try {
          const audio = new Audio(staticUrl);
          audio.playbackRate = effectiveRate;
          audioRef.current = audio;
          audio.onended = () => {
            if (token === playbackTokenRef.current) {
              setIsPlaying(false);
              setIsPaused(false);
              setPlayMode('idle');
            }
          };
          audio.onerror = () => {
            if (token === playbackTokenRef.current) {
              speakSingleSegment(
                safeIndex,
                'all',
                token,
                accent,
                effectiveRate,
                effectiveStep
              );
            }
          };
          setIsPlaying(true);
          setIsPaused(false);
          setPlayMode('all');
          void audio.play();
          return;
        } catch {
          // Fall through to Web Speech synthesis
        }
      }

      speakSingleSegment(safeIndex, mode, token, accent, effectiveRate, effectiveStep);
    },
    [accent, script.audio, script.segments.length, speakSingleSegment, speed, stepShadowingMode, stopAllAudio]
  );

  const handlePlayPauseAll = () => {
    if (isPlaying && playMode === 'all') {
      // Reliable pause: cancel active TTS / pause audio element while keeping activeSegmentIndex
      playbackTokenRef.current += 1;
      setIsPlaying(false);
      setIsPaused(true);
      setPlayMode('idle');

      if (audioRef.current) {
        try {
          audioRef.current.pause();
        } catch {
          // Ignore
        }
      } else if (isSpeechSynthesisSupported()) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore
        }
      }
      return;
    }

    if (isPaused && audioRef.current) {
      const token = playbackTokenRef.current;
      audioRef.current.playbackRate = speed;
      setIsPlaying(true);
      setIsPaused(false);
      setPlayMode('all');
      void audioRef.current.play().catch(() => {
        if (token === playbackTokenRef.current) {
          startPlaybackFromIndex(activeSegmentIndex, 'all');
        }
      });
      return;
    }

    startPlaybackFromIndex(activeSegmentIndex, 'all');
  };

  const handleStopPlayback = () => {
    stopAllAudio(true);
    setWaitingUserRepeat(false);
  };

  const handlePlaySegment = (index: number) => {
    startPlaybackFromIndex(index, 'single');
  };

  const handleReplayCurrent = () => {
    startPlaybackFromIndex(activeSegmentIndex, 'single');
  };

  const handleSelectAccent = (nextAccent: ShadowingAccent) => {
    if (nextAccent === accent) return;
    stopAllAudio(true);
    setWaitingUserRepeat(false);
    setAccent(nextAccent);
  };

  const handleSelectSpeed = (nextSpeed: ShadowingSpeed) => {
    setSpeed(nextSpeed);
    if (audioRef.current) {
      audioRef.current.playbackRate = nextSpeed;
    }
    if (isPlaying && playMode !== 'idle') {
      startPlaybackFromIndex(activeSegmentIndex, playMode, nextSpeed);
    }
  };

  const handleSelectLearningMode = (mode: ShadowingLearningMode) => {
    setLearningMode(mode);
    setWaitingUserRepeat(false);

    if (mode === 'shadow') {
      setStepShadowingMode(true);
      setHideTranscriptInListen(false);
      setShowMarkedOnly(false);
    } else if (mode === 'listen') {
      setStepShadowingMode(false);
      setShowMarkedOnly(false);
    } else if (mode === 'read') {
      setStepShadowingMode(false);
      setHideTranscriptInListen(false);
      setShowTranslation(true);
      setShowMarkedOnly(false);
    } else {
      // review mode
      setStepShadowingMode(false);
      setHideTranscriptInListen(false);
      setShowTranslation(true);
    }
  };

  const handleStepSegment = (delta: number) => {
    const nextIdx = Math.max(0, Math.min(script.segments.length - 1, activeSegmentIndex + delta));
    stopAllAudio(true);
    setWaitingUserRepeat(false);
    setActiveSegmentIndex(nextIdx);
    if (stepShadowingMode) {
      startPlaybackFromIndex(nextIdx, 'single');
    }
  };

  const handleToggleMarkSegment = (segmentId: string) => {
    setMarkedSegmentIds((prev) => {
      const next = new Set(prev);
      if (next.has(segmentId)) {
        next.delete(segmentId);
      } else {
        next.add(segmentId);
      }
      saveMarkedSegmentIds(script.id, next);
      if (next.size === 0) {
        setShowMarkedOnly(false);
      }
      return next;
    });
  };

  const handlePlayFirstMarked = () => {
    const firstIdx = script.segments.findIndex((seg) => markedSegmentIds.has(seg.id));
    if (firstIdx >= 0) {
      startPlaybackFromIndex(firstIdx, 'single');
    }
  };

  const activeSegment = script.segments[activeSegmentIndex] ?? script.segments[0];
  const ukVariantCount = useMemo(
    () => script.segments.filter((s) => Boolean(s.enUk)).length,
    [script.segments]
  );

  const displayedSegments = useMemo(() => {
    const withIndex = script.segments.map((seg, idx) => ({ seg, idx }));
    if (learningMode === 'review' && showMarkedOnly && markedSegmentIds.size > 0) {
      return withIndex.filter(({ seg }) => markedSegmentIds.has(seg.id));
    }
    return withIndex;
  }, [learningMode, markedSegmentIds, script.segments, showMarkedOnly]);

  const transcriptHidden = learningMode === 'listen' && hideTranscriptInListen;

  const renderModeIcon = (id: ShadowingLearningMode) => {
    if (id === 'listen') return <Headphones className="w-3.5 h-3.5 shrink-0" strokeWidth={1.85} />;
    if (id === 'read') return <BookOpen className="w-3.5 h-3.5 shrink-0" strokeWidth={1.85} />;
    if (id === 'shadow') return <Mic className="w-3.5 h-3.5 shrink-0" strokeWidth={1.85} />;
    return <Bookmark className="w-3.5 h-3.5 shrink-0" strokeWidth={1.85} />;
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Top Bar: Back + Completion */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <button
          type="button"
          onClick={() => {
            stopAllAudio(true);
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

      {/* Learning Mode Switcher */}
      <section className="app-card p-3.5 sm:p-4 space-y-2.5" aria-label="Chọn chế độ học">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold text-[var(--text-muted)]">
            Chế độ luyện tập
          </span>
          <span className="text-xs text-[var(--text-subtle)]">
            {LEARNING_MODES.find((m) => m.id === learningMode)?.hint}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" role="tablist" aria-label="Chế độ học Shadowing">
          {LEARNING_MODES.map((mode) => {
            const active = learningMode === mode.id;
            const markSuffix =
              mode.id === 'review' && markedSegmentIds.size > 0
                ? ` (${markedSegmentIds.size})`
                : '';
            return (
              <button
                key={mode.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleSelectLearningMode(mode.id)}
                className={`min-h-[42px] px-3.5 py-2 rounded-[12px] text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[var(--matcha)] text-[var(--text)] border border-[#84C29F]'
                    : 'bg-[var(--bg)] border border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-alt)]'
                }`}
              >
                {renderModeIcon(mode.id)}
                <span>
                  {mode.label}
                  {markSuffix}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Player Control Deck */}
      <section className="app-card p-4 sm:p-5 space-y-4" aria-label="Điều khiển luyện nghe và nhại">
        {/* Row 1: Accent + Speed + Translation + Step/Hide Mode */}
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
                    onClick={() => handleSelectSpeed(rate)}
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

          {/* Translation, Hide Transcript (in Listen) & Step Mode Toggles */}
          <div className="flex flex-wrap items-center gap-2">
            {learningMode === 'listen' && (
              <button
                type="button"
                onClick={() => setHideTranscriptInListen((prev) => !prev)}
                aria-pressed={hideTranscriptInListen}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                  hideTranscriptInListen
                    ? 'bg-[var(--sky)] text-[var(--text)]'
                    : 'app-surface-2 text-[var(--text)] hover:bg-[var(--sky)]/60'
                }`}
              >
                {hideTranscriptInListen ? (
                  <>
                    <Eye className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                    <span>Hiện lời thoại</span>
                  </>
                ) : (
                  <>
                    <EyeOff className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                    <span>Ẩn lời thoại để nghe</span>
                  </>
                )}
              </button>
            )}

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
            onClick={handlePlayPauseAll}
            disabled={!speechSupported && !hasStaticAudioForAccent}
            data-loading={isPlaying && playMode === 'all' ? 'true' : undefined}
            className={`min-h-[44px] px-5 py-2.5 rounded-full text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
              isPlaying && playMode === 'all'
                ? 'bg-[var(--butter)] text-[var(--text)]'
                : 'bg-[var(--matcha)] hover:bg-[var(--matcha-hover)] text-[var(--text)]'
            }`}
          >
            {isPlaying && playMode === 'all' ? (
              <>
                <Pause className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                <span>Tạm dừng</span>
              </>
            ) : isPaused ? (
              <>
                <Play className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                <span>Tiếp tục câu {activeSegmentIndex + 1}</span>
              </>
            ) : (
              <>
                <Play className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                <span>Nghe toàn bài</span>
              </>
            )}
          </button>

          {(isPlaying || isPaused) && (
            <button
              type="button"
              onClick={handleStopPlayback}
              className="min-h-[44px] px-4 py-2.5 rounded-full bg-[var(--peach)] hover:opacity-90 text-[var(--text)] text-sm font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <Square className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
              <span>Dừng</span>
            </button>
          )}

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

        {/* Review Mode Bar */}
        {learningMode === 'review' && (
          <div className="rounded-[12px] bg-[var(--lavender)]/45 border border-[#AE9BD6] px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 text-xs sm:text-sm text-[var(--text)]">
            <span className="font-semibold">
              {markedSegmentIds.size > 0
                ? `Bạn đã đánh dấu ${markedSegmentIds.size} câu cần ôn lại trong bài này.`
                : 'Bấm biểu tượng đánh dấu ở bất kỳ câu nào khó đọc hoặc dễ vấp để lưu vào danh sách ôn lại.'}
            </span>
            {markedSegmentIds.size > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handlePlayFirstMarked}
                  disabled={!speechSupported}
                  className="px-3 py-1.5 rounded-full bg-[var(--matcha)] hover:bg-[var(--matcha-hover)] text-xs font-bold whitespace-nowrap shrink-0"
                >
                  Nghe câu đánh dấu
                </button>
                <button
                  type="button"
                  onClick={() => setShowMarkedOnly((prev) => !prev)}
                  aria-pressed={showMarkedOnly}
                  className={`px-3 py-1.5 rounded-full text-xs font-bold border whitespace-nowrap shrink-0 ${
                    showMarkedOnly
                      ? 'bg-[var(--sky)] border-[#8ABEE0]'
                      : 'bg-[var(--surface)] border-[#AE9BD6]'
                  }`}
                >
                  {showMarkedOnly ? 'Hiện cả bài' : `Chỉ hiện ${markedSegmentIds.size} câu đánh dấu`}
                </button>
              </div>
            )}
          </div>
        )}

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

        {/* Honest Audio Mode Info / Browser Accent Fallback Notice */}
        {speechNotice ? (
          <div
            role="status"
            className="rounded-[12px] bg-[var(--butter)] border border-[#E2C56B] p-3.5 flex items-start gap-2.5 text-xs sm:text-sm text-[var(--text)]"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} />
            <p className="font-medium leading-relaxed">{speechNotice}</p>
          </div>
        ) : !hasStaticAudioForAccent &&
          speechSupported &&
          availableVoices.length > 0 &&
          voiceInspection.quality !== 'exact' ? (
          <div
            role="status"
            className="rounded-[12px] bg-[var(--butter)]/75 border border-[#E2C56B] p-3.5 flex items-start gap-2.5 text-xs text-[var(--text)]"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} />
            <p className="font-medium leading-relaxed">
              {voiceInspection.quality === 'generic-english' && voiceInspection.voice
                ? `Bài chưa có tệp thu âm tĩnh (${accent.toUpperCase()}). Thiết bị của bạn chưa cài giọng ${voiceInspection.targetLang} chuẩn; trình duyệt đang phát tạm bằng giọng tiếng Anh "${voiceInspection.voice.name}" (${voiceInspection.voice.lang}), nên phát âm UK/US có thể chưa chuẩn hoàn toàn.`
                : `Bài chưa có tệp thu âm tĩnh và trình duyệt chưa phát hiện gói giọng tiếng Anh nào trên thiết bị này.`}
            </p>
          </div>
        ) : (
          <p className="text-xs text-[var(--text-muted)] leading-relaxed">
            {hasStaticAudioForAccent
              ? `Đang phát tệp âm thanh thu sẵn cho giọng ${accent.toUpperCase()}.`
              : speechSupported
                ? `Chưa có tệp thu âm tĩnh — đang dùng giọng đọc tổng hợp trình duyệt (${voiceInspection.targetLang}${
                    voiceInspection.voice ? ` · ${voiceInspection.voice.name}` : ''
                  }). Bấm trực tiếp vào từ hoặc cụm từ tiếng Anh để tra nhanh mà không ngắt âm thanh đang phát.`
                : 'Trình duyệt không hỗ trợ đọc giọng nói tự động; bạn vẫn có thể bấm vào từng từ tiếng Anh để tra nghĩa và đọc nhại theo bản chép lời.'}
          </p>
        )}
      </section>

      {/* Segments Transcript List */}
      <section className="space-y-3" aria-label="Bản chép lời theo từng đoạn">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <h3 className="font-display text-base sm:text-lg font-bold text-[var(--text)]">
            Nội dung luyện tập ({displayedSegments.length}/{script.segments.length} câu)
          </h3>
          <span className="text-xs text-[var(--text-muted)]">
            Bấm vào bất kỳ từ hoặc cụm từ nào để tra nghĩa ngay tại chỗ
          </span>
        </div>

        {transcriptHidden ? (
          <div className="app-card p-6 sm:p-8 text-center space-y-3">
            <p className="text-sm sm:text-base font-bold text-[var(--text)]">
              Đang ẩn lời thoại để luyện nghe tập trung (câu {activeSegmentIndex + 1}/{script.segments.length})
            </p>
            <p className="text-xs sm:text-sm text-[var(--text-muted)]">
              Hãy nghe toàn bài hoặc từng câu bằng giọng {accent.toUpperCase()}, sau đó mở lời thoại để kiểm tra lại những chỗ bạn nghe chưa rõ.
            </p>
            <button
              type="button"
              onClick={() => setHideTranscriptInListen(false)}
              className="px-4 py-2 rounded-full bg-[var(--matcha)] hover:bg-[var(--matcha-hover)] text-[var(--text)] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Eye className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>Hiện lại lời thoại</span>
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            {displayedSegments.map(({ seg, idx }) => {
              const isActive = idx === activeSegmentIndex;
              const isSegmentSpeaking = isPlaying && isActive;
              const isMarked = markedSegmentIds.has(seg.id);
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
                  <div className="flex flex-wrap items-start justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-[var(--text-muted)] tabular-nums">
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
                      {isMarked && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[var(--text)]">Cần ôn lại</span>
                        </>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleToggleMarkSegment(seg.id)}
                        aria-pressed={isMarked}
                        aria-label={isMarked ? `Bỏ đánh dấu câu ${idx + 1}` : `Đánh dấu câu ${idx + 1} để ôn`}
                        className={`min-h-[36px] px-2.5 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                          isMarked
                            ? 'bg-[var(--butter)] text-[var(--text)]'
                            : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
                        }`}
                      >
                        <Bookmark className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                        <span className="hidden sm:inline">{isMarked ? 'Đã lưu ôn' : 'Đánh dấu'}</span>
                      </button>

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
                  </div>

                  <p className="text-base sm:text-lg font-semibold leading-relaxed text-[var(--text)]">
                    <ClickableEnglishText
                      text={displayEn}
                      localTranslations={vocabMap}
                      sourceLabel={`Shadowing: ${script.title}`}
                      sourceRef={scriptSourceRef}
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
        )}
      </section>

      {/* Matched Phrases & Collocations Integration */}
      {matchedPhrases.length > 0 && (
        <section className="app-card p-5 sm:p-6 space-y-3.5" aria-label="Cụm từ và Collocation trong bài">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.75} />
              <h3 className="font-display text-base font-bold text-[var(--text)]">
                Cụm từ &amp; Collocation xuất hiện trong bài ({matchedPhrases.length})
              </h3>
            </div>
            <Link
              to="/phrases"
              className="text-xs font-bold text-[var(--text)] underline underline-offset-2 hover:opacity-80 whitespace-nowrap"
            >
              Mở kho Phrases &amp; Collocations
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {matchedPhrases.map(({ entry, segmentIndex }) => {
              const isSaved = savedVocabIds.has(buildVocabEntryId(entry.phrase));
              return (
                <div
                  key={entry.id}
                  className="rounded-[12px] bg-[var(--bg)] border border-[var(--border)] px-3.5 py-3 flex items-start justify-between gap-2.5"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <button
                        type="button"
                        data-word-popover-btn="true"
                        onClick={(e) =>
                          openLookupModal(entry.phrase, e.currentTarget, {
                            localTranslation: {
                              word: entry.phrase,
                              meaningVi: entry.meaningVi,
                              ipa: entry.ipa,
                              pos: entry.type,
                              note: entry.definitionEn,
                            },
                            sourceLabel: `Shadowing: ${script.title}`,
                            sourceRef: scriptSourceRef,
                          })
                        }
                        className="font-display font-bold text-sm text-[var(--text)] hover:underline cursor-pointer text-left"
                      >
                        {entry.phrase}
                      </button>
                      <span className="text-xs text-[var(--text-subtle)]">
                        Câu {segmentIndex + 1}
                      </span>
                      <span className="text-xs text-[var(--text-muted)] italic">
                        {entry.type}
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-[var(--text-muted)]">{entry.meaningVi}</p>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        void (async () => {
                          const { entry: saved, action } = await saveVocabularyEntry({
                            term: entry.phrase,
                            type: entry.type,
                            meaningVi: entry.meaningVi,
                            definitionEn: entry.definitionEn,
                            pronunciation: entry.ipa,
                            partOfSpeech: entry.partOfSpeech || entry.type,
                            exampleEn: entry.exampleEn,
                            exampleVi: entry.exampleVi,
                            level: entry.level,
                            topic: entry.topic,
                            sourceRef: scriptSourceRef,
                          });
                          setSavedVocabIds((prev) => new Set(prev).add(saved.id));
                          pushToast(
                            action === 'created'
                              ? `Đã lưu "${entry.phrase}" vào Kho từ vựng & Ôn tập`
                              : action === 'updated'
                                ? `Đã cập nhật nguồn cho "${entry.phrase}"`
                                : `"${entry.phrase}" đã có trong Kho từ vựng`,
                            'success'
                          );
                        })()
                      }
                      aria-label={`Lưu "${entry.phrase}" vào Kho từ vựng`}
                      title={isSaved ? 'Đã lưu trong Kho từ vựng' : 'Lưu vào Kho từ vựng & Ôn tập'}
                      className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors ${
                        isSaved
                          ? 'bg-[var(--matcha)] text-[var(--text)]'
                          : 'app-surface-2 hover:bg-[var(--matcha)] text-[var(--text)]'
                      }`}
                    >
                      {isSaved ? (
                        <Check className="w-4 h-4" strokeWidth={2} />
                      ) : (
                        <BookmarkPlus className="w-4 h-4" strokeWidth={1.75} />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void playPronunciation(null, entry.phrase, accent)}
                      aria-label={`Phát âm ${entry.phrase}`}
                      className="w-9 h-9 rounded-full app-surface-2 hover:bg-[var(--sky)] text-[var(--text)] flex items-center justify-center transition-colors"
                    >
                      <Volume2 className="w-4 h-4" strokeWidth={1.75} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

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
            {script.keyVocab.map((item) => {
              const isSaved = savedVocabIds.has(buildVocabEntryId(item.word));
              return (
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
                            sourceLabel: `Shadowing: ${script.title}`,
                            sourceRef: scriptSourceRef,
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

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        void (async () => {
                          const { entry: saved, action } = await saveVocabularyEntry({
                            term: item.word,
                            meaningVi: item.vi,
                            pronunciation: item.ipa,
                            partOfSpeech: item.pos,
                            level: script.level,
                            topic: script.topic,
                            sourceRef: scriptSourceRef,
                          });
                          setSavedVocabIds((prev) => new Set(prev).add(saved.id));
                          pushToast(
                            action === 'created'
                              ? `Đã lưu "${item.word}" vào Kho từ vựng & Ôn tập`
                              : action === 'updated'
                                ? `Đã cập nhật nguồn cho "${item.word}"`
                                : `"${item.word}" đã có trong Kho từ vựng`,
                            'success'
                          );
                        })()
                      }
                      aria-label={`Lưu "${item.word}" vào Kho từ vựng`}
                      title={isSaved ? 'Đã lưu trong Kho từ vựng' : 'Lưu vào Kho từ vựng & Ôn tập'}
                      className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors ${
                        isSaved
                          ? 'bg-[var(--matcha)] text-[var(--text)]'
                          : 'app-surface-2 hover:bg-[var(--matcha)] text-[var(--text)]'
                      }`}
                    >
                      {isSaved ? (
                        <Check className="w-4 h-4" strokeWidth={2} />
                      ) : (
                        <BookmarkPlus className="w-4 h-4" strokeWidth={1.75} />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void playPronunciation(null, item.word, accent)}
                      aria-label={`Phát âm ${item.word}`}
                      className="w-9 h-9 rounded-full app-surface-2 hover:bg-[var(--sky)] text-[var(--text)] flex items-center justify-center transition-colors"
                    >
                      <Volume2 className="w-4 h-4" strokeWidth={1.75} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
