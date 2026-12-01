export type Sm2Grade = 0 | 3 | 4 | 5; // again(0), hard(3), good(4), easy(5)

export interface Sm2State {
  ease: number;
  interval: number; // in days
  reps: number;
  lapses: number;
  dueAt: number; // timestamp ms
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function reviewSm2(current: Sm2State, grade: Sm2Grade, now = Date.now()): Sm2State {
  let { ease, interval, reps, lapses } = current;

  if (grade < 3) {
    reps = 0;
    interval = 1;
    lapses += 1;
  } else {
    if (reps === 0) {
      interval = 1;
    } else if (reps === 1) {
      interval = 6;
    } else {
      interval = Math.max(1, Math.round(interval * ease));
    }
    reps += 1;

    if (grade === 3 && reps > 1) {
      interval = Math.max(1, Math.round(interval * 0.85));
    } else if (grade === 5 && reps > 1) {
      interval = Math.max(1, Math.round(interval * 1.15));
    }
  }

  // Standard SM-2 ease update
  const qDiff = 5 - grade;
  ease = ease + (0.1 - qDiff * (0.08 + qDiff * 0.02));
  if (ease < 1.3) {
    ease = 1.3;
  }
  ease = Math.round(ease * 100) / 100;

  return {
    ease,
    interval,
    reps,
    lapses,
    dueAt: now + interval * DAY_MS,
  };
}

export function getTodayDayKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function computeStreak(dayKeys: string[], today = new Date()): number {
  const set = new Set(dayKeys);
  let streak = 0;
  const cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate());

  // If today is not reviewed yet, check starting from yesterday
  if (!set.has(getTodayDayKey(cursor))) {
    cursor.setDate(cursor.getDate() - 1);
  }

  while (set.has(getTodayDayKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }

  return streak;
}
