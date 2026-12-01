import type { StoryItem, StoryLevel, StorySourceType } from '../../types';

export interface StoryLevelQuota {
  level: StoryLevel;
  label: string;
  isOfficialCefr: boolean;
  min: number;
  max: number;
  target: number;
  priorityOrder: number;
}

export const STORY_LIBRARY_QUOTA: Record<StoryLevel, StoryLevelQuota> = {
  A2: {
    level: 'A2',
    label: 'A2 (Sơ trung cấp)',
    isOfficialCefr: true,
    min: 15,
    max: 20,
    target: 18,
    priorityOrder: 3,
  },
  'A2+': {
    level: 'A2+',
    label: 'A2+ (Chuyển tiếp pre-B1)',
    isOfficialCefr: false,
    min: 15,
    max: 20,
    target: 18,
    priorityOrder: 3,
  },
  B1: {
    level: 'B1',
    label: 'B1 (Trung cấp)',
    isOfficialCefr: true,
    min: 35,
    max: 40,
    target: 40,
    priorityOrder: 1,
  },
  B2: {
    level: 'B2',
    label: 'B2 (Trung cao cấp)',
    isOfficialCefr: true,
    min: 35,
    max: 40,
    target: 38,
    priorityOrder: 2,
  },
  C1: {
    level: 'C1',
    label: 'C1 (Cao cấp)',
    isOfficialCefr: true,
    min: 18,
    max: 22,
    target: 20,
    priorityOrder: 4,
  },
};

export const STORY_LIBRARY_TOTAL_TARGET = 134;

export interface StoryBatchPlanItem {
  batchId: string;
  title: string;
  targetLevel: StoryLevel | 'A2/A2+';
  plannedCount: number;
  status: 'completed' | 'planned';
  focus: string;
}

export const STORY_BATCH_ROADMAP: StoryBatchPlanItem[] = [
  {
    batchId: 'batch-1-b1',
    title: 'Batch 1 — B1 Nền tảng đa thể loại',
    targetLevel: 'B1',
    plannedCount: 12,
    status: 'completed',
    focus: 'Văn học kinh điển chuyển thể, cổ tích, ngụ ngôn, bí ẩn, lịch sử, tâm lý, xã hội, phiêu lưu và luận suy ngẫm.',
  },
  {
    batchId: 'batch-2-b1',
    title: 'Batch 3 (App) — B1 Đời sống, Văn hóa & Phiêu lưu (12 truyện)',
    targetLevel: 'B1',
    plannedCount: 12,
    status: 'completed',
    focus: 'Văn học kinh điển chuyển thể, đời sống gia đình, nghề nghiệp, lịch sử cộng đồng, phiêu lưu thực tế, bí ẩn nhẹ và bài luận mẫu B1.',
  },
  {
    batchId: 'batch-7-b1',
    title: 'Batch 7 (App) — B1 Đời sống, Lòng tốt & Suy ngẫm (8 truyện)',
    targetLevel: 'B1',
    plannedCount: 8,
    status: 'completed',
    focus: 'Tình bạn, việc làm thêm, gia đình, lòng tốt, du lịch địa phương, giải quyết vấn đề, vượt qua nỗi sợ và bí ẩn nhẹ trình độ B1.',
  },
  {
    batchId: 'batch-8-b1',
    title: 'Batch 8 (App) — B1 Cộng đồng & Trách nhiệm (1 truyện)',
    targetLevel: 'B1',
    plannedCount: 1,
    status: 'completed',
    focus: 'Truyện ngắn đời sống cộng đồng và tinh thần chủ động trình độ B1.',
  },
  {
    batchId: 'batch-3-b1',
    title: 'Batch 9 (App) — B1 Hoàn thiện quota (2 truyện)',
    targetLevel: 'B1',
    plannedCount: 2,
    status: 'completed',
    focus: 'Công sở liên thế hệ và bài luận cộng đồng chia sẻ dụng cụ, hoàn thiện mốc mục tiêu 40 truyện B1.',
  },
  {
    batchId: 'batch-4-b2',
    title: 'Batch 2 (App) — B2 Khởi động (12 truyện)',
    targetLevel: 'B2',
    plannedCount: 12,
    status: 'completed',
    focus: 'Văn học kinh điển chuyển thể, trinh thám, tâm lý, lịch sử, báo xã hội, phiêu lưu, suy tưởng và tiểu luận B2.',
  },
  {
    batchId: 'batch-5-b2',
    title: 'Batch 4 (App) — B2 Văn học, Xã hội & Bí ẩn (12 truyện)',
    targetLevel: 'B2',
    plannedCount: 12,
    status: 'completed',
    focus: 'Văn học kinh điển chuyển thể, tâm lý hiện đại, đạo đức nghề nghiệp, lịch sử vùng biển, trinh thám, phiêu lưu hang động, suy tưởng khí hậu và bài luận B2.',
  },
  {
    batchId: 'batch-6-b2',
    title: 'Batch 6 (App) — B2 Văn học, Đạo đức, Khoa học & Suy tưởng (12 truyện)',
    targetLevel: 'B2',
    plannedCount: 12,
    status: 'completed',
    focus: 'Văn học kinh điển chuyển thể, đạo đức nghề nghiệp, xã hội, lịch sử, trinh thám, báo khoa học môi trường, sinh tồn, khoa học viễn tưởng, tâm lý gia đình và tiểu luận B2.',
  },
  {
    batchId: 'batch-6b-b2',
    title: 'Batch 9 (App) — B2 Hoàn thiện quota (2 truyện)',
    targetLevel: 'B2',
    plannedCount: 2,
    status: 'completed',
    focus: 'Báo chí địa phương minh bạch công cộng và tâm lý gia đình chuyển hướng nghề nghiệp, hoàn thiện mốc 38 truyện B2.',
  },
  {
    batchId: 'batch-5-a2',
    title: 'Batch 5 (App) — A2 Đời sống, Gia đình & Khám phá (8 truyện)',
    targetLevel: 'A2',
    plannedCount: 8,
    status: 'completed',
    focus: 'Đời sống thường ngày, tình bạn, gia đình, học tập, công việc đơn giản, du lịch, lòng tốt và phát triển bản thân trình độ A2.',
  },
  {
    batchId: 'batch-7-a2',
    title: 'Batch 8 (App) — Hoàn thiện A2 & A2+ chuyển tiếp (9 truyện)',
    targetLevel: 'A2/A2+',
    plannedCount: 9,
    status: 'completed',
    focus: 'Bổ sung 2 truyện A2 và 7 truyện A2+ để đạt mục tiêu 18 + 18.',
  },
  {
    batchId: 'batch-8-c1',
    title: 'Batch 8 (App) — C1 Văn học chiều sâu & Nghị luận (10 truyện)',
    targetLevel: 'C1',
    plannedCount: 10,
    status: 'completed',
    focus: 'Văn phong giàu hàm ý, suy luận và sắc thái văn học cổ điển, hiện đại, báo phân tích và tiểu luận C1.',
  },
  {
    batchId: 'batch-9-c1',
    title: 'Batch 9 (App) — C1 Hoàn thiện quota (10 truyện)',
    targetLevel: 'C1',
    plannedCount: 10,
    status: 'completed',
    focus: 'Văn học chuyển thể kinh điển, kinh tế học hành vi, báo thủy văn, đạo đức y sinh, lịch sử hàng hải, âm học pháp y, sinh thái đô thị, tiểu luận công dân, văn hóa ẩm thực và âm nhạc học — hoàn thành 20 truyện C1 và tổng quy mô 134 truyện toàn thư viện.',
  },
];

export interface StoryLevelCoverage {
  level: StoryLevel;
  current: number;
  target: number;
  missingToTarget: number;
  min: number;
  max: number;
}

export interface StoriesCoverageReport {
  totalStories: number;
  totalTarget: number;
  totalMissingToTarget: number;
  byLevel: Record<StoryLevel, StoryLevelCoverage>;
  bySourceType: Record<StorySourceType, number>;
  byCategory: Record<string, number>;
  duplicateIds: string[];
}

export function inferStorySourceType(story: StoryItem): StorySourceType {
  if (story.sourceType) return story.sourceType;
  const author = (story.author || '').toLowerCase();
  if (author.includes('adapted') || author.includes('cải biên') || author.includes('chuyển thể')) {
    return 'adaptation';
  }
  if (author.includes('public domain')) {
    return 'public-domain';
  }
  return 'original';
}

export function getStoriesCoverageReport(stories: StoryItem[]): StoriesCoverageReport {
  const levelKeys: StoryLevel[] = ['A2', 'A2+', 'B1', 'B2', 'C1'];
  const levelCounts: Record<StoryLevel, number> = {
    A2: 0,
    'A2+': 0,
    B1: 0,
    B2: 0,
    C1: 0,
  };
  const sourceCounts: Record<StorySourceType, number> = {
    'public-domain': 0,
    adaptation: 0,
    original: 0,
  };
  const byCategory: Record<string, number> = {};
  const seenIds = new Set<string>();
  const duplicateIds: string[] = [];

  for (const story of stories) {
    if (seenIds.has(story.id)) {
      duplicateIds.push(story.id);
    }
    seenIds.add(story.id);

    const lvl: StoryLevel = story.level || 'A2';
    levelCounts[lvl] = (levelCounts[lvl] || 0) + 1;

    const srcType = inferStorySourceType(story);
    sourceCounts[srcType] = (sourceCounts[srcType] || 0) + 1;

    byCategory[story.category] = (byCategory[story.category] || 0) + 1;
  }

  const byLevel = {} as Record<StoryLevel, StoryLevelCoverage>;
  for (const lvl of levelKeys) {
    const q = STORY_LIBRARY_QUOTA[lvl];
    const current = levelCounts[lvl];
    byLevel[lvl] = {
      level: lvl,
      current,
      target: q.target,
      missingToTarget: Math.max(0, q.target - current),
      min: q.min,
      max: q.max,
    };
  }

  return {
    totalStories: stories.length,
    totalTarget: STORY_LIBRARY_TOTAL_TARGET,
    totalMissingToTarget: Math.max(0, STORY_LIBRARY_TOTAL_TARGET - stories.length),
    byLevel,
    bySourceType: sourceCounts,
    byCategory,
    duplicateIds,
  };
}
