import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import type { Request } from 'express';
import { readFileSync } from 'node:fs';
import path from 'node:path';

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(readFileSync(configPath, 'utf8')) as FirebaseAppletConfig;

export const SUPER_ADMIN_EMAILS = [
  'ngominhthuanbg1612007@gmail.com',
  'taikhoanphubg4@gmail.com',
] as const;

export function isSuperAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return (SUPER_ADMIN_EMAILS as readonly string[]).includes(email.trim().toLowerCase());
}

const isPlaceholder =
  !firebaseConfig?.projectId || firebaseConfig.projectId === 'remixed-project-id';

const adminApp = !isPlaceholder
  ? getApps().length > 0
    ? getApp()
    : initializeApp({ projectId: firebaseConfig.projectId })
  : null;

export const adminAuth = adminApp ? getAuth(adminApp) : null;

export const adminDb: Firestore | null = adminApp
  ? firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId !== '(default)'
    ? getFirestore(adminApp, firebaseConfig.firestoreDatabaseId)
    : getFirestore(adminApp)
  : null;

export const ADMIN_FIREBASE_META = {
  projectId: firebaseConfig.projectId,
  firestoreDatabaseId: firebaseConfig.firestoreDatabaseId || '(default)',
  configured: !isPlaceholder,
};

export function isIamPermissionDenied(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const code = (err as { code?: string | number })?.code;
  return (
    code === 7 ||
    code === 'permission-denied' ||
    code === 'auth/insufficient-permission' ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('insufficient permission') ||
    msg.includes('Caller does not have permission') ||
    msg.includes('Could not load the default credentials')
  );
}

export async function verifyBearerToken(req: Request): Promise<DecodedIdToken | null> {
  if (!adminAuth) return null;
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;
  try {
    return await adminAuth.verifyIdToken(token);
  } catch {
    return null;
  }
}

export async function isVerifiedAdminCaller(decoded: DecodedIdToken): Promise<boolean> {
  if (!decoded.email_verified) return false;
  if (decoded.firebase?.sign_in_provider === 'anonymous') return false;
  if (isSuperAdminEmail(decoded.email)) return true;
  if (decoded.admin === true || decoded.superAdmin === true) return true;
  if (!adminDb) return false;
  try {
    const snap = await adminDb.doc(`admins/${decoded.uid}`).get();
    return snap.exists;
  } catch {
    return false;
  }
}
