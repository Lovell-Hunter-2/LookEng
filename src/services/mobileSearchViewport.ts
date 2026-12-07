export interface MobileSearchViewportInput {
  viewportWidth: number;
  visualViewportHeight: number;
  visualViewportOffsetTop: number;
  layoutInnerHeight: number;
  baselineHeight: number;
  searchTop: number;
  searchHeight: number;
  headerBottom: number;
  isFocused: boolean;
}

export interface MobileSearchViewportMetrics {
  isMobile: boolean;
  isKeyboardOpen: boolean;
  keyboardHeightEstimate: number;
  targetSearchTop: number;
  scrollDeltaY: number;
  suggestionMaxHeight: number;
  bottomReservePx: number;
}

const MOBILE_MAX_WIDTH = 767;
const KEYBOARD_HEIGHT_THRESHOLD = 100;
const SCROLL_DEADBAND_PX = 12;
const DEFAULT_SUGGESTION_MAX_HEIGHT = 288;

/**
 * Pure calculation for aligning the mobile search bar and suggestion dropdown
 * inside the active visual viewport when the virtual keyboard appears.
 */
export function computeMobileSearchViewportMetrics(
  input: MobileSearchViewportInput
): MobileSearchViewportMetrics {
  const isMobile = input.viewportWidth <= MOBILE_MAX_WIDTH;
  const vvHeight = Math.max(200, input.visualViewportHeight || input.layoutInnerHeight);
  const baseline = Math.max(vvHeight, input.baselineHeight || input.layoutInnerHeight);

  if (!isMobile || !input.isFocused) {
    return {
      isMobile,
      isKeyboardOpen: false,
      keyboardHeightEstimate: 0,
      targetSearchTop: Math.max(12, Math.round(input.headerBottom + 8)),
      scrollDeltaY: 0,
      suggestionMaxHeight: DEFAULT_SUGGESTION_MAX_HEIGHT,
      bottomReservePx: 0,
    };
  }

  const heightDropFromBaseline = baseline - vvHeight;
  const heightDropFromLayout = input.layoutInnerHeight - vvHeight;
  const isKeyboardOpen =
    heightDropFromBaseline > KEYBOARD_HEIGHT_THRESHOLD ||
    heightDropFromLayout > KEYBOARD_HEIGHT_THRESHOLD;
  const keyboardHeightEstimate = isKeyboardOpen
    ? Math.max(0, Math.round(Math.max(heightDropFromBaseline, heightDropFromLayout)))
    : 0;

  const safeHeaderBottom = Math.max(0, Math.min(input.headerBottom, 112));
  const targetSearchTop = Math.max(12, Math.round(safeHeaderBottom + 8));

  // Position of the search input relative to the current visual viewport top
  const visualSearchTop = input.searchTop - input.visualViewportOffsetTop;
  const rawDelta = visualSearchTop - targetSearchTop;
  const scrollDeltaY = Math.abs(rawDelta) > SCROLL_DEADBAND_PX ? Math.round(rawDelta) : 0;

  const effectiveSearchHeight = Math.max(44, input.searchHeight || 56);
  const availableBelowTarget = vvHeight - targetSearchTop - effectiveSearchHeight - 20;
  const suggestionMaxHeight = Math.max(
    128,
    Math.min(DEFAULT_SUGGESTION_MAX_HEIGHT, Math.floor(availableBelowTarget))
  );

  // Temporary bottom padding ensures even short pages have enough scroll runway to bring
  // the search bar cleanly up to `targetSearchTop` while the keyboard is active.
  const bottomReservePx = Math.max(220, Math.round(vvHeight * 0.55));

  return {
    isMobile,
    isKeyboardOpen,
    keyboardHeightEstimate,
    targetSearchTop,
    scrollDeltaY,
    suggestionMaxHeight,
    bottomReservePx,
  };
}
