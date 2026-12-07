import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import {
  computeMobileSearchViewportMetrics,
  type MobileSearchViewportMetrics,
} from '../services/mobileSearchViewport';

interface UseMobileSearchViewportOptions {
  containerRef: RefObject<HTMLElement | null>;
  formRef: RefObject<HTMLElement | null>;
  inputRef: RefObject<HTMLInputElement | null>;
  isFocused: boolean;
  hasDropdown: boolean;
}

const DEFAULT_METRICS: MobileSearchViewportMetrics = {
  isMobile: false,
  isKeyboardOpen: false,
  keyboardHeightEstimate: 0,
  targetSearchTop: 64,
  scrollDeltaY: 0,
  suggestionMaxHeight: 288,
  bottomReservePx: 0,
};

function readHeaderBottom(): number {
  if (typeof document === 'undefined') return 56;
  const header = document.querySelector<HTMLElement>('[data-testid="mobile-top-header"], header');
  if (!header) return 56;
  const rect = header.getBoundingClientRect();
  return rect.height > 0 ? Math.max(0, rect.bottom) : 56;
}

export function useMobileSearchViewport({
  containerRef,
  formRef,
  inputRef,
  isFocused,
  hasDropdown,
}: UseMobileSearchViewportOptions): MobileSearchViewportMetrics {
  const [metrics, setMetrics] = useState<MobileSearchViewportMetrics>(DEFAULT_METRICS);
  const baselineHeightRef = useRef<number>(
    typeof window !== 'undefined'
      ? Math.max(window.innerHeight, window.visualViewport?.height ?? 0)
      : 844
  );
  const lastWidthRef = useRef<number>(typeof window !== 'undefined' ? window.innerWidth : 1024);
  const rafRef = useRef<number | null>(null);
  const followUpTimerRef = useRef<number | null>(null);
  const scrollCooldownUntilRef = useRef<number>(0);

  const syncViewport = useCallback(
    (reason: 'focus' | 'vv_resize' | 'vv_scroll' | 'dropdown') => {
      if (typeof window === 'undefined') return;
      const vw = window.innerWidth;
      const vv = window.visualViewport;
      const vvHeight = vv?.height ?? window.innerHeight;
      const vvOffsetTop = vv?.offsetTop ?? 0;

      // Refresh baseline when orientation changes or while search is not focused
      if (Math.abs(vw - lastWidthRef.current) > 40) {
        lastWidthRef.current = vw;
        baselineHeightRef.current = Math.max(window.innerHeight, vvHeight);
      } else if (!isFocused && vvHeight > 0) {
        baselineHeightRef.current = Math.max(baselineHeightRef.current, window.innerHeight, vvHeight);
      }

      const searchEl = formRef.current ?? containerRef.current;
      const searchRect = searchEl?.getBoundingClientRect();
      const headerBottom = readHeaderBottom();

      const next = computeMobileSearchViewportMetrics({
        viewportWidth: vw,
        visualViewportHeight: vvHeight,
        visualViewportOffsetTop: vvOffsetTop,
        layoutInnerHeight: window.innerHeight,
        baselineHeight: baselineHeightRef.current,
        searchTop: searchRect?.top ?? 0,
        searchHeight: searchRect?.height ?? 56,
        headerBottom,
        isFocused,
      });

      setMetrics((prev) => {
        if (
          prev.isMobile === next.isMobile &&
          prev.isKeyboardOpen === next.isKeyboardOpen &&
          prev.suggestionMaxHeight === next.suggestionMaxHeight &&
          prev.bottomReservePx === next.bottomReservePx &&
          prev.targetSearchTop === next.targetSearchTop
        ) {
          return prev;
        }
        return next;
      });

      if (!next.isMobile || !isFocused || !searchEl) return;
      if (document.activeElement !== inputRef.current) return;

      const now = Date.now();
      if (reason === 'vv_scroll') {
        // Avoid resize-scroll feedback loops: ignore vv_scroll right after programmatic scroll
        // unless the search bar drifted underneath the header or off the bottom of the visual viewport.
        if (now < scrollCooldownUntilRef.current) return;
        const visualTop = (searchRect?.top ?? 0) - vvOffsetTop;
        const visualBottom = visualTop + (searchRect?.height ?? 56);
        const severelyMisaligned =
          visualTop < headerBottom + 2 || visualBottom > vvHeight - 16;
        if (!severelyMisaligned) return;
      }

      if (Math.abs(next.scrollDeltaY) > 12) {
        scrollCooldownUntilRef.current = now + 260;
        const reduceMotion =
          document.documentElement.classList.contains('reduce-motion') ||
          window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        window.scrollBy({
          top: next.scrollDeltaY,
          left: 0,
          behavior: reduceMotion ? 'auto' : 'smooth',
        });
      }
    },
    [containerRef, formRef, inputRef, isFocused]
  );

  const scheduleSync = useCallback(
    (reason: 'focus' | 'vv_resize' | 'vv_scroll' | 'dropdown') => {
      if (typeof window === 'undefined') return;
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        syncViewport(reason);
      });
    },
    [syncViewport]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;

    if (!isFocused) {
      setMetrics((prev) =>
        prev.bottomReservePx === 0 && !prev.isKeyboardOpen ? prev : { ...DEFAULT_METRICS, isMobile: window.innerWidth <= 767 }
      );
      return;
    }

    scheduleSync('focus');
    // Re-check once after Android/iOS keyboard slide animation settles
    if (followUpTimerRef.current !== null) {
      window.clearTimeout(followUpTimerRef.current);
    }
    followUpTimerRef.current = window.setTimeout(() => {
      followUpTimerRef.current = null;
      scheduleSync('vv_resize');
    }, 280);

    const vv = window.visualViewport;
    const onVvResize = () => scheduleSync('vv_resize');
    const onVvScroll = () => scheduleSync('vv_scroll');
    const onWindowResize = () => scheduleSync('vv_resize');

    vv?.addEventListener('resize', onVvResize);
    vv?.addEventListener('scroll', onVvScroll);
    window.addEventListener('resize', onWindowResize);

    return () => {
      vv?.removeEventListener('resize', onVvResize);
      vv?.removeEventListener('scroll', onVvScroll);
      window.removeEventListener('resize', onWindowResize);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (followUpTimerRef.current !== null) {
        window.clearTimeout(followUpTimerRef.current);
        followUpTimerRef.current = null;
      }
    };
  }, [isFocused, scheduleSync]);

  useEffect(() => {
    if (isFocused && hasDropdown) {
      scheduleSync('dropdown');
    }
  }, [isFocused, hasDropdown, scheduleSync]);

  return metrics;
}
