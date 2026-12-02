import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { PageFlip } from 'page-flip';
import { Bookmark, Check, RotateCcw, Star, Volume2 } from 'lucide-react';
import { ClickableEnglishText } from './ClickableEnglishText';
import {
  canStartMouseDragFlip,
  detectHorizontalSwipe,
  estimateReadingMinutes,
  getStoryLevel,
  shouldActivateMouseDragFlip,
  type StoryDisplayMode,
  type StoryFontSize,
  type StoryPageData,
} from '../services/storyUtils';
import type { LocalWordTranslation, StoryItem } from '../types';

export interface StoryBookFlipHandle {
  flipNext: () => void;
  flipPrev: () => void;
  turnToPage: (pageIndex: number) => void;
  isSpreadMode: () => boolean;
}

interface StoryBookFlipProps {
  story: StoryItem;
  pages: StoryPageData[];
  currentPageIndex: number;
  onPageChange: (pageIndex: number, isSpread: boolean) => void;
  displayLang: StoryDisplayMode;
  fontSize: StoryFontSize;
  savedParagraphIndex: number;
  onSaveParagraphProgress: (paragraphIdx: number) => void;
  onSpeakParagraph: (text: string) => void;
  reduceMotion: boolean;
  isFavorite: boolean;
  onToggleFavorite: () => void;
  isCompleted?: boolean;
  onCompleteStory?: () => void;
  onRestartStory: () => void;
  onBackToList: () => void;
  onWordClick?: (
    word: string,
    anchorEl: HTMLButtonElement,
    detectedLocal?: LocalWordTranslation | null,
    contextSnippet?: string
  ) => void;
}

const EN_SIZE_CLASS: Record<StoryFontSize, string> = {
  sm: 'text-[15px] leading-[1.7]',
  md: 'text-[16px] leading-[1.72]',
  lg: 'text-[18px] leading-[1.74]',
};

const VI_SIZE_CLASS: Record<StoryFontSize, string> = {
  sm: 'text-[13.5px] leading-[1.62]',
  md: 'text-[14.5px] leading-[1.65]',
  lg: 'text-[16px] leading-[1.68]',
};

export const StoryBookFlip = React.forwardRef<StoryBookFlipHandle, StoryBookFlipProps>(
  function StoryBookFlip(
    {
      story,
      pages,
      currentPageIndex,
      onPageChange,
      displayLang,
      fontSize,
      savedParagraphIndex,
      onSaveParagraphProgress,
      onSpeakParagraph,
      reduceMotion,
      isFavorite,
      onToggleFavorite,
      isCompleted = false,
      onCompleteStory,
      onRestartStory,
      onBackToList,
      onWordClick,
    },
    ref
  ) {
    const outerRef = useRef<HTMLDivElement | null>(null);
    const stageRef = useRef<HTMLDivElement | null>(null);
    const pageFlipRef = useRef<PageFlip | null>(null);
    const onPageChangeRef = useRef(onPageChange);
    onPageChangeRef.current = onPageChange;

    const latestPageIndexRef = useRef(currentPageIndex);
    latestPageIndexRef.current = currentPageIndex;

    const [prefersReducedMotion, setPrefersReducedMotion] = useState(() =>
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
        : false
    );

    useEffect(() => {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
      const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      const onChange = () => setPrefersReducedMotion(mq.matches);
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }, []);

    const effectiveReduceMotion = reduceMotion || prefersReducedMotion;

    const [metrics, setMetrics] = useState<{
      isSpread: boolean;
      pageWidth: number;
      pageHeight: number;
    }>(() => {
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
      const approxWidth = vw >= 1024 ? Math.min(960, vw - 312) : Math.max(290, vw - 32);
      const isSpread = approxWidth >= 840;
      const pageWidth = isSpread
        ? Math.min(480, Math.floor((approxWidth - 4) / 2))
        : Math.min(580, approxWidth);
      const pageHeight = isSpread
        ? Math.max(500, Math.min(580, Math.round(pageWidth * 1.18)))
        : vw < 640
          ? Math.max(345, Math.min(440, Math.round(vh - 385)))
          : Math.max(430, Math.min(540, Math.round(vh * 0.56)));
      return { isSpread, pageWidth, pageHeight };
    });

    useEffect(() => {
      const el = outerRef.current;
      if (!el || typeof ResizeObserver === 'undefined') return;

      const updateSize = (width: number) => {
        if (width <= 0) return;
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
        const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
        const isSpread = width >= 840;
        const pageWidth = isSpread
          ? Math.min(480, Math.floor((width - 4) / 2))
          : Math.max(280, Math.min(580, Math.floor(width)));
        const pageHeight = isSpread
          ? Math.max(500, Math.min(580, Math.round(pageWidth * 1.18)))
          : vw < 640
            ? Math.max(345, Math.min(440, Math.round(vh - 385)))
            : Math.max(430, Math.min(540, Math.round(vh * 0.56)));

        setMetrics((prev) => {
          if (
            prev.isSpread === isSpread &&
            Math.abs(prev.pageWidth - pageWidth) < 4 &&
            Math.abs(prev.pageHeight - pageHeight) < 4
          ) {
            return prev;
          }
          return { isSpread, pageWidth, pageHeight };
        });
      };

      updateSize(el.getBoundingClientRect().width);

      const observer = new ResizeObserver((entries) => {
        const w = entries[0]?.contentRect.width;
        if (typeof w === 'number') updateSize(w);
      });
      observer.observe(el);
      return () => observer.disconnect();
    }, []);

    const hasEndingBackPage = metrics.isSpread && pages.length > 0 && pages.length % 2 === 1;
    const totalSlots = hasEndingBackPage ? pages.length + 1 : pages.length;

    const pagesSignature = useMemo(
      () =>
        `${story.id}|${displayLang}|${fontSize}|${pages
          .map((p) => `${p.startParagraphIndex}-${p.endParagraphIndex}`)
          .join(',')}|${hasEndingBackPage ? 'end' : 'noend'}`,
      [story.id, displayLang, fontSize, pages, hasEndingBackPage]
    );

    const pageContainers = useMemo(() => {
      return Array.from({ length: totalSlots }, () => {
        const div = document.createElement('div');
        div.className = 'story-book-page';
        return div;
      });
      // Re-create clean host page elements whenever layout geometry or pagination signature changes
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pagesSignature, metrics.isSpread, metrics.pageWidth, metrics.pageHeight]);

    useEffect(() => {
      const stageEl = stageRef.current;
      if (!stageEl || pageContainers.length === 0) return;

      const mountEl = document.createElement('div');
      stageEl.innerHTML = '';
      stageEl.appendChild(mountEl);

      const clampedStart = Math.max(0, Math.min(latestPageIndexRef.current, pageContainers.length - 1));

      const pf = new PageFlip(mountEl, {
        width: metrics.pageWidth,
        height: metrics.pageHeight,
        size: 'fixed' as never,
        minWidth: metrics.pageWidth,
        maxWidth: metrics.pageWidth,
        minHeight: metrics.pageHeight,
        maxHeight: metrics.pageHeight,
        startPage: clampedStart,
        drawShadow: true,
        maxShadowOpacity: 0.32,
        flippingTime: effectiveReduceMotion ? 1 : 520,
        usePortrait: !metrics.isSpread,
        autoSize: true,
        showCover: false,
        mobileScrollSupport: true,
        swipeDistance: 35,
        clickEventForward: true,
        // Disable StPageFlip's global mousemove/mousedown/mouseup listeners completely so
        // hovering near edges/corners, selecting text, or dismissing StoryWordPopover never flips pages.
        useMouseEvents: false,
        showPageCorners: false,
        disableFlipByClick: false,
      });

      pf.on('flip', (e: { data?: unknown }) => {
        const nextIdx = typeof e.data === 'number' ? e.data : 0;
        latestPageIndexRef.current = nextIdx;
        onPageChangeRef.current(nextIdx, metrics.isSpread);
      });

      pf.on('changeOrientation', () => {
        onPageChangeRef.current(pf.getCurrentPageIndex(), metrics.isSpread);
      });

      pf.loadFromHTML(pageContainers);
      pageFlipRef.current = pf;

      // Deliberate click-and-drag page flip with mouse (NO hover/mousemove listeners when mouse button is up)
      let activeDragCleanup: (() => void) | null = null;

      const handleMouseDown = (e: MouseEvent) => {
        const target = e.target as HTMLElement | null;
        const bookEl = (mountEl.querySelector('.stf__block') as HTMLElement | null) ?? mountEl;
        const bookRect = bookEl.getBoundingClientRect();
        if (bookRect.width <= 0 || bookRect.height <= 0) return;

        const isInteractiveTarget = Boolean(
          target?.closest(
            'button, a, input, textarea, select, [data-story-word-btn="true"], [data-word-popover-btn="true"]'
          )
        );
        const isInsideTextParagraph = Boolean(target?.closest('p'));

        if (
          !canStartMouseDragFlip({
            button: e.button,
            popoverOpen: Boolean(document.querySelector('[data-testid="story-word-popover"]')),
            isInteractiveTarget,
            isInsideTextParagraph,
            clientX: e.clientX,
            stageLeft: bookRect.left,
            stageWidth: bookRect.width,
          })
        ) {
          return;
        }

        const startClientX = e.clientX;
        const startClientY = e.clientY;
        const startTime = Date.now();
        let dragActive = false;
        let dragDirection: 'next' | 'prev' | null = null;

        const toLocalPoint = (clientX: number, clientY: number) => ({
          x: clientX - bookRect.left,
          y: Math.max(2, Math.min(bookRect.height - 2, clientY - bookRect.top)),
        });

        const cleanupListeners = () => {
          window.removeEventListener('mousemove', handleWindowMouseMove);
          window.removeEventListener('mouseup', handleWindowMouseUp);
          window.removeEventListener('blur', handleWindowBlur);
          if (activeDragCleanup === cleanupListeners) {
            activeDragCleanup = null;
          }
        };

        const cancelActiveDrag = () => {
          cleanupListeners();
          if (dragActive && !effectiveReduceMotion) {
            const resetPoint = toLocalPoint(startClientX, startClientY);
            pf.userStop(resetPoint, false);
          }
          dragActive = false;
          dragDirection = null;
        };

        const handleWindowBlur = () => {
          cancelActiveDrag();
        };

        const handleWindowMouseMove = (moveEvent: MouseEvent) => {
          // If primary mouse button was released outside the window, cancel cleanly
          if ((moveEvent.buttons & 1) === 0) {
            cancelActiveDrag();
            return;
          }

          const curPos = toLocalPoint(moveEvent.clientX, moveEvent.clientY);

          if (!dragActive) {
            if (
              !shouldActivateMouseDragFlip({
                startX: startClientX,
                startY: startClientY,
                currentX: moveEvent.clientX,
                currentY: moveEvent.clientY,
              })
            ) {
              return;
            }

            const dir: 'next' | 'prev' = moveEvent.clientX < startClientX ? 'next' : 'prev';
            const cur = pf.getCurrentPageIndex();
            const canGoNext = metrics.isSpread
              ? cur + 2 < pageContainers.length
              : cur < pageContainers.length - 1;
            const canGoPrev = cur > 0;

            if ((dir === 'next' && !canGoNext) || (dir === 'prev' && !canGoPrev)) {
              cleanupListeners();
              return;
            }

            dragActive = true;
            dragDirection = dir;
            window.getSelection()?.removeAllRanges();
            moveEvent.preventDefault();

            if (!effectiveReduceMotion) {
              const rawStart = toLocalPoint(startClientX, startClientY);
              const anchoredStart = {
                x:
                  dir === 'next'
                    ? Math.max(rawStart.x, bookRect.width * 0.68)
                    : Math.min(rawStart.x, bookRect.width * 0.32),
                y: rawStart.y,
              };
              pf.startUserTouch(anchoredStart);
              pf.userMove(curPos, false);
            }
            return;
          }

          moveEvent.preventDefault();
          if (!effectiveReduceMotion) {
            pf.userMove(curPos, false);
          }
        };

        const handleWindowMouseUp = (upEvent: MouseEvent) => {
          cleanupListeners();
          if (!dragActive || !dragDirection) return;

          const endPos = toLocalPoint(upEvent.clientX, upEvent.clientY);
          const swipeDir = detectHorizontalSwipe({
            startX: startClientX,
            startY: startClientY,
            endX: upEvent.clientX,
            endY: upEvent.clientY,
            durationMs: Date.now() - startTime,
            minDistancePx: 55,
            maxDurationMs: 750,
          });

          if (effectiveReduceMotion) {
            const dx = upEvent.clientX - startClientX;
            const threshold = Math.max(55, bookRect.width * 0.22);
            if (swipeDir === 'next' || (dragDirection === 'next' && -dx >= threshold)) {
              pf.turnToNextPage();
            } else if (swipeDir === 'prev' || (dragDirection === 'prev' && dx >= threshold)) {
              pf.turnToPrevPage();
            }
          } else if (swipeDir && swipeDir === dragDirection) {
            // Assist crisp deliberate horizontal drags so the curl finishes smoothly across the spine
            const commitX = metrics.isSpread
              ? swipeDir === 'next'
                ? Math.min(endPos.x, bookRect.width * 0.35)
                : Math.max(endPos.x, bookRect.width * 0.65)
              : swipeDir === 'next'
                ? Math.min(endPos.x, -12)
                : Math.max(endPos.x, bookRect.width + 12);
            const commitPos = { x: commitX, y: endPos.y };
            pf.userMove(commitPos, false);
            pf.userStop(commitPos, false);
          } else {
            pf.userStop(endPos, false);
          }

          dragActive = false;
          dragDirection = null;
        };

        activeDragCleanup?.();
        activeDragCleanup = cleanupListeners;
        window.addEventListener('mousemove', handleWindowMouseMove);
        window.addEventListener('mouseup', handleWindowMouseUp);
        window.addEventListener('blur', handleWindowBlur);
      };

      // Preserve deliberate horizontal touch swipes on touch devices
      let touchStart: { x: number; y: number; time: number } | null = null;
      const handleTouchStart = (e: TouchEvent) => {
        if (e.touches.length !== 1) {
          touchStart = null;
          return;
        }
        if (document.querySelector('[data-testid="story-word-popover"]')) {
          touchStart = null;
          return;
        }
        const t = e.touches[0];
        touchStart = { x: t.clientX, y: t.clientY, time: Date.now() };
      };

      const handleTouchEnd = (e: TouchEvent) => {
        if (!touchStart || e.changedTouches.length === 0) return;
        const start = touchStart;
        touchStart = null;
        if (document.querySelector('[data-testid="story-word-popover"]')) return;
        const t = e.changedTouches[0];
        const dir = detectHorizontalSwipe({
          startX: start.x,
          startY: start.y,
          endX: t.clientX,
          endY: t.clientY,
          durationMs: Date.now() - start.time,
        });
        if (!dir) return;
        const cur = pf.getCurrentPageIndex();
        if (dir === 'next' && cur < pageContainers.length - 1) {
          if (effectiveReduceMotion) {
            pf.turnToNextPage();
          } else {
            pf.flipNext('bottom' as never);
          }
        } else if (dir === 'prev' && cur > 0) {
          if (effectiveReduceMotion) {
            pf.turnToPrevPage();
          } else {
            pf.flipPrev('bottom' as never);
          }
        }
      };

      const handleTouchCancel = () => {
        touchStart = null;
      };

      stageEl.addEventListener('mousedown', handleMouseDown);
      stageEl.addEventListener('touchstart', handleTouchStart, { passive: true });
      stageEl.addEventListener('touchend', handleTouchEnd, { passive: true });
      stageEl.addEventListener('touchcancel', handleTouchCancel, { passive: true });

      return () => {
        activeDragCleanup?.();
        stageEl.removeEventListener('mousedown', handleMouseDown);
        stageEl.removeEventListener('touchstart', handleTouchStart);
        stageEl.removeEventListener('touchend', handleTouchEnd);
        stageEl.removeEventListener('touchcancel', handleTouchCancel);
        pageFlipRef.current = null;
        try {
          pf.destroy();
        } catch {
          // Ignore StPageFlip teardown errors if node was already removed
        }
        mountEl.remove();
      };
    }, [pageContainers, metrics.isSpread, metrics.pageWidth, metrics.pageHeight, effectiveReduceMotion]);

    const flipNext = useCallback(() => {
      const pf = pageFlipRef.current;
      if (!pf) return;
      const cur = pf.getCurrentPageIndex();
      if (cur >= pageContainers.length - 1) return;
      if (effectiveReduceMotion) {
        pf.turnToNextPage();
      } else {
        pf.flipNext('bottom' as never);
      }
    }, [effectiveReduceMotion, pageContainers.length]);

    const flipPrev = useCallback(() => {
      const pf = pageFlipRef.current;
      if (!pf) return;
      const cur = pf.getCurrentPageIndex();
      if (cur <= 0) return;
      if (effectiveReduceMotion) {
        pf.turnToPrevPage();
      } else {
        pf.flipPrev('bottom' as never);
      }
    }, [effectiveReduceMotion]);

    const turnToPage = useCallback(
      (pageIndex: number) => {
        const pf = pageFlipRef.current;
        if (!pf) return;
        const clamped = Math.max(0, Math.min(pageIndex, pageContainers.length - 1));
        pf.turnToPage(clamped);
      },
      [pageContainers.length]
    );

    useImperativeHandle(
      ref,
      () => ({
        flipNext,
        flipPrev,
        turnToPage,
        isSpreadMode: () => metrics.isSpread,
      }),
      [flipNext, flipPrev, turnToPage, metrics.isSpread]
    );

    const readingMinutes = useMemo(() => estimateReadingMinutes(story.paragraphs), [story.paragraphs]);
    const level = useMemo(() => getStoryLevel(story), [story]);
    const enClass = EN_SIZE_CLASS[fontSize];
    const viClass = VI_SIZE_CLASS[fontSize];

    return (
      <div ref={outerRef} className="w-full flex flex-col items-center">
        <div
          ref={stageRef}
          className="story-book-stage flex justify-center"
          data-testid="story-book-stage"
          data-book-mode={metrics.isSpread ? 'spread' : 'single'}
          style={{
            maxWidth: metrics.isSpread ? `${metrics.pageWidth * 2}px` : `${metrics.pageWidth}px`,
            minHeight: `${metrics.pageHeight}px`,
          }}
        />

        {pageContainers.map((containerEl, slotIdx) => {
          const pageData = pages[slotIdx];
          const isEndingBackPage = !pageData && hasEndingBackPage;

          return createPortal(
            isEndingBackPage ? (
              <div className="h-full flex flex-col justify-between p-5 sm:p-7 bg-[#FBF7EE]">
                <div className="flex-1 flex flex-col items-center justify-center text-center space-y-4 max-w-xs mx-auto">
                  <span className="w-12 h-12 rounded-full bg-[var(--matcha)] text-[var(--text)] flex items-center justify-center">
                    <Check className="w-6 h-6" strokeWidth={2} />
                  </span>
                  <div className="space-y-1.5">
                    <p className="text-xs font-bold uppercase tracking-wide text-[var(--text-muted)]">
                      Hết truyện
                    </p>
                    <h2 className="font-display text-xl font-extrabold text-[var(--text)]">
                      Bạn đã đọc xong bài này!
                    </h2>
                    <p className="text-sm text-[var(--text-muted)] leading-relaxed">
                      {story.titleVi || story.title}
                    </p>
                  </div>

                  <div className="flex flex-col w-full gap-2 pt-2">
                    {onCompleteStory && (
                      <button
                        type="button"
                        onClick={onCompleteStory}
                        className={`w-full min-h-[44px] px-4 py-2 rounded-full text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 border border-[var(--border)] transition-colors ${
                          isCompleted
                            ? 'bg-[var(--matcha)] text-[var(--text)]'
                            : 'bg-[var(--peach)] hover:bg-[var(--peach-hover)] text-[var(--text)]'
                        }`}
                      >
                        <Check className="w-4 h-4 pointer-events-none" strokeWidth={2} />
                        <span className="pointer-events-none">
                          {isCompleted ? 'Đã ghi nhận hoàn thành' : 'Hoàn thành bài đọc'}
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={onToggleFavorite}
                      className={`w-full min-h-[44px] px-4 py-2 rounded-full text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 border border-[var(--border)] transition-colors ${
                        isFavorite
                          ? 'bg-[var(--butter)] text-[var(--text)]'
                          : 'bg-[var(--surface)] hover:bg-[var(--butter)]/60 text-[var(--text)]'
                      }`}
                    >
                      <Star
                        className="w-4 h-4 pointer-events-none"
                        strokeWidth={1.75}
                        fill={isFavorite ? 'currentColor' : 'none'}
                      />
                      <span className="pointer-events-none">
                        {isFavorite ? 'Đã lưu vào Yêu thích' : 'Lưu truyện yêu thích'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={onRestartStory}
                      className="w-full min-h-[44px] px-4 py-2 rounded-full bg-[var(--surface)] hover:bg-[var(--surface-alt)] border border-[var(--border)] text-[var(--text)] text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors"
                    >
                      <RotateCcw className="w-4 h-4 pointer-events-none" strokeWidth={1.75} />
                      <span className="pointer-events-none">Đọc lại từ trang đầu</span>
                    </button>

                    <button
                      type="button"
                      onClick={onBackToList}
                      className="w-full min-h-[44px] px-4 py-2 rounded-full bg-[var(--matcha)] hover:bg-[var(--matcha-hover)] text-[var(--text)] text-xs sm:text-sm font-bold transition-colors"
                    >
                      Chọn truyện khác
                    </button>
                  </div>
                </div>

                <footer className="pt-3 border-t border-[var(--border)]/70 flex items-center justify-between text-[11px] font-semibold text-[var(--text-muted)]">
                  <span className="truncate">{story.category}</span>
                  <span className="tabular-nums">Hết</span>
                </footer>
              </div>
            ) : (
              <div className="h-full flex flex-col justify-between p-4 sm:p-6">
                <div className="story-page-scroll pr-1 space-y-4">
                  {slotIdx === 0 && (
                    <header className="pb-3.5 border-b border-[var(--border)] space-y-1.5">
                      <p className="text-[11px] sm:text-xs font-semibold text-[var(--text-muted)]">
                        {story.category} · {level} · ~{readingMinutes} phút đọc
                        {story.author ? ` · ${story.author}` : ''}
                      </p>
                      <h1 className="font-display text-lg sm:text-2xl font-extrabold leading-snug text-[var(--text)]">
                        {story.title}
                      </h1>
                      {story.titleVi && (
                        <p className="text-xs sm:text-sm font-medium text-[#5A4E42]">
                          {story.titleVi}
                        </p>
                      )}
                    </header>
                  )}

                  <div className="space-y-4">
                    {pageData.items.map((item, idxInPage) => {
                      const isBookmarked = savedParagraphIndex === item.paragraphIndex;
                      return (
                        <section
                          key={item.paragraphIndex}
                          data-testid={`story-para-${item.paragraphIndex}`}
                          className={`${
                            idxInPage > 0 ? 'pt-3.5 border-t border-[var(--border)]/65' : ''
                          } ${
                            isBookmarked
                              ? 'bg-[var(--lavender)]/18 -mx-2 px-2.5 py-2 rounded-[12px]'
                              : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-1.5">
                            <span className="text-[11px] font-bold text-[var(--text-muted)] tabular-nums">
                              Đoạn {item.paragraphIndex + 1} / {story.paragraphs.length}
                            </span>
                            <div className="flex items-center gap-1">
                              {displayLang !== 'vi' && (
                                <button
                                  type="button"
                                  onClick={() => onSpeakParagraph(item.en)}
                                  aria-label={`Nghe đoạn ${item.paragraphIndex + 1}`}
                                  title="Nghe đoạn này"
                                  className="min-w-[32px] min-h-[32px] px-2 rounded-full hover:bg-[var(--surface-alt)] text-[var(--text-muted)] hover:text-[var(--text)] inline-flex items-center justify-center transition-colors"
                                >
                                  <Volume2 className="w-3.5 h-3.5 pointer-events-none" strokeWidth={1.75} />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onSaveParagraphProgress(item.paragraphIndex)}
                                aria-label={`Lưu dấu đọc ở đoạn ${item.paragraphIndex + 1}`}
                                title={isBookmarked ? 'Đang đánh dấu đoạn này' : 'Đánh dấu tiến độ tại đây'}
                                className={`min-w-[32px] min-h-[32px] px-2 rounded-full inline-flex items-center justify-center transition-colors ${
                                  isBookmarked
                                    ? 'bg-[var(--matcha)] text-[var(--text)]'
                                    : 'hover:bg-[var(--surface-alt)] text-[var(--text-muted)] hover:text-[var(--text)]'
                                }`}
                              >
                                <Bookmark
                                  className="w-3.5 h-3.5 pointer-events-none"
                                  strokeWidth={1.75}
                                  fill={isBookmarked ? 'currentColor' : 'none'}
                                />
                              </button>
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            {displayLang !== 'vi' && (
                              <p className={`${enClass} font-medium text-[var(--text)]`}>
                                <ClickableEnglishText
                                  text={item.en}
                                  onWordClick={
                                    onWordClick
                                      ? (word, anchorEl, detectedLocal) =>
                                          onWordClick(
                                            word,
                                            anchorEl,
                                            detectedLocal,
                                            item.en.trim().slice(0, 180)
                                          )
                                      : undefined
                                  }
                                />
                              </p>
                            )}
                            {displayLang !== 'en' && (
                              <p
                                className={`${viClass} ${
                                  item.missingVi
                                    ? 'italic text-[var(--text-muted)]'
                                    : 'text-[#5A4E42]'
                                }`}
                              >
                                {item.vi}
                              </p>
                            )}
                          </div>
                        </section>
                      );
                    })}
                  </div>
                </div>

                <footer className="pt-2.5 mt-2 border-t border-[var(--border)]/70 flex items-center justify-between gap-2 text-[11px] font-semibold text-[var(--text-muted)] shrink-0">
                  <span className="truncate max-w-[65%]">
                    {slotIdx === 0 ? 'Chạm vào từ tiếng Anh để tra nhanh' : story.title}
                  </span>
                  <span className="tabular-nums shrink-0">
                    Trang {pageData.pageNumber} / {pages.length}
                  </span>
                </footer>
              </div>
            ),
            containerEl
          );
        })}
      </div>
    );
  }
);
