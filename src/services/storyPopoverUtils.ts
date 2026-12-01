export interface AnchorRectLike {
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface ComputePopoverPositionInput {
  anchorRect: AnchorRectLike;
  popoverWidth: number;
  popoverHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  isMobile: boolean;
  mobileBottomReserve?: number;
  topReserve?: number;
  edgeMargin?: number;
  gap?: number;
}

export interface PopoverPositionResult {
  top: number;
  left: number;
  placement: 'top' | 'bottom';
  maxHeight: number;
  arrowLeft: number;
}

/**
 * Computes a viewport-safe floating position for the Story Reader dictionary popover.
 * - Prefers placing above the tapped word (`placement: 'top'`).
 * - Flips below (`placement: 'bottom'`) when space above is insufficient.
 * - Clamps horizontally within viewport bounds and reserves mobile bottom nav clearance.
 */
export function computePopoverPosition({
  anchorRect,
  popoverWidth,
  popoverHeight,
  viewportWidth,
  viewportHeight,
  isMobile,
  mobileBottomReserve = 76,
  topReserve = 12,
  edgeMargin = 12,
  gap = 10,
}: ComputePopoverPositionInput): PopoverPositionResult {
  const safeVw = Math.max(260, viewportWidth);
  const safeVh = Math.max(320, viewportHeight);
  const effectiveEdge = isMobile ? Math.min(edgeMargin, 10) : edgeMargin;
  const bottomLimit = safeVh - (isMobile ? Math.max(edgeMargin, mobileBottomReserve) : edgeMargin);

  const clampedWidth = Math.min(popoverWidth, safeVw - effectiveEdge * 2);
  const anchorCenterX = anchorRect.left + anchorRect.width / 2;
  const rawLeft = anchorCenterX - clampedWidth / 2;
  const left = Math.max(
    effectiveEdge,
    Math.min(rawLeft, safeVw - clampedWidth - effectiveEdge)
  );

  const spaceAbove = Math.max(0, anchorRect.top - gap - topReserve);
  const spaceBelow = Math.max(0, bottomLimit - (anchorRect.bottom + gap));

  let placement: 'top' | 'bottom' = 'top';
  if (spaceAbove >= popoverHeight) {
    placement = 'top';
  } else if (spaceBelow >= popoverHeight) {
    placement = 'bottom';
  } else {
    placement = spaceBelow > spaceAbove ? 'bottom' : 'top';
  }

  const availableHeight = placement === 'top' ? spaceAbove : spaceBelow;
  const maxHeight = Math.max(160, Math.floor(availableHeight));
  const renderedHeight = Math.min(popoverHeight, maxHeight);

  let top =
    placement === 'top'
      ? anchorRect.top - gap - renderedHeight
      : anchorRect.bottom + gap;

  top = Math.max(topReserve, Math.min(top, bottomLimit - renderedHeight));

  const arrowLeft = Math.max(18, Math.min(clampedWidth - 18, anchorCenterX - left));

  return {
    top: Math.round(top),
    left: Math.round(left),
    placement,
    maxHeight,
    arrowLeft: Math.round(arrowLeft),
  };
}
