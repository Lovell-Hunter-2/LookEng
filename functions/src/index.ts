/**
 * Reference Cloud Functions (2nd Gen) for LookEng.
 * NOTE: Project lookeng-up is currently on the Spark ($0/month) free plan,
 * so Cloud Functions requiring Cloud Build / Artifact Registry are NOT deployed.
 * When/if upgraded to Blaze, build & deploy via `firebase deploy --only functions`.
 */
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';

const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const FIRESTORE_DATABASE_ID = 'ai-studio-lookeng-db31f7d6-96a5-4952-a1be-dbe444b137c0';

const app = getApps().length > 0 ? getApp() : initializeApp({ projectId: 'lookeng-up' });
const db = getFirestore(app, FIRESTORE_DATABASE_ID);

export const scheduledSevenDayRetentionCleanup = onSchedule(
  {
    schedule: 'every 24 hours',
    region: 'asia-southeast1',
    timeZone: 'Asia/Ho_Chi_Minh',
  },
  async () => {
    const nowMs = Date.now();
    const cutoffDay = new Date(nowMs - RETENTION_MS).toISOString().slice(0, 10);

    const expiredSessions = await db
      .collection('activitySessions')
      .where('expiresAtMs', '<=', nowMs)
      .limit(450)
      .get();

    let deletedExpiredSessions = 0;
    if (!expiredSessions.empty) {
      const batch = db.batch();
      expiredSessions.docs.forEach((docSnap) => batch.delete(docSnap.ref));
      await batch.commit();
      deletedExpiredSessions = expiredSessions.size;
    }

    const expiredErrors = await db
      .collection('syncErrors')
      .where('expiresAtMs', '<=', nowMs)
      .limit(450)
      .get();

    let deletedExpiredErrors = 0;
    if (!expiredErrors.empty) {
      const batch = db.batch();
      expiredErrors.docs.forEach((docSnap) => batch.delete(docSnap.ref));
      await batch.commit();
      deletedExpiredErrors = expiredErrors.size;
    }

    const usersSnap = await db.collection('users').limit(200).get();
    let clearedStaleLastSeen = 0;
    for (const userDoc of usersSnap.docs) {
      const privRef = db.doc(`users/${userDoc.id}/private/info`);
      const privSnap = await privRef.get();
      if (privSnap.exists) {
        const lastSeenBucket = String((privSnap.data() as { lastSeenBucket?: string }).lastSeenBucket || '');
        if (lastSeenBucket && /^\d{4}-\d{2}-\d{2}$/.test(lastSeenBucket) && lastSeenBucket < cutoffDay) {
          await privRef.update({ lastSeenBucket: '', updatedAt: FieldValue.serverTimestamp() });
          clearedStaleLastSeen += 1;
        }
      }
    }

    await db.doc('systemMeta/retention').set({
      docId: 'retention',
      lastCleanupAtMs: nowMs,
      deletedExpiredSessions,
      deletedExpiredErrors,
      clearedStaleLastSeen,
      status: 'ok',
      updatedAt: FieldValue.serverTimestamp(),
    });
  }
);
