import storiesJson from './stories.json';
import batch1B1Json from './batch1-b1.json';
import batch2B2Json from './batch2-b2.json';
import batch3B1Json from './batch3-b1.json';
import batch4B2Json from './batch4-b2.json';
import type { StoryCategory, StoryItem } from '../../types';
import {
  STORY_BATCH_ROADMAP,
  STORY_LIBRARY_QUOTA,
  STORY_LIBRARY_TOTAL_TARGET,
  getStoriesCoverageReport,
  inferStorySourceType,
} from './quota';

export const STORY_CATEGORIES: StoryCategory[] = [
  'Truyện ngắn',
  'Truyện cổ tích',
  'Truyện cười',
  'Truyện ngụ ngôn',
  'Bài luận mẫu',
  'Báo song ngữ',
  'Châm ngôn hay',
];

export const STATIC_STORIES: StoryItem[] = [
  ...(storiesJson as StoryItem[]),
  ...(batch1B1Json as StoryItem[]),
  ...(batch2B2Json as StoryItem[]),
  ...(batch3B1Json as StoryItem[]),
  ...(batch4B2Json as StoryItem[]),
];

export function getStoriesByCategory(category: StoryCategory): StoryItem[] {
  return STATIC_STORIES.filter((s) => s.category === category);
}

export function getStoriesLibraryStats() {
  const byCategory: Record<string, number> = {};
  for (const cat of STORY_CATEGORIES) {
    if (cat === 'Châm ngôn hay') continue;
    byCategory[cat] = STATIC_STORIES.filter((s) => s.category === cat).length;
  }
  return {
    totalStories: STATIC_STORIES.length,
    categoriesCount: STORY_CATEGORIES.length,
    byCategory,
    coverage: getStoriesCoverageReport(STATIC_STORIES),
  };
}

export {
  STORY_BATCH_ROADMAP,
  STORY_LIBRARY_QUOTA,
  STORY_LIBRARY_TOTAL_TARGET,
  getStoriesCoverageReport,
  inferStorySourceType,
};
