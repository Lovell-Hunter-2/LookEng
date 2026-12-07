import type { Express, Request, Response } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import {
  ADMIN_FIREBASE_META,
  adminAuth,
  adminDb,
  isIamPermissionDenied,
  isSuperAdminEmail,
  isVerifiedAdminCaller,
  verifyBearerToken,
} from './firebaseAdmin.js';

const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

function formatUtcDay(ms = Date.now()): string {
  return new Date(ms).toISOString().slice(0, 10);
}

async function deleteSubcollectionDocs(collectionPath: string, batchLimit = 200): Promise<number> {
  if (!adminDb) return 0;
  let totalDeleted = 0;
  while (true) {
    const snap = await adminDb.collection(collectionPath).limit(batchLimit).get();
    if (snap.empty) break;
    const batch = adminDb.batch();
    for (const docSnap of snap.docs) {
      batch.delete(docSnap.ref);
    }
    await batch.commit();
    totalDeleted += snap.size;
    if (snap.size < batchLimit) break;
  }
  return totalDeleted;
}

async function deleteUserAccountData(uid: string): Promise<void> {
  if (!adminDb) return;
  const subcollections = [
    'vocab',
    'favorites',
    'history',
    'progress',
    'learningDays',
    'lists',
    'settings',
    'private',
    'syncMeta',
  ];
  for (const sub of subcollections) {
    await deleteSubcollectionDocs(`users/${uid}/${sub}`);
  }
  const sessions = await adminDb.collection('activitySessions').where('uid', '==', uid).limit(200).get();
  if (!sessions.empty) {
    const b = adminDb.batch();
    sessions.docs.forEach((d) => b.delete(d.ref));
    await b.commit();
  }
  const errors = await adminDb.collection('syncErrors').where('uid', '==', uid).limit(200).get();
  if (!errors.empty) {
    const b = adminDb.batch();
    errors.docs.forEach((d) => b.delete(d.ref));
    await b.commit();
  }
  await adminDb.doc(`admins/${uid}`).delete().catch(() => {});
  await adminDb.doc(`users/${uid}`).delete().catch(() => {});
}

async function writeImmutableAdminLog(params: {
  actorUid: string;
  actorEmail: string;
  action: string;
  targetUid: string;
  details: string;
}): Promise<void> {
  if (!adminDb) return;
  const logId = `log_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  await adminDb.doc(`adminLogs/${logId}`).set({
    logId,
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
    action: params.action.slice(0, 100),
    targetUid: params.targetUid.slice(0, 128),
    details: params.details.slice(0, 1000),
    createdAt: FieldValue.serverTimestamp(),
  });
}

export function registerAccountAndAdminRoutes(app: Express): void {
  app.post('/api/account/bootstrap', async (req: Request, res: Response) => {
    const decoded = await verifyBearerToken(req);
    if (!decoded) {
      res.status(401).json({ ok: false, error: 'Unauthorized' });
      return;
    }

    const uid = decoded.uid;
    const email = (decoded.email || '').toLowerCase();
    const isSuper =
      Boolean(decoded.email_verified) &&
      decoded.firebase?.sign_in_provider !== 'anonymous' &&
      isSuperAdminEmail(email);

    if (!adminAuth || !adminDb || !ADMIN_FIREBASE_META.configured) {
      res.json({
        ok: true,
        role: isSuper ? 'super_admin' : 'user',
        accountStatus: 'active',
        iamStatus: 'unavailable',
        iamMessage: 'Firebase Admin SDK chưa khả dụng trên server.',
      });
      return;
    }

    try {
      if (isSuper) {
        await adminAuth.setCustomUserClaims(uid, {
          admin: true,
          superAdmin: true,
          role: 'super_admin',
        });
        await adminDb.doc(`admins/${uid}`).set(
          {
            uid,
            email,
            role: 'super_admin',
            protected: true,
            grantedBy: 'server-bootstrap',
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      }

      const [userSnap, adminSnap] = await Promise.all([
        adminDb.doc(`users/${uid}`).get(),
        adminDb.doc(`admins/${uid}`).get(),
      ]);

      const userData = userSnap.data() as { role?: string; accountStatus?: string } | undefined;
      const adminData = adminSnap.data() as { role?: string } | undefined;

      const role = isSuper || adminData?.role === 'super_admin'
        ? 'super_admin'
        : adminSnap.exists || userData?.role === 'admin'
          ? 'admin'
          : 'user';

      res.json({
        ok: true,
        role,
        accountStatus: isSuper ? 'active' : userData?.accountStatus || 'active',
        iamStatus: 'ready',
        iamMessage: null,
      });
    } catch (err) {
      if (isIamPermissionDenied(err)) {
        res.json({
          ok: true,
          role: isSuper ? 'super_admin' : 'user',
          accountStatus: 'active',
          iamStatus: 'iam_required',
          iamMessage:
            'Server preview service account chưa được cấp IAM role trên project LookEng Up. Client SDK & Firestore Rules vẫn hoạt động bình thường.',
        });
        return;
      }
      res.status(500).json({ ok: false, error: 'Bootstrap failed' });
    }
  });

  app.delete('/api/account/me', async (req: Request, res: Response) => {
    const decoded = await verifyBearerToken(req);
    if (!decoded) {
      res.status(401).json({ ok: false, error: 'Unauthorized' });
      return;
    }

    const authTimeSec = Number(decoded.auth_time || 0);
    const ageSec = Math.floor(Date.now() / 1000) - authTimeSec;
    if (ageSec > 15 * 60) {
      res.status(403).json({
        ok: false,
        code: 'REAUTH_REQUIRED',
        error: 'Vui lòng xác thực lại tài khoản trước khi xóa vĩnh viễn.',
      });
      return;
    }

    const uid = decoded.uid;
    if (!adminAuth || !adminDb) {
      res.json({ ok: true, mode: 'client_fallback', iamStatus: 'unavailable' });
      return;
    }

    try {
      await deleteUserAccountData(uid);
      await adminAuth.deleteUser(uid);
      res.json({ ok: true, mode: 'server_admin', iamStatus: 'ready' });
    } catch (err) {
      if (isIamPermissionDenied(err)) {
        res.json({ ok: true, mode: 'client_fallback', iamStatus: 'iam_required' });
        return;
      }
      res.status(500).json({ ok: false, error: 'Failed to delete account' });
    }
  });

  app.get('/api/admin/overview', async (req: Request, res: Response) => {
    const decoded = await verifyBearerToken(req);
    if (!decoded || !(await isVerifiedAdminCaller(decoded))) {
      res.status(403).json({ ok: false, error: 'Forbidden' });
      return;
    }
    if (!adminDb) {
      res.status(503).json({ ok: false, error: 'Admin SDK unavailable' });
      return;
    }

    try {
      const [usersSnap, sessionsSnap, metricsSnap, errorsSnap, retentionMeta] = await Promise.all([
        adminDb.collection('users').limit(500).get(),
        adminDb.collection('activitySessions').limit(500).get(),
        adminDb.collection('dailyMetrics').orderBy('day', 'desc').limit(60).get(),
        adminDb.collection('syncErrors').limit(100).get(),
        adminDb.doc('systemMeta/retention').get(),
      ]);

      res.json({
        ok: true,
        iamStatus: 'ready',
        totalUsers: usersSnap.size,
        sessions: sessionsSnap.docs.map((d) => d.data()),
        dailyMetrics: metricsSnap.docs.map((d) => d.data()),
        syncErrorsCount: errorsSnap.size,
        retentionMeta: retentionMeta.exists ? retentionMeta.data() : null,
      });
    } catch (err) {
      if (isIamPermissionDenied(err)) {
        res.status(200).json({ ok: false, iamStatus: 'iam_required' });
        return;
      }
      res.status(500).json({ ok: false, error: 'Failed to load admin overview' });
    }
  });

  app.get('/api/admin/users', async (req: Request, res: Response) => {
    const decoded = await verifyBearerToken(req);
    if (!decoded || !(await isVerifiedAdminCaller(decoded))) {
      res.status(403).json({ ok: false, error: 'Forbidden' });
      return;
    }
    if (!adminDb) {
      res.status(503).json({ ok: false, error: 'Admin SDK unavailable' });
      return;
    }
    const fsDb = adminDb;

    try {
      const usersSnap = await fsDb.collection('users').limit(200).get();
      const nowMs = Date.now();
      const rows = await Promise.all(
        usersSnap.docs.map(async (uDoc) => {
          const profile = uDoc.data() as Record<string, unknown>;
          const privSnap = await fsDb.doc(`users/${uDoc.id}/private/info`).get().catch(() => null);
          const priv = privSnap?.exists ? (privSnap.data() as { email?: string; lastSeenBucket?: string; lastPlatform?: string }) : {};
          return {
            uid: uDoc.id,
            displayName: String(profile.displayName || ''),
            photoURL: String(profile.photoURL || ''),
            email: priv.email || '',
            role: String(profile.role || 'user'),
            accountStatus: String(profile.accountStatus || 'active'),
            lastSeenBucket: priv.lastSeenBucket || '',
            lastPlatform: priv.lastPlatform || 'web',
            learningPoints: Number(profile.learningPoints || 0),
            learningStreak: Number(profile.learningStreak || 0),
            totalSavedWords: Number(profile.totalSavedWords || 0),
            createdAtMs:
              (profile.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() || nowMs,
          };
        })
      );

      res.json({ ok: true, iamStatus: 'ready', users: rows });
    } catch (err) {
      if (isIamPermissionDenied(err)) {
        res.status(200).json({ ok: false, iamStatus: 'iam_required', users: [] });
        return;
      }
      res.status(500).json({ ok: false, error: 'Failed to list users' });
    }
  });

  app.patch('/api/admin/users/:uid', async (req: Request, res: Response) => {
    const decoded = await verifyBearerToken(req);
    if (!decoded || !(await isVerifiedAdminCaller(decoded))) {
      res.status(403).json({ ok: false, error: 'Forbidden' });
      return;
    }
    if (!adminDb || !adminAuth) {
      res.status(503).json({ ok: false, error: 'Admin SDK unavailable' });
      return;
    }

    const targetUid = String(req.params.uid || '').trim();
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ ok: false, error: 'Invalid UID' });
      return;
    }

    try {
      const targetUserRef = adminDb.doc(`users/${targetUid}`);
      const targetPrivSnap = await adminDb.doc(`users/${targetUid}/private/info`).get();
      const targetEmail = (targetPrivSnap.data() as { email?: string } | undefined)?.email || '';
      const targetSnap = await targetUserRef.get();
      if (!targetSnap.exists) {
        res.status(404).json({ ok: false, error: 'User not found' });
        return;
      }
      const targetData = targetSnap.data() as { role?: string; accountStatus?: string };

      if (isSuperAdminEmail(targetEmail) || targetData.role === 'super_admin') {
        res.status(403).json({
          ok: false,
          error: 'Không thể khóa hoặc hạ quyền Super Admin mặc định.',
        });
        return;
      }

      const body = req.body as { role?: 'user' | 'admin'; accountStatus?: 'active' | 'locked' };
      const updates: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };

      if (body.accountStatus === 'active' || body.accountStatus === 'locked') {
        updates.accountStatus = body.accountStatus;
        await adminAuth.updateUser(targetUid, { disabled: body.accountStatus === 'locked' }).catch(() => {});
      }

      if (body.role === 'admin' || body.role === 'user') {
        updates.role = body.role;
        if (body.role === 'admin') {
          await adminAuth.setCustomUserClaims(targetUid, { admin: true, role: 'admin' }).catch(() => {});
          await adminDb.doc(`admins/${targetUid}`).set(
            {
              uid: targetUid,
              email: targetEmail || 'admin@lookeng',
              role: 'admin',
              protected: false,
              grantedBy: decoded.email || decoded.uid,
              createdAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
        } else {
          await adminAuth.setCustomUserClaims(targetUid, { admin: false, role: 'user' }).catch(() => {});
          await adminDb.doc(`admins/${targetUid}`).delete().catch(() => {});
        }
      }

      await targetUserRef.update(updates);
      await writeImmutableAdminLog({
        actorUid: decoded.uid,
        actorEmail: decoded.email || 'admin',
        action: body.accountStatus ? `user_${body.accountStatus}` : `role_${body.role || 'update'}`,
        targetUid,
        details: JSON.stringify(body),
      });

      res.json({ ok: true });
    } catch (err) {
      if (isIamPermissionDenied(err)) {
        res.status(403).json({ ok: false, iamStatus: 'iam_required', error: 'IAM role required' });
        return;
      }
      res.status(500).json({ ok: false, error: 'Failed to update user' });
    }
  });

  app.delete('/api/admin/users/:uid', async (req: Request, res: Response) => {
    const decoded = await verifyBearerToken(req);
    if (!decoded || !(await isVerifiedAdminCaller(decoded))) {
      res.status(403).json({ ok: false, error: 'Forbidden' });
      return;
    }
    if (!adminDb || !adminAuth) {
      res.status(503).json({ ok: false, error: 'Admin SDK unavailable' });
      return;
    }

    const targetUid = String(req.params.uid || '').trim();
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ ok: false, error: 'Invalid UID' });
      return;
    }

    try {
      const targetUserSnap = await adminDb.doc(`users/${targetUid}`).get();
      const targetPrivSnap = await adminDb.doc(`users/${targetUid}/private/info`).get();
      const targetEmail = (targetPrivSnap.data() as { email?: string } | undefined)?.email || '';
      const targetRole = (targetUserSnap.data() as { role?: string } | undefined)?.role || '';

      if (isSuperAdminEmail(targetEmail) || targetRole === 'super_admin') {
        res.status(403).json({
          ok: false,
          error: 'Không thể xóa tài khoản Super Admin được bảo vệ.',
        });
        return;
      }

      await deleteUserAccountData(targetUid);
      await adminAuth.deleteUser(targetUid).catch(() => {});

      await writeImmutableAdminLog({
        actorUid: decoded.uid,
        actorEmail: decoded.email || 'admin',
        action: 'delete_user',
        targetUid,
        details: `Deleted user ${targetUid}`,
      });

      res.json({ ok: true });
    } catch (err) {
      if (isIamPermissionDenied(err)) {
        res.status(403).json({ ok: false, iamStatus: 'iam_required', error: 'IAM role required' });
        return;
      }
      res.status(500).json({ ok: false, error: 'Failed to delete user' });
    }
  });

  app.post('/api/admin/retention/cleanup', async (req: Request, res: Response) => {
    const decoded = await verifyBearerToken(req);
    if (!decoded || !(await isVerifiedAdminCaller(decoded))) {
      res.status(403).json({ ok: false, error: 'Forbidden' });
      return;
    }
    if (!adminDb) {
      res.status(503).json({ ok: false, error: 'Admin SDK unavailable' });
      return;
    }

    try {
      const nowMs = Date.now();
      const cutoffDay = formatUtcDay(nowMs - RETENTION_MS);

      const expiredSessionsSnap = await adminDb
        .collection('activitySessions')
        .where('expiresAtMs', '<=', nowMs)
        .limit(300)
        .get();
      let deletedExpiredSessions = 0;
      if (!expiredSessionsSnap.empty) {
        const b = adminDb.batch();
        expiredSessionsSnap.docs.forEach((d) => b.delete(d.ref));
        await b.commit();
        deletedExpiredSessions = expiredSessionsSnap.size;
      }

      const expiredErrorsSnap = await adminDb
        .collection('syncErrors')
        .where('expiresAtMs', '<=', nowMs)
        .limit(300)
        .get();
      let deletedExpiredErrors = 0;
      if (!expiredErrorsSnap.empty) {
        const b = adminDb.batch();
        expiredErrorsSnap.docs.forEach((d) => b.delete(d.ref));
        await b.commit();
        deletedExpiredErrors = expiredErrorsSnap.size;
      }

      // Clear stale lastSeenBucket > 7 days
      const usersSnap = await adminDb.collection('users').limit(200).get();
      let clearedStaleLastSeen = 0;
      for (const uDoc of usersSnap.docs) {
        const privRef = adminDb.doc(`users/${uDoc.id}/private/info`);
        const privSnap = await privRef.get();
        if (privSnap.exists) {
          const bucket = String((privSnap.data() as { lastSeenBucket?: string }).lastSeenBucket || '');
          if (bucket && /^\d{4}-\d{2}-\d{2}$/.test(bucket) && bucket < cutoffDay) {
            await privRef.update({ lastSeenBucket: '', updatedAt: FieldValue.serverTimestamp() });
            clearedStaleLastSeen += 1;
          }
        }
      }

      await adminDb.doc('systemMeta/retention').set({
        docId: 'retention',
        lastCleanupAtMs: nowMs,
        deletedExpiredSessions,
        deletedExpiredErrors,
        clearedStaleLastSeen,
        status: 'ok',
        updatedAt: FieldValue.serverTimestamp(),
      });

      await writeImmutableAdminLog({
        actorUid: decoded.uid,
        actorEmail: decoded.email || 'admin',
        action: 'retention_cleanup',
        targetUid: '',
        details: `Cleaned ${deletedExpiredSessions} sessions, ${deletedExpiredErrors} errors, ${clearedStaleLastSeen} stale lastSeen`,
      });

      res.json({
        ok: true,
        deletedExpiredSessions,
        deletedExpiredErrors,
        clearedStaleLastSeen,
      });
    } catch (err) {
      if (isIamPermissionDenied(err)) {
        res.status(403).json({ ok: false, iamStatus: 'iam_required', error: 'IAM role required' });
        return;
      }
      res.status(500).json({ ok: false, error: 'Retention cleanup failed' });
    }
  });
}
