import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, type Auth } from 'firebase/auth';
import { getDatabase, type Database } from 'firebase/database';
import { doc, getDocFromServer, getFirestore, type Firestore } from 'firebase/firestore';
import firebaseConfig from '../../../firebase-applet-config.json';

export const SUPER_ADMIN_EMAILS = [
  'ngominhthuanbg1612007@gmail.com',
  'taikhoanphubg4@gmail.com',
] as const;

export function isBootstrappedSuperAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  return (SUPER_ADMIN_EMAILS as readonly string[]).includes(normalized);
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export const isFirebaseConfigured = Boolean(
  firebaseConfig?.projectId &&
    firebaseConfig.projectId !== 'remixed-project-id' &&
    firebaseConfig.apiKey
);

let app: FirebaseApp | null = null;
let firestoreDb: Firestore | null = null;
let firebaseAuth: Auth | null = null;
let realtimeDb: Database | null = null;

if (isFirebaseConfigured) {
  app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  const databaseId = (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId;
  firestoreDb =
    databaseId && databaseId !== '(default)'
      ? getFirestore(app, databaseId)
      : getFirestore(app);
  firebaseAuth = getAuth(app);

  const rtdbUrl =
    (firebaseConfig as { databaseURL?: string }).databaseURL ||
    (typeof import.meta !== 'undefined' &&
      (import.meta as unknown as { env?: Record<string, string | undefined> }).env
        ?.VITE_FIREBASE_DATABASE_URL) ||
    '';

  if (rtdbUrl && rtdbUrl.startsWith('https://')) {
    try {
      realtimeDb = getDatabase(app, rtdbUrl);
    } catch {
      realtimeDb = null;
    }
  }
}

export const firebaseApp = app;
export const dbFs = firestoreDb;
export const auth = firebaseAuth;
export const rtdb = realtimeDb;

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

export const FIREBASE_RUNTIME_INFO = {
  projectId: firebaseConfig.projectId,
  firestoreDatabaseId:
    (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId || '(default)',
  authDomain: firebaseConfig.authDomain,
  hasRtdbUrl: Boolean(realtimeDb),
};

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth?.currentUser?.uid,
      email: auth?.currentUser?.email,
      emailVerified: auth?.currentUser?.emailVerified,
      isAnonymous: auth?.currentUser?.isAnonymous,
      tenantId: auth?.currentUser?.tenantId,
      providerInfo:
        auth?.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export type ConnectionCheckStatus = 'idle' | 'connected' | 'offline' | 'error';

let lastConnectionStatus: ConnectionCheckStatus = 'idle';

export function getLastConnectionStatus(): ConnectionCheckStatus {
  return lastConnectionStatus;
}

export async function testConnection(): Promise<ConnectionCheckStatus> {
  if (!dbFs) {
    lastConnectionStatus = 'error';
    return 'error';
  }
  try {
    await getDocFromServer(doc(dbFs, 'test', 'connection'));
    lastConnectionStatus = 'connected';
    return 'connected';
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      lastConnectionStatus = 'offline';
      return 'offline';
    }
    // Note: if test/connection document does not exist yet on server, getDocFromServer still proves reachable server
    lastConnectionStatus = 'connected';
    return 'connected';
  }
}
