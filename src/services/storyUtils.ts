import type { StoryCategory, StoryItem, StoryLevel, StoryParagraph } from '../types';

export type StoryDisplayMode = 'both' | 'en' | 'vi';
export type StoryFontSize = 'sm' | 'md' | 'lg';

export const MISSING_VI_FALLBACK = 'Chưa có bản dịch tiếng Việt cho đoạn này.';

export interface StoryPageParagraph {
  paragraphIndex: number;
  en: string;
  vi: string;
  missingVi: boolean;
}

export interface StoryPageData {
  pageNumber: number;
  items: StoryPageParagraph[];
  startParagraphIndex: number;
  endParagraphIndex: number;
}

export interface StoryFilterOptions {
  category: StoryCategory;
  level?: 'all' | StoryLevel;
  query?: string;
  onlyFavorites?: boolean;
  favoriteIds?: Set<string>;
}

const CHAR_BUDGET: Record<StoryDisplayMode, Record<StoryFontSize, number>> = {
  both: { sm: 690, md: 580, lg: 430 },
  en: { sm: 620, md: 490, lg: 370 },
  vi: { sm: 620, md: 490, lg: 370 },
};

const MAX_ITEMS_PER_PAGE: Record<StoryDisplayMode, Record<StoryFontSize, number>> = {
  both: { sm: 2, md: 2, lg: 2 },
  en: { sm: 4, md: 3, lg: 2 },
  vi: { sm: 4, md: 3, lg: 2 },
};

function getParagraphWeight(
  p: StoryParagraph,
  mode: StoryDisplayMode
): { chars: number; weight: number } {
  const enLen = (p.en || '').trim().length;
  const viText = (p.vi || '').trim() || MISSING_VI_FALLBACK;
  const viLen = viText.length;

  if (mode === 'en') {
    return { chars: enLen, weight: enLen + 36 };
  }
  if (mode === 'vi') {
    return { chars: viLen, weight: viLen + 36 };
  }
  const chars = enLen + viLen;
  return { chars, weight: chars + 52 };
}

/**
 * Splits a story's paragraphs into balanced e-book pages without ever splitting a paragraph
 * or leaving a tiny single-line orphan last page.
 */
export function paginateStoryParagraphs(
  paragraphs: StoryParagraph[],
  mode: StoryDisplayMode,
  fontSize: StoryFontSize
): StoryPageData[] {
  if (!paragraphs || paragraphs.length === 0) return [];

  const budget = CHAR_BUDGET[mode][fontSize];
  const maxItems = MAX_ITEMS_PER_PAGE[mode][fontSize];
  const firstPageHeaderReserve = mode === 'both' ? 150 : 100;

  const normalized: StoryPageParagraph[] = paragraphs.map((p, idx) => {
    const cleanEn = (p.en || '').trim();
    const rawVi = (p.vi || '').trim();
    return {
      paragraphIndex: idx,
      en: cleanEn,
      vi: rawVi || MISSING_VI_FALLBACK,
      missingVi: rawVi.length === 0,
    };
  });

  const groups: StoryPageParagraph[][] = [];
  let currentGroup: StoryPageParagraph[] = [];
  let currentWeight = firstPageHeaderReserve;

  for (let i = 0; i < normalized.length; i += 1) {
    const item = normalized[i];
    const { weight } = getParagraphWeight(paragraphs[i], mode);

    const wouldExceedBudget = currentGroup.length > 0 && currentWeight + weight > budget;
    const wouldExceedCount = currentGroup.length >= maxItems;

    if (wouldExceedBudget || wouldExceedCount) {
      groups.push(currentGroup);
      currentGroup = [item];
      currentWeight = weight;
    } else {
      currentGroup.push(item);
      currentWeight += weight;
    }
  }

  if (currentGroup.length > 0) {
    groups.push(currentGroup);
  }

  // Prevent tiny orphan last page when 2+ pages exist
  if (groups.length >= 2) {
    const last = groups[groups.length - 1];
    const prev = groups[groups.length - 2];

    if (last.length === 1) {
      const lastPara = paragraphs[last[0].paragraphIndex];
      const lastInfo = getParagraphWeight(lastPara, mode);
      const shortThreshold = mode === 'both' ? 170 : 110;

      if (lastInfo.chars <= shortThreshold) {
        if (prev.length >= 2) {
          const borrowed = prev[prev.length - 1];
          const borrowedWeight = getParagraphWeight(paragraphs[borrowed.paragraphIndex], mode).weight;
          if (borrowedWeight + lastInfo.weight <= budget * 1.18) {
            prev.pop();
            last.unshift(borrowed);
          }
        } else {
          const prevWeight = prev.reduce(
            (sum, it) => sum + getParagraphWeight(paragraphs[it.paragraphIndex], mode).weight,
            0
          );
          if (prevWeight + lastInfo.weight <= budget * 1.25) {
            prev.push(last[0]);
            groups.pop();
          }
        }
      }
    }
  }

  return groups.map((items, idx) => ({
    pageNumber: idx + 1,
    items,
    startParagraphIndex: items[0].paragraphIndex,
    endParagraphIndex: items[items.length - 1].paragraphIndex,
  }));
}

export function findPageForParagraph(
  pages: StoryPageData[],
  paragraphIndex: number
): number {
  if (pages.length === 0) return 0;
  const clamped = Math.max(0, paragraphIndex);
  const exact = pages.findIndex(
    (p) => clamped >= p.startParagraphIndex && clamped <= p.endParagraphIndex
  );
  if (exact >= 0) return exact;
  return pages.length - 1;
}

export function countStoryEnglishWords(paragraphs: StoryParagraph[]): number {
  let count = 0;
  for (const p of paragraphs) {
    const tokens = (p.en || '').trim().split(/\s+/).filter(Boolean);
    count += tokens.length;
  }
  return count;
}

export function estimateReadingMinutes(paragraphs: StoryParagraph[]): number {
  const words = countStoryEnglishWords(paragraphs);
  if (words <= 0) return 1;
  return Math.max(2, Math.ceil(words / 110));
}

export function getStoryLevel(story: StoryItem): StoryLevel {
  if (story.level) return story.level;
  const words = countStoryEnglishWords(story.paragraphs);
  const avgPerPara = story.paragraphs.length > 0 ? words / story.paragraphs.length : 15;
  if (avgPerPara >= 22 || words >= 170) return 'B1';
  if (avgPerPara >= 16 || words >= 120) return 'A2+';
  return 'A2';
}

export function getPageEnglishSpeechText(page: StoryPageData | null | undefined): string {
  if (!page) return '';
  return page.items
    .map((it) => it.en.trim())
    .filter(Boolean)
    .join(' ');
}

export function filterStories(
  stories: StoryItem[],
  options: StoryFilterOptions
): StoryItem[] {
  const q = (options.query || '').trim().toLowerCase();
  const levelFilter = options.level || 'all';
  const onlyFav = Boolean(options.onlyFavorites);
  const favSet = options.favoriteIds;

  return stories.filter((story) => {
    if (story.category !== options.category) return false;
    if (levelFilter !== 'all' && getStoryLevel(story) !== levelFilter) return false;
    if (onlyFav && (!favSet || !favSet.has(story.id))) return false;
    if (q) {
      const hay = `${story.title} ${story.titleVi || ''} ${story.summary || ''} ${story.author || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export interface TouchSwipeInput {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  durationMs: number;
  minDistancePx?: number;
  maxDurationMs?: number;
}

/**
 * Classifies a deliberate horizontal touch swipe into 'next' (swipe left) or 'prev' (swipe right).
 * Rejects short taps, slow drags, and predominantly vertical scrolling gestures.
 */
export function detectHorizontalSwipe({
  startX,
  startY,
  endX,
  endY,
  durationMs,
  minDistancePx = 50,
  maxDurationMs = 600,
}: TouchSwipeInput): 'next' | 'prev' | null {
  if (durationMs < 0 || durationMs > maxDurationMs) return null;
  const dx = endX - startX;
  const dy = endY - startY;
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);
  if (absDx < minDistancePx) return null;
  if (absDx <= absDy * 1.5) return null;
  return dx < 0 ? 'next' : 'prev';
}

export interface MouseDragStartInput {
  button: number;
  popoverOpen: boolean;
  isInteractiveTarget: boolean;
  isInsideTextParagraph: boolean;
  clientX: number;
  stageLeft: number;
  stageWidth: number;
  edgeGripPx?: number;
}

/**
 * Determines whether a primary mouse-down event on the book stage may start a deliberate
 * click-and-drag page flip without breaking interactive controls, open popovers, or text selection.
 */
export function canStartMouseDragFlip({
  button,
  popoverOpen,
  isInteractiveTarget,
  isInsideTextParagraph,
  clientX,
  stageLeft,
  stageWidth,
  edgeGripPx = 72,
}: MouseDragStartInput): boolean {
  if (button !== 0) return false;
  if (popoverOpen) return false;
  if (isInteractiveTarget) return false;
  if (!isInsideTextParagraph) return true;
  const relX = clientX - stageLeft;
  return relX <= edgeGripPx || relX >= Math.max(0, stageWidth - edgeGripPx);
}

export interface MouseDragThresholdInput {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
  minHorizontalPx?: number;
}

/**
 * Returns true only after a pressed mouse pointer moves horizontally past the dead-zone,
 * guaranteeing that plain hover or simple clicks near edges/corners never flip pages.
 */
export function shouldActivateMouseDragFlip({
  startX,
  startY,
  currentX,
  currentY,
  minHorizontalPx = 10,
}: MouseDragThresholdInput): boolean {
  const absDx = Math.abs(currentX - startX);
  const absDy = Math.abs(currentY - startY);
  return absDx >= minHorizontalPx && absDx > absDy * 1.15;
}

/**
 * Enforces exact book page-turn bounds in both single-page mode and 2-page spread mode,
 * preventing flips past the final spread (including spreads ending with an ending back slot).
 */
export function canFlipStoryStep(
  direction: 'next' | 'prev',
  currentPageIndex: number,
  totalSlots: number,
  isSpread: boolean
): boolean {
  if (totalSlots <= 0) return false;
  if (direction === 'prev') {
    return currentPageIndex > 0;
  }
  return isSpread ? currentPageIndex + 2 < totalSlots : currentPageIndex < totalSlots - 1;
}

