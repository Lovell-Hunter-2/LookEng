import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Languages,
  Layers,
  Share2,
  Sparkles,
  Star,
  Volume2,
  WifiOff,
} from 'lucide-react';
import {
  aiExplainWord,
  aiMoreExamples,
  lookupEnglish,
  lookupVietnamese,
  standardTranslateText,
} from '../services/api';
import { playPronunciation } from '../services/audio';
import { db } from '../services/db';
import {
  lookupDictionaryWithOfflineFallback,
  type OfflineFallbackLookupStatus,
} from '../services/offlineDictionary';
import {
  buildVocabEntryId,
  extractSaveInputFromDictionary,
  saveVocabularyEntry,
  toggleVocabFavorite,
  type VocabSourceRefInput,
} from '../services/vocabFlow';
import { getSuggestions } from '../services/wordIndex';
import { useApp } from '../store/useApp';
import type {
  AiExplainWord,
  DictSource,
  DictTab,
  EnLookupResponse,
  SmartInputType,
  ViLookupResponse,
} from '../types';
import { AddToListModal } from './AddToListModal';

interface DictionaryResultProps {
  word: string;
  mode: DictTab;
  sourceRef?: VocabSourceRefInput;
  onSearchWord: (w: string) => void;
}

const POS_COLORS: Record<string, string> = {
  noun: 'bg-[var(--matcha)] text-[var(--text)]',
  verb: 'bg-[var(--peach)] text-[var(--text)]',
  adjective: 'bg-[var(--butter)] text-[var(--text)]',
  adverb: 'bg-[var(--sky)] text-[var(--text)]',
};

const INPUT_TYPE_LABELS: Partial<Record<SmartInputType, string>> = {
  phrasalVerb: 'Cụm động từ (Phrasal verb)',
  collocation: 'Cụm từ cố định (Collocation)',
  expression: 'Cách diễn đạt (Expression)',
  idiom: 'Thành ngữ (Idiom)',
  phrase: 'Cụm từ',
};

function getPosClass(pos: string): string {
  const lower = pos.toLowerCase();
  if (lower.includes('noun') || lower.includes('danh từ')) return POS_COLORS.noun;
  if (lower.includes('verb') || lower.includes('động từ') || lower.includes('phrasal'))
    return POS_COLORS.verb;
  if (lower.includes('adj') || lower.includes('tính từ')) return POS_COLORS.adjective;
  if (lower.includes('adv') || lower.includes('trạng từ')) return POS_COLORS.adverb;
  return 'bg-[var(--lavender)] text-[var(--text)]';
}

function renderSourceFooter(sources: DictSource[]) {
  if (!sources || sources.length === 0) return null;
  return (
    <footer className="mt-6 pt-4 border-t border-[var(--border)] text-xs text-[var(--text-muted)] flex flex-wrap items-center gap-x-2 gap-y-1">
      <span>Nguồn:</span>
      {sources.map((src, idx) => {
        const isTracau = src.name.toLowerCase().includes('tra câu') || src.url.includes('tracau.vn');
        const isLocal = src.url === 'https://lookeng.local';
        return (
          <span key={`${src.name}-${idx}`} className="inline-flex items-center gap-1">
            {idx > 0 && <span aria-hidden="true">·</span>}
            {isLocal ? (
              <span>{src.name}</span>
            ) : isTracau ? (
              <a
                href="https://tracau.vn"
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-[var(--text)]"
              >
                Tra Câu (tracau.vn)
              </a>
            ) : (
              <a
                href={src.url}
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-[var(--text)]"
              >
                {src.name} ({src.license})
              </a>
            )}
          </span>
        );
      })}
    </footer>
  );
}

export function DictionaryResult({ word, mode, sourceRef, onSearchWord }: DictionaryResultProps) {
  const navigate = useNavigate();
  const isOnline = useApp((s) => s.isOnline);
  const aiOrder = useApp((s) => s.aiOrder);
  const pushToast = useApp((s) => s.pushToast);
  const translateDirection = useApp((s) => s.translateDirection);
  const handoffToTranslate = useApp((s) => s.handoffToTranslate);

  const [loading, setLoading] = useState(true);
  const [fromCache, setFromCache] = useState(false);
  const [fromLocalDataset, setFromLocalDataset] = useState(false);
  const [fromOfflineDictionary, setFromOfflineDictionary] = useState(false);
  const [matchedInflection, setMatchedInflection] = useState<{ variant: string; lemma: string } | null>(null);
  const [inputType, setInputType] = useState<SmartInputType>('word');
  const [enData, setEnData] = useState<EnLookupResponse | null>(null);
  const [viData, setViData] = useState<ViLookupResponse | null>(null);
  const [errorState, setErrorState] = useState<
    null | {
      status: OfflineFallbackLookupStatus;
      reason: 'not_found' | 'offline' | 'unavailable';
      suggestions: string[];
    }
  >(null);

  const [isFavorite, setIsFavorite] = useState(false);
  const [savedInVocab, setSavedInVocab] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showListModal, setShowListModal] = useState(false);

  const [aiExplanations, setAiExplanations] = useState<Record<string, AiExplainWord>>({});
  const [aiExplainLoading, setAiExplainLoading] = useState<Record<string, boolean>>({});
  const [extraExamples, setExtraExamples] = useState<Array<{ en: string; vi: string }>>([]);
  const [extraExLoading, setExtraExLoading] = useState(false);
  const [viExpanded, setViExpanded] = useState(false);

  const hasPendingViTranslation = Boolean(
    mode === 'vi' && viData?.senses?.some((s) => s.isPendingTranslation)
  );

  useEffect(() => {
    let cancelled = false;
    const normalized = word.trim().toLowerCase();
    if (!normalized) return;

    setLoading(true);
    setFromCache(false);
    setFromLocalDataset(false);
    setFromOfflineDictionary(false);
    setMatchedInflection(null);
    setInputType('word');
    setEnData(null);
    setViData(null);
    setErrorState(null);
    setAiExplanations({});
    setExtraExamples([]);
    setViExpanded(false);

    void (async () => {
      const [fav, vocabRec] = await Promise.all([
        db.favorites.get(`word:${normalized}`),
        db.vocabEntries.get(buildVocabEntryId(normalized)),
      ]);
      if (!cancelled) {
        setIsFavorite(Boolean(fav || vocabRec?.isFavorite));
        setSavedInVocab(Boolean(vocabRec));
      }

      const res = await lookupDictionaryWithOfflineFallback(word, mode, {
        cache: {
          get: (key) => db.lookups.get(key),
          put: (rec) => db.lookups.put(rec),
        },
        definitionCache: {
          get: (key) => db.definitionTranslations.get(key),
          put: (rec) => db.definitionTranslations.put(rec),
        },
        translateTextsFn: standardTranslateText,
        lookupEnFn: lookupEnglish,
        lookupViFn: lookupVietnamese,
        isOnlineFn: () => typeof navigator === 'undefined' || navigator.onLine !== false,
        localSuggestions: getSuggestions(normalized, 6),
      });

      if (cancelled) return;

      setInputType(res.inputType);
      setFromCache(res.fromCache);
      setFromLocalDataset(res.fromLocalDataset);
      setFromOfflineDictionary(res.fromOfflineDictionary);
      setMatchedInflection(res.matchedInflection);

      if (res.ok) {
        setEnData(res.enData);
        setViData(res.viData);

        const lastHist = await db.history.orderBy('searchedAt').last();
        const histTerm = res.term || normalized;
        if (!lastHist || lastHist.word !== histTerm || lastHist.lang !== mode) {
          await db.history.add({
            word: histTerm,
            lang: mode,
            type: 'lookup',
            searchedAt: Date.now(),
          });
        }
      } else {
        setErrorState({
          status: res.lookupStatus,
          reason: res.reason || 'not_found',
          suggestions: res.suggestions || getSuggestions(normalized, 6),
        });
      }
      setLoading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [word, mode]);

  // Automatically hydrate pending offline English definitions when connectivity returns
  useEffect(() => {
    if (!isOnline || !hasPendingViTranslation) return;
    let cancelled = false;
    const normalized = word.trim().toLowerCase();
    if (!normalized) return;

    void (async () => {
      const res = await lookupDictionaryWithOfflineFallback(word, 'vi', {
        cache: {
          get: (key) => db.lookups.get(key),
          put: (rec) => db.lookups.put(rec),
        },
        definitionCache: {
          get: (key) => db.definitionTranslations.get(key),
          put: (rec) => db.definitionTranslations.put(rec),
        },
        translateTextsFn: standardTranslateText,
        lookupEnFn: lookupEnglish,
        lookupViFn: lookupVietnamese,
        isOnlineFn: () => true,
        localSuggestions: getSuggestions(normalized, 6),
      });
      if (!cancelled && res.ok && res.viData) {
        setViData(res.viData);
        if (res.enData) setEnData(res.enData);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isOnline, hasPendingViTranslation, word]);

  const buildSavePayload = () => {
    const targetWord = enData?.word || viData?.word || word.trim();
    const resolvedSourceRef: VocabSourceRefInput = sourceRef || {
      kind: 'dictionary',
      label: 'Tra từ điển',
      route: `/?q=${encodeURIComponent(targetWord)}`,
    };
    const extracted = extractSaveInputFromDictionary({
      word: targetWord,
      enData,
      viData,
      localMeaning: aiExplanations['global']?.vi,
      sourceRef: resolvedSourceRef,
    });
    return { targetWord, extracted };
  };

  const handleToggleFavorite = async () => {
    const { targetWord, extracted } = buildSavePayload();
    const res = await toggleVocabFavorite(targetWord, !isFavorite, extracted);
    setIsFavorite(res.isFavorite);
    if (res.isFavorite) {
      setSavedInVocab(true);
      pushToast(`Đã lưu "${targetWord}" vào Yêu thích & Kho từ vựng`, 'success');
    } else {
      pushToast(`Đã bỏ "${targetWord}" khỏi Yêu thích`);
    }
  };

  const handleAddToReview = async () => {
    const { targetWord, extracted } = buildSavePayload();
    const { action } = await saveVocabularyEntry(extracted);
    setSavedInVocab(true);
    pushToast(
      action === 'created'
        ? `Đã lưu "${targetWord}" vào Kho từ vựng & Ôn tập`
        : action === 'updated'
          ? `Đã cập nhật "${targetWord}" trong Kho từ vựng`
          : `"${targetWord}" đã có trong Kho từ vựng`,
      'success'
    );
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(word);
      setCopied(true);
      pushToast('Đã sao chép từ vào khay nhớ tạm', 'success');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      pushToast('Không thể sao chép', 'danger');
    }
  };

  const handleShare = async () => {
    if (typeof navigator !== 'undefined' && 'share' in navigator) {
      try {
        await navigator.share({
          title: `LookEng: ${word}`,
          text: `Tra nghĩa từ "${word}" trên LookEng`,
        });
      } catch {
        // User cancelled
      }
    } else {
      await handleCopy();
    }
  };

  const handleExplainAi = async (key: string) => {
    if (!isOnline) {
      pushToast('Cần kết nối mạng để dùng AI giải thích', 'danger');
      return;
    }
    setAiExplainLoading((prev) => ({ ...prev, [key]: true }));
    const res = await aiExplainWord(word, aiOrder);
    setAiExplainLoading((prev) => ({ ...prev, [key]: false }));
    if (res.ok) {
      setAiExplanations((prev) => ({ ...prev, [key]: res.data }));
    } else {
      pushToast('AI hiện chưa phản hồi được, thử lại sau nhé', 'danger');
    }
  };

  const handleMoreExamples = async () => {
    if (!isOnline) {
      pushToast('Cần kết nối mạng để tạo thêm ví dụ bằng AI', 'danger');
      return;
    }
    setExtraExLoading(true);
    const res = await aiMoreExamples(word, aiOrder);
    setExtraExLoading(false);
    if (res.ok && Array.isArray(res.data.examples)) {
      setExtraExamples(res.data.examples);
    } else {
      pushToast('Không thể lấy thêm ví dụ lúc này', 'danger');
    }
  };

  if (loading) {
    return (
      <div className="app-card p-6 space-y-4 animate-pulse" aria-busy="true">
        <div className="h-8 w-44 rounded-xl bg-[var(--surface-2)]" />
        <div className="flex gap-3">
          <div className="h-9 w-28 rounded-full bg-[var(--surface-2)]" />
          <div className="h-9 w-28 rounded-full bg-[var(--surface-2)]" />
        </div>
        <div className="h-5 w-24 rounded-full bg-[var(--surface-2)]" />
        <div className="space-y-2">
          <div className="h-4 w-full rounded bg-[var(--surface-2)]" />
          <div className="h-4 w-5/6 rounded bg-[var(--surface-2)]" />
          <div className="h-4 w-2/3 rounded bg-[var(--surface-2)]" />
        </div>
      </div>
    );
  }

  if (errorState) {
    if (errorState.status === 'unavailable_offline' || errorState.reason === 'offline') {
      return (
        <div className="app-card p-6 text-center space-y-4" data-lookup-status="unavailable_offline">
          <div className="w-12 h-12 rounded-[16px] bg-[var(--accent)] text-[var(--accent-text)] flex items-center justify-center mx-auto">
            <WifiOff className="w-6 h-6" strokeWidth={1.75} />
          </div>
          <h2 className="text-xl font-bold">{word}</h2>
          <p className="text-sm text-[var(--text-muted)] max-w-md mx-auto">
            Bạn đang offline và dữ liệu từ điển offline cho nhóm từ này chưa được tải về máy. Hãy
            kết nối mạng để tra cứu hoặc chuyển sang chế độ Dịch từng từ.
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                handoffToTranslate(word, translateDirection, true);
                navigate('/translate');
              }}
              className="px-4 py-2 rounded-full bg-[var(--matcha)] hover:bg-[var(--matcha-hover)] text-[var(--text)] text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
            >
              <Languages className="w-4 h-4" strokeWidth={1.75} />
              Dịch từng từ (offline)
            </button>
          </div>
          {errorState.suggestions.length > 0 && (
            <div className="pt-2">
              <p className="text-xs text-[var(--text-muted)] mb-2">Gợi ý từ gần giống:</p>
              <div className="flex flex-wrap justify-center gap-2">
                {errorState.suggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => onSearchWord(s)}
                    className="px-3.5 py-1.5 rounded-full bg-[var(--lavender)] hover:bg-[var(--lavender-deep)] text-[var(--text)] text-sm font-semibold transition-colors"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      );
    }

    if (errorState.status === 'storage_error') {
      return (
        <div className="app-card p-6 text-center space-y-4" data-lookup-status="storage_error">
          <div className="w-12 h-12 rounded-[16px] bg-[var(--danger)] text-[var(--danger-text)] flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6" strokeWidth={1.75} />
          </div>
          <h2 className="text-xl font-bold">{word}</h2>
          <p className="text-sm text-[var(--text-muted)] max-w-md mx-auto">
            Không thể đọc hoặc lưu dữ liệu từ điển offline trên trình duyệt (lỗi bộ nhớ cục bộ hoặc
            dung lượng lưu trữ). Bạn có thể kiểm tra dung lượng trong mục Cài đặt.
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => navigate('/settings')}
              className="px-4 py-2 rounded-full app-surface-2 hover:bg-[var(--border)]/60 text-[var(--text)] text-sm font-semibold transition-colors"
            >
              Mở Cài đặt từ điển offline
            </button>
          </div>
        </div>
      );
    }

    const isPhraseLike = inputType === 'phrase' || word.trim().includes(' ');
    const isNetworkErr = errorState.status === 'network_error';
    const isViEmpty = !isNetworkErr && mode === 'vi' && errorState.reason === 'not_found' && !isPhraseLike;

    return (
      <div className="app-card p-6 space-y-4" data-lookup-status={errorState.status}>
        <div className="flex items-start justify-between gap-3">
          <div>
            {INPUT_TYPE_LABELS[inputType] && (
              <p className="text-xs font-medium text-[var(--text-muted)] mb-1">
                {INPUT_TYPE_LABELS[inputType]}
              </p>
            )}
            <h2 className="text-2xl font-bold">{word}</h2>
            <p className="text-sm text-[var(--text-muted)] mt-1">
              {isNetworkErr
                ? 'Không thể kết nối máy chủ từ điển lúc này và từ này chưa có dữ liệu offline dự phòng. Vui lòng thử lại sau.'
                : isPhraseLike
                ? 'Không tìm thấy cụm từ này trong mục từ điển cố định. Bạn có thể dịch cụm từ này hoặc hỏi AI.'
                : isViEmpty
                ? 'Chưa có nghĩa tiếng Việt cho từ này.'
                : errorState.reason === 'unavailable'
                ? 'Máy chủ từ điển tạm thời không phản hồi. Vui lòng thử lại sau.'
                : 'Không tìm thấy từ này trong từ điển.'}
            </p>
          </div>
        </div>

        {errorState.suggestions.length > 0 && (
          <div>
            <p className="text-xs font-medium text-[var(--text-muted)] mb-2">Có phải bạn muốn tìm:</p>
            <div className="flex flex-wrap gap-2">
              {errorState.suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => onSearchWord(s)}
                  className="px-3.5 py-1.5 rounded-full bg-[var(--lavender)] hover:bg-[var(--lavender-deep)] text-[var(--text)] text-sm font-semibold transition-colors"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="pt-2 flex flex-wrap items-center gap-2.5">
          {isPhraseLike && (
            <button
              type="button"
              onClick={() => {
                handoffToTranslate(word, translateDirection, true);
                navigate('/translate');
              }}
              className="px-4 py-2.5 rounded-full bg-[var(--matcha)] hover:bg-[var(--matcha-hover)] text-[var(--text)] text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
            >
              <Languages className="w-4 h-4" strokeWidth={1.75} />
              Dịch cụm từ này
            </button>
          )}
          <button
            type="button"
            onClick={() => handleExplainAi('global')}
            disabled={aiExplainLoading['global']}
            data-loading={aiExplainLoading['global'] ? 'true' : undefined}
            className={`px-4 py-2.5 rounded-full text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors ${
              aiExplainLoading['global']
                ? 'bg-[var(--accent)] text-[var(--accent-text)]'
                : 'bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)]'
            }`}
          >
            <Sparkles className="w-4 h-4" strokeWidth={1.75} />
            {aiExplainLoading['global']
              ? 'Đang hỏi AI...'
              : isViEmpty
              ? 'Hỏi AI'
              : 'Hỏi AI về mục này'}
          </button>
        </div>

        {aiExplanations['global'] && (
          <div className="mt-4 p-4 rounded-[16px] app-surface-2 space-y-2">
            <p className="text-xs font-medium text-[var(--text-muted)]">
              Nội dung do AI tạo ({aiExplanations['global'].provider || 'AI'})
            </p>
            <p className="text-sm font-semibold">{aiExplanations['global'].simple}</p>
            <p className="text-sm">{aiExplanations['global'].vi}</p>
            <ul className="space-y-1.5 pt-1">
              {aiExplanations['global'].examples?.map((ex, i) => (
                <li key={i} className="text-sm">
                  <p className="italic">{ex.en}</p>
                  <p className="text-[var(--text-muted)]">{ex.vi}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    );
  }

  const headword = enData?.word || viData?.word || word;
  const firstEntry = enData?.entries?.[0];
  const ukPron = firstEntry?.pronunciations?.uk;
  const usPron = firstEntry?.pronunciations?.us;
  const defaultMeaning =
    viData?.senses?.[0]?.meaningVi ||
    viData?.senses?.[0]?.definitionVi ||
    viData?.senses?.[0]?.definitionEn ||
    enData?.entries?.[0]?.senses?.[0]?.definition ||
    '';
  const typeLabel = INPUT_TYPE_LABELS[inputType];
  const inflectionNote =
    matchedInflection &&
    matchedInflection.lemma.toLowerCase() !== matchedInflection.variant.toLowerCase()
      ? `Dạng biến thể của "${matchedInflection.lemma}"`
      : null;
  const metaParts = [
    typeLabel,
    fromLocalDataset
      ? 'Tra cứu nội bộ offline'
      : fromOfflineDictionary
      ? 'Từ điển offline'
      : fromCache
      ? 'Đã lưu offline'
      : null,
    inflectionNote,
  ].filter(Boolean);

  return (
    <article className="app-card p-5 sm:p-6">
      {/* Header row */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          {metaParts.length > 0 && (
            <p className="text-xs font-medium text-[var(--text-muted)]">
              {metaParts.join(' · ')}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-3xl font-extrabold tracking-tight font-display">{headword}</h2>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleToggleFavorite}
            aria-label={isFavorite ? 'Bỏ khỏi yêu thích' : 'Lưu vào yêu thích'}
            className={`min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full border border-[var(--border)] transition-colors ${
              isFavorite
                ? 'bg-[var(--butter)] text-[var(--text)]'
                : 'bg-[var(--surface)] hover:bg-[var(--surface-2)]'
            }`}
          >
            <Star className="w-4 h-4" fill={isFavorite ? 'currentColor' : 'none'} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={() => setShowListModal(true)}
            aria-label="Thêm vào danh sách từ"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-2)]"
          >
            <BookmarkPlus className="w-4 h-4" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={handleAddToReview}
            aria-label={savedInVocab ? 'Đã lưu trong Kho từ vựng' : 'Lưu vào Kho từ vựng & Ôn tập'}
            title={savedInVocab ? 'Đã lưu trong Kho từ vựng' : 'Lưu vào Kho từ vựng & Ôn tập'}
            className={`min-w-[40px] min-h-[40px] px-3 flex items-center justify-center gap-1.5 rounded-full border border-[var(--border)] text-xs font-bold whitespace-nowrap transition-colors ${
              savedInVocab
                ? 'bg-[var(--matcha)] text-[var(--text)]'
                : 'bg-[var(--surface)] hover:bg-[var(--surface-2)] text-[var(--text)]'
            }`}
          >
            {savedInVocab ? (
              <Check className="w-4 h-4 shrink-0" strokeWidth={2} />
            ) : (
              <Layers className="w-4 h-4 shrink-0" strokeWidth={1.75} />
            )}
            <span className="hidden sm:inline">{savedInVocab ? 'Đã lưu' : 'Lưu học'}</span>
          </button>
          <button
            type="button"
            onClick={handleCopy}
            aria-label="Sao chép từ"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-2)]"
          >
            {copied ? <Check className="w-4 h-4" strokeWidth={1.75} /> : <Copy className="w-4 h-4" strokeWidth={1.75} />}
          </button>
          <button
            type="button"
            onClick={handleShare}
            aria-label="Chia sẻ từ"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-2)]"
          >
            <Share2 className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {/* Pronunciation row for EN or fallback TTS */}
      <div className="flex flex-wrap items-center gap-2.5 mt-4">
        <button
          type="button"
          onClick={() => playPronunciation(ukPron?.audio, headword, 'uk')}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full app-surface-2 hover:bg-[var(--sky)] text-sm transition-colors"
        >
          <span className="font-bold text-xs">UK</span>
          <span className="font-mono text-xs text-[var(--text-muted)]">
            {ukPron?.ipa || 'Phát âm'}
          </span>
          <Volume2 className="w-4 h-4" strokeWidth={1.75} />
        </button>

        <button
          type="button"
          onClick={() => playPronunciation(usPron?.audio, headword, 'us')}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full app-surface-2 hover:bg-[var(--peach)] text-sm transition-colors"
        >
          <span className="font-bold text-xs">US</span>
          <span className="font-mono text-xs text-[var(--text-muted)]">
            {usPron?.ipa || 'Phát âm'}
          </span>
          <Volume2 className="w-4 h-4" strokeWidth={1.75} />
        </button>
      </div>

      {/* EN-EN Result */}
      {mode === 'en' && enData && (
        <div className="mt-6 space-y-6">
          {enData.entries.map((entry, eIdx) => (
            <section key={`${entry.partOfSpeech}-${eIdx}`} className="space-y-3">
              <div>
                <span
                  className={`inline-block px-3 py-1 rounded-full text-xs font-bold capitalize ${getPosClass(
                    entry.partOfSpeech
                  )}`}
                >
                  {entry.partOfSpeech}
                </span>
              </div>

              <ol className="space-y-4">
                {entry.senses.map((sense, sIdx) => {
                  const aiKey = `${eIdx}-${sIdx}`;
                  return (
                    <li key={sIdx} className="space-y-2 pb-3 border-b border-[var(--border)]/60 last:border-b-0">
                      <div className="flex items-start gap-2.5">
                        <span className="text-xs font-bold text-[var(--text-muted)] mt-1 tabular-nums">
                          {sIdx + 1}.
                        </span>
                        <div className="flex-1 space-y-2">
                          <p className="text-base leading-relaxed">{sense.definition}</p>

                          {sense.labels.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 text-xs text-[var(--text-muted)]">
                              {sense.labels.map((lbl, li) => (
                                <span key={li}>
                                  {li > 0 ? '· ' : ''}
                                  {lbl}
                                </span>
                              ))}
                            </div>
                          )}

                          {sense.examples.length > 0 && (
                            <div className="space-y-1.5 pl-3 border-l-2 border-[var(--primary)] bg-[var(--surface-2)]/60 rounded-r-xl py-2 pr-3">
                              {sense.examples.map((ex, exIdx) => (
                                <p key={exIdx} className="text-sm italic text-[var(--text)]">
                                  &ldquo;{ex.en}&rdquo;
                                </p>
                              ))}
                            </div>
                          )}

                          {sense.synonyms.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-1">
                              <span className="text-xs text-[var(--text-muted)] mr-1">Đồng nghĩa:</span>
                              {sense.synonyms.map((syn) => (
                                <button
                                  key={syn}
                                  type="button"
                                  onClick={() => onSearchWord(syn)}
                                  className="px-2.5 py-0.5 rounded-full bg-[var(--lavender)] hover:bg-[var(--lavender-deep)] text-[var(--text)] text-xs font-semibold transition-colors"
                                >
                                  {syn}
                                </button>
                              ))}
                            </div>
                          )}

                          <div className="pt-1">
                            <button
                              type="button"
                              onClick={() => handleExplainAi(aiKey)}
                              disabled={aiExplainLoading[aiKey]}
                              data-loading={aiExplainLoading[aiKey] ? 'true' : undefined}
                              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold transition-colors ${
                                aiExplainLoading[aiKey]
                                  ? 'bg-[var(--peach)] text-[var(--text)]'
                                  : 'app-surface-2 hover:bg-[var(--peach)] text-[var(--text)]'
                              }`}
                            >
                              <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
                              {aiExplainLoading[aiKey] ? 'Đang giải thích...' : 'Giải thích bằng AI'}
                            </button>
                          </div>

                          {aiExplanations[aiKey] && (
                            <div className="mt-2 p-3.5 rounded-[16px] app-surface-2 space-y-2 text-sm">
                              <p className="text-xs font-medium text-[var(--text-muted)]">
                                Nội dung do AI tạo ({aiExplanations[aiKey].provider || 'AI'})
                              </p>
                              <p className="font-semibold">{aiExplanations[aiKey].simple}</p>
                              <p>{aiExplanations[aiKey].vi}</p>
                              {aiExplanations[aiKey].examples?.map((ex, i) => (
                                <div key={i} className="pt-1">
                                  <p className="italic">{ex.en}</p>
                                  <p className="text-xs text-[var(--text-muted)]">{ex.vi}</p>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>
          ))}

          {/* More AI examples */}
          <div className="pt-2 border-t border-[var(--border)] space-y-3">
            <button
              type="button"
              onClick={handleMoreExamples}
              disabled={extraExLoading}
              data-loading={extraExLoading ? 'true' : undefined}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-semibold transition-colors ${
                extraExLoading
                  ? 'bg-[var(--peach)] text-[var(--text)]'
                  : 'bg-[var(--sky)] hover:bg-[var(--sky-deep)] text-[var(--text)]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
              {extraExLoading ? 'Đang tạo ví dụ...' : 'Thêm ví dụ'}
            </button>

            {extraExamples.length > 0 && (
              <div className="p-4 rounded-[16px] app-surface-2 space-y-2.5">
                <p className="text-xs font-medium text-[var(--text-muted)]">Nội dung do AI tạo — Ví dụ mở rộng</p>
                {extraExamples.map((ex, i) => (
                  <div key={i} className="text-sm">
                    <p className="font-medium">{ex.en}</p>
                    <p className="text-[var(--text-muted)]">{ex.vi}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {renderSourceFooter(enData.sources)}
        </div>
      )}

      {/* EN-VI Result */}
      {mode === 'vi' && viData && (
        <div className="mt-6 space-y-5">
          {viData.senses.length === 0 ? (
            <div className="space-y-3">
              <p className="text-sm text-[var(--text-muted)]">
                {inputType === 'phrase' || word.trim().includes(' ')
                  ? 'Không tìm thấy cụm từ này trong mục từ điển cố định. Bạn có thể dịch cụm từ này hoặc hỏi AI.'
                  : 'Chưa có nghĩa tiếng Việt cho từ này.'}
              </p>
              <div className="flex flex-wrap gap-2">
                {(inputType === 'phrase' || word.trim().includes(' ')) && (
                  <button
                    type="button"
                    onClick={() => {
                      handoffToTranslate(word, translateDirection, true);
                      navigate('/translate');
                    }}
                    className="px-4 py-2 rounded-full bg-[var(--matcha)] hover:bg-[var(--matcha-hover)] text-[var(--text)] text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <Languages className="w-4 h-4" strokeWidth={1.75} />
                    Dịch cụm từ này
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleExplainAi('global')}
                  disabled={aiExplainLoading['global']}
                  data-loading={aiExplainLoading['global'] ? 'true' : undefined}
                  className={`px-4 py-2 rounded-full text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors ${
                    aiExplainLoading['global']
                      ? 'bg-[var(--accent)] text-[var(--accent-text)]'
                      : 'bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)]'
                  }`}
                >
                  <Sparkles className="w-4 h-4" strokeWidth={1.75} />
                  {aiExplainLoading['global'] ? 'Đang hỏi AI...' : 'Hỏi AI'}
                </button>
              </div>
            </div>
          ) : (
            <>
              <ol className="space-y-4">
                {(viExpanded ? viData.senses : viData.senses.slice(0, 8)).map((sense, idx) => (
                  <li key={idx} className="pb-3 border-b border-[var(--border)]/60 last:border-b-0 space-y-2">
                    {sense.partOfSpeech && (
                      <span className={`inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold ${getPosClass(sense.partOfSpeech)}`}>
                        {sense.partOfSpeech}
                      </span>
                    )}

                    {sense.meaningVi ? (
                      <div className="space-y-1">
                        <p className="text-base font-bold leading-relaxed text-[var(--text)]">
                          {sense.meaningVi}
                        </p>
                        {sense.definitionVi && (
                          <p className="text-sm leading-relaxed text-[var(--text)]">
                            <span className="font-semibold text-[var(--text-muted)] mr-1.5">
                              Giải thích:
                            </span>
                            {sense.definitionVi}
                          </p>
                        )}
                        {sense.definitionEn && (
                          <p className="text-xs italic text-[var(--text-muted)] leading-relaxed">
                            {sense.definitionEn}
                          </p>
                        )}
                      </div>
                    ) : sense.definitionEn ? (
                      <div className="space-y-1">
                        <p className="text-base font-semibold leading-relaxed text-[var(--text)]">
                          {sense.definitionEn}
                        </p>
                        <p className="text-xs text-[var(--text-muted)]">
                          Đang hiển thị định nghĩa tiếng Anh (cần mạng để dịch tự động sang tiếng Việt).
                        </p>
                      </div>
                    ) : null}

                    {sense.examples.length > 0 && (
                      <div className="space-y-2 pl-3 border-l-2 border-[var(--mint)] bg-[var(--surface-2)]/60 rounded-r-xl py-2 pr-3">
                        {sense.examples.map((ex, exIdx) => (
                          <div key={exIdx} className="text-sm">
                            {ex.en && <p className="font-medium">{ex.en}</p>}
                            {ex.vi && <p className="text-[var(--text-muted)]">{ex.vi}</p>}
                          </div>
                        ))}
                      </div>
                    )}
                  </li>
                ))}
              </ol>

              {viData.senses.length > 8 && (
                <button
                  type="button"
                  onClick={() => setViExpanded((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full app-surface-2 hover:bg-[var(--border)]/60 text-xs font-bold text-[var(--text)] transition-colors"
                >
                  {viExpanded ? (
                    <>
                      <ChevronUp className="w-3.5 h-3.5" strokeWidth={2} />
                      <span>Thu gọn nghĩa</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-3.5 h-3.5" strokeWidth={2} />
                      <span>Xem thêm {viData.senses.length - 8} nghĩa</span>
                    </>
                  )}
                </button>
              )}
            </>
          )}

          <div className="pt-2 border-t border-[var(--border)] flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => handleExplainAi('global')}
              disabled={aiExplainLoading['global']}
              data-loading={aiExplainLoading['global'] ? 'true' : undefined}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                aiExplainLoading['global']
                  ? 'bg-[var(--peach)] text-[var(--text)]'
                  : 'app-surface-2 hover:bg-[var(--peach)] text-[var(--text)]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
              {aiExplainLoading['global'] ? 'Đang giải thích...' : 'Giải thích bằng AI'}
            </button>
            <button
              type="button"
              onClick={handleMoreExamples}
              disabled={extraExLoading}
              data-loading={extraExLoading ? 'true' : undefined}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                extraExLoading
                  ? 'bg-[var(--peach)] text-[var(--text)]'
                  : 'bg-[var(--sky)] hover:bg-[var(--sky-deep)] text-[var(--text)]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
              {extraExLoading ? 'Đang tạo...' : 'Thêm ví dụ'}
            </button>
          </div>

          {aiExplanations['global'] && (
            <div className="p-4 rounded-[16px] app-surface-2 space-y-2 text-sm">
              <p className="text-xs font-medium text-[var(--text-muted)]">
                Nội dung do AI tạo ({aiExplanations['global'].provider || 'AI'})
              </p>
              <p className="font-semibold">{aiExplanations['global'].simple}</p>
              <p>{aiExplanations['global'].vi}</p>
              {aiExplanations['global'].examples?.map((ex, i) => (
                <div key={i} className="pt-1">
                  <p className="italic">{ex.en}</p>
                  <p className="text-xs text-[var(--text-muted)]">{ex.vi}</p>
                </div>
              ))}
            </div>
          )}

          {extraExamples.length > 0 && (
            <div className="p-4 rounded-[16px] app-surface-2 space-y-2.5">
              <p className="text-xs font-medium text-[var(--text-muted)]">Nội dung do AI tạo — Ví dụ mở rộng</p>
              {extraExamples.map((ex, i) => (
                <div key={i} className="text-sm">
                  <p className="font-medium">{ex.en}</p>
                  <p className="text-[var(--text-muted)]">{ex.vi}</p>
                </div>
              ))}
            </div>
          )}

          {renderSourceFooter(viData.sources)}
        </div>
      )}

      {showListModal && (
        <AddToListModal
          word={headword}
          defaultMeaningVi={defaultMeaning}
          onClose={() => setShowListModal(false)}
        />
      )}
    </article>
  );
}
