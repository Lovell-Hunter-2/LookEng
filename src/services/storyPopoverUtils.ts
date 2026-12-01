import type { LocalWordTranslation } from '../types';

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
 * Computes a viewport-safe floating position for the word translation popover.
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

function normalizeLookupToken(raw: string): string {
  return raw
    .replace(/’/g, "'")
    .toLowerCase()
    .replace(/^[^a-z'-]+|[^a-z'-]+$/gi, '')
    .trim();
}

/**
 * Builds a fast lookup table of normalized English words/phrases to pre-existing local Vietnamese translations
 * (e.g. quote vocab entries or story keyVocab) so popovers display instant contextual meanings offline.
 */
export function buildLocalTranslationMap(
  entries: LocalWordTranslation[] | null | undefined
): Record<string, LocalWordTranslation> {
  const map: Record<string, LocalWordTranslation> = {};
  if (!entries || entries.length === 0) return map;

  for (const entry of entries) {
    if (!entry.word || !entry.meaningVi) continue;
    const fullKey = normalizeLookupToken(entry.word);
    if (fullKey && !map[fullKey]) {
      map[fullKey] = entry;
    }

    const parts = entry.word.split(/\s+/);
    if (parts.length > 1) {
      for (const part of parts) {
        const token = normalizeLookupToken(part);
        if (token.length >= 4 && !map[token]) {
          map[token] = {
            ...entry,
            note: entry.note || entry.word,
          };
        }
      }
    }
  }
  return map;
}

/**
 * Resolves a clicked English word against a local translation map, trying exact match
 * and simple plural/past inflection fallbacks (e.g. "dreams" -> "dream", "walked" -> "walk").
 */
export function lookupLocalWordTranslation(
  map: Record<string, LocalWordTranslation> | null | undefined,
  word: string
): LocalWordTranslation | null {
  if (!map) return null;
  const clean = normalizeLookupToken(word);
  if (!clean) return null;
  if (map[clean]) return map[clean];

  const candidates: string[] = [];
  if (clean.endsWith('ies') && clean.length > 4) candidates.push(`${clean.slice(0, -3)}y`);
  if (clean.endsWith('es') && clean.length > 3) candidates.push(clean.slice(0, -2));
  if (clean.endsWith('s') && clean.length > 3) candidates.push(clean.slice(0, -1));
  if (clean.endsWith('ied') && clean.length > 4) candidates.push(`${clean.slice(0, -3)}y`);
  if (clean.endsWith('ed') && clean.length > 4) {
    candidates.push(clean.slice(0, -2), clean.slice(0, -1));
  }
  if (clean.endsWith('ing') && clean.length > 5) {
    candidates.push(clean.slice(0, -3), `${clean.slice(0, -3)}e`);
  }

  for (const cand of candidates) {
    if (map[cand]) return map[cand];
  }
  return null;
}

