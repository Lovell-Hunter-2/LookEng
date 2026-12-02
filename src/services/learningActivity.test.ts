import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVITY_SCORING_RULES,
  addDaysToDayKey,
  aggregateActivitiesByDay,
  buildBackfillActivitiesFromLegacy,
  buildHeatmapGrid,
  buildMonthHeatmapData,
  computeHeatmapSummary,
  createLearningActivityRecord,
  formatVietnameseMonthYear,
  getHeatmapIntensityLevel,
  getLocalDayKey,
  getMonthDateRange,
  getNonEmptyCategoryBreakdown,
  shiftMonthKey,
} from './learningActivityCore';
import type { LearningActivityRecord, VocabEntry } from '../types';

test('getLocalDayKey uses local calendar date without UTC drift around midnight', () => {
  const lateNight = new Date(2026, 11, 2, 23, 59, 45); // Dec 2, 2026 23:59:45 local
  const earlyMorning = new Date(2026, 11, 3, 0, 5, 10); // Dec 3, 2026 00:05:10 local

  assert.equal(getLocalDayKey(lateNight), '2026-12-02');
  assert.equal(getLocalDayKey(earlyMorning), '2026-12-03');
  assert.equal(addDaysToDayKey('2026-12-02', 1), '2026-12-03');
  assert.equal(addDaysToDayKey('2026-03-01', -1), '2026-02-28');
});

test('getHeatmapIntensityLevel maps points to 0..4 thresholds accurately', () => {
  assert.equal(getHeatmapIntensityLevel(0), 0);
  assert.equal(getHeatmapIntensityLevel(-2), 0);
  assert.equal(getHeatmapIntensityLevel(1), 1);
  assert.equal(getHeatmapIntensityLevel(2), 1);
  assert.equal(getHeatmapIntensityLevel(3), 2);
  assert.equal(getHeatmapIntensityLevel(5), 2);
  assert.equal(getHeatmapIntensityLevel(6), 3);
  assert.equal(getHeatmapIntensityLevel(9), 3);
  assert.equal(getHeatmapIntensityLevel(10), 4);
  assert.equal(getHeatmapIntensityLevel(25), 4);
});

test('createLearningActivityRecord enforces deduplication per day/type/key and daily caps', () => {
  const day = '2026-12-02';
  const dayRecords: LearningActivityRecord[] = [];

  const first = createLearningActivityRecord({
    day,
    activityType: 'phrase_learn',
    dedupKey: 'phr-pv-001',
    label: 'bring up',
    existingDayRecords: dayRecords,
  });
  assert.ok(first);
  assert.equal(first.points, ACTIVITY_SCORING_RULES.phrase_learn.points);
  assert.equal(first.category, 'phrase_idiom');
  dayRecords.push(first);

  // Repeated click / toggle on the same item on the same day must be ignored
  const duplicate = createLearningActivityRecord({
    day,
    activityType: 'phrase_learn',
    dedupKey: '  PHR-PV-001 ',
    existingDayRecords: dayRecords,
  });
  assert.equal(duplicate, null);

  // Fill remaining daily cap for phrase_learn (cap = 6, currently 1)
  for (let i = 2; i <= 6; i++) {
    const rec = createLearningActivityRecord({
      day,
      activityType: 'phrase_learn',
      dedupKey: `phr-pv-00${i}`,
      existingDayRecords: dayRecords,
    });
    assert.ok(rec);
    dayRecords.push(rec);
  }

  // 7th phrase on the same day hits cap = 6 and awards 0 points (returns null)
  const overCap = createLearningActivityRecord({
    day,
    activityType: 'phrase_learn',
    dedupKey: 'phr-pv-007',
    existingDayRecords: dayRecords,
  });
  assert.equal(overCap, null);

  // Different activityType on the same day still works independently
  const shadowLesson = createLearningActivityRecord({
    day,
    activityType: 'shadowing_lesson',
    dedupKey: 'shadow-a2-1',
    existingDayRecords: dayRecords,
  });
  assert.ok(shadowLesson);
  assert.equal(shadowLesson.points, 5);
  assert.equal(shadowLesson.category, 'shadowing');
});

test('aggregateActivitiesByDay & getNonEmptyCategoryBreakdown only emit active categories', () => {
  const day = '2026-12-02';
  const records: LearningActivityRecord[] = [
    createLearningActivityRecord({
      day,
      activityType: 'vocab_new',
      dedupKey: 'resilient',
    })!,
    createLearningActivityRecord({
      day,
      activityType: 'vocab_review',
      dedupKey: 'resilient',
    })!,
    createLearningActivityRecord({
      day,
      activityType: 'reading_complete',
      dedupKey: 'story-01',
    })!,
  ];

  const aggregated = aggregateActivitiesByDay(records);
  const summary = aggregated.get(day);
  assert.ok(summary);
  assert.equal(summary.totalPoints, 7);
  assert.equal(summary.actionCount, 3);

  const breakdown = getNonEmptyCategoryBreakdown(summary);
  assert.deepEqual(
    breakdown.map((b) => [b.category, b.points]),
    [
      ['vocab', 2],
      ['reading', 5],
    ]
  );
  assert.equal(getNonEmptyCategoryBreakdown(null).length, 0);
});

test('buildHeatmapGrid & computeHeatmapSummary handle Monday-first weeks, future days, and day rollover', () => {
  const records: LearningActivityRecord[] = [
    createLearningActivityRecord({
      day: '2026-11-30',
      activityType: 'quote_learn',
      dedupKey: 'q1',
    })!,
    createLearningActivityRecord({
      day: '2026-12-02',
      activityType: 'reading_complete',
      dedupKey: 's1',
    })!,
  ];

  const byDay = aggregateActivitiesByDay(records);
  // Wednesday 2026-12-02
  const grid = buildHeatmapGrid(byDay, { today: '2026-12-02', weeksCount: 18 });

  assert.equal(grid.weeks.length, 18);
  const lastWeek = grid.weeks[grid.weeks.length - 1];
  assert.equal(lastWeek[0].day, '2026-11-30'); // Monday
  assert.equal(lastWeek[2].day, '2026-12-02'); // Wednesday (today)
  assert.equal(lastWeek[2].isToday, true);
  assert.equal(lastWeek[2].points, 5);
  assert.equal(lastWeek[2].level, 2);

  // Future days in the current week (Thu..Sun) must be marked future with 0 points
  assert.equal(lastWeek[3].day, '2026-12-03');
  assert.equal(lastWeek[3].isFuture, true);
  assert.equal(lastWeek[3].points, 0);

  // Month labels should have no colliding week indices
  for (let i = 1; i < grid.monthLabels.length; i++) {
    assert.ok(grid.monthLabels[i].weekIndex - grid.monthLabels[i - 1].weekIndex >= 2);
  }

  const summary = computeHeatmapSummary(grid);
  assert.equal(summary.activeDaysCount, 2);
  assert.equal(summary.totalPoints, 6);
  assert.equal(summary.currentMonthActiveDays, 1);
  assert.equal(summary.currentMonthPoints, 5);
  assert.equal(summary.todayPoints, 5);

  // Rollover to Dec 3 updates todayKey and turns Dec 3 into non-future
  const rolledGrid = buildHeatmapGrid(byDay, { today: '2026-12-03', weeksCount: 18 });
  const rolledLastWeek = rolledGrid.weeks[rolledGrid.weeks.length - 1];
  assert.equal(rolledLastWeek[2].isToday, false);
  assert.equal(rolledLastWeek[3].isToday, true);
  assert.equal(rolledLastWeek[3].isFuture, false);
});

test('buildBackfillActivitiesFromLegacy preserves real history idempotently without fabricating dates', () => {
  const tsNov20 = new Date(2026, 10, 20, 14, 30, 0).getTime();
  const tsNov21 = new Date(2026, 10, 21, 9, 15, 0).getTime();

  const vocabEntry: VocabEntry = {
    id: 'vocab:focus',
    term: 'focus',
    normalizedTerm: 'focus',
    type: 'word',
    meaningVi: 'tập trung',
    learningStatus: 'learning',
    createdAt: tsNov20,
    updatedAt: tsNov21,
    lastReviewedAt: tsNov21,
    nextReviewAt: tsNov21 + 86400_000,
    reviewCount: 1,
    correctCount: 1,
    incorrectCount: 0,
    ease: 2.5,
    interval: 1,
    reps: 1,
    lapses: 0,
    sourceReferences: [],
  };

  const firstRun = buildBackfillActivitiesFromLegacy({
    vocabEntries: [vocabEntry],
    moduleProgress: [
      { module: 'shadowing', itemId: 'shadow-a2-1', completed: true, updatedAt: tsNov20 },
      { module: 'phrase', itemId: 'phr-1', completed: false, updatedAt: tsNov20 }, // incomplete ignored
    ],
    grammarRead: [{ topicId: '1', readAt: tsNov21 }],
    stats: [
      { day: '2026-11-21', reviewed: 3 }, // already 1 vocab_review from vocabEntry -> adds 2 more up to 3
    ],
    existingActivities: [],
  });

  // Nov 20: vocab_new (focus) + shadowing_lesson (shadow-a2-1)
  // Nov 21: vocab_review (focus) + grammar_learn (1) + 2 legacy stat reviews
  assert.equal(firstRun.length, 6);

  // Re-running with existingActivities must be 100% idempotent (0 new records)
  const secondRun = buildBackfillActivitiesFromLegacy({
    vocabEntries: [vocabEntry],
    moduleProgress: [
      { module: 'shadowing', itemId: 'shadow-a2-1', completed: true, updatedAt: tsNov20 },
    ],
    grammarRead: [{ topicId: '1', readAt: tsNov21 }],
    stats: [{ day: '2026-11-21', reviewed: 3 }],
    existingActivities: firstRun,
  });
  assert.equal(secondRun.length, 0);
});

test('buildMonthHeatmapData & month helpers handle single-month navigation, leap years, and future days', () => {
  assert.equal(shiftMonthKey('2026-01', -1), '2025-12');
  assert.equal(shiftMonthKey('2026-12', 1), '2027-01');
  assert.equal(formatVietnameseMonthYear('2026-12'), 'Tháng 12, 2026');
  assert.equal(getMonthDateRange('2024-02').daysInMonth, 29);
  assert.equal(getMonthDateRange('2026-02').daysInMonth, 28);

  const records: LearningActivityRecord[] = [
    createLearningActivityRecord({
      day: '2026-11-15',
      activityType: 'shadowing_lesson',
      dedupKey: 's-nov',
    })!,
    createLearningActivityRecord({
      day: '2026-12-02',
      activityType: 'quote_learn',
      dedupKey: 'q-dec',
    })!,
  ];
  const byDay = aggregateActivitiesByDay(records);

  // Current month (Dec 2026) when today is 2026-12-02
  const decData = buildMonthHeatmapData(byDay, { today: '2026-12-02' });
  assert.equal(decData.monthKey, '2026-12');
  assert.equal(decData.daysInMonth, 31);
  assert.equal(decData.days.length, 31);
  assert.equal(decData.canGoNext, false);
  assert.equal(decData.activeDaysCount, 1);
  assert.equal(decData.totalPoints, 1);
  assert.equal(decData.days[1].isToday, true);
  assert.equal(decData.days[1].points, 1);
  assert.equal(decData.days[2].day, '2026-12-03');
  assert.equal(decData.days[2].isFuture, true);

  // Previous month (Nov 2026)
  const novData = buildMonthHeatmapData(byDay, {
    monthKey: shiftMonthKey('2026-12', -1),
    today: '2026-12-02',
  });
  assert.equal(novData.monthKey, '2026-11');
  assert.equal(novData.daysInMonth, 30);
  assert.equal(novData.canGoNext, true);
  assert.equal(novData.activeDaysCount, 1);
  assert.equal(novData.totalPoints, 5);
  assert.equal(novData.days[14].points, 5);
  assert.equal(novData.days[14].isFuture, false);

  // Requesting a future month clamps back to currentMonthKey
  const futureAttempt = buildMonthHeatmapData(byDay, {
    monthKey: '2027-01',
    today: '2026-12-02',
  });
  assert.equal(futureAttempt.monthKey, '2026-12');
});
