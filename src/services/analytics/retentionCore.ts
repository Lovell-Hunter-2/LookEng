export const RETENTION_DAYS = 7;
export const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;

export type TrackingPlatform = 'web' | 'pwa' | 'mobile_web';

export interface TrackedSessionRecord {
  sessionId: string;
  uid: string;
  day: string;
  platform: TrackingPlatform;
  status: 'online' | 'offline';
  activeSeconds: number;
  expiresAtMs: number;
  updatedAtMs?: number;
}

export interface DailyMetricRecord {
  day: string;
  dauCount: number;
  newUsersCount?: number;
  returningUsersCount?: number;
  totalSessions: number;
  totalActiveSeconds: number;
  webCount?: number;
  pwaCount?: number;
  mobileWebCount?: number;
  syncErrorsCount?: number;
}

export function formatUtcDay(ms = Date.now()): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function computeExpiresAtMs(nowMs = Date.now()): number {
  return nowMs + RETENTION_MS;
}

export function getCutoffDay(nowMs = Date.now(), days = RETENTION_DAYS): string {
  return formatUtcDay(nowMs - days * 86400_000);
}

export function isSessionExpired(
  session: Pick<TrackedSessionRecord, 'expiresAtMs' | 'day'>,
  nowMs = Date.now()
): boolean {
  if (session.expiresAtMs <= nowMs) return true;
  const cutoffDay = getCutoffDay(nowMs, RETENTION_DAYS);
  return session.day < cutoffDay;
}

export function isLastSeenStale(lastSeenBucket: string | undefined | null, nowMs = Date.now()): boolean {
  if (!lastSeenBucket) return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(lastSeenBucket)) return false;
  return lastSeenBucket < getCutoffDay(nowMs, RETENTION_DAYS);
}

export interface AnalyticsRangeFilter {
  preset: 'today' | '7d' | '30d' | 'custom';
  startDay?: string;
  endDay?: string;
}

export function resolveRangeDays(
  filter: AnalyticsRangeFilter,
  nowMs = Date.now()
): { startDay: string; endDay: string } {
  const today = formatUtcDay(nowMs);
  if (filter.preset === 'today') {
    return { startDay: today, endDay: today };
  }
  if (filter.preset === '7d') {
    return { startDay: getCutoffDay(nowMs, 6), endDay: today };
  }
  if (filter.preset === '30d') {
    return { startDay: getCutoffDay(nowMs, 29), endDay: today };
  }
  const startDay = filter.startDay && /^\d{4}-\d{2}-\d{2}$/.test(filter.startDay)
    ? filter.startDay
    : getCutoffDay(nowMs, 6);
  const endDay = filter.endDay && /^\d{4}-\d{2}-\d{2}$/.test(filter.endDay)
    ? filter.endDay
    : today;
  return startDay <= endDay ? { startDay, endDay } : { startDay: endDay, endDay: startDay };
}

export interface AnalyticsSummary {
  dau: number;
  wau: number;
  mau: number;
  onlineNow: number;
  sessionsInRange: number;
  avgActiveSeconds: number;
  totalActiveSeconds: number;
  newUsersInRange: number;
  returningUsersInRange: number;
  syncErrorsInRange: number;
  platformBreakdown: {
    web: number;
    pwa: number;
    mobile_web: number;
  };
  dailySeries: Array<{
    day: string;
    dau: number;
    sessions: number;
    avgMinutes: number;
  }>;
}

export function summarizeAnalytics(input: {
  sessions: TrackedSessionRecord[];
  dailyMetrics: DailyMetricRecord[];
  filter: AnalyticsRangeFilter;
  rtdbOnlineUids?: string[];
  nowMs?: number;
}): AnalyticsSummary {
  const nowMs = input.nowMs ?? Date.now();
  const { startDay, endDay } = resolveRangeDays(input.filter, nowMs);
  const today = formatUtcDay(nowMs);
  const cutoff7d = getCutoffDay(nowMs, 6);
  const cutoff30d = getCutoffDay(nowMs, 29);

  const activeSessions = input.sessions.filter((s) => !isSessionExpired(s, nowMs));
  const sessionsInRange = activeSessions.filter((s) => s.day >= startDay && s.day <= endDay);
  const metricsInRange = input.dailyMetrics.filter((m) => m.day >= startDay && m.day <= endDay);

  // DAU (today unique UIDs from sessions or today's metric)
  const todayUids = new Set(activeSessions.filter((s) => s.day === today).map((s) => s.uid));
  const todayMetric = input.dailyMetrics.find((m) => m.day === today);
  const dau = Math.max(todayUids.size, todayMetric?.dauCount || 0);

  // WAU (unique UIDs over last 7 days)
  const wauUids = new Set(activeSessions.filter((s) => s.day >= cutoff7d).map((s) => s.uid));
  const metric7dMaxDau = input.dailyMetrics
    .filter((m) => m.day >= cutoff7d)
    .reduce((max, m) => Math.max(max, m.dauCount || 0), 0);
  const wau = Math.max(wauUids.size, metric7dMaxDau);

  // MAU (from 30d dailyMetrics aggregate + recent 7d unique UIDs; no per-UID detail > 7d needed!)
  const metrics30d = input.dailyMetrics.filter((m) => m.day >= cutoff30d);
  const mauEstimated = metrics30d.reduce(
    (acc, m) => acc + (m.newUsersCount || 0),
    wau
  );
  const mau = Math.max(wau, mauEstimated);

  // Online now: RTDB online UIDs if provided, else active sessions updated in last 3 minutes
  const onlineFromSessions = new Set(
    activeSessions
      .filter((s) => s.status === 'online' && (!s.updatedAtMs || nowMs - s.updatedAtMs <= 180_000))
      .map((s) => s.uid)
  );
  const onlineNow =
    input.rtdbOnlineUids && input.rtdbOnlineUids.length > 0
      ? new Set([...input.rtdbOnlineUids, ...onlineFromSessions]).size
      : onlineFromSessions.size;

  const platformBreakdown = { web: 0, pwa: 0, mobile_web: 0 };
  if (sessionsInRange.length > 0) {
    for (const s of sessionsInRange) {
      platformBreakdown[s.platform] = (platformBreakdown[s.platform] || 0) + 1;
    }
  } else {
    for (const m of metricsInRange) {
      platformBreakdown.web += m.webCount || 0;
      platformBreakdown.pwa += m.pwaCount || 0;
      platformBreakdown.mobile_web += m.mobileWebCount || 0;
    }
  }

  const totalMetricSessions = metricsInRange.reduce((acc, m) => acc + (m.totalSessions || 0), 0);
  const totalMetricSeconds = metricsInRange.reduce((acc, m) => acc + (m.totalActiveSeconds || 0), 0);
  const totalSessionSeconds = sessionsInRange.reduce((acc, s) => acc + (s.activeSeconds || 0), 0);

  const sessionCount = Math.max(sessionsInRange.length, totalMetricSessions);
  const totalActiveSeconds = Math.max(totalSessionSeconds, totalMetricSeconds);
  const avgActiveSeconds = sessionCount > 0 ? Math.round(totalActiveSeconds / sessionCount) : 0;

  const newUsersInRange = metricsInRange.reduce((acc, m) => acc + (m.newUsersCount || 0), 0);
  const returningUsersInRange = metricsInRange.reduce(
    (acc, m) => acc + (m.returningUsersCount || 0),
    0
  );
  const syncErrorsInRange = metricsInRange.reduce((acc, m) => acc + (m.syncErrorsCount || 0), 0);

  const byDay = new Map<string, { dau: number; sessions: number; activeSeconds: number }>();
  for (const m of metricsInRange) {
    byDay.set(m.day, {
      dau: m.dauCount || 0,
      sessions: m.totalSessions || 0,
      activeSeconds: m.totalActiveSeconds || 0,
    });
  }
  const sessionUidsByDay = new Map<string, Set<string>>();
  for (const s of sessionsInRange) {
    const uidSet = sessionUidsByDay.get(s.day) || new Set<string>();
    uidSet.add(s.uid);
    sessionUidsByDay.set(s.day, uidSet);
    const prev = byDay.get(s.day) || { dau: 0, sessions: 0, activeSeconds: 0 };
    byDay.set(s.day, {
      dau: Math.max(prev.dau, uidSet.size),
      sessions: Math.max(prev.sessions, sessionsInRange.filter((x) => x.day === s.day).length),
      activeSeconds: Math.max(
        prev.activeSeconds,
        sessionsInRange.filter((x) => x.day === s.day).reduce((a, b) => a + b.activeSeconds, 0)
      ),
    });
  }

  const dailySeries = Array.from(byDay.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, val]) => ({
      day,
      dau: val.dau,
      sessions: val.sessions,
      avgMinutes: val.sessions > 0 ? Math.round((val.activeSeconds / val.sessions / 60) * 10) / 10 : 0,
    }));

  return {
    dau,
    wau,
    mau,
    onlineNow,
    sessionsInRange: sessionCount,
    avgActiveSeconds,
    totalActiveSeconds,
    newUsersInRange,
    returningUsersInRange,
    syncErrorsInRange,
    platformBreakdown,
    dailySeries,
  };
}
