import { db } from './db';
import {
  buildBackfillActivitiesFromLegacy,
  createLearningActivityRecord,
  getLocalDayKey,
} from './learningActivityCore';
import type { LearningActivityRecord, LearningActivityType } from '../types';

export * from './learningActivityCore';

export const ACTIVITY_UPDATED_EVENT = 'lookeng:activity-updated';

let backfillCompleted = false;
let backfillPromise: Promise<number> | null = null;

export function notifyLearningActivityUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ACTIVITY_UPDATED_EVENT));
  }
}

export async function recordLearningActivity(params: {
  activityType: LearningActivityType;
  dedupKey: string;
  label?: string;
  timestamp?: number;
}): Promise<{ recorded: boolean; record: LearningActivityRecord | null }> {
  const ts = params.timestamp ?? Date.now();
  const day = getLocalDayKey(ts);

  try {
    const existingDayRecords = await db.learningActivities.where('day').equals(day).toArray();
    const record = createLearningActivityRecord({
      day,
      activityType: params.activityType,
      dedupKey: params.dedupKey,
      label: params.label,
      createdAt: ts,
      existingDayRecords,
    });
    if (!record) {
      return { recorded: false, record: null };
    }
    await db.learningActivities.put(record);
    notifyLearningActivityUpdated();
    return { recorded: true, record };
  } catch {
    return { recorded: false, record: null };
  }
}

export async function getLearningActivitiesInRange(
  startDayKey: string,
  endDayKey: string
): Promise<LearningActivityRecord[]> {
  try {
    return await db.learningActivities
      .where('day')
      .between(startDayKey, endDayKey, true, true)
      .toArray();
  } catch {
    return [];
  }
}

export async function isActivityRecordedOnDay(
  activityType: LearningActivityType,
  dedupKey: string,
  day: string = getLocalDayKey()
): Promise<boolean> {
  try {
    const normalized = dedupKey.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!normalized) return false;
    const id = `${day}::${activityType}::${normalized}`;
    const existing = await db.learningActivities.get(id);
    return Boolean(existing);
  } catch {
    return false;
  }
}

export async function backfillLegacyLearningActivities(force = false): Promise<number> {
  if (backfillCompleted && !force) return 0;
  if (backfillPromise && !force) return backfillPromise;

  const run = (async () => {
    try {
      const [vocabEntries, moduleProgress, grammarRead, stats, existingActivities] =
        await Promise.all([
          db.vocabEntries.toArray(),
          db.moduleProgress.toArray(),
          db.grammarRead.toArray(),
          db.stats.toArray(),
          db.learningActivities.toArray(),
        ]);

      const toInsert = buildBackfillActivitiesFromLegacy({
        vocabEntries,
        moduleProgress,
        grammarRead,
        stats,
        existingActivities,
      });

      if (toInsert.length > 0) {
        await db.learningActivities.bulkPut(toInsert);
        notifyLearningActivityUpdated();
      }
      backfillCompleted = true;
      return toInsert.length;
    } catch {
      return 0;
    }
  })();

  backfillPromise = run;
  try {
    return await run;
  } finally {
    if (backfillPromise === run) {
      backfillPromise = null;
    }
  }
}

export function resetActivityBackfillForTesting(): void {
  backfillCompleted = false;
  backfillPromise = null;
}
