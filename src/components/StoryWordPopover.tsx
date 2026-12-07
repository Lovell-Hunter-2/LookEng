import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Layers,
  RefreshCw,
  Search,
  Star,
  Volume2,
  WifiOff,
  X,
} from 'lucide-react';
import { lookupEnglish, lookupVietnamese, standardTranslateText } from '../services/api';
import { playPronunciation } from '../services/audio';
import {
  buildInflectionDisplayInfo,
  buildPronunciationDisplayItems,
  groupEnEntriesByPos,
  groupViSensesByPos,
} from '../services/dictionaryPresentation';
import { db } from '../services/db';
import {
  OFFLINE_DICTIONARY_SETTINGS_ROUTE,
  lookupDictionaryWithOfflineFallback,
  type OfflineFailureDetails,
  type OfflineFallbackLookupStatus,
} from '../services/offlineDictionary';
import { enhanceVietnameseLookupWithEnglishDefinitions } from '../services/smartDictionary';
import {
  computePopoverPosition,
  type PopoverPositionResult,
} from '../services/storyPopoverUtils';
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
  DetectedExpressionMatch,
  EnLookupResponse,
  EnglishCueLexicalEnrichment,
  LocalWordTranslation,
  ViLookupResponse,
} from '../types';

interface StoryWordPopoverProps {
  word: string;
  anchorEl: HTMLElement;
  localTranslation?: LocalWordTranslation | null;
  sourceLabel?: string;
  sourceRef?: VocabSourceRefInput | null;
  onSelectWord: (word: string) => void;
  onOpenFullLookup?: (word: string) => void;
  onClose: () => void;
}

const DEFAULT_EXPANDED_SENSES = 2;

export function StoryWordPopover({
  word,
  anchorEl,
  localTranslation = null,
  sourceLabel,
  sourceRef = null,
  onSelectWord,
  onOpenFullLookup,
  onClose,
}: StoryWordPopoverProps) {
  const navigate = useNavigate();
  const lastDictTab = useApp((s) => s.lastDictTab);
  const setLastDictTab = useApp((s) => s.setLastDictTab);
  const isOnline = useApp((s) => s.isOnline);
  const pushToast = useApp((s) => s.pushToast);

  const popoverRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [loading, setLoading] = useState(true);
  const [fromCache, setFromCache] = useState(false);
  const [fromOfflineDictionary, setFromOfflineDictionary] = useState(false);
  const [matchedInflection, setMatchedInflection] = useState<{ variant: string; lemma: string } | null>(null);
  const [matchedExpression, setMatchedExpression] = useState<DetectedExpressionMatch | null>(null);
  const [lexicalEnrichment, setLexicalEnrichment] = useState<EnglishCueLexicalEnrichment | null>(null);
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
  const [expanded, setExpanded] = useState(false);
  const hydrationAttemptedRef = useRef<string>('');

  const [position, setPosition] = useState<PopoverPositionResult>(() => {
    const rect = anchorEl.getBoundingClientRect();
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
    const vh =
      typeof window !== 'undefined'
        ? Math.min(window.innerHeight, window.visualViewport?.height ?? window.innerHeight)
        : 768;
    const isMobile = vw < 640;
    return computePopoverPosition({
      anchorRect: rect,
      popoverWidth: isMobile ? Math.min(358, vw - 20) : 360,
      popoverHeight: 300,
      viewportWidth: vw,
      viewportHeight: vh,
      isMobile,
      topReserve: isMobile ? 60 : 12,
    });
  });

  const normalized = word.trim().toLowerCase();

  // Reset expansion when switching words or modes
  useEffect(() => {
    setExpanded(false);
  }, [normalized, lastDictTab]);

  // Integrated lookup pipeline (online API -> offline dictionary engine -> TraTuDB personal cache)
  useEffect(() => {
    let cancelled = false;
    if (!normalized) return;

    setLoading(true);
    setFromCache(false);
    setFromOfflineDictionary(false);
    setMatchedInflection(null);
    setMatchedExpression(null);
    setLexicalEnrichment(null);
    setEnData(null);
    setViData(null);
    setErrorState(null);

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
          console.warn('[LookEng] Non-fatal popover DB read failure:', dbErr);
        }

        const res = await lookupDictionaryWithOfflineFallback(normalized, lastDictTab, {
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
          localSuggestions: getSuggestions(normalized, 5),
        });

        if (cancelled) return;

        setFromCache(res.fromCache || res.fromLocalDataset);
        setFromOfflineDictionary(res.fromOfflineDictionary);
        setMatchedInflection(res.matchedInflection);

        if (res.ok) {
          setEnData(res.enData);
          setViData(res.viData);
          setMatchedExpression(res.matchedExpression ?? null);
          setLexicalEnrichment(
            res.lexicalEnrichment ??
              getEnglishCueLexicalEnrichment(res.term || normalized, res.matchedInflection?.lemma)
          );

          try {
            const lastHist = await db.history.orderBy('searchedAt').last();
            const histTerm = res.term || normalized;
            if (!lastHist || lastHist.word !== histTerm || lastHist.lang !== lastDictTab) {
              await db.history.add({
                word: histTerm,
                lang: lastDictTab,
                type: 'lookup',
                searchedAt: Date.now(),
              });
            }
          } catch (histErr) {
            console.warn('[LookEng] Non-fatal popover history write failure:', histErr);
          }
        } else {
          setErrorState({
            status: res.lookupStatus,
            reason: res.reason || 'not_found',
            suggestions:
              res.suggestions && res.suggestions.length > 0
                ? res.suggestions
                : getSuggestions(normalized, 5),
            offlineFailure: res.offlineFailure,
          });
        }
      } catch (err) {
        console.error('[LookEng] Unexpected popover lookup error:', err);
        if (!cancelled) {
          setErrorState({
            status: 'storage_error',
            reason: 'unavailable',
            suggestions: getSuggestions(normalized, 5),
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
  }, [normalized, lastDictTab, retryNonce]);

  const hasPendingViTranslation = Boolean(
    lastDictTab === 'vi' && viData?.senses?.some((s) => s.isPendingTranslation)
  );

  // Re-hydrate pending offline English definitions automatically once online (without retry loops)
  useEffect(() => {
    if (!isOnline || !hasPendingViTranslation || !viData || !normalized) return;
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
  }, [isOnline, hasPendingViTranslation, normalized, retryNonce, viData, enData]);

  // Measure and keep popover positioned cleanly inside viewport near anchorEl
  const updatePlacement = useCallback(() => {
    if (!anchorEl || !anchorEl.isConnected) {
      onCloseRef.current();
      return;
    }
    const anchorRect = anchorEl.getBoundingClientRect();
    if (anchorRect.width === 0 && anchorRect.height === 0) {
      onCloseRef.current();
      return;
    }

    const vw = window.innerWidth;
    const vh = Math.min(window.innerHeight, window.visualViewport?.height ?? window.innerHeight);
    const isMobile = vw < 640;
    const popEl = popoverRef.current;
    const popRect = popEl?.getBoundingClientRect();
    const measuredWidth = popRect?.width && popRect.width > 0 ? popRect.width : isMobile ? Math.min(358, vw - 20) : 360;
    const measuredHeight = popRect?.height && popRect.height > 0 ? popRect.height : 300;

    const next = computePopoverPosition({
      anchorRect,
      popoverWidth: measuredWidth,
      popoverHeight: measuredHeight,
      viewportWidth: vw,
      viewportHeight: vh,
      isMobile,
      topReserve: isMobile ? 60 : 12,
    });
    setPosition(next);
  }, [anchorEl]);

  useLayoutEffect(() => {
    updatePlacement();
  }, [updatePlacement, loading, enData, viData, errorState, expanded, lastDictTab, localTranslation]);

  useEffect(() => {
    const onResizeOrScroll = () => updatePlacement();
    window.addEventListener('resize', onResizeOrScroll);
    window.addEventListener('scroll', onResizeOrScroll, true);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && popoverRef.current) {
      ro = new ResizeObserver(() => updatePlacement());
      ro.observe(popoverRef.current);
    }

    return () => {
      window.removeEventListener('resize', onResizeOrScroll);
      window.removeEventListener('scroll', onResizeOrScroll, true);
      ro?.disconnect();
    };
  }, [updatePlacement]);

  // Dismiss on Escape or click/tap outside (excluding clickable word buttons so switching is seamless)
  useEffect(() => {
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (target.closest('[data-story-word-btn="true"], [data-word-popover-btn="true"]')) return;
      onCloseRef.current();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, []);

  const headword = enData?.word || viData?.word || normalized;
  const fallbackIpa = localTranslation?.ipa || null;
  const pronunciationItems = useMemo(
    () => buildPronunciationDisplayItems(enData, fallbackIpa),
    [enData, fallbackIpa]
  );
  const inflectionInfo = useMemo(
    () => buildInflectionDisplayInfo({ headword, matchedInflection }),
    [headword, matchedInflection]
  );

  const buildResolvedSourceRef = (): VocabSourceRefInput => {
    if (sourceRef) return sourceRef;
    return {
      kind: 'dictionary',
      label: sourceLabel || 'Tra nhanh',
      route: `/?q=${encodeURIComponent(headword)}`,
    };
  };

  const buildSavePayload = () =>
    extractSaveInputFromDictionary({
      word: headword,
      enData,
      viData,
      localMeaning: localTranslation?.meaningVi,
      localIpa: localTranslation?.ipa,
      localPos: localTranslation?.pos,
      sourceRef: buildResolvedSourceRef(),
    });

  const handleToggleFavorite = async () => {
    const payload = buildSavePayload();
    const res = await toggleVocabFavorite(headword, !isFavorite, payload);
    setIsFavorite(res.isFavorite);
    if (res.isFavorite) {
      setSavedInVocab(true);
      pushToast(`Đã lưu "${headword}" vào Yêu thích & Kho từ vựng`, 'success');
    } else {
      pushToast(`Đã bỏ "${headword}" khỏi Yêu thích`);
    }
  };

  const handleAddToReview = async () => {
    const payload = buildSavePayload();
    const { action } = await saveVocabularyEntry(payload);
    setSavedInVocab(true);
    pushToast(
      action === 'created'
        ? `Đã lưu "${headword}" vào Kho từ vựng & Ôn tập`
        : action === 'updated'
          ? `Đã cập nhật nguồn học cho "${headword}" trong Kho từ vựng`
          : `"${headword}" đã có trong Kho từ vựng`,
      'success'
    );
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(headword);
      setCopied(true);
      pushToast('Đã sao chép từ vào khay nhớ tạm', 'success');
      setTimeout(() => setCopied(false), 1600);
    } catch {
      pushToast('Không thể sao chép', 'danger');
    }
  };

  const groupedVi = useMemo(
    () =>
      groupViSensesByPos(viData?.senses, {
        limit: expanded ? undefined : DEFAULT_EXPANDED_SENSES,
      }),
    [viData, expanded]
  );
  const groupedEn = useMemo(
    () =>
      groupEnEntriesByPos(enData?.entries, {
        limit: expanded ? undefined : DEFAULT_EXPANDED_SENSES,
      }),
    [enData, expanded]
  );
  const activeGrouped = lastDictTab === 'vi' ? groupedVi : groupedEn;
  const totalCount = activeGrouped.totalCount;
  const hasMore = totalCount > DEFAULT_EXPANDED_SENSES;
  const showErrorBlock = Boolean(
    !loading && errorState && !(lastDictTab === 'vi' && localTranslation)
  );

  return createPortal(
    <div
      ref={popoverRef}
      role="dialog"
      aria-modal="false"
      aria-label={`Tra nhanh từ ${headword}`}
      data-testid="story-word-popover"
      data-placement={position.placement}
      data-popover-source={sourceLabel || 'story'}
      style={{
        top: `${position.top}px`,
        left: `${position.left}px`,
        maxHeight: `${position.maxHeight}px`,
      }}
      className="fixed z-[60] w-[min(360px,calc(100vw-20px))] flex flex-col bg-[var(--surface)] border border-[var(--border)] rounded-[16px] shadow-[0_12px_32px_rgba(59,50,41,0.16),0_2px_0_var(--border)] text-[var(--text)]"
    >
      {/* Pointer caret */}
      <span
        aria-hidden="true"
        style={{ left: `${position.arrowLeft}px` }}
        className={`pointer-events-none absolute -translate-x-1/2 w-3 h-3 rotate-45 bg-[var(--surface)] border-[var(--border)] ${
          position.placement === 'top'
            ? '-bottom-[7px] border-r border-b'
            : '-top-[7px] border-l border-t'
        }`}
      />

      {/* Compact Sticky Header */}
      <div className="px-3.5 pt-3 pb-2 border-b border-[var(--border)]/75 space-y-2 shrink-0">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <h3 className="font-display text-lg font-extrabold leading-tight break-words text-[var(--text)]">
                {headword}
              </h3>
              {(fromCache || fromOfflineDictionary || localTranslation) && (
                <span className="px-2 py-0.5 rounded-full bg-[var(--sky)] text-[var(--text)] text-[10px] font-bold shrink-0">
                  Offline
                </span>
              )}
            </div>
            {inflectionInfo.relation && (
              <p className="text-[11px] text-[var(--text-muted)] leading-snug break-words">
                {inflectionInfo.relation.showQueryVariant
                  ? `Biến thể “${inflectionInfo.relation.variant}” → gốc `
                  : 'Từ gốc: '}
                {inflectionInfo.relation.lemmaClickable ? (
                  <button
                    type="button"
                    onClick={() => onSelectWord(inflectionInfo.relation!.lemma)}
                    className="font-bold text-[var(--text)] underline hover:opacity-80"
                  >
                    {inflectionInfo.relation.lemma}
                  </button>
                ) : (
                  <strong className="font-bold text-[var(--text)]">
                    {inflectionInfo.relation.lemma}
                  </strong>
                )}
              </p>
            )}
            {(lexicalEnrichment || matchedExpression) && (() => {
              const eff =
                lexicalEnrichment ?? getEnglishCueLexicalEnrichment(headword, matchedInflection?.lemma);
              const baseVerb = matchedExpression?.baseVerb || eff?.baseVerb;
              const seps = eff?.separabilityTypes?.length
                ? eff.separabilityTypes
                : matchedExpression?.separabilityLabel
                  ? [matchedExpression.separabilityLabel]
                  : [];
              const regs = eff?.registerLabels?.length
                ? eff.registerLabels
                : matchedExpression?.register
                  ? [matchedExpression.register]
                  : [];
              if (seps.length === 0 && regs.length === 0 && (!baseVerb || baseVerb === headword.toLowerCase())) {
                return null;
              }
              return (
                <div className="flex flex-wrap items-center gap-1 pt-0.5 text-[10px]">
                  {seps.map((s) => (
                    <span key={s} className="px-1.5 py-0.5 rounded bg-[var(--peach)]/70 font-semibold">
                      {formatSeparabilityLabelVi(s)}
                    </span>
                  ))}
                  {regs.map((r) => (
                    <span key={r} className="px-1.5 py-0.5 rounded bg-[var(--lavender)] font-semibold">
                      {formatRegisterLabelVi(r)}
                    </span>
                  ))}
                  {baseVerb && baseVerb !== headword.toLowerCase() && (
                    <button
                      type="button"
                      onClick={() => onSelectWord(baseVerb)}
                      className="px-1.5 py-0.5 rounded bg-[var(--sky)] hover:bg-[var(--sky-deep)] font-semibold"
                    >
                      Từ gốc: <span className="underline">{baseVerb}</span>
                    </button>
                  )}
                </div>
              );
            })()}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => void handleToggleFavorite()}
              aria-label={isFavorite ? 'Bỏ khỏi yêu thích' : 'Lưu vào yêu thích'}
              title={isFavorite ? 'Bỏ khỏi yêu thích' : 'Lưu vào yêu thích'}
              className={`w-8 h-8 rounded-full border border-[var(--border)] inline-flex items-center justify-center transition-colors ${
                isFavorite
                  ? 'bg-[var(--butter)] text-[var(--text)]'
                  : 'bg-[var(--surface)] hover:bg-[var(--surface-alt)] text-[var(--text-muted)]'
              }`}
            >
              <Star className="w-3.5 h-3.5" fill={isFavorite ? 'currentColor' : 'none'} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={() => void handleAddToReview()}
              aria-label={
                savedInVocab ? 'Đã lưu trong Kho từ vựng (nhấn để cập nhật nguồn)' : 'Lưu vào Kho từ vựng & Ôn tập'
              }
              title={
                savedInVocab ? 'Đã lưu trong Kho từ vựng' : 'Lưu vào Kho từ vựng & Ôn tập'
              }
              className={`w-8 h-8 rounded-full border border-[var(--border)] inline-flex items-center justify-center transition-colors ${
                savedInVocab
                  ? 'bg-[var(--matcha)] text-[var(--text)]'
                  : 'bg-[var(--surface)] hover:bg-[var(--surface-alt)] text-[var(--text-muted)]'
              }`}
            >
              {savedInVocab ? (
                <Check className="w-3.5 h-3.5" strokeWidth={2} />
              ) : (
                <Layers className="w-3.5 h-3.5" strokeWidth={1.75} />
              )}
            </button>
            <button
              type="button"
              onClick={() => void handleCopy()}
              aria-label="Sao chép từ"
              title="Sao chép từ"
              className="w-8 h-8 rounded-full border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-alt)] text-[var(--text-muted)] inline-flex items-center justify-center transition-colors"
            >
              {copied ? <Check className="w-3.5 h-3.5" strokeWidth={1.75} /> : <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng tra nhanh"
              title="Đóng (Esc)"
              className="w-8 h-8 rounded-full app-surface-2 hover:bg-[var(--border)] text-[var(--text-muted)] inline-flex items-center justify-center transition-colors"
            >
              <X className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>

        {/* Mode toggle + UK/US Audio pills */}
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="inline-flex items-center p-0.5 rounded-full app-surface-2">
            <button
              type="button"
              onClick={() => void setLastDictTab('vi')}
              className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition-colors ${
                lastDictTab === 'vi'
                  ? 'bg-[var(--matcha)] text-[var(--text)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              Anh – Việt
            </button>
            <button
              type="button"
              onClick={() => void setLastDictTab('en')}
              className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition-colors ${
                lastDictTab === 'en'
                  ? 'bg-[var(--matcha)] text-[var(--text)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              Anh – Anh
            </button>
          </div>

          {pronunciationItems.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5" data-testid="popover-pronunciation-row">
              {pronunciationItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => void playPronunciation(item.audio, headword, item.accent)}
                  aria-label={
                    item.ipa
                      ? `Phát âm ${item.label} ${item.ipa} từ ${headword}`
                      : `Nghe phát âm ${item.label} từ ${headword}`
                  }
                  className={`inline-flex items-center gap-1 max-w-full px-2.5 py-1 rounded-full app-surface-2 text-[11px] transition-colors ${
                    item.accent === 'uk' ? 'hover:bg-[var(--sky)]' : 'hover:bg-[var(--peach)]'
                  }`}
                >
                  <span className="font-bold shrink-0">{item.label}</span>
                  {item.ipa && (
                    <span className="font-mono text-[10px] text-[var(--text-muted)] break-all">
                      {item.ipa}
                    </span>
                  )}
                  <Volume2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                </button>
              ))}
            </div>
          ) : typeof window !== 'undefined' && 'speechSynthesis' in window ? (
            <button
              type="button"
              data-testid="popover-tts-fallback-btn"
              onClick={() => void playPronunciation(null, headword, 'us')}
              aria-label={`Nghe phát âm từ ${headword}`}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full app-surface-2 hover:bg-[var(--peach)] text-[11px] font-semibold transition-colors"
            >
              <Volume2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
              <span>Nghe</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Scrollable Concise Body */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-2.5 space-y-2.5 text-sm">
        {/* Instant contextual translation from local app data (zero AI call) */}
        {localTranslation && (
          <div
            data-testid="popover-local-translation"
            className="p-2.5 rounded-[12px] bg-[var(--mint)]/40 border border-[var(--border)] space-y-1"
          >
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-block px-2 py-0.5 rounded-full bg-[var(--matcha)] text-[var(--text)] text-[10px] font-bold">
                  Nghĩa trong ngữ cảnh
                </span>
                {localTranslation.pos && (
                  <span className="inline-block px-2 py-0.5 rounded-full bg-[var(--lavender)] text-[var(--text)] text-[10px] font-bold">
                    {localTranslation.pos}
                  </span>
                )}
              </div>
              {localTranslation.fallbackWord &&
                localTranslation.fallbackWord.toLowerCase() !== normalized && (
                  <button
                    type="button"
                    onClick={() => onSelectWord(localTranslation.fallbackWord!)}
                    className="text-[11px] font-bold underline text-[var(--text-muted)] hover:text-[var(--text)]"
                  >
                    Chỉ tra &ldquo;{localTranslation.fallbackWord}&rdquo;
                  </button>
                )}
            </div>
            {localTranslation.note && (
              <p className="text-[11px] font-semibold text-[var(--text-muted)]">
                {localTranslation.note}
              </p>
            )}
            <p className="text-sm font-bold leading-snug text-[var(--text)]">
              {localTranslation.meaningVi}
            </p>
          </div>
        )}

        {loading && !localTranslation && (
          <div className="space-y-2 animate-pulse py-1" aria-busy="true">
            <div className="h-4 w-20 rounded-full bg-[var(--surface-alt)]" />
            <div className="h-3.5 w-full rounded bg-[var(--surface-alt)]" />
            <div className="h-3.5 w-4/5 rounded bg-[var(--surface-alt)]" />
          </div>
        )}

        {showErrorBlock && errorState && (
          <div
            className="space-y-2.5 py-0.5"
            data-lookup-status={errorState.status}
            data-offline-failure-kind={errorState.offlineFailure?.kind}
          >
            <div className="flex items-start gap-2 text-xs text-[var(--text-muted)] leading-relaxed">
              {(errorState.status === 'unavailable_offline' || errorState.reason === 'offline') && (
                <WifiOff className="w-4 h-4 shrink-0 mt-0.5 text-[var(--accent-text)]" strokeWidth={1.75} />
              )}
              {errorState.status === 'storage_error' && (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[var(--danger-text)]" strokeWidth={1.75} />
              )}
              <p>
                {errorState.status === 'unavailable_offline' || errorState.reason === 'offline'
                  ? 'Đang offline và dữ liệu từ điển offline cho từ này chưa được tải về máy.'
                  : errorState.status === 'storage_error'
                    ? errorState.offlineFailure?.kind === 'quota_exceeded'
                      ? 'Bộ nhớ trình duyệt đã đầy nên tạm thời không thể đọc hoặc lưu thêm từ điển offline.'
                      : errorState.offlineFailure?.kind === 'indexeddb_unavailable'
                        ? 'Trình duyệt đang hạn chế bộ nhớ ngoại tuyến. Bạn vẫn có thể tra khi có mạng.'
                        : errorState.offlineFailure?.kind === 'pack_integrity_error'
                          ? `Gói từ điển offline${
                              errorState.offlineFailure.affectedPackName || errorState.offlineFailure.affectedPackId
                                ? ` "${errorState.offlineFailure.affectedPackName || errorState.offlineFailure.affectedPackId}"`
                                : ''
                            } có dấu hiệu thiếu dữ liệu hoặc không khớp phiên bản.`
                          : 'Đã xảy ra sự cố tạm thời khi đọc dữ liệu từ điển trên thiết bị.'
                    : errorState.status === 'network_error' || errorState.reason === 'unavailable'
                      ? 'Máy chủ từ điển tạm thời bận và từ này chưa có bản offline. Thử lại sau hoặc chuyển tab Anh – Anh.'
                      : !isOnline && errorState.offlineFailure?.kind === 'not_found_in_installed_packs'
                        ? 'Không tìm thấy từ này trong các gói từ điển offline đã cài.'
                        : lastDictTab === 'vi'
                          ? 'Chưa có nghĩa tiếng Việt cho từ này. Bạn có thể chuyển sang tab Anh – Anh.'
                          : 'Không tìm thấy từ này trong từ điển.'}
              </p>
            </div>

            {(errorState.status === 'storage_error' || errorState.status === 'unavailable_offline') && (
              <div className="flex flex-wrap gap-1.5">
                {errorState.status === 'storage_error' && (
                  <button
                    type="button"
                    onClick={() => setRetryNonce((n) => n + 1)}
                    className="px-2.5 py-1 rounded-full bg-[var(--matcha)] hover:bg-[var(--matcha-hover)] text-[var(--text)] text-[11px] font-bold inline-flex items-center gap-1 transition-colors"
                  >
                    <RefreshCw className="w-3 h-3" strokeWidth={1.75} />
                    Thử lại
                  </button>
                )}
                {errorState.offlineFailure?.kind !== 'indexeddb_unavailable' && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      navigate(OFFLINE_DICTIONARY_SETTINGS_ROUTE);
                    }}
                    className="px-2.5 py-1 rounded-full app-surface-2 hover:bg-[var(--border)]/60 text-[var(--text)] text-[11px] font-bold transition-colors"
                  >
                    Mở Cài đặt
                  </button>
                )}
              </div>
            )}

            {errorState.suggestions.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold text-[var(--text-muted)]">Gợi ý gần giống:</p>
                <div className="flex flex-wrap gap-1.5">
                  {errorState.suggestions.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => onSelectWord(s)}
                      className="px-2.5 py-1 rounded-full bg-[var(--lavender)] hover:bg-[var(--lavender-deep)] text-[var(--text)] text-xs font-semibold transition-colors"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {!loading && !errorState && lastDictTab === 'vi' && viData && (
          <>
            {groupedVi.totalCount === 0 ? (
              !localTranslation && (
                <p className="text-xs text-[var(--text-muted)]">
                  Chưa có nghĩa tiếng Việt. Thử chuyển sang tab &ldquo;Anh – Anh&rdquo; ở trên.
                </p>
              )
            ) : (
              <div className="space-y-3">
                {groupedVi.groups.map((group, gIdx) => (
                  <section
                    key={`${group.posKey}-${gIdx}`}
                    className="space-y-1.5"
                    data-pos-group={group.posKey}
                  >
                    {group.partOfSpeech && (
                      <span className="inline-block px-2 py-0.5 rounded-full bg-[var(--lavender)] text-[var(--text)] text-[10px] font-bold">
                        {group.partOfSpeech}
                      </span>
                    )}
                    <ol className="space-y-2">
                      {group.senses.map((sense, sIdx) => (
                        <li
                          key={sIdx}
                          className="pb-2 border-b border-[var(--border)]/60 last:border-b-0 last:pb-0 space-y-1"
                        >
                          <div className="flex items-start gap-1.5 min-w-0">
                            {(group.senses.length > 1 || groupedVi.totalCount > 1) && (
                              <span className="text-[11px] font-bold text-[var(--text-muted)] mt-0.5 tabular-nums shrink-0">
                                {sIdx + 1}.
                              </span>
                            )}
                            <div className="flex-1 min-w-0 space-y-1">
                              {sense.meaningVi ? (
                                <div className="space-y-0.5">
                                  <p className="text-sm font-bold leading-snug text-[var(--text)] break-words">
                                    {sense.meaningVi}
                                    {sense.isSupplemental && (
                                      <span
                                        data-supplemental-sense="true"
                                        className="ml-1.5 inline-block align-baseline text-[10px] font-medium text-[var(--text-muted)]"
                                      >
                                        · Bổ sung
                                      </span>
                                    )}
                                    {sense.translationStatus === 'HUMAN_REVIEW_REQUIRED' && (
                                      <span
                                        data-review-required-sense="true"
                                        className="ml-1 inline-block align-baseline text-[10px] font-medium text-[var(--text-muted)]"
                                      >
                                        · Cần đối chiếu
                                      </span>
                                    )}
                                  </p>
                                  {sense.definitionVi && (
                                    <p className="text-xs leading-snug text-[var(--text)] break-words">
                                      <span className="font-semibold text-[var(--text-muted)] mr-1">
                                        Giải thích:
                                      </span>
                                      {sense.definitionVi}
                                    </p>
                                  )}
                                  {sense.definitionEn && (
                                    <p className="text-[11px] italic text-[var(--text-muted)] leading-snug break-words">
                                      {sense.definitionEn}
                                    </p>
                                  )}
                                </div>
                              ) : sense.definitionEn ? (
                                <div className="space-y-0.5">
                                  <p className="text-[13.5px] font-semibold leading-snug text-[var(--text)] break-words">
                                    {sense.definitionEn}
                                    {sense.isSupplemental && (
                                      <span
                                        data-supplemental-sense="true"
                                        className="ml-1.5 inline-block align-baseline text-[10px] font-medium text-[var(--text-muted)]"
                                      >
                                        · Bổ sung
                                      </span>
                                    )}
                                  </p>
                                  <p className="text-[11px] text-[var(--text-muted)] break-words">
                                    {sense.isPendingTranslation && !isOnline
                                      ? 'Đang hiển thị định nghĩa tiếng Anh (cần mạng để dịch tự động).'
                                      : 'Chưa có nghĩa tiếng Việt — hiển thị định nghĩa tiếng Anh.'}
                                  </p>
                                </div>
                              ) : sense.definitionVi ? (
                                <p className="text-[13.5px] font-semibold leading-snug text-[var(--text)] break-words">
                                  {sense.definitionVi}
                                </p>
                              ) : null}
                              {sense.examples?.[0] && (
                                <div className="pl-2.5 border-l-2 border-[var(--matcha)] text-xs space-y-0.5">
                                  {sense.examples[0].en && (
                                    <p className="font-medium text-[var(--text)] break-words">
                                      {sense.examples[0].en}
                                    </p>
                                  )}
                                  {sense.examples[0].vi && (
                                    <p className="text-[var(--text-muted)] break-words">
                                      {sense.examples[0].vi}
                                    </p>
                                  )}
                                </div>
                              )}
                              {(sense.synonyms.length > 0 || sense.antonyms.length > 0) && (
                                <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                  {sense.synonyms.slice(0, 3).map((syn) => (
                                    <button
                                      key={`syn-${syn}`}
                                      type="button"
                                      onClick={() => onSelectWord(syn)}
                                      className="px-2 py-0.5 rounded-full bg-[var(--lavender)] hover:bg-[var(--lavender-deep)] text-[var(--text)] text-[10px] font-semibold transition-colors"
                                    >
                                      ≈ {syn}
                                    </button>
                                  ))}
                                  {sense.antonyms.slice(0, 2).map((ant) => (
                                    <button
                                      key={`ant-${ant}`}
                                      type="button"
                                      onClick={() => onSelectWord(ant)}
                                      className="px-2 py-0.5 rounded-full bg-[var(--peach)]/75 hover:bg-[var(--peach)] text-[var(--text)] text-[10px] font-semibold transition-colors"
                                    >
                                      ≠ {ant}
                                    </button>
                                  ))}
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
            )}
          </>
        )}

        {!loading && !errorState && lastDictTab === 'en' && enData && (
          <div className="space-y-3">
            {groupedEn.groups.map((group, gIdx) => (
              <section
                key={`${group.posKey}-${gIdx}`}
                className="space-y-1.5"
                data-pos-group={group.posKey}
              >
                {group.partOfSpeech && (
                  <span className="inline-block px-2 py-0.5 rounded-full bg-[var(--sky)] text-[var(--text)] text-[10px] font-bold">
                    {group.partOfSpeech}
                  </span>
                )}
                <ol className="space-y-2">
                  {group.senses.map((item, sIdx) => (
                    <li
                      key={sIdx}
                      className="pb-2 border-b border-[var(--border)]/60 last:border-b-0 last:pb-0 space-y-1"
                    >
                      <div className="flex items-start gap-1.5 min-w-0">
                        {(group.senses.length > 1 || groupedEn.totalCount > 1) && (
                          <span className="text-[11px] font-bold text-[var(--text-muted)] mt-0.5 tabular-nums shrink-0">
                            {sIdx + 1}.
                          </span>
                        )}
                        <div className="flex-1 min-w-0 space-y-1">
                          <p className="text-[13.5px] leading-snug text-[var(--text)] break-words">
                            {item.definition}
                            {item.isSupplemental && (
                              <span
                                data-supplemental-sense="true"
                                className="ml-1.5 inline-block align-baseline text-[10px] font-medium text-[var(--text-muted)]"
                              >
                                · Bổ sung
                              </span>
                            )}
                          </p>
                          {item.examples[0]?.en && (
                            <p className="pl-2.5 border-l-2 border-[var(--matcha)] text-xs italic text-[var(--text-muted)] break-words">
                              &ldquo;{item.examples[0].en}&rdquo;
                            </p>
                          )}
                          {(item.synonyms.length > 0 || item.antonyms.length > 0) && (
                            <div className="flex flex-wrap items-center gap-1 pt-0.5">
                              {item.synonyms.length > 0 && (
                                <>
                                  <span className="text-[11px] text-[var(--text-muted)]">Đồng nghĩa:</span>
                                  {item.synonyms.slice(0, 4).map((syn) => (
                                    <button
                                      key={syn}
                                      type="button"
                                      onClick={() => onSelectWord(syn)}
                                      className="px-2 py-0.5 rounded-full bg-[var(--lavender)] hover:bg-[var(--lavender-deep)] text-[var(--text)] text-[11px] font-semibold transition-colors"
                                    >
                                      {syn}
                                    </button>
                                  ))}
                                </>
                              )}
                              {item.antonyms.length > 0 && (
                                <>
                                  <span className="text-[11px] text-[var(--text-muted)] ml-1">Trái nghĩa:</span>
                                  {item.antonyms.slice(0, 3).map((ant) => (
                                    <button
                                      key={ant}
                                      type="button"
                                      onClick={() => onSelectWord(ant)}
                                      className="px-2 py-0.5 rounded-full bg-[var(--peach)]/75 hover:bg-[var(--peach)] text-[var(--text)] text-[11px] font-semibold transition-colors"
                                    >
                                      {ant}
                                    </button>
                                  ))}
                                </>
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
        )}

        {!loading && !errorState && (() => {
          const eff =
            lexicalEnrichment ?? getEnglishCueLexicalEnrichment(headword, matchedInflection?.lemma);
          if (!eff || (!eff.verbForms && !eff.confusedWordGroups?.length && !eff.collocations)) {
            return null;
          }
          return (
            <div className="pt-2 border-t border-[var(--border)]/70 space-y-2 text-xs">
              {eff.verbForms && (
                <div className="p-2 rounded-[10px] app-surface-2 text-[11px] leading-snug">
                  <span className="font-bold">Dạng động từ: </span>
                  <span>
                    V2: <strong>{eff.verbForms.pastSimple}</strong> · V3:{' '}
                    <strong>{eff.verbForms.pastParticiple}</strong> · V-ing:{' '}
                    <strong>{eff.verbForms.ingForm}</strong>
                  </span>
                </div>
              )}

              {eff.collocations && eff.collocations.groups.length > 0 && (
                <div className="space-y-1">
                  <p className="text-[11px] font-bold text-[var(--text-muted)]">
                    Collocations tiêu biểu:
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {eff.collocations.groups
                      .flatMap((g) => g.items)
                      .slice(0, 4)
                      .map((col) => (
                        <button
                          key={col.id}
                          type="button"
                          onClick={() => onSelectWord(col.collocation)}
                          className="px-2 py-0.5 rounded-full app-surface-2 hover:bg-[var(--matcha)]/50 text-[11px] font-semibold transition-colors"
                        >
                          {col.collocation}
                        </button>
                      ))}
                  </div>
                </div>
              )}

              {eff.confusedWordGroups?.map((grp) => (
                <div
                  key={grp.pair}
                  className="p-2 rounded-[10px] bg-[var(--butter)]/40 text-[11px] space-y-1"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-bold">Dễ nhầm ({grp.pair}):</span>
                    {grp.words
                      .filter((w) => w.normalizedWord !== headword.toLowerCase())
                      .map((w) => (
                        <button
                          key={w.id}
                          type="button"
                          onClick={() => onSelectWord(w.word)}
                          className="underline font-bold hover:opacity-80"
                        >
                          {w.word}
                        </button>
                      ))}
                  </div>
                  {grp.tip && <p className="text-[var(--text)] leading-snug">{grp.tip}</p>}
                </div>
              ))}
            </div>
          );
        })()}

        {!loading && !errorState && hasMore && (
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="w-full py-1.5 rounded-full app-surface-2 hover:bg-[var(--border)]/60 text-xs font-bold text-[var(--text)] inline-flex items-center justify-center gap-1 transition-colors"
          >
            {expanded ? (
              <>
                <ChevronUp className="w-3.5 h-3.5" strokeWidth={2} />
                <span>Thu gọn</span>
              </>
            ) : (
              <>
                <ChevronDown className="w-3.5 h-3.5" strokeWidth={2} />
                <span>Xem thêm {totalCount - DEFAULT_EXPANDED_SENSES} nghĩa</span>
              </>
            )}
          </button>
        )}
      </div>

      {/* Compact Action Footer: Open Full Lookup */}
      <div className="px-3.5 py-2 border-t border-[var(--border)]/75 bg-[var(--surface)] rounded-b-[16px] shrink-0 flex items-center justify-between gap-2">
        <button
          type="button"
          data-testid="popover-full-lookup-btn"
          onClick={() => {
            if (onOpenFullLookup) {
              onOpenFullLookup(headword);
            } else {
              onClose();
              navigate(`/?q=${encodeURIComponent(headword)}`);
            }
          }}
          className="w-full py-1.5 px-3 rounded-full bg-[var(--matcha)] hover:bg-[var(--matcha-hover)] text-[var(--text)] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
        >
          <Search className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
          <span>Mở tra từ đầy đủ</span>
          <ArrowUpRight className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
        </button>
      </div>
    </div>,
    document.body
  );
}
