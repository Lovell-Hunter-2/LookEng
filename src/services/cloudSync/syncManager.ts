import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, type AppSettingsRecord, type ListRecord, type ListWordRecord } from '../db';
import { auth, dbFs, handleFirestoreError, OperationType } from '../firebase/config';
import {
  getOrCreateDeviceId,
  getUserSyncMetaLocal,
  saveUserSyncMetaLocal,
  syncDb,
  type SyncOutboxRecord,
} from './syncDatabase';
import {
  appendRecentMutationId,
  buildCloudLearningDayPayload,
  createMutationId,
  fromCloudFavoritePayload,
  fromCloudVocabPayload,
  historyNaturalKey,
  mergeVocabEntries,
  resolveLwwConflict,
  summarizeGuestSnapshot,
  toCloudCustomListPayload,
  toCloudFavoritePayload,
  toCloudHistoryPayload,
  toCloudProgressPayload,
  toCloudSettingsPayload,
  toCloudVocabPayload,
  toSafeDocId,
  type CloudCustomListPayload,
  type CloudFavoritePayload,
  type CloudHistoryPayload,
  type CloudLearningDayPayload,
  type CloudProgressPayload,
  type CloudSettingsPayload,
  type CloudVocabPayload,
  type GuestSnapshotCounts,
  type SyncEntityType,
} from './syncEngineCore';
import type { LearningActivityRecord } from '../../types';

export type CloudSyncStatus =
  | 'guest'
  | 'synced'
  | 'syncing'
  | 'pending'
  | 'offline'
  | 'error'
  | 'locked';

export interface SyncStatusSnapshot {
  status: CloudSyncStatus;
  pendingCount: number;
  lastSyncAt: number | null;
  lastError: string | null;
  guestMerged: boolean;
  lastGuestSummary: GuestSnapshotCounts | null;
}

type SyncListener = (snapshot: SyncStatusSnapshot) => void;

const listeners = new Set<SyncListener>();
let hooksInstalled = false;
let suppressDepth = 0;
let pushDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let syncInFlight: Promise<void> | null = null;
let currentState: SyncStatusSnapshot = {
  status: 'guest',
  pendingCount: 0,
  lastSyncAt: null,
  lastError: null,
  guestMerged: false,
  lastGuestSummary: null,
};

function notify(partial?: Partial<SyncStatusSnapshot>) {
  if (partial) {
    currentState = { ...currentState, ...partial };
  }
  for (const listener of listeners) {
    listener(currentState);
  }
}

export function subscribeSyncStatus(listener: SyncListener): () => void {
  listeners.add(listener);
  listener(currentState);
  return () => {
    listeners.delete(listener);
  };
}

export function getSyncStatusSnapshot(): SyncStatusSnapshot {
  return currentState;
}

export async function runWithSyncSuppressed<T>(fn: () => Promise<T>): Promise<T> {
  suppressDepth += 1;
  try {
    return await fn();
  } finally {
    suppressDepth = Math.max(0, suppressDepth - 1);
  }
}

async function enqueueMutation(
  entityType: SyncEntityType,
  docId: string,
  localId: string,
  deleted = false
): Promise<void> {
  if (suppressDepth > 0) return;
  const uid = auth?.currentUser?.uid;
  if (!uid) return; // Guest edits live cleanly in TraTuDB until sign-in merge

  const deviceId = await getOrCreateDeviceId();
  const meta = await getUserSyncMetaLocal(uid);
  const nextRevision = (meta.lastRevision || 0) + 1;
  const now = Date.now();
  const record: SyncOutboxRecord = {
    key: `${entityType}:${docId}`,
    entityType,
    docId,
    localId,
    deleted,
    mutationId: createMutationId(deviceId),
    revision: nextRevision,
    updatedAt: now,
    queuedAt: now,
  };

  await syncDb.outbox.put(record);
  await saveUserSyncMetaLocal({ ...meta, lastRevision: nextRevision });
  const pendingCount = await syncDb.outbox.count();
  const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
  notify({
    status: isOffline ? 'offline' : 'pending',
    pendingCount,
    lastError: null,
  });

  if (!isOffline) {
    scheduleDebouncedSync(uid);
  }
}

export function scheduleDebouncedSync(uid?: string): void {
  const targetUid = uid || auth?.currentUser?.uid;
  if (!targetUid) return;
  if (pushDebounceTimer) {
    clearTimeout(pushDebounceTimer);
  }
  pushDebounceTimer = setTimeout(() => {
    pushDebounceTimer = null;
    void flushOutboxToCloud(targetUid);
  }, 1500);
}

export function installLocalSyncHooks(): void {
  if (hooksInstalled) return;
  hooksInstalled = true;

  db.vocabEntries.hook('creating', (_pk, obj) => {
    if (suppressDepth > 0 || !obj?.id) return;
    queueMicrotask(() => {
      void enqueueMutation('vocab', toSafeDocId('v', obj.id), obj.id, false);
    });
  });
  db.vocabEntries.hook('updating', (_mods, pk) => {
    if (suppressDepth > 0 || typeof pk !== 'string') return;
    queueMicrotask(() => {
      void enqueueMutation('vocab', toSafeDocId('v', pk), pk, false);
    });
  });
  db.vocabEntries.hook('deleting', (pk) => {
    if (suppressDepth > 0 || typeof pk !== 'string') return;
    queueMicrotask(() => {
      void enqueueMutation('vocab', toSafeDocId('v', pk), pk, true);
    });
  });

  db.favorites.hook('creating', (_pk, obj) => {
    if (suppressDepth > 0 || !obj?.id) return;
    queueMicrotask(() => {
      void enqueueMutation('favorite', toSafeDocId('f', obj.id), obj.id, false);
    });
  });
  db.favorites.hook('updating', (_mods, pk) => {
    if (suppressDepth > 0 || typeof pk !== 'string') return;
    queueMicrotask(() => {
      void enqueueMutation('favorite', toSafeDocId('f', pk), pk, false);
    });
  });
  db.favorites.hook('deleting', (pk) => {
    if (suppressDepth > 0 || typeof pk !== 'string') return;
    queueMicrotask(() => {
      void enqueueMutation('favorite', toSafeDocId('f', pk), pk, true);
    });
  });

  db.history.hook('creating', (_pk, obj) => {
    if (suppressDepth > 0 || !obj?.word) return;
    const nKey = historyNaturalKey(obj);
    queueMicrotask(() => {
      void enqueueMutation('history', toSafeDocId('h', nKey), nKey, false);
    });
  });
  db.history.hook('deleting', (_pk, obj) => {
    if (suppressDepth > 0 || !obj?.word) return;
    const nKey = historyNaturalKey(obj);
    queueMicrotask(() => {
      void enqueueMutation('history', toSafeDocId('h', nKey), nKey, true);
    });
  });

  db.moduleProgress.hook('creating', (_pk, obj) => {
    if (suppressDepth > 0 || !obj?.key) return;
    const pKey = `module:${obj.key}`;
    queueMicrotask(() => {
      void enqueueMutation('progress', toSafeDocId('p', pKey), pKey, false);
    });
  });
  db.moduleProgress.hook('updating', (_mods, pk) => {
    if (suppressDepth > 0 || typeof pk !== 'string') return;
    const pKey = `module:${pk}`;
    queueMicrotask(() => {
      void enqueueMutation('progress', toSafeDocId('p', pKey), pKey, false);
    });
  });

  db.grammarRead.hook('creating', (_pk, obj) => {
    if (suppressDepth > 0 || !obj?.topicId) return;
    const pKey = `grammarRead:${obj.topicId}`;
    queueMicrotask(() => {
      void enqueueMutation('progress', toSafeDocId('p', pKey), pKey, false);
    });
  });

  db.progress.hook('creating', (_pk, obj) => {
    if (suppressDepth > 0 || !obj?.storyId) return;
    const pKey = `storyProgress:${obj.storyId}`;
    queueMicrotask(() => {
      void enqueueMutation('progress', toSafeDocId('p', pKey), pKey, false);
    });
  });
  db.progress.hook('updating', (_mods, pk) => {
    if (suppressDepth > 0 || typeof pk !== 'string') return;
    const pKey = `storyProgress:${pk}`;
    queueMicrotask(() => {
      void enqueueMutation('progress', toSafeDocId('p', pKey), pKey, false);
    });
  });

  db.learningActivities.hook('creating', (_pk, obj) => {
    if (suppressDepth > 0 || !obj?.day) return;
    queueMicrotask(() => {
      void enqueueMutation('learningDay', obj.day, obj.day, false);
    });
  });
  db.stats.hook('creating', (_pk, obj) => {
    if (suppressDepth > 0 || !obj?.day) return;
    queueMicrotask(() => {
      void enqueueMutation('learningDay', obj.day, obj.day, false);
    });
  });
  db.stats.hook('updating', (_mods, pk) => {
    if (suppressDepth > 0 || typeof pk !== 'string') return;
    queueMicrotask(() => {
      void enqueueMutation('learningDay', pk, pk, false);
    });
  });

  db.lists.hook('creating', (_pk, obj) => {
    if (suppressDepth > 0 || !obj?.name) return;
    const docId = toSafeDocId('l', `${obj.name.trim().toLowerCase()}_${obj.createdAt}`);
    queueMicrotask(() => {
      void enqueueMutation('list', docId, `${obj.id ?? obj.name}`, false);
    });
  });
  db.lists.hook('updating', (_mods, _pk, obj) => {
    if (suppressDepth > 0 || !obj?.name) return;
    const docId = toSafeDocId('l', `${obj.name.trim().toLowerCase()}_${obj.createdAt}`);
    queueMicrotask(() => {
      void enqueueMutation('list', docId, `${obj.id ?? obj.name}`, false);
    });
  });
  db.lists.hook('deleting', (_pk, obj) => {
    if (suppressDepth > 0 || !obj?.name) return;
    const docId = toSafeDocId('l', `${obj.name.trim().toLowerCase()}_${obj.createdAt}`);
    queueMicrotask(() => {
      void enqueueMutation('list', docId, `${obj.id ?? obj.name}`, true);
    });
  });

  db.listWords.hook('creating', (_pk, obj) => {
    if (suppressDepth > 0 || !obj?.listId) return;
    queueMicrotask(async () => {
      const list = await db.lists.get(obj.listId);
      if (list) {
        const docId = toSafeDocId('l', `${list.name.trim().toLowerCase()}_${list.createdAt}`);
        await enqueueMutation('list', docId, `${list.id}`, false);
      }
    });
  });
  db.listWords.hook('deleting', (_pk, obj) => {
    if (suppressDepth > 0 || !obj?.listId) return;
    queueMicrotask(async () => {
      const list = await db.lists.get(obj.listId);
      if (list) {
        const docId = toSafeDocId('l', `${list.name.trim().toLowerCase()}_${list.createdAt}`);
        await enqueueMutation('list', docId, `${list.id}`, false);
      }
    });
  });

  db.settings.hook('creating', () => {
    if (suppressDepth > 0) return;
    queueMicrotask(() => {
      void enqueueMutation('settings', 'preferences', 'app', false);
    });
  });
  db.settings.hook('updating', () => {
    if (suppressDepth > 0) return;
    queueMicrotask(() => {
      void enqueueMutation('settings', 'preferences', 'app', false);
    });
  });
}

async function reportSyncErrorToCloud(uid: string, code: string, area: string, message: string) {
  if (!dbFs || !auth?.currentUser || auth.currentUser.uid !== uid) return;
  try {
    const errorId = toSafeDocId('err', `${uid}_${Date.now()}_${Math.random()}`);
    await setDoc(doc(dbFs, 'syncErrors', errorId), {
      errorId,
      uid,
      code: code.slice(0, 64) || 'sync_error',
      area: area.slice(0, 64) || 'outbox',
      message: message.slice(0, 300) || 'Lỗi đồng bộ',
      expiresAtMs: Date.now() + 7 * 86400_000,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Best-effort diagnostics only
  }
}

async function computeLearningAggregateCounters() {
  const [vocabList, activities, statsList] = await Promise.all([
    db.vocabEntries.toArray(),
    db.learningActivities.toArray(),
    db.stats.toArray(),
  ]);
  const totalSavedWords = vocabList.length;
  const totalReviewedCards = vocabList.reduce((acc, v) => acc + (v.reviewCount || 0), 0);
  const dayPoints = new Map<string, number>();
  for (const a of activities) {
    dayPoints.set(a.day, (dayPoints.get(a.day) || 0) + a.points);
  }
  const activeDaySet = new Set<string>(Array.from(dayPoints.keys()));
  for (const s of statsList) {
    if (s.reviewed > 0) activeDaySet.add(s.day);
  }
  const learningPoints = Array.from(dayPoints.values()).reduce((a, b) => a + b, 0);

  const sortedDays = Array.from(activeDaySet).sort();
  let learningStreak = 0;
  if (sortedDays.length > 0) {
    const today = new Date().toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 86400_000).toISOString().slice(0, 10);
    let cursor = sortedDays.includes(today)
      ? today
      : sortedDays.includes(yesterday)
        ? yesterday
        : null;
    while (cursor && activeDaySet.has(cursor)) {
      learningStreak += 1;
      const d = new Date(`${cursor}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() - 1);
      cursor = d.toISOString().slice(0, 10);
    }
  }

  return {
    learningStreak,
    learningPoints,
    totalSavedWords,
    totalReviewedCards,
    activeDaysCount: activeDaySet.size,
  };
}

export async function updateUserAggregateProfile(uid: string, revision: number): Promise<void> {
  if (!dbFs || !auth?.currentUser || auth.currentUser.uid !== uid) return;
  const counters = await computeLearningAggregateCounters();
  const userRef = doc(dbFs, 'users', uid);
  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      const u = auth.currentUser;
      const safeDisplayName = (
        u.displayName ||
        (u.isAnonymous ? 'Tài khoản ẩn danh' : u.email?.split('@')[0] || 'LookEng User')
      ).slice(0, 120);
      await setDoc(userRef, {
        uid,
        displayName: safeDisplayName,
        photoURL: (u.photoURL || '').slice(0, 512),
        role: 'user',
        accountStatus: 'active',
        ...counters,
        revision,
        lastSyncAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userRef, {
        ...counters,
        revision,
        lastSyncAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }
}

async function resolveOutboxPayloads(uid: string, items: SyncOutboxRecord[]) {
  const ops: Array<{
    outboxKey: string;
    ref: ReturnType<typeof doc>;
    data: Record<string, unknown>;
    mutationId: string;
    revision: number;
  }> = [];

  for (const item of items) {
    if (item.entityType === 'vocab') {
      const local = await db.vocabEntries.get(item.localId);
      if (local && !item.deleted) {
        const ref = doc(dbFs!, 'users', uid, 'vocab', item.docId);
        const existingSnap = await getDoc(ref);
        const payload = toCloudVocabPayload(uid, local, item.revision, item.mutationId, false);
        ops.push({
          outboxKey: item.key,
          ref,
          data: {
            ...payload,
            createdAt: existingSnap.exists()
              ? (existingSnap.data().createdAt ?? serverTimestamp())
              : serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          mutationId: item.mutationId,
          revision: item.revision,
        });
      } else if (item.deleted) {
        const ref = doc(dbFs!, 'users', uid, 'vocab', item.docId);
        const existingSnap = await getDoc(ref);
        if (existingSnap.exists()) {
          ops.push({
            outboxKey: item.key,
            ref,
            data: {
              ...(existingSnap.data() as Record<string, unknown>),
              deleted: true,
              clientUpdatedAt: item.updatedAt,
              revision: item.revision,
              mutationId: item.mutationId,
              updatedAt: serverTimestamp(),
            },
            mutationId: item.mutationId,
            revision: item.revision,
          });
        }
      }
    } else if (item.entityType === 'favorite') {
      const local = await db.favorites.get(item.localId);
      const ref = doc(dbFs!, 'users', uid, 'favorites', item.docId);
      const existingSnap = await getDoc(ref);
      if (local && !item.deleted) {
        const payload = toCloudFavoritePayload(uid, local, item.revision, item.mutationId, false);
        ops.push({
          outboxKey: item.key,
          ref,
          data: {
            ...payload,
            createdAt: existingSnap.exists()
              ? (existingSnap.data().createdAt ?? serverTimestamp())
              : serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          mutationId: item.mutationId,
          revision: item.revision,
        });
      } else if (item.deleted && existingSnap.exists()) {
        ops.push({
          outboxKey: item.key,
          ref,
          data: {
            ...(existingSnap.data() as Record<string, unknown>),
            deleted: true,
            clientUpdatedAt: item.updatedAt,
            revision: item.revision,
            mutationId: item.mutationId,
            updatedAt: serverTimestamp(),
          },
          mutationId: item.mutationId,
          revision: item.revision,
        });
      }
    } else if (item.entityType === 'history') {
      const allHistory = await db.history.toArray();
      const matched = allHistory.find((h) => historyNaturalKey(h) === item.localId);
      const ref = doc(dbFs!, 'users', uid, 'history', item.docId);
      const existingSnap = await getDoc(ref);
      if (matched && !item.deleted) {
        const payload = toCloudHistoryPayload(uid, matched, item.revision, item.mutationId, false);
        ops.push({
          outboxKey: item.key,
          ref,
          data: {
            ...payload,
            createdAt: existingSnap.exists()
              ? (existingSnap.data().createdAt ?? serverTimestamp())
              : serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          mutationId: item.mutationId,
          revision: item.revision,
        });
      } else if (item.deleted && existingSnap.exists()) {
        ops.push({
          outboxKey: item.key,
          ref,
          data: {
            ...(existingSnap.data() as Record<string, unknown>),
            deleted: true,
            clientUpdatedAt: item.updatedAt,
            revision: item.revision,
            mutationId: item.mutationId,
            updatedAt: serverTimestamp(),
          },
          mutationId: item.mutationId,
          revision: item.revision,
        });
      }
    } else if (item.entityType === 'progress') {
      const ref = doc(dbFs!, 'users', uid, 'progress', item.docId);
      const existingSnap = await getDoc(ref);
      let payload: CloudProgressPayload | null = null;
      if (item.localId.startsWith('module:')) {
        const rec = await db.moduleProgress.get(item.localId.replace(/^module:/, ''));
        if (rec) payload = toCloudProgressPayload(uid, { kind: 'module', record: rec }, item.revision, item.mutationId, item.deleted);
      } else if (item.localId.startsWith('grammarRead:')) {
        const rec = await db.grammarRead.get(item.localId.replace(/^grammarRead:/, ''));
        if (rec) payload = toCloudProgressPayload(uid, { kind: 'grammar', record: rec }, item.revision, item.mutationId, item.deleted);
      } else if (item.localId.startsWith('storyProgress:')) {
        const rec = await db.progress.get(item.localId.replace(/^storyProgress:/, ''));
        if (rec) payload = toCloudProgressPayload(uid, { kind: 'story', record: rec }, item.revision, item.mutationId, item.deleted);
      }
      if (payload) {
        ops.push({
          outboxKey: item.key,
          ref,
          data: {
            ...payload,
            createdAt: existingSnap.exists()
              ? (existingSnap.data().createdAt ?? serverTimestamp())
              : serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          mutationId: item.mutationId,
          revision: item.revision,
        });
      }
    } else if (item.entityType === 'learningDay') {
      const day = item.docId;
      const [localActs, localStat] = await Promise.all([
        db.learningActivities.where('day').equals(day).toArray(),
        db.stats.get(day),
      ]);
      const ref = doc(dbFs!, 'users', uid, 'learningDays', day);
      const existingSnap = await getDoc(ref);
      const remoteData = existingSnap.exists()
        ? (existingSnap.data() as CloudLearningDayPayload)
        : null;
      const payload = buildCloudLearningDayPayload(
        uid,
        day,
        localActs,
        remoteData?.activities || [],
        localStat,
        remoteData?.reviewed || 0,
        item.revision,
        item.mutationId
      );
      ops.push({
        outboxKey: item.key,
        ref,
        data: {
          ...payload,
          createdAt: existingSnap.exists()
            ? (existingSnap.data().createdAt ?? serverTimestamp())
            : serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        mutationId: item.mutationId,
        revision: item.revision,
      });
    } else if (item.entityType === 'list') {
      const allLists = await db.lists.toArray();
      const matched = allLists.find(
        (l) => toSafeDocId('l', `${l.name.trim().toLowerCase()}_${l.createdAt}`) === item.docId
      );
      const ref = doc(dbFs!, 'users', uid, 'lists', item.docId);
      const existingSnap = await getDoc(ref);
      if (matched && matched.id !== undefined && !item.deleted) {
        const words = await db.listWords.where('listId').equals(matched.id).toArray();
        const payload = toCloudCustomListPayload(
          uid,
          matched,
          words,
          item.revision,
          item.mutationId,
          false
        );
        ops.push({
          outboxKey: item.key,
          ref,
          data: {
            ...payload,
            createdAt: existingSnap.exists()
              ? (existingSnap.data().createdAt ?? serverTimestamp())
              : serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          mutationId: item.mutationId,
          revision: item.revision,
        });
      } else if (item.deleted && existingSnap.exists()) {
        ops.push({
          outboxKey: item.key,
          ref,
          data: {
            ...(existingSnap.data() as Record<string, unknown>),
            deleted: true,
            clientUpdatedAt: item.updatedAt,
            revision: item.revision,
            mutationId: item.mutationId,
            updatedAt: serverTimestamp(),
          },
          mutationId: item.mutationId,
          revision: item.revision,
        });
      }
    } else if (item.entityType === 'settings') {
      const settings = await db.settings.get('app');
      if (settings) {
        const ref = doc(dbFs!, 'users', uid, 'settings', 'preferences');
        const existingSnap = await getDoc(ref);
        const payload = toCloudSettingsPayload(uid, settings, item.revision, item.mutationId);
        ops.push({
          outboxKey: item.key,
          ref,
          data: {
            ...payload,
            createdAt: existingSnap.exists()
              ? (existingSnap.data().createdAt ?? serverTimestamp())
              : serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          mutationId: item.mutationId,
          revision: item.revision,
        });
      }
    }
  }

  return ops;
}

export async function flushOutboxToCloud(uid: string): Promise<void> {
  if (!dbFs || !auth?.currentUser || auth.currentUser.uid !== uid) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const pendingCount = await syncDb.outbox.count();
    notify({ status: 'offline', pendingCount });
    return;
  }
  if (syncInFlight) return syncInFlight;

  syncInFlight = (async () => {
    const items = await syncDb.outbox.orderBy('queuedAt').limit(80).toArray();
    if (items.length === 0) {
      const meta = await getUserSyncMetaLocal(uid);
      notify({
        status: 'synced',
        pendingCount: 0,
        lastSyncAt: meta.lastSyncAt || Date.now(),
        lastError: null,
      });
      return;
    }

    notify({ status: 'syncing', pendingCount: items.length, lastError: null });

    try {
      const ops = await resolveOutboxPayloads(uid, items);
      const localMeta = await getUserSyncMetaLocal(uid);
      let recentIds = localMeta.recentMutationIds || [];
      let maxRev = localMeta.lastRevision || 0;

      // Commit in safe batches of <= 35 writes
      for (let i = 0; i < ops.length; i += 35) {
        const chunk = ops.slice(i, i + 35);
        const batch = writeBatch(dbFs!);
        for (const op of chunk) {
          batch.set(op.ref, op.data);
          recentIds = appendRecentMutationId(recentIds, op.mutationId, 20);
          maxRev = Math.max(maxRev, op.revision);
        }
        await batch.commit();
      }

      // Remove only processed outbox items after commit confirmed
      await syncDb.outbox.bulkDelete(items.map((it) => it.key));

      const syncMetaRef = doc(dbFs!, 'users', uid, 'syncMeta', 'state');
      const syncMetaSnap = await getDoc(syncMetaRef);
      const deviceId = await getOrCreateDeviceId();
      await setDoc(syncMetaRef, {
        uid,
        deviceId,
        guestMerged: Boolean(localMeta.guestMerged ?? true),
        lastRevision: maxRev,
        recentMutationIds: recentIds,
        createdAt: syncMetaSnap.exists()
          ? (syncMetaSnap.data().createdAt ?? serverTimestamp())
          : serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await updateUserAggregateProfile(uid, maxRev);

      const now = Date.now();
      await saveUserSyncMetaLocal({
        ...localMeta,
        guestMerged: true,
        lastRevision: maxRev,
        lastSyncAt: now,
        recentMutationIds: recentIds,
      });

      const remaining = await syncDb.outbox.count();
      notify({
        status: remaining > 0 ? 'pending' : 'synced',
        pendingCount: remaining,
        lastSyncAt: now,
        lastError: null,
        guestMerged: true,
      });

      if (remaining > 0) {
        scheduleDebouncedSync(uid);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Đồng bộ đám mây thất bại';
      const pendingCount = await syncDb.outbox.count();
      const offline = typeof navigator !== 'undefined' && !navigator.onLine;
      notify({
        status: offline ? 'offline' : 'error',
        pendingCount,
        lastError: offline ? 'Đang ngoại tuyến — chờ có mạng để đồng bộ.' : message,
      });
      if (!offline) {
        await reportSyncErrorToCloud(uid, 'outbox_commit_failed', 'syncManager', message);
      }
    }
  })();

  try {
    await syncInFlight;
  } finally {
    syncInFlight = null;
  }
}

export async function performGuestMergeAndCloudSync(uid: string): Promise<void> {
  if (!dbFs || !auth?.currentUser || auth.currentUser.uid !== uid) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const pendingCount = await syncDb.outbox.count();
    notify({ status: 'offline', pendingCount });
    return;
  }

  notify({ status: 'syncing', lastError: null });

  try {
    const deviceId = await getOrCreateDeviceId();
    const localMeta = await getUserSyncMetaLocal(uid);
    const syncMetaRef = doc(dbFs, 'users', uid, 'syncMeta', 'state');
    const syncMetaSnap = await getDoc(syncMetaRef);
    const remoteMeta = syncMetaSnap.exists()
      ? (syncMetaSnap.data() as { guestMerged?: boolean; lastRevision?: number; recentMutationIds?: string[] })
      : null;

    // 1. Read local guest snapshot safely (non-destructive)
    const [
      localVocab,
      localFavs,
      localHistory,
      localLists,
      localListWords,
      localGrammarRead,
      localStoryProgress,
      localModuleProgress,
      localActivities,
      localStats,
      localSettings,
    ] = await Promise.all([
      db.vocabEntries.toArray(),
      db.favorites.toArray(),
      db.history.toArray(),
      db.lists.toArray(),
      db.listWords.toArray(),
      db.grammarRead.toArray(),
      db.progress.toArray(),
      db.moduleProgress.toArray(),
      db.learningActivities.toArray(),
      db.stats.toArray(),
      db.settings.get('app'),
    ]);

    const guestSummary = summarizeGuestSnapshot({
      vocab: localVocab,
      favorites: localFavs,
      history: localHistory,
      lists: localLists,
      learningActivities: localActivities,
      progressCount: localGrammarRead.length + localStoryProgress.length + localModuleProgress.length,
    });

    // 2. Pull cloud collections (bounded queries with explicit uid equality required by Firestore Rules)
    const [
      remoteVocabSnap,
      remoteFavSnap,
      remoteHistorySnap,
      remoteProgressSnap,
      remoteDaysSnap,
      remoteListsSnap,
      remoteSettingsSnap,
    ] = await Promise.all([
      getDocs(query(collection(dbFs, 'users', uid, 'vocab'), where('uid', '==', uid), limit(500))),
      getDocs(query(collection(dbFs, 'users', uid, 'favorites'), where('uid', '==', uid), limit(500))),
      getDocs(query(collection(dbFs, 'users', uid, 'history'), where('uid', '==', uid), limit(500))),
      getDocs(query(collection(dbFs, 'users', uid, 'progress'), where('uid', '==', uid), limit(500))),
      getDocs(query(collection(dbFs, 'users', uid, 'learningDays'), where('uid', '==', uid), limit(500))),
      getDocs(query(collection(dbFs, 'users', uid, 'lists'), where('uid', '==', uid), limit(200))),
      getDoc(doc(dbFs, 'users', uid, 'settings', 'preferences')),
    ]);

    let revision = Math.max(localMeta.lastRevision || 0, remoteMeta?.lastRevision || 0);
    let recentIds = (remoteMeta?.recentMutationIds || localMeta.recentMutationIds || []).slice(-20);

    const remoteVocabMap = new Map<string, CloudVocabPayload & { createdAt?: unknown }>();
    remoteVocabSnap.forEach((d) => {
      const data = d.data() as CloudVocabPayload & { createdAt?: unknown };
      remoteVocabMap.set(data.entryId, data);
    });

    const remoteFavMap = new Map<string, CloudFavoritePayload & { createdAt?: unknown }>();
    remoteFavSnap.forEach((d) => {
      const data = d.data() as CloudFavoritePayload & { createdAt?: unknown };
      remoteFavMap.set(data.favId, data);
    });

    const remoteHistoryMap = new Map<string, CloudHistoryPayload & { createdAt?: unknown }>();
    remoteHistorySnap.forEach((d) => {
      const data = d.data() as CloudHistoryPayload & { createdAt?: unknown };
      remoteHistoryMap.set(data.docId, data);
    });

    const remoteProgressMap = new Map<string, CloudProgressPayload & { createdAt?: unknown }>();
    remoteProgressSnap.forEach((d) => {
      const data = d.data() as CloudProgressPayload & { createdAt?: unknown };
      remoteProgressMap.set(data.progressKey, data);
    });

    const remoteDaysMap = new Map<string, CloudLearningDayPayload & { createdAt?: unknown }>();
    remoteDaysSnap.forEach((d) => {
      const data = d.data() as CloudLearningDayPayload & { createdAt?: unknown };
      remoteDaysMap.set(data.day, data);
    });

    const remoteListsMap = new Map<string, CloudCustomListPayload & { createdAt?: unknown }>();
    remoteListsSnap.forEach((d) => {
      const data = d.data() as CloudCustomListPayload & { createdAt?: unknown };
      remoteListsMap.set(data.docId, data);
    });

    // 3. Prepare writes to Cloud FIRST (never wipe local before confirmed cloud commit!)
    const cloudWrites: Array<{ ref: ReturnType<typeof doc>; data: Record<string, unknown> }> = [];
    const mergedVocabForLocal: typeof localVocab = [];

    for (const lv of localVocab) {
      const rv = remoteVocabMap.get(lv.id);
      if (!rv) {
        revision += 1;
        const mId = createMutationId(deviceId);
        recentIds = appendRecentMutationId(recentIds, mId, 20);
        const payload = toCloudVocabPayload(uid, lv, revision, mId, false);
        cloudWrites.push({
          ref: doc(dbFs, 'users', uid, 'vocab', payload.docId),
          data: { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
        });
      } else if (!rv.deleted) {
        const merged = mergeVocabEntries(lv, rv);
        mergedVocabForLocal.push(merged);
        if (merged.updatedAt > rv.clientUpdatedAt || merged.reviewCount > rv.reviewCount) {
          revision += 1;
          const mId = createMutationId(deviceId);
          recentIds = appendRecentMutationId(recentIds, mId, 20);
          const payload = toCloudVocabPayload(uid, merged, revision, mId, false);
          cloudWrites.push({
            ref: doc(dbFs, 'users', uid, 'vocab', payload.docId),
            data: {
              ...payload,
              createdAt: rv.createdAt ?? serverTimestamp(),
              updatedAt: serverTimestamp(),
            },
          });
        }
      } else {
        // Tombstone check
        const winner = resolveLwwConflict(lv.updatedAt, revision, rv.clientUpdatedAt, rv.revision);
        if (winner === 'local') {
          revision += 1;
          const mId = createMutationId(deviceId);
          recentIds = appendRecentMutationId(recentIds, mId, 20);
          const payload = toCloudVocabPayload(uid, lv, revision, mId, false);
          cloudWrites.push({
            ref: doc(dbFs, 'users', uid, 'vocab', payload.docId),
            data: {
              ...payload,
              createdAt: rv.createdAt ?? serverTimestamp(),
              updatedAt: serverTimestamp(),
            },
          });
        }
      }
    }

    for (const lf of localFavs) {
      const rf = remoteFavMap.get(lf.id);
      if (!rf) {
        revision += 1;
        const mId = createMutationId(deviceId);
        recentIds = appendRecentMutationId(recentIds, mId, 20);
        const payload = toCloudFavoritePayload(uid, lf, revision, mId, false);
        cloudWrites.push({
          ref: doc(dbFs, 'users', uid, 'favorites', payload.docId),
          data: { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
        });
      }
    }

    for (const lh of localHistory) {
      const key = historyNaturalKey(lh);
      const docId = toSafeDocId('h', key);
      if (!remoteHistoryMap.has(docId)) {
        revision += 1;
        const mId = createMutationId(deviceId);
        recentIds = appendRecentMutationId(recentIds, mId, 20);
        const payload = toCloudHistoryPayload(uid, lh, revision, mId, false);
        cloudWrites.push({
          ref: doc(dbFs, 'users', uid, 'history', payload.docId),
          data: { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
        });
      }
    }

    for (const mp of localModuleProgress) {
      const pKey = `module:${mp.key}`;
      const rp = remoteProgressMap.get(pKey);
      if (!rp || mp.updatedAt > rp.clientUpdatedAt) {
        revision += 1;
        const mId = createMutationId(deviceId);
        recentIds = appendRecentMutationId(recentIds, mId, 20);
        const payload = toCloudProgressPayload(uid, { kind: 'module', record: mp }, revision, mId, false);
        cloudWrites.push({
          ref: doc(dbFs, 'users', uid, 'progress', payload.docId),
          data: {
            ...payload,
            createdAt: rp?.createdAt ?? serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
      }
    }

    for (const gr of localGrammarRead) {
      const pKey = `grammarRead:${gr.topicId}`;
      const rp = remoteProgressMap.get(pKey);
      if (!rp) {
        revision += 1;
        const mId = createMutationId(deviceId);
        recentIds = appendRecentMutationId(recentIds, mId, 20);
        const payload = toCloudProgressPayload(uid, { kind: 'grammar', record: gr }, revision, mId, false);
        cloudWrites.push({
          ref: doc(dbFs, 'users', uid, 'progress', payload.docId),
          data: { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
        });
      }
    }

    for (const sp of localStoryProgress) {
      const pKey = `storyProgress:${sp.storyId}`;
      const rp = remoteProgressMap.get(pKey);
      if (!rp || sp.updatedAt > rp.clientUpdatedAt) {
        revision += 1;
        const mId = createMutationId(deviceId);
        recentIds = appendRecentMutationId(recentIds, mId, 20);
        const payload = toCloudProgressPayload(uid, { kind: 'story', record: sp }, revision, mId, false);
        cloudWrites.push({
          ref: doc(dbFs, 'users', uid, 'progress', payload.docId),
          data: {
            ...payload,
            createdAt: rp?.createdAt ?? serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
      }
    }

    const daySet = new Set<string>();
    const actsByDay = new Map<string, LearningActivityRecord[]>();
    for (const a of localActivities) {
      daySet.add(a.day);
      const list = actsByDay.get(a.day) || [];
      list.push(a);
      actsByDay.set(a.day, list);
    }
    const statByDay = new Map(localStats.map((s) => [s.day, s]));
    for (const s of localStats) daySet.add(s.day);

    for (const day of daySet) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
      const remoteDay = remoteDaysMap.get(day);
      const localDayActs = actsByDay.get(day) || [];
      const payload = buildCloudLearningDayPayload(
        uid,
        day,
        localDayActs,
        remoteDay?.activities || [],
        statByDay.get(day),
        remoteDay?.reviewed || 0,
        ++revision,
        createMutationId(deviceId)
      );
      if (
        !remoteDay ||
        payload.actionCount > remoteDay.actionCount ||
        payload.reviewed > remoteDay.reviewed
      ) {
        cloudWrites.push({
          ref: doc(dbFs, 'users', uid, 'learningDays', day),
          data: {
            ...payload,
            createdAt: remoteDay?.createdAt ?? serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
      }
    }

    const wordsByList = new Map<number, ListWordRecord[]>();
    for (const w of localListWords) {
      const arr = wordsByList.get(w.listId) || [];
      arr.push(w);
      wordsByList.set(w.listId, arr);
    }
    for (const list of localLists) {
      const docId = toSafeDocId('l', `${list.name.trim().toLowerCase()}_${list.createdAt}`);
      const remoteList = remoteListsMap.get(docId);
      const words = list.id !== undefined ? wordsByList.get(list.id) || [] : [];
      if (!remoteList || words.length > remoteList.words.length) {
        revision += 1;
        const mId = createMutationId(deviceId);
        recentIds = appendRecentMutationId(recentIds, mId, 20);
        const payload = toCloudCustomListPayload(uid, list, words, revision, mId, false);
        cloudWrites.push({
          ref: doc(dbFs, 'users', uid, 'lists', payload.docId),
          data: {
            ...payload,
            createdAt: remoteList?.createdAt ?? serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
      }
    }

    if (localSettings && !remoteSettingsSnap.exists()) {
      revision += 1;
      const mId = createMutationId(deviceId);
      recentIds = appendRecentMutationId(recentIds, mId, 20);
      const payload = toCloudSettingsPayload(uid, localSettings, revision, mId);
      cloudWrites.push({
        ref: doc(dbFs, 'users', uid, 'settings', 'preferences'),
        data: { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
      });
    }

    // 4. Commit all guest/merged writes to Firestore in chunks
    for (let i = 0; i < cloudWrites.length; i += 35) {
      const chunk = cloudWrites.slice(i, i + 35);
      const batch = writeBatch(dbFs);
      for (const op of chunk) {
        batch.set(op.ref, op.data);
      }
      await batch.commit();
    }

    // 5. ONLY after confirmed cloud commit, apply remote additions & merges into local TraTuDB!
    await runWithSyncSuppressed(async () => {
      await db.transaction(
        'rw',
        [
          db.vocabEntries,
          db.favorites,
          db.history,
          db.moduleProgress,
          db.grammarRead,
          db.progress,
          db.learningActivities,
          db.stats,
          db.lists,
          db.listWords,
          db.settings,
        ],
        async () => {
          if (mergedVocabForLocal.length > 0) {
            await db.vocabEntries.bulkPut(mergedVocabForLocal);
          }

          const localVocabIds = new Set(localVocab.map((v) => v.id));
          for (const rv of remoteVocabMap.values()) {
            if (!rv.deleted && !localVocabIds.has(rv.entryId)) {
              await db.vocabEntries.put(fromCloudVocabPayload(rv));
            }
          }

          const localFavIds = new Set(localFavs.map((f) => f.id));
          for (const rf of remoteFavMap.values()) {
            if (!rf.deleted && !localFavIds.has(rf.favId)) {
              await db.favorites.put(fromCloudFavoritePayload(rf));
            }
          }

          const localHistoryKeys = new Set(localHistory.map((h) => historyNaturalKey(h)));
          for (const rh of remoteHistoryMap.values()) {
            const key = historyNaturalKey({
              word: rh.word,
              lang: rh.lang,
              type: rh.recordType,
              searchedAt: rh.searchedAt,
            });
            if (!rh.deleted && !localHistoryKeys.has(key)) {
              await db.history.add({
                word: rh.word,
                lang: rh.lang,
                type: rh.recordType,
                searchedAt: rh.searchedAt,
              });
            }
          }

          for (const rp of remoteProgressMap.values()) {
            if (rp.deleted) continue;
            if (rp.kind === 'module') {
              const rawKey = `${rp.module}:${rp.itemId}`;
              await db.moduleProgress.put({
                key: rawKey,
                module: rp.module as 'grammar',
                itemId: rp.itemId,
                completed: rp.completed,
                score: rp.score,
                updatedAt: rp.clientUpdatedAt,
              });
            } else if (rp.kind === 'grammar') {
              await db.grammarRead.put({
                topicId: rp.itemId,
                readAt: rp.clientUpdatedAt,
              });
            } else if (rp.kind === 'story') {
              await db.progress.put({
                storyId: rp.itemId,
                paragraphIndex: rp.paragraphIndex || 0,
                updatedAt: rp.clientUpdatedAt,
              });
            }
          }

          for (const rDay of remoteDaysMap.values()) {
            const existingStat = await db.stats.get(rDay.day);
            if (!existingStat || rDay.reviewed > existingStat.reviewed) {
              await db.stats.put({ day: rDay.day, reviewed: rDay.reviewed });
            }
            for (const act of rDay.activities) {
              await db.learningActivities.put({
                id: act.id,
                day: rDay.day,
                activityType: act.activityType,
                category: act.category,
                dedupKey: act.dedupKey,
                points: act.points,
                label: act.label,
                createdAt: act.createdAt,
              });
            }
          }

          const localListByDocId = new Map<string, ListRecord>();
          for (const ll of localLists) {
            localListByDocId.set(
              toSafeDocId('l', `${ll.name.trim().toLowerCase()}_${ll.createdAt}`),
              ll
            );
          }
          for (const rl of remoteListsMap.values()) {
            if (rl.deleted) continue;
            let localList = localListByDocId.get(rl.docId);
            let targetListId = localList?.id;
            if (!localList) {
              targetListId = await db.lists.add({
                name: rl.name,
                createdAt: rl.clientCreatedAt,
              });
              localList = { id: targetListId, name: rl.name, createdAt: rl.clientCreatedAt };
            }
            if (targetListId !== undefined) {
              const existingWords = await db.listWords.where('listId').equals(targetListId).toArray();
              const existingSet = new Set(existingWords.map((w) => w.word.trim().toLowerCase()));
              for (const rw of rl.words) {
                if (!existingSet.has(rw.word.trim().toLowerCase())) {
                  await db.listWords.add({
                    listId: targetListId,
                    word: rw.word,
                    meaningVi: rw.meaningVi,
                    notes: rw.notes,
                    addedAt: rw.addedAt,
                  });
                }
              }
            }
          }

          if (remoteSettingsSnap.exists() && localSettings) {
            const rs = remoteSettingsSnap.data() as CloudSettingsPayload;
            if (rs.revision > (localMeta.lastRevision || 0)) {
              const mergedSettings: AppSettingsRecord = {
                key: 'app',
                theme: rs.theme,
                lastDictTab: rs.lastDictTab,
                defaultDictTab: rs.defaultDictTab,
                fontSize: rs.fontSize,
                reduceMotion: rs.reduceMotion,
                aiOrder: rs.aiOrder,
              };
              await db.settings.put(mergedSettings);
            }
          }
        }
      );
    });

    // 6. Save syncMeta checkpoint and aggregate user counters
    await setDoc(syncMetaRef, {
      uid,
      deviceId,
      guestMerged: true,
      lastRevision: revision,
      recentMutationIds: recentIds,
      createdAt: syncMetaSnap.exists()
        ? (syncMetaSnap.data().createdAt ?? serverTimestamp())
        : serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await updateUserAggregateProfile(uid, revision);

    const now = Date.now();
    await syncDb.outbox.clear();
    await saveUserSyncMetaLocal({
      key: `uid:${uid}`,
      uid,
      guestMerged: true,
      lastRevision: revision,
      lastSyncAt: now,
      recentMutationIds: recentIds,
    });

    notify({
      status: 'synced',
      pendingCount: 0,
      lastSyncAt: now,
      lastError: null,
      guestMerged: true,
      lastGuestSummary: guestSummary.total > 0 ? guestSummary : null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Hợp nhất & đồng bộ dữ liệu thất bại';
    const pendingCount = await syncDb.outbox.count();
    notify({
      status: 'error',
      pendingCount,
      lastError: message,
    });
    await reportSyncErrorToCloud(uid, 'guest_merge_failed', 'syncManager', message);
  }
}

export async function clearAllLocalAccountSyncState(): Promise<void> {
  await syncDb.outbox.clear();
  notify({
    status: 'guest',
    pendingCount: 0,
    lastSyncAt: null,
    lastError: null,
    guestMerged: false,
    lastGuestSummary: null,
  });
}

export function markSyncStatusGuest(): void {
  notify({
    status: 'guest',
    pendingCount: 0,
    lastError: null,
  });
}

export function markSyncStatusLocked(): void {
  notify({
    status: 'locked',
    lastError: 'Tài khoản hiện đang bị khóa. Dữ liệu cục bộ vẫn được giữ nguyên trên thiết bị.',
  });
}

export function markSyncStatusOffline(): void {
  void syncDb.outbox.count().then((pendingCount) => {
    notify({
      status: 'offline',
      pendingCount,
    });
  });
}
