import {
  onDisconnect,
  onValue,
  ref,
  remove,
  serverTimestamp,
  set,
  type Unsubscribe,
} from 'firebase/database';
import { rtdb } from './config';

export type RtdbPresenceState = 'unconfigured' | 'connected' | 'disconnected' | 'error';

let currentStatus: RtdbPresenceState = rtdb ? 'disconnected' : 'unconfigured';
let activeUnsub: Unsubscribe | null = null;
let activeUid: string | null = null;

export function getRtdbPresenceState(): RtdbPresenceState {
  return currentStatus;
}

export function startRealtimePresence(uid: string): void {
  if (!uid) return;
  if (!rtdb) {
    currentStatus = 'unconfigured';
    return;
  }
  if (activeUid === uid && activeUnsub) return;
  stopRealtimePresence();

  activeUid = uid;
  const connectedRef = ref(rtdb, '.info/connected');
  const userPresenceRef = ref(rtdb, `presence/${uid}`);

  try {
    activeUnsub = onValue(
      connectedRef,
      (snap) => {
        if (snap.val() === true) {
          currentStatus = 'connected';
          void onDisconnect(userPresenceRef)
            .set({
              state: 'offline',
              lastChanged: serverTimestamp(),
              uid,
            })
            .then(() =>
              set(userPresenceRef, {
                state: 'online',
                lastChanged: serverTimestamp(),
                uid,
              })
            )
            .catch(() => {
              currentStatus = 'error';
            });
        } else {
          currentStatus = 'disconnected';
        }
      },
      () => {
        currentStatus = 'error';
      }
    );
  } catch {
    currentStatus = 'error';
  }
}

export async function markRealtimeOffline(uid: string): Promise<void> {
  if (!rtdb || !uid) return;
  try {
    await set(ref(rtdb, `presence/${uid}`), {
      state: 'offline',
      lastChanged: serverTimestamp(),
      uid,
    });
  } catch {
    // Non-fatal fallback
  }
}

export async function removeRealtimePresence(uid: string): Promise<void> {
  if (!rtdb || !uid) return;
  try {
    await remove(ref(rtdb, `presence/${uid}`));
  } catch {
    // Non-fatal fallback
  }
}

export function stopRealtimePresence(): void {
  if (activeUnsub) {
    activeUnsub();
    activeUnsub = null;
  }
  if (activeUid) {
    void markRealtimeOffline(activeUid);
  }
  activeUid = null;
  currentStatus = rtdb ? 'disconnected' : 'unconfigured';
}
