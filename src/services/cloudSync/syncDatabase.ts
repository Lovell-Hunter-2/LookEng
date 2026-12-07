import Dexie, { type Table } from 'dexie';
import type { SyncEntityType } from './syncEngineCore';

export interface SyncOutboxRecord {
  key: string; // `${entityType}:${docId}`
  entityType: SyncEntityType;
  docId: string;
  localId: string;
  deleted: boolean;
  mutationId: string;
  revision: number;
  updatedAt: number;
  queuedAt: number;
}

export interface SyncMetaLocalRecord {
  key: string; // 'device' | `uid:${uid}`
  deviceId?: string;
  uid?: string;
  guestMerged?: boolean;
  lastRevision?: number;
  lastSyncAt?: number;
  recentMutationIds?: string[];
}

export class LookEngSyncDatabase extends Dexie {
  outbox!: Table<SyncOutboxRecord, string>;
  meta!: Table<SyncMetaLocalRecord, string>;

  constructor() {
    super('LookEngSyncDB');
    this.version(1).stores({
      outbox: '&key, entityType, updatedAt, queuedAt',
      meta: '&key',
    });
  }
}

export const syncDb = new LookEngSyncDatabase();

export async function getOrCreateDeviceId(): Promise<string> {
  const existing = await syncDb.meta.get('device');
  if (existing?.deviceId) return existing.deviceId;
  const created = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  await syncDb.meta.put({ key: 'device', deviceId: created });
  return created;
}

export async function getUserSyncMetaLocal(uid: string): Promise<SyncMetaLocalRecord> {
  const existing = await syncDb.meta.get(`uid:${uid}`);
  if (existing) return existing;
  return {
    key: `uid:${uid}`,
    uid,
    guestMerged: false,
    lastRevision: 0,
    recentMutationIds: [],
  };
}

export async function saveUserSyncMetaLocal(record: SyncMetaLocalRecord): Promise<void> {
  await syncDb.meta.put(record);
}
