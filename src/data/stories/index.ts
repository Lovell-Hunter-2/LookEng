import storiesJson from './stories.json';
import batch1B1Json from './batch1-b1.json';
import batch2B2Json from './batch2-b2.json';
import batch3B1Json from './batch3-b1.json';
import batch4B2Json from './batch4-b2.json';
import batch5A2Json from './batch5-a2.json';
import batch6B2Json from './batch6-b2.json';
import batch7B1Json from './batch7-b1.json';
import batch8C1Json from './batch8-c1.json';
import batch8A2PlusJson from './batch8-a2plus.json';
import batch8A2Json from './batch8-a2.json';
import batch8B1Json from './batch8-b1.json';
import batch9C1Json from './batch9-c1.json';
import batch9B1Json from './batch9-b1.json';
import batch9B2Json from './batch9-b2.json';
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
  ...(batch5A2Json as StoryItem[]),
  ...(batch6B2Json as StoryItem[]),
  ...(batch7B1Json as StoryItem[]),
  ...(batch8C1Json as StoryItem[]),
  ...(batch8A2PlusJson as StoryItem[]),
  ...(batch8A2Json as StoryItem[]),
  ...(batch8B1Json as StoryItem[]),
  ...(batch9C1Json as StoryItem[]),
  ...(batch9B1Json as StoryItem[]),
  ...(batch9B2Json as StoryItem[]),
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
