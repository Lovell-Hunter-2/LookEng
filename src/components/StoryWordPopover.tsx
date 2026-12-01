import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Layers,
  Star,
  Volume2,
  WifiOff,
  X,
} from 'lucide-react';
import { lookupEnglish, lookupVietnamese, standardTranslateText } from '../services/api';
import { playPronunciation } from '../services/audio';
import { addCardIfNotExists, db } from '../services/db';
import {
  enhanceVietnameseLookupWithEnglishDefinitions,
  lookupLocalExpressionByTerm,
  lookupSmartTerm,
} from '../services/smartDictionary';
import {
  computePopoverPosition,
  type PopoverPositionResult,
} from '../services/storyPopoverUtils';
import { getSuggestions } from '../services/wordIndex';
import { useApp } from '../store/useApp';
import type { EnLookupResponse, LocalWordTranslation, ViLookupResponse } from '../types';

interface StoryWordPopoverProps {
  word: string;
  anchorEl: HTMLElement;
  localTranslation?: LocalWordTranslation | null;
  sourceLabel?: string;
  onSelectWord: (word: string) => void;
  onClose: () => void;
}

const DEFAULT_EXPANDED_SENSES = 2;

export function StoryWordPopover({
  word,
  anchorEl,
  localTranslation = null,
  sourceLabel,
  onSelectWord,
  onClose,
}: StoryWordPopoverProps) {
  const lastDictTab = useApp((s) => s.lastDictTab);
  const setLastDictTab = useApp((s) => s.setLastDictTab);
  const isOnline = useApp((s) => s.isOnline);
  const pushToast = useApp((s) => s.pushToast);

  const popoverRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [loading, setLoading] = useState(true);
  const [fromCache, setFromCache] = useState(false);
  const [enData, setEnData] = useState<EnLookupResponse | null>(null);
  const [viData, setViData] = useState<ViLookupResponse | null>(null);
  const [errorState, setErrorState] = useState<
    null | { reason: 'not_found' | 'offline' | 'unavailable'; suggestions: string[] }
  >(null);

  const [isFavorite, setIsFavorite] = useState(false);
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const [position, setPosition] = useState<PopoverPositionResult>(() => {
    const rect = anchorEl.getBoundingClientRect();
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
    const isMobile = vw < 640;
    return computePopoverPosition({
      anchorRect: rect,
      popoverWidth: isMobile ? Math.min(358, vw - 20) : 360,
      popoverHeight: 280,
      viewportWidth: vw,
      viewportHeight: vh,
      isMobile,
    });
  });

  const normalized = word.trim().toLowerCase();

  // Reset expansion when switching words or modes
  useEffect(() => {
    setExpanded(false);
  }, [normalized, lastDictTab]);

  // Real lookup pipeline (IndexedDB cache -> API -> suggestions fallback)
  useEffect(() => {
    let cancelled = false;
    if (!normalized) return;

    setLoading(true);
    setFromCache(false);
    setEnData(null);
    setViData(null);
    setErrorState(null);

    void (async () => {
      const [fav, cachedActive, cachedEn] = await Promise.all([
        db.favorites.get(`word:${normalized}`),
        db.lookups.get(`${lastDictTab}:${normalized}`),
        lastDictTab === 'vi' ? db.lookups.get(`en:${normalized}`) : Promise.resolve(undefined),
      ]);

      if (cancelled) return;
      setIsFavorite(Boolean(fav));

      const localExpr = lookupLocalExpressionByTerm(normalized);
      if (localExpr) {
        const localRes = await lookupSmartTerm(normalized, lastDictTab, {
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
          isOnlineFn: () => typeof navigator === 'undefined' || navigator.onLine !== false,
        });
        if (cancelled) return;
        if (localRes.ok) {
          setFromCache(true);
          setEnData(localRes.enData);
          setViData(localRes.viData);
          setLoading(false);

          const lastHist = await db.history.orderBy('searchedAt').last();
          if (!lastHist || lastHist.word !== normalized || lastHist.lang !== lastDictTab) {
            await db.history.add({
              word: normalized,
              lang: lastDictTab,
              type: 'lookup',
              searchedAt: Date.now(),
            });
          }
          return;
        }
      }

      if (cachedEn?.data) {
        setEnData(cachedEn.data as EnLookupResponse);
      }

      if (cachedActive) {
        setFromCache(true);
        if (lastDictTab === 'en') {
          setEnData(cachedActive.data as EnLookupResponse);
        } else {
          let resolvedVi = cachedActive.data as ViLookupResponse;
          const hasPending = resolvedVi.senses.some((s) => s.isPendingTranslation);
          if (hasPending && navigator.onLine) {
            const enSource = (cachedEn?.data as EnLookupResponse | undefined) ?? null;
            const hydrated = await enhanceVietnameseLookupWithEnglishDefinitions({
              word: normalized,
              viData: resolvedVi,
              enData: enSource,
              definitionCache: db.definitionTranslations,
              translateTextsFn: standardTranslateText,
              isOnline: true,
            });
            if (cancelled) return;
            if (hydrated) {
              resolvedVi = hydrated;
              await db.lookups.put({
                key: `vi:${normalized}`,
                word: normalized,
                lang: 'vi',
                data: resolvedVi,
                cachedAt: Date.now(),
              });
            }
          }
          setViData(resolvedVi);
        }
        setLoading(false);

        const lastHist = await db.history.orderBy('searchedAt').last();
        if (!lastHist || lastHist.word !== normalized || lastHist.lang !== lastDictTab) {
          await db.history.add({
            word: normalized,
            lang: lastDictTab,
            type: 'lookup',
            searchedAt: Date.now(),
          });
        }
        return;
      }

      if (!navigator.onLine) {
        if (lastDictTab === 'vi' && cachedEn?.data) {
          const offlineBuilt = await enhanceVietnameseLookupWithEnglishDefinitions({
            word: normalized,
            viData: null,
            enData: cachedEn.data as EnLookupResponse,
            definitionCache: db.definitionTranslations,
            translateTextsFn: standardTranslateText,
            isOnline: false,
          });
          if (cancelled) return;
          if (offlineBuilt && offlineBuilt.senses.length > 0) {
            setFromCache(true);
            setViData(offlineBuilt);
            setLoading(false);
            return;
          }
        }
        if (!cancelled) {
          setErrorState({
            reason: 'offline',
            suggestions: getSuggestions(normalized, 5),
          });
          setLoading(false);
        }
        return;
      }

      if (lastDictTab === 'en') {
        const res = await lookupEnglish(normalized);
        if (cancelled) return;
        if (res.ok) {
          setEnData(res.data);
          await db.lookups.put({
            key: `en:${normalized}`,
            word: normalized,
            lang: 'en',
            data: res.data,
            cachedAt: Date.now(),
          });
          const lastHist = await db.history.orderBy('searchedAt').last();
          if (!lastHist || lastHist.word !== normalized || lastHist.lang !== 'en') {
            await db.history.add({
              word: normalized,
              lang: 'en',
              type: 'lookup',
              searchedAt: Date.now(),
            });
          }
        } else {
          const localSug = getSuggestions(normalized, 5);
          const serverSug = res.suggestions && res.suggestions.length > 0 ? res.suggestions : localSug;
          setErrorState({
            reason:
              res.reason === 'not_found'
                ? 'not_found'
                : res.reason === 'offline'
                  ? 'offline'
                  : 'unavailable',
            suggestions: serverSug,
          });
        }
        setLoading(false);
      } else {
        // Primary VI lookup + EN lookup for IPA, UK/US audio, and English definitions
        const [viRes, enRes] = await Promise.all([
          lookupVietnamese(normalized),
          cachedEn?.data ? Promise.resolve(null) : lookupEnglish(normalized),
        ]);
        if (cancelled) return;

        const resolvedEnData =
          enRes && enRes.ok
            ? enRes.data
            : (cachedEn?.data as EnLookupResponse | undefined) ?? null;

        if (enRes && enRes.ok) {
          setEnData(enRes.data);
          void db.lookups.put({
            key: `en:${normalized}`,
            word: normalized,
            lang: 'en',
            data: enRes.data,
            cachedAt: Date.now(),
          });
        }

        const enhancedVi = await enhanceVietnameseLookupWithEnglishDefinitions({
          word: normalized,
          viData: viRes.ok ? viRes.data : null,
          enData: resolvedEnData,
          definitionCache: db.definitionTranslations,
          translateTextsFn: standardTranslateText,
          isOnline: true,
        });
        if (cancelled) return;

        if (enhancedVi && enhancedVi.senses.length > 0) {
          setViData(enhancedVi);
          await db.lookups.put({
            key: `vi:${normalized}`,
            word: normalized,
            lang: 'vi',
            data: enhancedVi,
            cachedAt: Date.now(),
          });
          const lastHist = await db.history.orderBy('searchedAt').last();
          if (!lastHist || lastHist.word !== normalized || lastHist.lang !== 'vi') {
            await db.history.add({
              word: normalized,
              lang: 'vi',
              type: 'lookup',
              searchedAt: Date.now(),
            });
          }
        } else {
          const localSug = getSuggestions(normalized, 5);
          const serverSug =
            !viRes.ok && viRes.suggestions && viRes.suggestions.length > 0
              ? viRes.suggestions
              : localSug;
          setErrorState({
            reason:
              !viRes.ok && viRes.reason === 'not_found'
                ? 'not_found'
                : !viRes.ok && viRes.reason === 'offline'
                  ? 'offline'
                  : 'unavailable',
            suggestions: serverSug,
          });
        }
        setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [normalized, lastDictTab]);

  const hasPendingViTranslation = Boolean(
    lastDictTab === 'vi' && viData?.senses?.some((s) => s.isPendingTranslation)
  );

  // Re-hydrate pending offline English definitions automatically once online
  useEffect(() => {
    if (!isOnline || !hasPendingViTranslation || !viData || !normalized) return;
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
        await db.lookups.put({
          key: `vi:${normalized}`,
          word: normalized,
          lang: 'vi',
          data: hydrated,
          cachedAt: Date.now(),
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOnline, hasPendingViTranslation, normalized, viData, enData]);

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
    const vh = window.innerHeight;
    const isMobile = vw < 640;
    const popEl = popoverRef.current;
    const popRect = popEl?.getBoundingClientRect();
    const measuredWidth = popRect?.width && popRect.width > 0 ? popRect.width : isMobile ? Math.min(358, vw - 20) : 360;
    const measuredHeight = popRect?.height && popRect.height > 0 ? popRect.height : 280;

    const next = computePopoverPosition({
      anchorRect,
      popoverWidth: measuredWidth,
      popoverHeight: measuredHeight,
      viewportWidth: vw,
      viewportHeight: vh,
      isMobile,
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
  const firstEntry = enData?.entries?.[0];
  const ukPron = firstEntry?.pronunciations?.uk;
  const usPron = firstEntry?.pronunciations?.us;
  const fallbackIpa = localTranslation?.ipa || null;

  const flatEnSenses = useMemo(() => {
    if (!enData) return [];
    const list: Array<{
      pos: string;
      definition: string;
      example?: string;
      synonyms: string[];
    }> = [];
    for (const entry of enData.entries) {
      for (const sense of entry.senses) {
        list.push({
          pos: entry.partOfSpeech,
          definition: sense.definition,
          example: sense.examples?.[0]?.en,
          synonyms: sense.synonyms || [],
        });
      }
    }
    return list;
  }, [enData]);

  const handleToggleFavorite = async () => {
    const id = `word:${normalized}`;
    if (isFavorite) {
      await db.favorites.delete(id);
      setIsFavorite(false);
      pushToast(`Đã bỏ "${normalized}" khỏi Yêu thích`);
    } else {
      const meaningSummary =
        localTranslation?.meaningVi ||
        viData?.senses?.[0]?.meaningVi ||
        viData?.senses?.[0]?.definitionVi ||
        viData?.senses?.[0]?.definitionEn ||
        enData?.entries?.[0]?.senses?.[0]?.definition ||
        '';
      await db.favorites.put({
        id,
        type: 'word',
        payload: { word: normalized, meaning: meaningSummary },
        addedAt: Date.now(),
      });
      await addCardIfNotExists({
        cardKey: `word:${normalized}`,
        front: normalized,
        back: meaningSummary || `Từ vựng: ${normalized}`,
        source: 'Yêu thích',
      });
      setIsFavorite(true);
      pushToast(`Đã lưu "${normalized}" vào Yêu thích & Ôn tập`, 'success');
    }
  };

  const handleAddToReview = async () => {
    const back =
      localTranslation?.meaningVi ||
      viData?.senses?.[0]?.meaningVi ||
      viData?.senses?.[0]?.definitionVi ||
      viData?.senses?.[0]?.definitionEn ||
      enData?.entries?.[0]?.senses?.[0]?.definition ||
      `Từ tiếng Anh: ${normalized}`;
    const ex =
      viData?.senses?.[0]?.examples?.[0]?.en ||
      enData?.entries?.[0]?.senses?.[0]?.examples?.[0]?.en ||
      '';
    const status = await addCardIfNotExists({
      cardKey: `word:${normalized}`,
      front: normalized,
      back,
      example: ex,
      source: sourceLabel || 'Truyện song ngữ',
    });
    pushToast(
      status === 'added'
        ? `Đã thêm "${normalized}" vào Ôn tập`
        : `"${normalized}" đã có trong Ôn tập`,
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

  const viSenses = viData?.senses || [];
  const totalCount = lastDictTab === 'vi' ? viSenses.length : flatEnSenses.length;
  const visibleLimit = expanded ? totalCount : DEFAULT_EXPANDED_SENSES;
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
          <div className="min-w-0 flex flex-wrap items-center gap-1.5">
            <h3 className="font-display text-lg font-extrabold leading-tight truncate text-[var(--text)]">
              {headword}
            </h3>
            {(fromCache || localTranslation) && (
              <span className="px-2 py-0.5 rounded-full bg-[var(--sky)] text-[var(--text)] text-[10px] font-bold">
                Offline
              </span>
            )}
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
              aria-label="Thêm vào ôn tập"
              title="Thêm vào ôn tập"
              className="w-8 h-8 rounded-full border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-alt)] text-[var(--text-muted)] inline-flex items-center justify-center transition-colors"
            >
              <Layers className="w-3.5 h-3.5" strokeWidth={1.75} />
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

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void playPronunciation(ukPron?.audio, headword, 'uk')}
              aria-label={`Phát âm Anh-Anh từ ${headword}`}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full app-surface-2 hover:bg-[var(--sky)] text-[11px] transition-colors"
            >
              <span className="font-bold">UK</span>
              {(ukPron?.ipa || fallbackIpa) && (
                <span className="font-mono text-[10px] text-[var(--text-muted)] max-w-[78px] truncate">
                  {ukPron?.ipa || fallbackIpa}
                </span>
              )}
              <Volume2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
            </button>

            <button
              type="button"
              onClick={() => void playPronunciation(usPron?.audio, headword, 'us')}
              aria-label={`Phát âm Anh-Mỹ từ ${headword}`}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full app-surface-2 hover:bg-[var(--peach)] text-[11px] transition-colors"
            >
              <span className="font-bold">US</span>
              {(usPron?.ipa || fallbackIpa) && (
                <span className="font-mono text-[10px] text-[var(--text-muted)] max-w-[78px] truncate">
                  {usPron?.ipa || fallbackIpa}
                </span>
              )}
              <Volume2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
            </button>
          </div>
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
          <div className="space-y-2.5 py-0.5">
            <div className="flex items-start gap-2 text-xs text-[var(--text-muted)] leading-relaxed">
              {errorState.reason === 'offline' && (
                <WifiOff className="w-4 h-4 shrink-0 mt-0.5 text-[var(--accent-text)]" strokeWidth={1.75} />
              )}
              <p>
                {errorState.reason === 'offline'
                  ? 'Đang offline và từ này chưa được lưu sẵn.'
                  : errorState.reason === 'unavailable'
                    ? 'Máy chủ từ điển tạm thời bận. Thử lại sau hoặc chuyển tab Anh – Anh.'
                    : lastDictTab === 'vi'
                      ? 'Chưa có nghĩa tiếng Việt cho từ này. Bạn có thể chuyển sang tab Anh – Anh.'
                      : 'Không tìm thấy từ này trong từ điển.'}
              </p>
            </div>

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
            {viSenses.length === 0 ? (
              !localTranslation && (
                <p className="text-xs text-[var(--text-muted)]">
                  Chưa có nghĩa tiếng Việt. Thử chuyển sang tab &ldquo;Anh – Anh&rdquo; ở trên.
                </p>
              )
            ) : (
              <ol className="space-y-2.5">
                {viSenses.slice(0, visibleLimit).map((sense, idx) => (
                  <li
                    key={idx}
                    className="pb-2 border-b border-[var(--border)]/60 last:border-b-0 last:pb-0 space-y-1"
                  >
                    {sense.partOfSpeech && (
                      <span className="inline-block px-2 py-0.5 rounded-full bg-[var(--lavender)] text-[var(--text)] text-[10px] font-bold">
                        {sense.partOfSpeech}
                      </span>
                    )}
                    {sense.meaningVi ? (
                      <div className="space-y-0.5">
                        <p className="text-sm font-bold leading-snug text-[var(--text)]">
                          {sense.meaningVi}
                        </p>
                        {sense.definitionVi && (
                          <p className="text-xs leading-snug text-[var(--text)]">
                            <span className="font-semibold text-[var(--text-muted)] mr-1">
                              Giải thích:
                            </span>
                            {sense.definitionVi}
                          </p>
                        )}
                        {sense.definitionEn && (
                          <p className="text-[11px] italic text-[var(--text-muted)] leading-snug">
                            {sense.definitionEn}
                          </p>
                        )}
                      </div>
                    ) : sense.definitionEn ? (
                      <div className="space-y-0.5">
                        <p className="text-[13.5px] font-semibold leading-snug text-[var(--text)]">
                          {sense.definitionEn}
                        </p>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          Đang hiển thị định nghĩa tiếng Anh (cần mạng để dịch tự động).
                        </p>
                      </div>
                    ) : null}
                    {sense.examples?.[0] && (
                      <div className="pl-2.5 border-l-2 border-[var(--matcha)] text-xs space-y-0.5">
                        {sense.examples[0].en && (
                          <p className="font-medium text-[var(--text)]">{sense.examples[0].en}</p>
                        )}
                        {sense.examples[0].vi && (
                          <p className="text-[var(--text-muted)]">{sense.examples[0].vi}</p>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </>
        )}

        {!loading && !errorState && lastDictTab === 'en' && enData && (
          <ol className="space-y-2.5">
            {flatEnSenses.slice(0, visibleLimit).map((item, idx) => (
              <li
                key={idx}
                className="pb-2 border-b border-[var(--border)]/60 last:border-b-0 last:pb-0 space-y-1"
              >
                <span className="inline-block px-2 py-0.5 rounded-full bg-[var(--sky)] text-[var(--text)] text-[10px] font-bold capitalize">
                  {item.pos}
                </span>
                <p className="text-[13.5px] leading-snug text-[var(--text)]">{item.definition}</p>
                {item.example && (
                  <p className="pl-2.5 border-l-2 border-[var(--matcha)] text-xs italic text-[var(--text-muted)]">
                    &ldquo;{item.example}&rdquo;
                  </p>
                )}
                {item.synonyms.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1 pt-0.5">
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
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}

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
    </div>,
    document.body
  );
}
