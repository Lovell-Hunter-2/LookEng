import type {
  LearningActivityCategory,
  LearningActivityRecord,
  LearningActivityType,
  VocabEntry,
} from '../types';

export interface ActivityScoringRule {
  category: LearningActivityCategory;
  points: number;
  dailyCapPoints: number;
  labelVi: string;
}

export const ACTIVITY_SCORING_RULES: Record<LearningActivityType, ActivityScoringRule> = {
  vocab_review: {
    category: 'vocab',
    points: 1,
    dailyCapPoints: 10,
    labelVi: 'Ôn tập từ vựng',
  },
  vocab_new: {
    category: 'vocab',
    points: 1,
    dailyCapPoints: 8,
    labelVi: 'Lưu từ vựng mới',
  },
  verb_learn: {
    category: 'vocab',
    points: 1,
    dailyCapPoints: 6,
    labelVi: 'Học động từ bất quy tắc',
  },
  phrase_learn: {
    category: 'phrase_idiom',
    points: 1,
    dailyCapPoints: 6,
    labelVi: 'Học Phrases & Collocations',
  },
  idiom_learn: {
    category: 'phrase_idiom',
    points: 1,
    dailyCapPoints: 6,
    labelVi: 'Học Thành ngữ & Tục ngữ',
  },
  shadowing_sentence: {
    category: 'shadowing',
    points: 1,
    dailyCapPoints: 8,
    labelVi: 'Luyện câu Shadowing',
  },
  shadowing_lesson: {
    category: 'shadowing',
    points: 5,
    dailyCapPoints: 15,
    labelVi: 'Hoàn thành bài Shadowing',
  },
  reading_complete: {
    category: 'reading',
    points: 5,
    dailyCapPoints: 15,
    labelVi: 'Hoàn thành bài đọc',
  },
  quote_learn: {
    category: 'quote_other',
    points: 1,
    dailyCapPoints: 5,
    labelVi: 'Học Danh ngôn & Châm ngôn',
  },
  grammar_learn: {
    category: 'quote_other',
    points: 2,
    dailyCapPoints: 6,
    labelVi: 'Học & thực hành Ngữ pháp',
  },
};

export const LEARNING_CATEGORY_ORDER: LearningActivityCategory[] = [
  'vocab',
  'phrase_idiom',
  'shadowing',
  'reading',
  'quote_other',
];

export const LEARNING_CATEGORY_LABELS: Record<LearningActivityCategory, string> = {
  vocab: 'Từ vựng',
  phrase_idiom: 'Phrases & Idioms',
  shadowing: 'Shadowing',
  reading: 'Đọc hiểu',
  quote_other: 'Danh ngôn & Ngữ pháp',
};

export const WEEKDAY_LABELS_VI = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'] as const;

export type HeatmapIntensityLevel = 0 | 1 | 2 | 3 | 4;

export interface CategoryBreakdownItem {
  category: LearningActivityCategory;
  label: string;
  points: number;
  count: number;
}

export interface DayActivitySummary {
  day: string;
  totalPoints: number;
  actionCount: number;
  byCategory: Record<LearningActivityCategory, { points: number; count: number }>;
}

export interface HeatmapCell {
  day: string;
  weekIndex: number;
  dayIndex: number; // 0 (Mon) .. 6 (Sun)
  points: number;
  actionCount: number;
  level: HeatmapIntensityLevel;
  isToday: boolean;
  isFuture: boolean;
  summary: DayActivitySummary | null;
}

export interface HeatmapMonthLabel {
  weekIndex: number;
  label: string;
}

export interface HeatmapGridData {
  todayKey: string;
  startDayKey: string;
  endDayKey: string;
  weeks: HeatmapCell[][];
  monthLabels: HeatmapMonthLabel[];
}

export interface HeatmapSummaryStats {
  activeDaysCount: number;
  totalPoints: number;
  currentMonthActiveDays: number;
  currentMonthPoints: number;
  todayPoints: number;
  totalPeriodDays: number;
}

export function getLocalDayKey(input: number | Date = new Date()): string {
  const d = input instanceof Date ? input : new Date(input);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseLocalDayKey(dayKey: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey.trim());
  if (!match) {
    const fallback = new Date();
    fallback.setHours(12, 0, 0, 0);
    return fallback;
  }
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  // Noon local time prevents DST midnight shifts when adding/subtracting days
  return new Date(year, month, day, 12, 0, 0, 0);
}

export function addDaysToDayKey(dayKey: string, deltaDays: number): string {
  const date = parseLocalDayKey(dayKey);
  date.setDate(date.getDate() + deltaDays);
  return getLocalDayKey(date);
}

export function formatVietnameseDate(dayKey: string): string {
  const date = parseLocalDayKey(dayKey);
  const formatted = new Intl.DateTimeFormat('vi-VN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

export function formatVietnameseShortDate(dayKey: string): string {
  const date = parseLocalDayKey(dayKey);
  return `${date.getDate()}/${date.getMonth() + 1}/${date.getFullYear()}`;
}

export function normalizeActivityDedupKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function buildLearningActivityId(
  day: string,
  activityType: LearningActivityType,
  dedupKey: string
): string {
  return `${day}::${activityType}::${normalizeActivityDedupKey(dedupKey)}`;
}

export function getHeatmapIntensityLevel(points: number): HeatmapIntensityLevel {
  if (points <= 0) return 0;
  if (points <= 2) return 1;
  if (points <= 5) return 2;
  if (points <= 9) return 3;
  return 4;
}

export function computeAwardedPointsForType(
  existingDayRecords: readonly LearningActivityRecord[],
  activityType: LearningActivityType
): number {
  const rule = ACTIVITY_SCORING_RULES[activityType];
  let usedPoints = 0;
  for (const rec of existingDayRecords) {
    if (rec.activityType === activityType) {
      usedPoints += rec.points;
    }
  }
  const remaining = rule.dailyCapPoints - usedPoints;
  if (remaining <= 0) return 0;
  return Math.min(rule.points, remaining);
}

export function createLearningActivityRecord(params: {
  day: string;
  activityType: LearningActivityType;
  dedupKey: string;
  label?: string;
  createdAt?: number;
  existingDayRecords?: readonly LearningActivityRecord[];
}): LearningActivityRecord | null {
  const normalizedDedup = normalizeActivityDedupKey(params.dedupKey);
  if (!normalizedDedup) return null;

  const id = buildLearningActivityId(params.day, params.activityType, normalizedDedup);
  const existingDayRecords = params.existingDayRecords ?? [];
  if (existingDayRecords.some((r) => r.id === id)) {
    return null;
  }

  const points = computeAwardedPointsForType(existingDayRecords, params.activityType);
  if (points <= 0) {
    return null;
  }

  const rule = ACTIVITY_SCORING_RULES[params.activityType];
  return {
    id,
    day: params.day,
    activityType: params.activityType,
    category: rule.category,
    dedupKey: normalizedDedup,
    points,
    label: params.label?.trim() || undefined,
    createdAt: params.createdAt ?? Date.now(),
  };
}

function createEmptyCategoryMap(): Record<
  LearningActivityCategory,
  { points: number; count: number }
> {
  return {
    vocab: { points: 0, count: 0 },
    phrase_idiom: { points: 0, count: 0 },
    shadowing: { points: 0, count: 0 },
    reading: { points: 0, count: 0 },
    quote_other: { points: 0, count: 0 },
  };
}

export function aggregateActivitiesByDay(
  records: readonly LearningActivityRecord[]
): Map<string, DayActivitySummary> {
  const map = new Map<string, DayActivitySummary>();
  for (const rec of records) {
    if (!rec.day || rec.points <= 0) continue;
    let summary = map.get(rec.day);
    if (!summary) {
      summary = {
        day: rec.day,
        totalPoints: 0,
        actionCount: 0,
        byCategory: createEmptyCategoryMap(),
      };
      map.set(rec.day, summary);
    }
    summary.totalPoints += rec.points;
    summary.actionCount += 1;
    const catEntry = summary.byCategory[rec.category];
    if (catEntry) {
      catEntry.points += rec.points;
      catEntry.count += 1;
    }
  }
  return map;
}

export function getNonEmptyCategoryBreakdown(
  summary: DayActivitySummary | null | undefined
): CategoryBreakdownItem[] {
  if (!summary) return [];
  const items: CategoryBreakdownItem[] = [];
  for (const cat of LEARNING_CATEGORY_ORDER) {
    const entry = summary.byCategory[cat];
    if (entry && entry.points > 0) {
      items.push({
        category: cat,
        label: LEARNING_CATEGORY_LABELS[cat],
        points: entry.points,
        count: entry.count,
      });
    }
  }
  return items;
}

export function buildHeatmapGrid(
  daySummaries: ReadonlyMap<string, DayActivitySummary>,
  options: { today?: Date | string; weeksCount?: number } = {}
): HeatmapGridData {
  const weeksCount = Math.max(12, Math.min(26, options.weeksCount ?? 18));
  const todayKey =
    typeof options.today === 'string'
      ? options.today
      : getLocalDayKey(options.today ?? new Date());

  const todayDate = parseLocalDayKey(todayKey);
  const mondayOffset = (todayDate.getDay() + 6) % 7; // Mon=0 .. Sun=6
  const endGridMonday = addDaysToDayKey(todayKey, -mondayOffset);
  const startDayKey = addDaysToDayKey(endGridMonday, -(weeksCount - 1) * 7);
  const endDayKey = addDaysToDayKey(endGridMonday, 6);

  const weeks: HeatmapCell[][] = [];
  const monthLabels: HeatmapMonthLabel[] = [];
  let lastMonthLabeled = -1;
  let lastMonthCol = -3;

  for (let w = 0; w < weeksCount; w++) {
    const column: HeatmapCell[] = [];
    let firstOfMonthInWeek: { month: number } | null = null;

    for (let d = 0; d < 7; d++) {
      const dayKey = addDaysToDayKey(startDayKey, w * 7 + d);
      const cellDate = parseLocalDayKey(dayKey);
      const month = cellDate.getMonth();
      if (cellDate.getDate() === 1) {
        firstOfMonthInWeek = { month };
      }
      const isFuture = dayKey > todayKey;
      const summary = !isFuture ? (daySummaries.get(dayKey) ?? null) : null;
      const points = summary?.totalPoints ?? 0;

      column.push({
        day: dayKey,
        weekIndex: w,
        dayIndex: d,
        points,
        actionCount: summary?.actionCount ?? 0,
        level: isFuture ? 0 : getHeatmapIntensityLevel(points),
        isToday: dayKey === todayKey,
        isFuture,
        summary,
      });
    }

    weeks.push(column);

    if (w === 0) {
      const startMonth = parseLocalDayKey(startDayKey).getMonth();
      monthLabels.push({ weekIndex: 0, label: `Th${startMonth + 1}` });
      lastMonthLabeled = startMonth;
      lastMonthCol = 0;
    } else if (firstOfMonthInWeek && firstOfMonthInWeek.month !== lastMonthLabeled) {
      if (w - lastMonthCol >= 2) {
        monthLabels.push({ weekIndex: w, label: `Th${firstOfMonthInWeek.month + 1}` });
        lastMonthLabeled = firstOfMonthInWeek.month;
        lastMonthCol = w;
      } else if (monthLabels.length === 1 && monthLabels[0].weekIndex === 0) {
        // Replace cramped week-0 label with clean 1st-of-month boundary
        monthLabels[0] = { weekIndex: w, label: `Th${firstOfMonthInWeek.month + 1}` };
        lastMonthLabeled = firstOfMonthInWeek.month;
        lastMonthCol = w;
      }
    }
  }

  return {
    todayKey,
    startDayKey,
    endDayKey,
    weeks,
    monthLabels,
  };
}

export function computeHeatmapSummary(grid: HeatmapGridData): HeatmapSummaryStats {
  const currentMonthPrefix = grid.todayKey.slice(0, 7);
  let activeDaysCount = 0;
  let totalPoints = 0;
  let currentMonthActiveDays = 0;
  let currentMonthPoints = 0;
  let todayPoints = 0;
  let totalPeriodDays = 0;

  for (const week of grid.weeks) {
    for (const cell of week) {
      if (cell.isFuture) continue;
      totalPeriodDays += 1;
      if (cell.points > 0) {
        activeDaysCount += 1;
        totalPoints += cell.points;
        if (cell.day.startsWith(currentMonthPrefix)) {
          currentMonthActiveDays += 1;
          currentMonthPoints += cell.points;
        }
      }
      if (cell.isToday) {
        todayPoints = cell.points;
      }
    }
  }

  return {
    activeDaysCount,
    totalPoints,
    currentMonthActiveDays,
    currentMonthPoints,
    todayPoints,
    totalPeriodDays,
  };
}

export interface MonthHeatmapCell {
  day: string;
  dayOfMonth: number;
  points: number;
  actionCount: number;
  level: HeatmapIntensityLevel;
  isToday: boolean;
  isFuture: boolean;
  summary: DayActivitySummary | null;
}

export interface MonthHeatmapData {
  monthKey: string;
  currentMonthKey: string;
  todayKey: string;
  startDayKey: string;
  endDayKey: string;
  daysInMonth: number;
  canGoNext: boolean;
  days: MonthHeatmapCell[];
  activeDaysCount: number;
  totalPoints: number;
}

export function getMonthKeyFromDayKey(dayKey: string): string {
  const match = /^(\d{4}-\d{2})/.exec(dayKey.trim());
  return match ? match[1] : getLocalDayKey().slice(0, 7);
}

export function parseMonthKey(monthKey: string): { year: number; monthIndex: number } {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey.trim());
  if (!match) {
    const now = new Date();
    return { year: now.getFullYear(), monthIndex: now.getMonth() };
  }
  return {
    year: Number(match[1]),
    monthIndex: Number(match[2]) - 1,
  };
}

export function shiftMonthKey(monthKey: string, deltaMonths: number): string {
  const { year, monthIndex } = parseMonthKey(monthKey);
  const shifted = new Date(year, monthIndex + deltaMonths, 1, 12, 0, 0, 0);
  const y = shifted.getFullYear();
  const m = String(shifted.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function formatVietnameseMonthYear(monthKey: string): string {
  const { year, monthIndex } = parseMonthKey(monthKey);
  return `Tháng ${monthIndex + 1}, ${year}`;
}

export function getMonthDateRange(monthKey: string): {
  startDayKey: string;
  endDayKey: string;
  daysInMonth: number;
} {
  const { year, monthIndex } = parseMonthKey(monthKey);
  const daysInMonth = new Date(year, monthIndex + 1, 0, 12, 0, 0, 0).getDate();
  const mm = String(monthIndex + 1).padStart(2, '0');
  return {
    startDayKey: `${year}-${mm}-01`,
    endDayKey: `${year}-${mm}-${String(daysInMonth).padStart(2, '0')}`,
    daysInMonth,
  };
}

export function buildMonthHeatmapData(
  daySummaries: ReadonlyMap<string, DayActivitySummary>,
  options: { monthKey?: string; today?: Date | string } = {}
): MonthHeatmapData {
  const todayKey =
    typeof options.today === 'string'
      ? options.today
      : getLocalDayKey(options.today ?? new Date());
  const currentMonthKey = getMonthKeyFromDayKey(todayKey);
  const requestedMonthKey = options.monthKey
    ? getMonthKeyFromDayKey(`${options.monthKey}-01`)
    : currentMonthKey;
  const monthKey = requestedMonthKey > currentMonthKey ? currentMonthKey : requestedMonthKey;
  const { startDayKey, endDayKey, daysInMonth } = getMonthDateRange(monthKey);

  const days: MonthHeatmapCell[] = [];
  let activeDaysCount = 0;
  let totalPoints = 0;

  for (let d = 1; d <= daysInMonth; d++) {
    const day = `${monthKey}-${String(d).padStart(2, '0')}`;
    const isFuture = day > todayKey;
    const summary = !isFuture ? (daySummaries.get(day) ?? null) : null;
    const points = summary?.totalPoints ?? 0;
    const actionCount = summary?.actionCount ?? 0;

    if (!isFuture && points > 0) {
      activeDaysCount += 1;
      totalPoints += points;
    }

    days.push({
      day,
      dayOfMonth: d,
      points,
      actionCount,
      level: isFuture ? 0 : getHeatmapIntensityLevel(points),
      isToday: day === todayKey,
      isFuture,
      summary,
    });
  }

  return {
    monthKey,
    currentMonthKey,
    todayKey,
    startDayKey,
    endDayKey,
    daysInMonth,
    canGoNext: monthKey < currentMonthKey,
    days,
    activeDaysCount,
    totalPoints,
  };
}

export interface LegacyActivityBackfillInput {
  vocabEntries: readonly VocabEntry[];
  moduleProgress: ReadonlyArray<{
    module: string;
    itemId: string;
    completed: boolean;
    updatedAt: number;
  }>;
  grammarRead: ReadonlyArray<{
    topicId: string;
    readAt: number;
  }>;
  stats: ReadonlyArray<{
    day: string;
    reviewed: number;
  }>;
  existingActivities: readonly LearningActivityRecord[];
}

export function buildBackfillActivitiesFromLegacy(
  input: LegacyActivityBackfillInput
): LearningActivityRecord[] {
  const recordsByDay = new Map<string, LearningActivityRecord[]>();
  const existingIds = new Set<string>();

  for (const rec of input.existingActivities) {
    existingIds.add(rec.id);
    const arr = recordsByDay.get(rec.day) ?? [];
    arr.push(rec);
    recordsByDay.set(rec.day, arr);
  }

  const created: LearningActivityRecord[] = [];
  const tryInsert = (
    day: string,
    activityType: LearningActivityType,
    dedupKey: string,
    createdAt: number,
    label?: string
  ) => {
    const dayRecords = recordsByDay.get(day) ?? [];
    const rec = createLearningActivityRecord({
      day,
      activityType,
      dedupKey,
      createdAt,
      label,
      existingDayRecords: dayRecords,
    });
    if (!rec || existingIds.has(rec.id)) return;
    existingIds.add(rec.id);
    dayRecords.push(rec);
    recordsByDay.set(day, dayRecords);
    created.push(rec);
  };

  for (const entry of input.vocabEntries) {
    if (entry.createdAt && Number.isFinite(entry.createdAt)) {
      tryInsert(
        getLocalDayKey(entry.createdAt),
        'vocab_new',
        entry.normalizedTerm || entry.term,
        entry.createdAt,
        entry.term
      );
    }
    if (entry.lastReviewedAt && Number.isFinite(entry.lastReviewedAt) && entry.reviewCount > 0) {
      tryInsert(
        getLocalDayKey(entry.lastReviewedAt),
        'vocab_review',
        entry.normalizedTerm || entry.term,
        entry.lastReviewedAt,
        entry.term
      );
    }
  }

  for (const mod of input.moduleProgress) {
    if (!mod.completed || !mod.updatedAt || !Number.isFinite(mod.updatedAt)) continue;
    const day = getLocalDayKey(mod.updatedAt);
    if (mod.module === 'phrase') {
      tryInsert(day, 'phrase_learn', mod.itemId, mod.updatedAt);
    } else if (mod.module === 'shadowing') {
      const actType = mod.itemId.startsWith('drill:') ? 'shadowing_sentence' : 'shadowing_lesson';
      tryInsert(day, actType, mod.itemId, mod.updatedAt);
    } else if (mod.module === 'verb') {
      tryInsert(day, 'verb_learn', mod.itemId, mod.updatedAt);
    } else if (mod.module === 'story') {
      tryInsert(day, 'reading_complete', mod.itemId, mod.updatedAt);
    } else if (mod.module === 'grammar') {
      tryInsert(day, 'grammar_learn', mod.itemId, mod.updatedAt);
    } else if (mod.module === 'quote') {
      tryInsert(day, 'quote_learn', mod.itemId, mod.updatedAt);
    } else if (mod.module === 'idiom') {
      tryInsert(day, 'idiom_learn', mod.itemId, mod.updatedAt);
    }
  }

  for (const gr of input.grammarRead) {
    if (!gr.readAt || !Number.isFinite(gr.readAt)) continue;
    tryInsert(getLocalDayKey(gr.readAt), 'grammar_learn', gr.topicId, gr.readAt);
  }

  for (const stat of input.stats) {
    if (!stat.day || stat.reviewed <= 0) continue;
    const dayRecords = recordsByDay.get(stat.day) ?? [];
    const existingReviewCount = dayRecords.filter((r) => r.activityType === 'vocab_review').length;
    const missingCount = Math.min(
      ACTIVITY_SCORING_RULES.vocab_review.dailyCapPoints,
      Math.max(0, stat.reviewed - existingReviewCount)
    );
    const ts = parseLocalDayKey(stat.day).getTime();
    for (let i = 0; i < missingCount; i++) {
      tryInsert(stat.day, 'vocab_review', `legacy-stat-${stat.day}-${i}`, ts + i);
    }
  }

  return created;
}
