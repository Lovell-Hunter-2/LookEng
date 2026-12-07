import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Copy,
  Database,
  Languages,
  Layers,
  RefreshCw,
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
import {
  aggregateSemanticRelations,
  buildInflectionDisplayInfo,
  buildPronunciationDisplayItems,
  extractDefaultDisplayMeaning,
  groupEnEntriesByPos,
  groupViSensesByPos,
} from '../services/dictionaryPresentation';
import { db } from '../services/db';
import {
  OFFLINE_DICTIONARY_SETTINGS_ROUTE,
  OFFLINE_PACKS_UPDATED_EVENT,
  buildLookupDiscoverabilityModel,
  enrichOnlineLookupWithLazyOfflineShard,
  getOfflineDictionaryPreferences,
  getOfflineDiscoverabilityDismissed,
  lookupDictionaryWithOfflineFallback,
  mergeEnLookupWithLocalData,
  mergeViLookupWithLocalData,
  offlineDictionaryEngine,
  probeLocalOfflineAvailability,
  readOfflineDiscoverabilitySnapshot,
  setOfflineDiscoverabilityDismissed,
  type LookupOfflineAvailability,
  type LookupSourceLayer,
  type OfflineDiscoverabilitySnapshot,
  type OfflineFailureDetails,
  type OfflineFallbackLookupStatus,
} from '../services/offlineDictionary';
import { enhanceVietnameseLookupWithEnglishDefinitions } from '../services/smartDictionary';
import {
  buildVocabEntryId,
  extractSaveInputFromDictionary,
  saveVocabularyEntry,
  toggleVocabFavorite,
  type VocabSourceRefInput,
} from '../services/vocabFlow';
import {
  formatRegisterLabelVi,
  formatSeparabilityLabelVi,
  getEnglishCueLexicalEnrichment,
} from '../services/englishcue/enrichment';
import { getSuggestions } from '../services/wordIndex';
import { useApp } from '../store/useApp';
import type {
  AiExplainWord,
  DetectedExpressionMatch,
  DictSource,
  DictTab,
  EnLookupResponse,
  EnglishCueLexicalEnrichment,
  LocalWordTranslation,
  SmartInputType,
  ViLookupResponse,
} from '../types';
import { AddToListModal } from './AddToListModal';
import { ClickableEnglishText } from './ClickableEnglishText';
import { OfflineDictionaryLookupHint } from './OfflineDictionaryDiscoverability';
import { StoryWordPopover } from './StoryWordPopover';

interface DictionaryResultProps {
  word: string;
  mode: DictTab;
  sourceRef?: VocabSourceRefInput;
  onSearchWord: (w: string) => void;
  showOfflineDiscoverability?: boolean;
  onDiscoverabilityDismissChange?: (dismissed: boolean) => void;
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
                {src.name}
              </a>
            )}
          </span>
        );
      })}
    </footer>
  );
}

export function DictionaryResult({
  word,
  mode,
  sourceRef,
  onSearchWord,
  showOfflineDiscoverability = false,
  onDiscoverabilityDismissChange,
}: DictionaryResultProps) {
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
  const [matchedExpression, setMatchedExpression] = useState<DetectedExpressionMatch | null>(null);
  const [lexicalEnrichment, setLexicalEnrichment] = useState<EnglishCueLexicalEnrichment | null>(null);
  const [collocationsExpanded, setCollocationsExpanded] = useState(false);
  const [enData, setEnData] = useState<EnLookupResponse | null>(null);
  const [viData, setViData] = useState<ViLookupResponse | null>(null);
  const [errorState, setErrorState] = useState<
    null | {
      status: OfflineFallbackLookupStatus;
      reason: 'not_found' | 'offline' | 'unavailable';
      suggestions: string[];
      offlineFailure?: OfflineFailureDetails;
    }
  >(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const [isFavorite, setIsFavorite] = useState(false);
  const [savedInVocab, setSavedInVocab] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showListModal, setShowListModal] = useState(false);

  const [aiExplanations, setAiExplanations] = useState<Record<string, AiExplainWord>>({});
  const [aiExplainLoading, setAiExplainLoading] = useState<Record<string, boolean>>({});
  const [extraExamples, setExtraExamples] = useState<Array<{ en: string; vi: string }>>([]);
  const [extraExLoading, setExtraExLoading] = useState(false);
  const [viExpanded, setViExpanded] = useState(false);
  const [semanticExpanded, setSemanticExpanded] = useState(false);
  const [localEnrichmentMatchedCount, setLocalEnrichmentMatchedCount] = useState(0);
  const [activeWordPopover, setActiveWordPopover] = useState<{
    word: string;
    anchorEl: HTMLButtonElement;
    detectedLocal: LocalWordTranslation | null;
    contextSnippet: string;
  } | null>(null);
  const lazyEnrichAttemptedRef = useRef<string>('');
  const hydrationAttemptedRef = useRef<string>('');

  const [discoverabilitySnapshot, setDiscoverabilitySnapshot] =
    useState<OfflineDiscoverabilitySnapshot | null>(null);
  const [offlineAvailability, setOfflineAvailability] =
    useState<LookupOfflineAvailability>('unknown');
  const [discoverabilityDismissed, setDiscoverabilityDismissed] = useState<boolean>(() =>
    getOfflineDiscoverabilityDismissed()
  );
  const [lookupResolution, setLookupResolution] = useState<{
    term: string;
    mode: DictTab;
    status: OfflineFallbackLookupStatus;
    sourceLayer: LookupSourceLayer;
  } | null>(null);

  const hasPendingViTranslation = Boolean(
    mode === 'vi' && viData?.senses?.some((s) => s.isPendingTranslation)
  );

  useEffect(() => {
    let cancelled = false;
    const syncSnapshot = async () => {
      try {
        const snap = await readOfflineDiscoverabilitySnapshot(offlineDictionaryEngine);
        if (!cancelled) {
          setDiscoverabilitySnapshot(snap);
        }
      } catch {
        // Ignore non-fatal local read errors
      }
      if (!cancelled) {
        setDiscoverabilityDismissed(getOfflineDiscoverabilityDismissed());
      }
    };

    void syncSnapshot();

    const handleRefresh = () => {
      void syncSnapshot();
    };
    window.addEventListener('focus', handleRefresh);
    window.addEventListener(OFFLINE_PACKS_UPDATED_EVENT, handleRefresh);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', handleRefresh);
      window.removeEventListener(OFFLINE_PACKS_UPDATED_EVENT, handleRefresh);
    };
  }, [isOnline]);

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
    setMatchedExpression(null);
    setLexicalEnrichment(null);
    setCollocationsExpanded(false);
    setEnData(null);
    setViData(null);
    setErrorState(null);
    setAiExplanations({});
    setExtraExamples([]);
    setViExpanded(false);
    setSemanticExpanded(false);
    setLocalEnrichmentMatchedCount(0);
    setActiveWordPopover(null);
    setOfflineAvailability('unknown');
    setLookupResolution(null);
    lazyEnrichAttemptedRef.current = '';
    hydrationAttemptedRef.current = '';

    void (async () => {
      try {
        try {
          const [fav, vocabRec] = await Promise.all([
            db.favorites.get(`word:${normalized}`),
            db.vocabEntries.get(buildVocabEntryId(normalized)),
          ]);
          if (!cancelled) {
            setIsFavorite(Boolean(fav || vocabRec?.isFavorite));
            setSavedInVocab(Boolean(vocabRec));
          }
        } catch (dbErr) {
          console.warn('[LookEng] Non-fatal personal storage read failure:', dbErr);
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
        setLocalEnrichmentMatchedCount(res.enrichmentStats?.localEntriesMatched ?? 0);

        if (res.ok) {
          setEnData(res.enData);
          setViData(res.viData);
          setMatchedExpression(res.matchedExpression ?? null);
          const resolvedTerm = res.term || normalized;
          setLexicalEnrichment(
            res.lexicalEnrichment ??
              getEnglishCueLexicalEnrichment(resolvedTerm, res.matchedInflection?.lemma)
          );
          setLookupResolution({
            term: resolvedTerm,
            mode,
            status: res.lookupStatus,
            sourceLayer: res.sourceLayer,
          });

          try {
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
          } catch (histErr) {
            console.warn('[LookEng] Non-fatal history write failure:', histErr);
          }
        } else {
          setLookupResolution({
            term: normalized,
            mode,
            status: res.lookupStatus,
            sourceLayer: res.sourceLayer,
          });
          setErrorState({
            status: res.lookupStatus,
            reason: res.reason || 'not_found',
            suggestions: res.suggestions || getSuggestions(normalized, 6),
            offlineFailure: res.offlineFailure,
          });
        }
      } catch (err) {
        console.error('[LookEng] Unexpected dictionary lookup error:', err);
        if (!cancelled) {
          setErrorState({
            status: 'storage_error',
            reason: 'unavailable',
            suggestions: getSuggestions(normalized, 6),
            offlineFailure: { kind: 'unexpected_internal_error' },
          });
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [word, mode, retryNonce]);

  // Probe strictly local offline availability in the background after lookup finishes
  useEffect(() => {
    if (!lookupResolution || lookupResolution.status !== 'found') return;
    let cancelled = false;

    void (async () => {
      const snapshot =
        discoverabilitySnapshot ??
        (await readOfflineDiscoverabilitySnapshot(offlineDictionaryEngine).catch(() => null));
      if (cancelled || !snapshot) return;
      if (!discoverabilitySnapshot) {
        setDiscoverabilitySnapshot(snapshot);
      }

      const availability = await probeLocalOfflineAvailability({
        term: lookupResolution.term,
        mode: lookupResolution.mode,
        sourceLayer: lookupResolution.sourceLayer,
        snapshot,
        engine: offlineDictionaryEngine,
      });
      if (!cancelled) {
        setOfflineAvailability(availability);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [lookupResolution, discoverabilitySnapshot]);

  // Non-blocking lazy shard enrichment when an online lookup succeeds without installed local shards
  useEffect(() => {
    if (!lookupResolution || lookupResolution.status !== 'found') return;
    if (lookupResolution.sourceLayer !== 'online_api' || !isOnline) return;
    if (localEnrichmentMatchedCount > 0) return;
    if (!getOfflineDictionaryPreferences().autoDownloadWhenOnline) return;

    const attemptKey = `${lookupResolution.term}::${lookupResolution.mode}::${retryNonce}`;
    if (lazyEnrichAttemptedRef.current === attemptKey) return;
    lazyEnrichAttemptedRef.current = attemptKey;

    let cancelled = false;
    void (async () => {
      const enriched = await enrichOnlineLookupWithLazyOfflineShard({
        term: lookupResolution.term,
        mode: lookupResolution.mode,
        currentEn: null,
        currentVi: null,
      });
      if (!cancelled && enriched?.matched) {
        if (enriched.enData) {
          const lazyEn = enriched.enData;
          setEnData((prev) =>
            prev
              ? mergeEnLookupWithLocalData(prev, lazyEn, { mode: 'production' }).data
              : lazyEn
          );
        }
        if (enriched.viData) {
          const lazyVi = enriched.viData;
          setViData((prev) =>
            prev
              ? mergeViLookupWithLocalData(prev, lazyVi, { mode: 'production' }).data
              : lazyVi
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [lookupResolution, isOnline, localEnrichmentMatchedCount, retryNonce]);

  // Automatically hydrate pending offline English definitions when connectivity returns (without retry loops)
  useEffect(() => {
    if (!isOnline || !hasPendingViTranslation || !viData) return;
    const normalized = word.trim().toLowerCase();
    if (!normalized) return;

    const attemptKey = `${normalized}::${retryNonce}::${viData.senses.length}`;
    if (hydrationAttemptedRef.current === attemptKey) return;
    hydrationAttemptedRef.current = attemptKey;

    let cancelled = false;
    void (async () => {
      const hydrated = await enhanceVietnameseLookupWithEnglishDefinitions({
        word: normalized,
        viData,
        enData,
        definitionCache: db.definitionTranslations,
        translateTextsFn: standardTranslateText,
        isOnline: true,
      });
      if (!cancelled && hydrated && hydrated.senses.length > 0) {
        setViData(hydrated);
        try {
          await db.lookups.put({
            key: `vi:${normalized}`,
            word: normalized,
            lang: 'vi',
            data: hydrated,
            cachedAt: Date.now(),
          });
        } catch {
          // Non-fatal
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isOnline, hasPendingViTranslation, word, retryNonce, viData, enData]);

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

  const handleContextWordClick = (
    clickedWord: string,
    anchorEl: HTMLButtonElement,
    detectedLocal?: LocalWordTranslation | null,
    contextSnippet = ''
  ) => {
    setActiveWordPopover({
      word: clickedWord,
      anchorEl,
      detectedLocal: detectedLocal ?? null,
      contextSnippet,
    });
  };

  const renderClickableEn = (text: string) => (
    <ClickableEnglishText
      text={text}
      stopPropagation
      onWordClick={(clickedWord, anchorEl, detectedLocal) =>
        handleContextWordClick(clickedWord, anchorEl, detectedLocal, text.trim().slice(0, 180))
      }
    />
  );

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
      const hasAnyInstalledPacks = Boolean(
        discoverabilitySnapshot && discoverabilitySnapshot.installedBasePacks.length > 0
      );
      return (
        <div className="app-card p-6 text-center space-y-4" data-lookup-status="unavailable_offline">
          <div className="w-12 h-12 rounded-[16px] bg-[var(--accent)] text-[var(--accent-text)] flex items-center justify-center mx-auto">
            <WifiOff className="w-6 h-6" strokeWidth={1.75} />
          </div>
          <h2 className="text-xl font-bold">{word}</h2>
          <p className="text-sm text-[var(--text-muted)] max-w-md mx-auto">
            {hasAnyInstalledPacks
              ? 'Bạn đang offline và mục này chưa nằm trong các gói từ điển offline hiện có trên máy. Kết nối mạng để tra cứu hoặc tải thêm gói trong Cài đặt.'
              : 'Bạn đang offline và chưa cài gói từ điển offline cho mục này. Khi có mạng, bạn có thể tải gói trong Cài đặt để tra ngay cả khi mất mạng.'}
          </p>
          <p className="text-xs text-[var(--text-muted)] max-w-md mx-auto">
            Từ vựng cá nhân bạn đã lưu trong Kho từ vựng vẫn sử dụng bình thường khi ngoại tuyến.
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                handoffToTranslate(word, translateDirection, true);
                navigate('/translate');
              }}
              className="min-h-[44px] px-4 py-2 rounded-full bg-[var(--matcha)] hover:bg-[var(--matcha-hover)] text-[var(--text)] text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
            >
              <Languages className="w-4 h-4" strokeWidth={1.75} />
              Dịch từng từ (offline)
            </button>
            <button
              type="button"
              onClick={() => navigate(OFFLINE_DICTIONARY_SETTINGS_ROUTE)}
              data-testid="unavailable-offline-settings-btn"
              className="min-h-[44px] px-4 py-2 rounded-full app-surface-2 hover:bg-[var(--border)]/60 text-[var(--text)] text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
            >
              <Database className="w-4 h-4" strokeWidth={1.75} />
              Mở Cài đặt từ điển offline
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
      const failureKind = errorState.offlineFailure?.kind ?? 'unexpected_internal_error';
      const affectedPackLabel =
        errorState.offlineFailure?.affectedPackName || errorState.offlineFailure?.affectedPackId;

      let titleText = 'Không thể truy cập dữ liệu từ điển offline';
      let bodyText =
        'Đã xảy ra sự cố tạm thời khi đọc dữ liệu từ điển trên thiết bị. Bạn có thể thử lại hoặc kiểm tra mục Cài đặt từ điển offline.';
      let showSettingsAction = true;

      if (failureKind === 'quota_exceeded') {
        titleText = 'Bộ nhớ lưu trữ trên thiết bị đã đầy';
        bodyText =
          'Trình duyệt không còn đủ dung lượng trống để đọc hoặc lưu thêm dữ liệu từ điển offline. Dữ liệu từ vựng cá nhân và các gói đã tải vẫn được giữ nguyên.';
        showSettingsAction = true;
      } else if (failureKind === 'indexeddb_unavailable') {
        titleText = 'Bộ nhớ ngoại tuyến chưa sẵn sàng';
        bodyText =
          'Trình duyệt đang hạn chế quyền lưu trữ ngoại tuyến (ví dụ ở chế độ ẩn danh hoặc đã tắt lưu trữ cục bộ). Bạn vẫn có thể tra từ bình thường khi có kết nối mạng.';
        showSettingsAction = false;
      } else if (failureKind === 'pack_integrity_error') {
        titleText = 'Dữ liệu gói từ điển offline chưa đầy đủ';
        bodyText = affectedPackLabel
          ? `Gói "${affectedPackLabel}" có dấu hiệu thiếu dữ liệu hoặc chưa khớp phiên bản. Bạn có thể thử tra lại hoặc kiểm tra và cài lại gói trong Cài đặt.`
          : 'Một phần dữ liệu từ điển offline có dấu hiệu thiếu hoặc chưa khớp phiên bản. Bạn có thể thử tra lại hoặc kiểm tra các gói trong Cài đặt.';
        showSettingsAction = true;
      }

      return (
        <div
          className="app-card p-6 text-center space-y-4"
          data-lookup-status="storage_error"
          data-offline-failure-kind={failureKind}
        >
          <div className="w-12 h-12 rounded-[16px] bg-[var(--danger)] text-[var(--danger-text)] flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6" strokeWidth={1.75} />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-xl font-bold">{word}</h2>
            <p className="text-sm font-semibold text-[var(--text)]">{titleText}</p>
            <p className="text-sm text-[var(--text-muted)] max-w-md mx-auto leading-relaxed">
              {bodyText}
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => setRetryNonce((n) => n + 1)}
              className="min-h-[44px] px-4 py-2 rounded-full bg-[var(--matcha)] hover:bg-[var(--matcha-hover)] text-[var(--text)] text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
            >
              <RefreshCw className="w-4 h-4" strokeWidth={1.75} />
              Thử lại
            </button>
            {showSettingsAction && (
              <button
                type="button"
                onClick={() => navigate(OFFLINE_DICTIONARY_SETTINGS_ROUTE)}
                className="min-h-[44px] px-4 py-2 rounded-full app-surface-2 hover:bg-[var(--border)]/60 text-[var(--text)] text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
              >
                <Database className="w-4 h-4" strokeWidth={1.75} />
                Mở Cài đặt từ điển offline
              </button>
            )}
          </div>
        </div>
      );
    }

    const isPhraseLike = inputType === 'phrase' || word.trim().includes(' ');
    const isNetworkErr = errorState.status === 'network_error';
    const isViEmpty = !isNetworkErr && mode === 'vi' && errorState.reason === 'not_found' && !isPhraseLike;

    return (
      <div
        className="app-card p-6 space-y-4"
        data-lookup-status={errorState.status}
        data-offline-failure-kind={errorState.offlineFailure?.kind}
      >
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
                : !isOnline && errorState.offlineFailure?.kind === 'not_found_in_installed_packs'
                ? 'Không tìm thấy mục này trong các gói từ điển offline đã cài trên máy.'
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
          {isNetworkErr && discoverabilitySnapshot && !discoverabilitySnapshot.allBasePacksInstalled && (
            <button
              type="button"
              onClick={() => navigate(OFFLINE_DICTIONARY_SETTINGS_ROUTE)}
              className="min-h-[44px] px-4 py-2 rounded-full app-surface-2 hover:bg-[var(--border)]/60 text-[var(--text)] text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
            >
              <Database className="w-4 h-4" strokeWidth={1.75} />
              Mở Cài đặt từ điển offline
            </button>
          )}
        </div>

        {aiExplanations['global'] && (
          <div className="mt-4 p-4 rounded-[16px] app-surface-2 space-y-2">
            <p className="text-xs font-medium text-[var(--text-muted)]">
              Nội dung do AI tạo ({aiExplanations['global'].provider || 'AI'})
            </p>
            <p className="text-sm font-semibold">{renderClickableEn(aiExplanations['global'].simple)}</p>
            <p className="text-sm">{aiExplanations['global'].vi}</p>
            <ul className="space-y-1.5 pt-1">
              {aiExplanations['global'].examples?.map((ex, i) => (
                <li key={i} className="text-sm">
                  <p className="italic">{renderClickableEn(ex.en)}</p>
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
  const pronunciationItems = buildPronunciationDisplayItems(enData);
  const inflectionInfo = buildInflectionDisplayInfo({
    headword,
    matchedInflection,
  });
  const groupedEn = mode === 'en' && enData ? groupEnEntriesByPos(enData.entries) : null;
  const groupedVi =
    mode === 'vi' && viData
      ? groupViSensesByPos(viData.senses, { limit: viExpanded ? undefined : 8 })
      : null;
  const defaultMeaning = extractDefaultDisplayMeaning(viData, enData);
  const typeLabel = INPUT_TYPE_LABELS[inputType];
  const metaParts = [
    typeLabel,
    fromLocalDataset
      ? 'Tra cứu nội bộ offline'
      : fromOfflineDictionary
      ? 'Từ điển offline'
      : fromCache
      ? 'Đã lưu offline'
      : offlineAvailability === 'available_offline'
      ? 'Có sẵn offline'
      : null,
  ].filter(Boolean);

  const lookupDiscoverabilityModel = showOfflineDiscoverability
    ? buildLookupDiscoverabilityModel({
        snapshot: discoverabilitySnapshot,
        lookupStatus: lookupResolution?.status ?? 'found',
        availability: offlineAvailability,
        isOnline,
        dismissed: discoverabilityDismissed,
      })
    : null;

  const resolvedEnrichment =
    lexicalEnrichment ?? getEnglishCueLexicalEnrichment(headword, matchedInflection?.lemma);
  const cefrBadge = matchedExpression?.level || resolvedEnrichment?.cefrLevel;
  const separabilityBadges =
    resolvedEnrichment?.separabilityTypes && resolvedEnrichment.separabilityTypes.length > 0
      ? resolvedEnrichment.separabilityTypes
      : matchedExpression?.separabilityLabel
        ? [matchedExpression.separabilityLabel]
        : [];
  const registerBadges =
    resolvedEnrichment?.registerLabels && resolvedEnrichment.registerLabels.length > 0
      ? resolvedEnrichment.registerLabels
      : matchedExpression?.register
        ? [matchedExpression.register]
        : [];
  const baseVerbLink = matchedExpression?.baseVerb || resolvedEnrichment?.baseVerb;
  const similarExpressions =
    resolvedEnrichment?.similarExpressions && resolvedEnrichment.similarExpressions.length > 0
      ? resolvedEnrichment.similarExpressions
      : matchedExpression?.similar ?? [];
  const semanticRelations = aggregateSemanticRelations(enData, viData, headword);
  const topicLabels =
    resolvedEnrichment?.topicTags && resolvedEnrichment.topicTags.length > 0
      ? Array.from(new Set(resolvedEnrichment.topicTags.map((t) => t.topic).filter(Boolean)))
      : matchedExpression?.topic
        ? [matchedExpression.topic]
        : [];

  const appendEnglishCueSourceIfUsed = (sources: DictSource[]): DictSource[] => {
    const hasEnrichment = Boolean(
      resolvedEnrichment || matchedExpression?.sourceAttribution === 'englishcue' || matchedExpression?.sourceAttribution === 'combined'
    );
    if (!hasEnrichment) return sources;
    if (sources.some((s) => s.url.includes('englishcue.app') || s.name.toLowerCase().includes('englishcue'))) {
      return sources;
    }
    return [
      ...sources,
      {
        name: 'EnglishCue Datasets (CC BY 4.0)',
        url: 'https://englishcue.app/datasets',
        license: 'CC BY 4.0',
      },
    ];
  };

  const handleDismissLookupHint = () => {
    const next = setOfflineDiscoverabilityDismissed(true);
    setDiscoverabilityDismissed(next);
    onDiscoverabilityDismissChange?.(next);
  };

  return (
    <>
      <article className="app-card p-4 sm:p-6 min-w-0">
      {/* Header row */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          {metaParts.length > 0 && (
            <p className="text-xs font-medium text-[var(--text-muted)] break-words">
              {metaParts.join(' · ')}
            </p>
          )}
          <div className="min-w-0">
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight font-display break-words">
              {headword}
            </h2>
          </div>

          {inflectionInfo.relation && (
            <div
              data-testid="inflection-relation"
              className="inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-xl app-surface-2 text-xs text-[var(--text-muted)] max-w-full"
            >
              {inflectionInfo.relation.showQueryVariant ? (
                <>
                  <span>
                    Đã tìm từ dạng biến thể{' '}
                    <strong className="font-semibold text-[var(--text)] break-words">
                      &ldquo;{inflectionInfo.relation.variant}&rdquo;
                    </strong>{' '}
                    → từ gốc:
                  </span>
                </>
              ) : (
                <span>Dạng biến thể của từ gốc:</span>
              )}
              {inflectionInfo.relation.lemmaClickable ? (
                <button
                  type="button"
                  onClick={() => onSearchWord(inflectionInfo.relation!.lemma)}
                  className="font-bold text-[var(--text)] underline hover:opacity-80 break-words"
                >
                  {inflectionInfo.relation.lemma}
                </button>
              ) : (
                <strong className="font-bold text-[var(--text)] break-words">
                  {inflectionInfo.relation.lemma}
                </strong>
              )}
            </div>
          )}

          {inflectionInfo.wordForms.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-xs text-[var(--text-muted)]">
              <span>Biến thể:</span>
              {inflectionInfo.wordForms.map((form) => (
                <button
                  key={form}
                  type="button"
                  onClick={() => onSearchWord(form)}
                  className="px-2 py-0.5 rounded-full app-surface-2 hover:bg-[var(--border)]/60 text-[var(--text)] font-medium transition-colors"
                >
                  {form}
                </button>
              ))}
            </div>
          )}

          {(cefrBadge ||
            separabilityBadges.length > 0 ||
            registerBadges.length > 0 ||
            topicLabels.length > 0 ||
            (baseVerbLink && baseVerbLink !== headword.toLowerCase())) && (
            <div
              className="flex flex-wrap items-center gap-1.5 pt-1 text-xs"
              data-testid="lexical-meta-row"
            >
              {cefrBadge && (
                <span className="px-2 py-0.5 rounded-md bg-[var(--butter)] text-[var(--text)] font-bold">
                  CEFR {cefrBadge}
                </span>
              )}
              {separabilityBadges.map((sep) => (
                <span
                  key={sep}
                  className="px-2.5 py-0.5 rounded-md bg-[var(--peach)]/70 text-[var(--text)] font-semibold"
                >
                  {formatSeparabilityLabelVi(sep)}
                </span>
              ))}
              {registerBadges.map((reg) => (
                <span
                  key={reg}
                  className="px-2.5 py-0.5 rounded-md bg-[var(--lavender)] text-[var(--text)] font-semibold"
                >
                  Sắc thái: {formatRegisterLabelVi(reg)}
                </span>
              ))}
              {topicLabels.map((topic) => (
                <span
                  key={topic}
                  className="px-2.5 py-0.5 rounded-md app-surface-2 text-[var(--text-muted)] font-medium"
                >
                  Chủ đề: {topic}
                </span>
              ))}
              {baseVerbLink && baseVerbLink !== headword.toLowerCase() && (
                <button
                  type="button"
                  onClick={() => onSearchWord(baseVerbLink)}
                  data-testid="base-verb-link"
                  className="px-2.5 py-0.5 rounded-md bg-[var(--sky)] hover:bg-[var(--sky-deep)] text-[var(--text)] font-semibold transition-colors"
                >
                  Từ gốc: <span className="underline">{baseVerbLink}</span>
                </button>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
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

      {/* Pronunciation row (rendered only when phonetic or audio data exists) */}
      {pronunciationItems.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 mt-4" data-testid="pronunciation-row">
          {pronunciationItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => playPronunciation(item.audio, headword, item.accent)}
              aria-label={
                item.ipa
                  ? `Phát âm ${item.label} ${item.ipa} cho từ ${headword}`
                  : `Nghe phát âm ${item.label} từ ${headword}`
              }
              className={`inline-flex items-center gap-2 max-w-full px-3.5 py-2 rounded-full app-surface-2 text-sm transition-colors ${
                item.accent === 'uk' ? 'hover:bg-[var(--sky)]' : 'hover:bg-[var(--peach)]'
              }`}
            >
              <span className="font-bold text-xs shrink-0">{item.label}</span>
              {item.ipa && (
                <span className="font-mono text-xs text-[var(--text-muted)] break-all">
                  {item.ipa}
                </span>
              )}
              <Volume2 className="w-4 h-4 shrink-0" strokeWidth={1.75} />
            </button>
          ))}
        </div>
      )}

      {/* Compact EnglishCue Verb Forms strip */}
      {resolvedEnrichment?.verbForms && (
        <section
          className="mt-4 p-3 rounded-[14px] app-surface-2 space-y-2"
          data-testid="verb-forms-strip"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold text-[var(--text)]">
              Các dạng động từ ({resolvedEnrichment.verbForms.verb})
            </span>
            <span className="text-[var(--text-muted)] font-medium">
              {resolvedEnrichment.verbForms.irregular ? 'Bất quy tắc' : 'Hợp quy tắc'}
              {resolvedEnrichment.verbForms.level ? ` · ${resolvedEnrichment.verbForms.level}` : ''}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div className="px-2.5 py-1.5 rounded-lg bg-[var(--surface)] border border-[var(--border)]/70">
              <span className="block text-[10px] text-[var(--text-muted)]">Ngôi 3 số ít</span>
              <span className="font-bold break-words">{resolvedEnrichment.verbForms.thirdPerson}</span>
            </div>
            <div className="px-2.5 py-1.5 rounded-lg bg-[var(--surface)] border border-[var(--border)]/70">
              <span className="block text-[10px] text-[var(--text-muted)]">Quá khứ đơn (V2)</span>
              <span className="font-bold break-words">{resolvedEnrichment.verbForms.pastSimple}</span>
            </div>
            <div className="px-2.5 py-1.5 rounded-lg bg-[var(--surface)] border border-[var(--border)]/70">
              <span className="block text-[10px] text-[var(--text-muted)]">Quá khứ phân từ (V3)</span>
              <span className="font-bold break-words">{resolvedEnrichment.verbForms.pastParticiple}</span>
            </div>
            <div className="px-2.5 py-1.5 rounded-lg bg-[var(--surface)] border border-[var(--border)]/70">
              <span className="block text-[10px] text-[var(--text-muted)]">Dạng V-ing</span>
              <span className="font-bold break-words">{resolvedEnrichment.verbForms.ingForm}</span>
            </div>
          </div>
        </section>
      )}

      {/* EN-EN Result */}
      {mode === 'en' && enData && groupedEn && (
        <div className="mt-6 space-y-6">
          {groupedEn.groups.map((group, gIdx) => (
            <section key={`${group.posKey}-${gIdx}`} className="space-y-3" data-pos-group={group.posKey}>
              {group.partOfSpeech && (
                <div>
                  <span
                    className={`inline-block px-3 py-1 rounded-full text-xs font-bold ${getPosClass(
                      group.partOfSpeech
                    )}`}
                  >
                    {group.partOfSpeech}
                  </span>
                </div>
              )}

              <ol className="space-y-4">
                {group.senses.map((sense, sIdx) => {
                  const aiKey = `${gIdx}-${sIdx}`;
                  return (
                    <li key={sIdx} className="space-y-2 pb-3 border-b border-[var(--border)]/60 last:border-b-0">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span className="text-xs font-bold text-[var(--text-muted)] mt-1 tabular-nums shrink-0">
                          {sIdx + 1}.
                        </span>
                        <div className="flex-1 min-w-0 space-y-2">
                          <p className="text-base leading-relaxed break-words">
                            {renderClickableEn(sense.definition)}
                            {sense.isSupplemental && (
                              <span
                                data-supplemental-sense="true"
                                className="ml-2 inline-block align-baseline text-[11px] font-medium text-[var(--text-muted)]"
                              >
                                · Bổ sung
                              </span>
                            )}
                          </p>

                          {sense.labels.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 text-xs text-[var(--text-muted)]">
                              {sense.labels.map((lbl, li) => (
                                <span key={li} className="break-words">
                                  {li > 0 ? '· ' : ''}
                                  {lbl}
                                </span>
                              ))}
                            </div>
                          )}

                          {sense.examples.length > 0 && (
                            <div className="space-y-1.5 pl-3 border-l-2 border-[var(--primary)] bg-[var(--surface-2)]/60 rounded-r-xl py-2 pr-3">
                              {sense.examples.map((ex, exIdx) => (
                                <p key={exIdx} className="text-sm italic text-[var(--text)] break-words">
                                  &ldquo;{renderClickableEn(ex.en)}&rdquo;
                                </p>
                              ))}
                            </div>
                          )}

                          {(sense.synonyms.length > 0 || sense.antonyms.length > 0) && (
                            <div className="space-y-1.5 pt-1">
                              {sense.synonyms.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-xs text-[var(--text-muted)] mr-1">Đồng nghĩa:</span>
                                  {sense.synonyms.slice(0, 6).map((syn) => (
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
                              {sense.antonyms.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-xs text-[var(--text-muted)] mr-1">Trái nghĩa:</span>
                                  {sense.antonyms.slice(0, 6).map((ant) => (
                                    <button
                                      key={ant}
                                      type="button"
                                      onClick={() => onSearchWord(ant)}
                                      className="px-2.5 py-0.5 rounded-full bg-[var(--peach)]/75 hover:bg-[var(--peach)] text-[var(--text)] text-xs font-semibold transition-colors"
                                    >
                                      {ant}
                                    </button>
                                  ))}
                                </div>
                              )}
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
                              <p className="font-semibold break-words">
                                {renderClickableEn(aiExplanations[aiKey].simple)}
                              </p>
                              <p className="break-words">{aiExplanations[aiKey].vi}</p>
                              {aiExplanations[aiKey].examples?.map((ex, i) => (
                                <div key={i} className="pt-1">
                                  <p className="italic break-words">{renderClickableEn(ex.en)}</p>
                                  <p className="text-xs text-[var(--text-muted)] break-words">{ex.vi}</p>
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
                    <p className="font-medium break-words">{renderClickableEn(ex.en)}</p>
                    <p className="text-[var(--text-muted)] break-words">{ex.vi}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {renderSourceFooter(appendEnglishCueSourceIfUsed(enData.sources))}
        </div>
      )}

      {/* EN-VI Result */}
      {mode === 'vi' && viData && groupedVi && (
        <div className="mt-6 space-y-5">
          {groupedVi.totalCount === 0 ? (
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
              <div className="space-y-5">
                {groupedVi.groups.map((group, gIdx) => (
                  <section
                    key={`${group.posKey}-${gIdx}`}
                    className="space-y-3"
                    data-pos-group={group.posKey}
                  >
                    {group.partOfSpeech && (
                      <div>
                        <span
                          className={`inline-block px-3 py-1 rounded-full text-xs font-bold ${getPosClass(
                            group.partOfSpeech
                          )}`}
                        >
                          {group.partOfSpeech}
                        </span>
                      </div>
                    )}

                    <ol className="space-y-3.5">
                      {group.senses.map((sense, sIdx) => (
                        <li
                          key={sIdx}
                          className="pb-3.5 border-b border-[var(--border)]/60 last:border-b-0 last:pb-0 space-y-2"
                        >
                          <div className="flex items-start gap-2.5 min-w-0">
                            {(group.senses.length > 1 || groupedVi.totalCount > 1) && (
                              <span className="text-xs font-bold text-[var(--text-muted)] mt-1 tabular-nums shrink-0">
                                {sIdx + 1}.
                              </span>
                            )}
                            <div className="flex-1 min-w-0 space-y-2">
                              {sense.meaningVi ? (
                                <div className="space-y-1.5">
                                  <p className="text-base font-bold leading-relaxed text-[var(--text)] break-words">
                                    {sense.meaningVi}
                                    {sense.isSupplemental && (
                                      <span
                                        data-supplemental-sense="true"
                                        className="ml-2 inline-block align-baseline text-[11px] font-medium text-[var(--text-muted)]"
                                      >
                                        · Bổ sung
                                      </span>
                                    )}
                                    {sense.translationStatus === 'HUMAN_REVIEW_REQUIRED' && (
                                      <span
                                        data-review-required-sense="true"
                                        className="ml-1.5 inline-block align-baseline text-[11px] font-medium text-[var(--text-muted)]"
                                      >
                                        · Cần đối chiếu
                                      </span>
                                    )}
                                  </p>
                                  {sense.labels.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5 text-xs text-[var(--text-muted)]">
                                      {sense.labels.map((lbl, li) => (
                                        <span key={li} className="break-words">
                                          {li > 0 ? '· ' : ''}
                                          {lbl}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  {sense.definitionVi && (
                                    <p className="text-sm leading-relaxed text-[var(--text)] break-words">
                                      <span className="font-semibold text-[var(--text-muted)] mr-1.5">
                                        Giải thích:
                                      </span>
                                      {sense.definitionVi}
                                    </p>
                                  )}
                                  {sense.definitionEn && (
                                    <p className="text-xs italic text-[var(--text-muted)] leading-relaxed break-words">
                                      {renderClickableEn(sense.definitionEn)}
                                    </p>
                                  )}
                                </div>
                              ) : sense.definitionEn ? (
                                <div className="space-y-1">
                                  <p className="text-base font-semibold leading-relaxed text-[var(--text)] break-words">
                                    {renderClickableEn(sense.definitionEn)}
                                    {sense.isSupplemental && (
                                      <span
                                        data-supplemental-sense="true"
                                        className="ml-2 inline-block align-baseline text-[11px] font-medium text-[var(--text-muted)]"
                                      >
                                        · Bổ sung
                                      </span>
                                    )}
                                  </p>
                                  {sense.labels.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5 text-xs text-[var(--text-muted)]">
                                      {sense.labels.map((lbl, li) => (
                                        <span key={li} className="break-words">
                                          {li > 0 ? '· ' : ''}
                                          {lbl}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  <p className="text-xs text-[var(--text-muted)] break-words">
                                    {sense.isPendingTranslation && !isOnline
                                      ? 'Đang hiển thị định nghĩa tiếng Anh (cần mạng để dịch tự động sang tiếng Việt).'
                                      : 'Chưa có nghĩa tiếng Việt — đang hiển thị định nghĩa tiếng Anh.'}
                                  </p>
                                </div>
                              ) : sense.definitionVi ? (
                                <p className="text-base font-semibold leading-relaxed text-[var(--text)] break-words">
                                  {sense.definitionVi}
                                </p>
                              ) : null}

                              {sense.examples.length > 0 && (
                                <div className="space-y-2 pl-3 border-l-2 border-[var(--mint)] bg-[var(--surface-2)]/60 rounded-r-xl py-2 pr-3">
                                  {sense.examples.map((ex, exIdx) => (
                                    <div key={exIdx} className="text-sm space-y-0.5">
                                      {ex.en && <p className="font-medium break-words">{renderClickableEn(ex.en)}</p>}
                                      {ex.vi && (
                                        <p className="text-[var(--text-muted)] break-words">{ex.vi}</p>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              )}

                              {(sense.synonyms.length > 0 || sense.antonyms.length > 0) && (
                                <div className="space-y-1 pt-0.5">
                                  {sense.synonyms.length > 0 && (
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="text-xs text-[var(--text-muted)]">Đồng nghĩa:</span>
                                      {sense.synonyms.slice(0, 4).map((syn) => (
                                        <button
                                          key={syn}
                                          type="button"
                                          onClick={() => onSearchWord(syn)}
                                          className="px-2 py-0.5 rounded-full bg-[var(--lavender)] hover:bg-[var(--lavender-deep)] text-[var(--text)] text-xs font-semibold transition-colors"
                                        >
                                          {syn}
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                  {sense.antonyms.length > 0 && (
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="text-xs text-[var(--text-muted)]">Trái nghĩa:</span>
                                      {sense.antonyms.slice(0, 4).map((ant) => (
                                        <button
                                          key={ant}
                                          type="button"
                                          onClick={() => onSearchWord(ant)}
                                          className="px-2 py-0.5 rounded-full bg-[var(--peach)]/75 hover:bg-[var(--peach)] text-[var(--text)] text-xs font-semibold transition-colors"
                                        >
                                          {ant}
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        </li>
                      ))}
                    </ol>
                  </section>
                ))}
              </div>

              {groupedVi.totalCount > 8 && (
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
                      <span>Xem thêm {groupedVi.totalCount - 8} nghĩa</span>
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
              <p className="font-semibold">{renderClickableEn(aiExplanations['global'].simple)}</p>
              <p>{aiExplanations['global'].vi}</p>
              {aiExplanations['global'].examples?.map((ex, i) => (
                <div key={i} className="pt-1">
                  <p className="italic">{renderClickableEn(ex.en)}</p>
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
                  <p className="font-medium">{renderClickableEn(ex.en)}</p>
                  <p className="text-[var(--text-muted)]">{ex.vi}</p>
                </div>
              ))}
            </div>
          )}

          {renderSourceFooter(appendEnglishCueSourceIfUsed(viData.sources))}
        </div>
      )}

      {/* Compact, Expandable WordNet Semantic Discovery Panel */}
      {semanticRelations && semanticRelations.totalCount > 0 && (
        <section
          className="mt-5 pt-4 border-t border-[var(--border)] space-y-3"
          data-testid="semantic-discovery-panel"
        >
          <button
            type="button"
            data-testid="semantic-discovery-toggle"
            aria-expanded={semanticExpanded}
            onClick={() => setSemanticExpanded((prev) => !prev)}
            className="w-full flex items-center justify-between gap-3 p-3 rounded-[14px] app-surface-2 hover:bg-[var(--border)]/50 text-left transition-colors"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-[10px] bg-[var(--sky)] text-[var(--text)] flex items-center justify-center shrink-0">
                <Compass className="w-4 h-4" strokeWidth={1.75} />
              </div>
              <div className="min-w-0">
                <p className="font-display font-bold text-sm text-[var(--text)] truncate">
                  Liên kết từ vựng
                </p>
                <p className="text-xs text-[var(--text-muted)] truncate">
                  {[
                    semanticRelations.synonyms.length > 0
                      ? `${semanticRelations.synonyms.length} đồng nghĩa`
                      : null,
                    semanticRelations.antonyms.length > 0
                      ? `${semanticRelations.antonyms.length} trái nghĩa`
                      : null,
                    semanticRelations.hypernyms.length + semanticRelations.hyponyms.length > 0
                      ? `${semanticRelations.hypernyms.length + semanticRelations.hyponyms.length} phân cấp nghĩa`
                      : null,
                    semanticRelations.meronyms.length +
                      semanticRelations.holonyms.length +
                      semanticRelations.related.length >
                    0
                      ? `${
                          semanticRelations.meronyms.length +
                          semanticRelations.holonyms.length +
                          semanticRelations.related.length
                        } từ liên quan`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}{' '}
                  · Open English WordNet
                </p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1 text-xs font-bold text-[var(--text)] shrink-0">
              <span>{semanticExpanded ? 'Thu gọn' : 'Khám phá'}</span>
              {semanticExpanded ? (
                <ChevronUp className="w-4 h-4" strokeWidth={2} />
              ) : (
                <ChevronDown className="w-4 h-4" strokeWidth={2} />
              )}
            </span>
          </button>

          {semanticExpanded && (
            <div className="space-y-3 p-3.5 rounded-[14px] bg-[var(--surface-2)]/65 border border-[var(--border)]/70">
              {[
                {
                  key: 'synonyms',
                  label: 'Đồng nghĩa',
                  items: semanticRelations.synonyms,
                  chipClass: 'bg-[var(--lavender)] hover:bg-[var(--lavender-deep)]',
                },
                {
                  key: 'antonyms',
                  label: 'Trái nghĩa',
                  items: semanticRelations.antonyms,
                  chipClass: 'bg-[var(--peach)]/75 hover:bg-[var(--peach)]',
                },
                {
                  key: 'hypernyms',
                  label: 'Nghĩa rộng hơn',
                  items: semanticRelations.hypernyms,
                  chipClass: 'bg-[var(--sky)] hover:bg-[var(--sky-deep)]',
                },
                {
                  key: 'hyponyms',
                  label: 'Nghĩa hẹp hơn',
                  items: semanticRelations.hyponyms,
                  chipClass: 'bg-[var(--matcha)]/80 hover:bg-[var(--matcha)]',
                },
                {
                  key: 'meronyms',
                  label: 'Bộ phận / Thành phần',
                  items: semanticRelations.meronyms,
                  chipClass: 'bg-[var(--butter)]/80 hover:bg-[var(--butter)]',
                },
                {
                  key: 'holonyms',
                  label: 'Thuộc toàn thể',
                  items: semanticRelations.holonyms,
                  chipClass: 'bg-[var(--butter)]/80 hover:bg-[var(--butter)]',
                },
                {
                  key: 'related',
                  label: 'Từ phái sinh & liên quan',
                  items: semanticRelations.related,
                  chipClass: 'app-surface-2 hover:bg-[var(--border)]/70',
                },
              ]
                .filter((group) => group.items.length > 0)
                .map((group) => (
                  <div key={group.key} className="space-y-1.5" data-semantic-group={group.key}>
                    <p className="text-xs font-bold text-[var(--text-muted)]">{group.label}</p>
                    <div className="flex flex-wrap gap-1.5">
                      {group.items.map((relWord) => (
                        <button
                          key={`${group.key}-${relWord}`}
                          type="button"
                          onClick={() => onSearchWord(relWord)}
                          className={`px-2.5 py-1 rounded-full text-xs font-semibold text-[var(--text)] transition-colors ${group.chipClass}`}
                        >
                          {relWord}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
            </div>
          )}
        </section>
      )}

      {/* Rich EnglishCue Lexical Enrichment Panels (Similar idioms, Collocations, Confused Words) */}
      {(similarExpressions.length > 0 ||
        resolvedEnrichment?.collocations ||
        (resolvedEnrichment?.confusedWordGroups && resolvedEnrichment.confusedWordGroups.length > 0)) && (
        <div className="mt-6 pt-5 border-t border-[var(--border)] space-y-5" data-testid="englishcue-enrichment-panels">
          {similarExpressions.length > 0 && (
            <section className="space-y-2" data-testid="similar-expressions-panel">
              <h3 className="font-display font-bold text-sm text-[var(--text)]">
                Cách diễn đạt tương đồng
              </h3>
              <div className="flex flex-wrap gap-2">
                {similarExpressions.map((sim) => (
                  <button
                    key={sim}
                    type="button"
                    onClick={() => onSearchWord(sim)}
                    className="px-3 py-1 rounded-full bg-[var(--lavender)] hover:bg-[var(--lavender-deep)] text-[var(--text)] text-xs font-semibold transition-colors"
                  >
                    {sim}
                  </button>
                ))}
              </div>
            </section>
          )}

          {resolvedEnrichment?.collocations && resolvedEnrichment.collocations.groups.length > 0 && (
            <section className="space-y-3" data-testid="collocations-panel">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display font-bold text-sm text-[var(--text)]">
                  Cụm từ kết hợp phổ biến với &ldquo;{resolvedEnrichment.collocations.headword}&rdquo; (Collocations)
                </h3>
                <span className="text-xs text-[var(--text-muted)]">
                  {resolvedEnrichment.collocations.kind}
                </span>
              </div>

              <div className="space-y-3">
                {(collocationsExpanded
                  ? resolvedEnrichment.collocations.groups
                  : resolvedEnrichment.collocations.groups.slice(0, 2)
                ).map((group) => (
                  <div
                    key={group.group}
                    className="p-3.5 rounded-[14px] app-surface-2 space-y-2.5"
                  >
                    <p className="text-xs font-bold uppercase tracking-wide text-[var(--text-muted)]">
                      Nhóm nghĩa: {group.group}
                    </p>
                    <ul className="space-y-2">
                      {group.items.map((item) => (
                        <li
                          key={item.id}
                          className="pb-2 border-b border-[var(--border)]/50 last:border-b-0 last:pb-0 space-y-1"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onSearchWord(item.collocation)}
                              className="text-sm font-bold text-[var(--text)] underline hover:opacity-80 text-left break-words"
                            >
                              {item.collocation}
                            </button>
                            {item.level && (
                              <span className="px-1.5 py-0.5 rounded bg-[var(--butter)] text-[var(--text)] text-[10px] font-bold">
                                {item.level}
                              </span>
                            )}
                          </div>
                          {item.meaning && (
                            <p className="text-xs text-[var(--text)] break-words">
                              {renderClickableEn(item.meaning)}
                            </p>
                          )}
                          {item.example && (
                            <p className="text-xs italic text-[var(--text-muted)] break-words">
                              &ldquo;{renderClickableEn(item.example)}&rdquo;
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>

              {resolvedEnrichment.collocations.groups.length > 2 && (
                <button
                  type="button"
                  onClick={() => setCollocationsExpanded((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full app-surface-2 hover:bg-[var(--border)]/60 text-xs font-bold text-[var(--text)] transition-colors"
                >
                  {collocationsExpanded ? (
                    <>
                      <ChevronUp className="w-3.5 h-3.5" strokeWidth={2} />
                      <span>Thu gọn nhóm collocations</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-3.5 h-3.5" strokeWidth={2} />
                      <span>
                        Xem thêm {resolvedEnrichment.collocations.groups.length - 2} nhóm collocations
                      </span>
                    </>
                  )}
                </button>
              )}
            </section>
          )}

          {resolvedEnrichment?.confusedWordGroups &&
            resolvedEnrichment.confusedWordGroups.length > 0 && (
              <section className="space-y-3" data-testid="confused-words-panel">
                <h3 className="font-display font-bold text-sm text-[var(--text)]">
                  Cặp từ dễ nhầm lẫn (Commonly Confused Words)
                </h3>
                <div className="space-y-3">
                  {resolvedEnrichment.confusedWordGroups.map((grp) => (
                    <div
                      key={grp.pair}
                      className="p-3.5 rounded-[14px] bg-[var(--peach)]/18 border border-[var(--border)] space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-bold text-sm text-[var(--text)]">{grp.pair}</p>
                        {grp.level && (
                          <span className="px-2 py-0.5 rounded bg-[var(--butter)] text-[var(--text)] text-[10px] font-bold">
                            CEFR {grp.level}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {grp.words.map((w) => {
                          const isCurrent = w.normalizedWord === headword.toLowerCase();
                          return (
                            <div
                              key={w.id}
                              className={`p-2.5 rounded-[12px] border space-y-1 ${
                                isCurrent
                                  ? 'bg-[var(--surface)] border-[var(--matcha-deep)]'
                                  : 'bg-[var(--surface)]/80 border-[var(--border)]'
                              }`}
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => onSearchWord(w.word)}
                                  className="text-sm font-bold text-[var(--text)] underline hover:opacity-80"
                                >
                                  {w.word}
                                </button>
                                {w.partOfSpeech && (
                                  <span className="text-[11px] font-medium text-[var(--text-muted)]">
                                    ({w.partOfSpeech})
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-[var(--text)] break-words">
                                {renderClickableEn(w.meaning)}
                              </p>
                              {w.example && (
                                <p className="text-xs italic text-[var(--text-muted)] break-words">
                                  &ldquo;{renderClickableEn(w.example)}&rdquo;
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {grp.tip && (
                        <div className="p-2.5 rounded-[10px] bg-[var(--butter)]/45 text-xs text-[var(--text)] leading-relaxed">
                          <span className="font-bold mr-1">Mẹo ghi nhớ:</span>
                          {renderClickableEn(grp.tip)}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}
        </div>
      )}

      {showListModal && (
        <AddToListModal
          word={headword}
          defaultMeaningVi={defaultMeaning}
          onClose={() => setShowListModal(false)}
        />
      )}
      {activeWordPopover && activeWordPopover.anchorEl.isConnected && (
        <StoryWordPopover
          word={activeWordPopover.word}
          anchorEl={activeWordPopover.anchorEl}
          localTranslation={activeWordPopover.detectedLocal}
          sourceLabel={`Tra từ: ${headword}`}
          sourceRef={{
            kind: 'dictionary',
            label: `Tra từ: ${headword}`,
            route: `/?q=${encodeURIComponent(headword)}`,
            contextSnippet: activeWordPopover.contextSnippet,
          }}
          onSelectWord={(nextWord) =>
            setActiveWordPopover((prev) =>
              prev ? { ...prev, word: nextWord, detectedLocal: null } : null
            )
          }
          onOpenFullLookup={(nextWord) => {
            setActiveWordPopover(null);
            onSearchWord(nextWord);
          }}
          onClose={() => setActiveWordPopover(null)}
        />
      )}
    </article>
    {lookupDiscoverabilityModel && lookupDiscoverabilityModel.mode !== 'none' && (
      <OfflineDictionaryLookupHint
        model={lookupDiscoverabilityModel}
        onDismiss={handleDismissLookupHint}
      />
    )}
    </>
  );
}
