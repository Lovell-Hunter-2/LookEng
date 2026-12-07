import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  RETENTION_MS,
  computeExpiresAtMs,
  isLastSeenStale,
  isSessionExpired,
  resolveRangeDays,
  summarizeAnalytics,
} from './retentionCore';

describe('Privacy-Compliant Retention & Analytics Core', () => {
  const now = Date.UTC(2026, 11, 7, 12, 0, 0); // 2026-12-07T12:00:00Z

  it('sets strict 7-day TTL and detects expired sessions and stale lastSeen buckets', () => {
    const expires = computeExpiresAtMs(now);
    assert.equal(expires - now, RETENTION_MS);

    assert.equal(
      isSessionExpired({ expiresAtMs: now - 1000, day: '2026-12-06' }, now),
      true
    );
    assert.equal(
      isSessionExpired({ expiresAtMs: now + 50000, day: '2026-11-29' }, now),
      true
    );
    assert.equal(
      isSessionExpired({ expiresAtMs: now + 50000, day: '2026-12-07' }, now),
      false
    );

    assert.equal(isLastSeenStale('2026-11-29', now), true);
    assert.equal(isLastSeenStale('2026-12-05', now), false);
    assert.equal(isLastSeenStale('', now), false);
  });

  it('computes honest DAU/WAU/MAU and ignores expired sessions > 7 days', () => {
    const summary = summarizeAnalytics({
      nowMs: now,
      filter: { preset: '7d' },
      sessions: [
        {
          sessionId: 's1',
          uid: 'u1',
          day: '2026-12-07',
          platform: 'web',
          status: 'online',
          activeSeconds: 300,
          expiresAtMs: now + RETENTION_MS,
          updatedAtMs: now - 30_000,
        },
        {
          sessionId: 's2',
          uid: 'u2',
          day: '2026-12-05',
          platform: 'pwa',
          status: 'offline',
          activeSeconds: 600,
          expiresAtMs: now + RETENTION_MS,
        },
        {
          sessionId: 's_expired',
          uid: 'u3',
          day: '2026-11-20',
          platform: 'web',
          status: 'offline',
          activeSeconds: 999,
          expiresAtMs: now - 10_000,
        },
      ],
      dailyMetrics: [
        {
          day: '2026-12-07',
          dauCount: 1,
          newUsersCount: 1,
          returningUsersCount: 0,
          totalSessions: 1,
          totalActiveSeconds: 300,
        },
        {
          day: '2026-11-20',
          dauCount: 4,
          newUsersCount: 3,
          returningUsersCount: 1,
          totalSessions: 5,
          totalActiveSeconds: 1200,
        },
      ],
    });

    assert.equal(summary.dau, 1);
    assert.equal(summary.wau, 2);
    assert.equal(summary.mau, 6); // 2 from WAU + 1 (Dec 7 new) + 3 (Nov 20 new)
    assert.equal(summary.onlineNow, 1);
    assert.equal(summary.sessionsInRange, 2);
    assert.equal(summary.avgActiveSeconds, 450);
    assert.equal(summary.platformBreakdown.web, 1);
    assert.equal(summary.platformBreakdown.pwa, 1);
  });

  it('resolves custom and preset date ranges deterministically', () => {
    assert.deepEqual(resolveRangeDays({ preset: 'today' }, now), {
      startDay: '2026-12-07',
      endDay: '2026-12-07',
    });
    assert.deepEqual(
      resolveRangeDays({ preset: 'custom', startDay: '2026-12-06', endDay: '2026-12-01' }, now),
      { startDay: '2026-12-01', endDay: '2026-12-06' }
    );
  });
});
