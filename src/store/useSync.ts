import { create } from 'zustand';
import {
  clearAllLocalAccountSyncState,
  flushOutboxToCloud,
  getSyncStatusSnapshot,
  installLocalSyncHooks,
  markSyncStatusGuest,
  markSyncStatusLocked,
  markSyncStatusOffline,
  performGuestMergeAndCloudSync,
  subscribeSyncStatus,
  type CloudSyncStatus,
} from '../services/cloudSync/syncManager';
import type { GuestSnapshotCounts } from '../services/cloudSync/syncEngineCore';
import { useAuth } from './useAuth';

interface SyncStoreState {
  status: CloudSyncStatus;
  pendingCount: number;
  lastSyncAt: number | null;
  lastError: string | null;
  guestMerged: boolean;
  lastGuestSummary: GuestSnapshotCounts | null;
  initialized: boolean;
  initSync: () => () => void;
  syncNow: () => Promise<void>;
  onSignedIn: (uid: string, isLocked: boolean) => Promise<void>;
  onSignedOut: () => Promise<void>;
}

export const useSync = create<SyncStoreState>((set) => ({
  ...getSyncStatusSnapshot(),
  initialized: false,

  initSync: () => {
    installLocalSyncHooks();
    const unsub = subscribeSyncStatus((snap) => {
      set({
        status: snap.status,
        pendingCount: snap.pendingCount,
        lastSyncAt: snap.lastSyncAt,
        lastError: snap.lastError,
        guestMerged: snap.guestMerged,
        lastGuestSummary: snap.lastGuestSummary,
      });
    });
    set({ initialized: true });
    return unsub;
  },

  onSignedIn: async (uid: string, isLocked: boolean) => {
    installLocalSyncHooks();
    if (isLocked) {
      markSyncStatusLocked();
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      markSyncStatusOffline();
      return;
    }
    await performGuestMergeAndCloudSync(uid);
  },

  onSignedOut: async () => {
    await clearAllLocalAccountSyncState();
    markSyncStatusGuest();
  },

  syncNow: async () => {
    const authState = useAuth.getState();
    if (!authState.user) {
      markSyncStatusGuest();
      return;
    }
    if (authState.isLocked) {
      markSyncStatusLocked();
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      markSyncStatusOffline();
      return;
    }
    const uid = authState.user.uid;
    const snap = getSyncStatusSnapshot();
    if (!snap.guestMerged) {
      await performGuestMergeAndCloudSync(uid);
    } else {
      await flushOutboxToCloud(uid);
    }
  },
}));
