import { doc, getDoc, increment, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, dbFs } from '../firebase/config';
import { toSafeDocId } from '../cloudSync/syncEngineCore';
import {
  computeExpiresAtMs,
  formatUtcDay,
  type TrackingPlatform,
} from './retentionCore';

let activeUid: string | null = null;
let activeSessionId: string | null = null;
let sessionStartMs = 0;
let lastFlushedSeconds = 0;
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
let listenersAttached = false;

function detectPlatform(): TrackingPlatform {
  if (typeof window === 'undefined') return 'web';
  const standalone =
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;
  if (standalone) return 'pwa';
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
  return isMobile ? 'mobile_web' : 'web';
}

async function flushSessionHeartbeat(status: 'online' | 'offline') {
  if (!dbFs || !auth?.currentUser || !activeUid || !activeSessionId) return;
  if (auth.currentUser.uid !== activeUid) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;

  const now = Date.now();
  const elapsedSeconds = Math.min(86400, Math.max(0, Math.round((now - sessionStartMs) / 1000)));
  const deltaSeconds = Math.max(0, elapsedSeconds - lastFlushedSeconds);
  const day = formatUtcDay(now);
  const platform = detectPlatform();

  try {
    const sessionRef = doc(dbFs, 'activitySessions', activeSessionId);
    const existing = await getDoc(sessionRef);
    await setDoc(sessionRef, {
      sessionId: activeSessionId,
      uid: activeUid,
      day,
      platform,
      status,
      activeSeconds: elapsedSeconds,
      expiresAtMs: computeExpiresAtMs(now),
      createdAt: existing.exists() ? (existing.data().createdAt ?? serverTimestamp()) : serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (deltaSeconds > 0) {
      lastFlushedSeconds = elapsedSeconds;
      const dailyRef = doc(dbFs, 'dailyMetrics', day);
      await setDoc(
        dailyRef,
        {
          day,
          totalActiveSeconds: increment(deltaSeconds),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      ).catch(async () => {
        // If metric doc didn't exist yet, create complete shape
        const snap = await getDoc(dailyRef);
        if (!snap.exists()) {
          await setDoc(dailyRef, {
            day,
            dauCount: 1,
            newUsersCount: 0,
            returningUsersCount: 1,
            totalSessions: 1,
            totalActiveSeconds: deltaSeconds,
            webCount: platform === 'web' ? 1 : 0,
            pwaCount: platform === 'pwa' ? 1 : 0,
            mobileWebCount: platform === 'mobile_web' ? 1 : 0,
            syncErrorsCount: 0,
            updatedAt: serverTimestamp(),
          });
        }
      });
    }
  } catch {
    // Non-blocking privacy-safe session tracking
  }
}

export async function startPrivacySafeSessionTracking(uid: string): Promise<void> {
  if (!dbFs || !auth?.currentUser || auth.currentUser.uid !== uid) return;
  if (activeUid === uid && activeSessionId) return;

  await stopPrivacySafeSessionTracking();

  const now = Date.now();
  const day = formatUtcDay(now);
  const platform = detectPlatform();
  activeUid = uid;
  sessionStartMs = now;
  lastFlushedSeconds = 0;
  activeSessionId = toSafeDocId('sess', `${uid}_${day}_${now}_${Math.random().toString(36).slice(2, 7)}`);

  try {
    await setDoc(doc(dbFs, 'activitySessions', activeSessionId), {
      sessionId: activeSessionId,
      uid,
      day,
      platform,
      status: 'online',
      activeSeconds: 0,
      expiresAtMs: computeExpiresAtMs(now),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const dailyRef = doc(dbFs, 'dailyMetrics', day);
    const dailySnap = await getDoc(dailyRef);
    const platformField =
      platform === 'pwa' ? 'pwaCount' : platform === 'mobile_web' ? 'mobileWebCount' : 'webCount';
    const seenKey = `lookeng_tracked_day:${uid}:${day}`;
    const alreadyCountedToday =
      typeof sessionStorage !== 'undefined' && sessionStorage.getItem(seenKey) === '1';

    if (!dailySnap.exists()) {
      await setDoc(dailyRef, {
        day,
        dauCount: 1,
        newUsersCount: 0,
        returningUsersCount: 1,
        totalSessions: 1,
        totalActiveSeconds: 0,
        webCount: platform === 'web' ? 1 : 0,
        pwaCount: platform === 'pwa' ? 1 : 0,
        mobileWebCount: platform === 'mobile_web' ? 1 : 0,
        syncErrorsCount: 0,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(
        dailyRef,
        {
          day,
          dauCount: increment(alreadyCountedToday ? 0 : 1),
          totalSessions: increment(1),
          [platformField]: increment(1),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(seenKey, '1');
    }
  } catch {
    // Non-blocking fallback
  }

  if (heartbeatTimer) clearInterval(heartbeatTimer);
  heartbeatTimer = setInterval(() => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      void flushSessionHeartbeat('online');
    }
  }, 60_000);

  if (!listenersAttached && typeof document !== 'undefined') {
    listenersAttached = true;
    document.addEventListener('visibilitychange', () => {
      if (!activeUid) return;
      void flushSessionHeartbeat(document.visibilityState === 'visible' ? 'online' : 'offline');
    });
    window.addEventListener('pagehide', () => {
      if (!activeUid) return;
      void flushSessionHeartbeat('offline');
    });
  }
}

export async function stopPrivacySafeSessionTracking(): Promise<void> {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  if (activeUid && activeSessionId) {
    await flushSessionHeartbeat('offline');
  }
  activeUid = null;
  activeSessionId = null;
  sessionStartMs = 0;
  lastFlushedSeconds = 0;
}
