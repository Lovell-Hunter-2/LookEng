import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  linkWithCredential,
  linkWithPopup,
  onAuthStateChanged,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInAnonymously,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { create } from 'zustand';
import {
  detectAuthProvider,
  mapFirebaseAuthErrorMessage,
  validateEmailAddress,
  validatePasswordInput,
  type AuthProviderKind,
} from '../services/firebase/authHelpers';
import {
  auth,
  dbFs,
  googleProvider,
  handleFirestoreError,
  isBootstrappedSuperAdminEmail,
  isFirebaseConfigured,
  OperationType,
  testConnection,
  type ConnectionCheckStatus,
} from '../services/firebase/config';
import {
  markRealtimeOffline,
  startRealtimePresence,
  stopRealtimePresence,
} from '../services/firebase/presence';

export type UserRole = 'guest' | 'user' | 'admin' | 'super_admin';
export type AccountStatus = 'active' | 'locked';
export type IamBackendStatus = 'unknown' | 'ready' | 'iam_required' | 'unavailable';

export interface AuthUserSnapshot {
  uid: string;
  email: string;
  emailVerified: boolean;
  isAnonymous: boolean;
  provider: AuthProviderKind;
  displayName: string;
  photoURL: string;
}

interface AuthStoreState {
  authReady: boolean;
  sessionReadyUid: string | null;
  isConfigured: boolean;
  connectionStatus: ConnectionCheckStatus;
  user: AuthUserSnapshot | null;
  role: UserRole;
  accountStatus: AccountStatus;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  isLocked: boolean;
  iamStatus: IamBackendStatus;
  iamMessage: string | null;
  signingIn: boolean;
  authError: string | null;
  authNotice: string | null;
  initAuth: () => () => void;
  signInWithGoogle: () => Promise<boolean>;
  signInWithEmail: (email: string, password: string) => Promise<boolean>;
  signUpWithEmail: (email: string, password: string, displayName?: string) => Promise<boolean>;
  sendPasswordReset: (email: string) => Promise<boolean>;
  resendVerificationEmail: () => Promise<boolean>;
  signInAsAnonymous: () => Promise<boolean>;
  linkAnonymousWithGoogle: () => Promise<boolean>;
  linkAnonymousWithEmail: (email: string, password: string, displayName?: string) => Promise<boolean>;
  signOutAccount: () => Promise<void>;
  reauthenticateGoogle: () => Promise<boolean>;
  reauthenticateWithPassword: (password: string) => Promise<boolean>;
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
  refreshRoleStatus: () => Promise<void>;
  clearAuthError: () => void;
  clearAuthNotice: () => void;
}

function toUserSnapshot(u: User): AuthUserSnapshot {
  const provider = detectAuthProvider(
    u.isAnonymous,
    u.providerData?.map((p) => p?.providerId) || []
  );
  const fallbackName = u.isAnonymous
    ? 'Tài khoản ẩn danh'
    : u.email
      ? u.email.split('@')[0]
      : 'Người học LookEng';

  return {
    uid: u.uid,
    email: u.email || '',
    emailVerified: u.emailVerified,
    isAnonymous: u.isAnonymous,
    provider,
    displayName: u.displayName || fallbackName,
    photoURL: u.photoURL || '',
  };
}

function detectPlatform(): 'web' | 'pwa' | 'mobile_web' {
  if (typeof window === 'undefined') return 'web';
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;
  if (isStandalone) return 'pwa';
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
  return isMobile ? 'mobile_web' : 'web';
}

function formatDayBucket(): string {
  return new Date().toISOString().slice(0, 10);
}

async function ensureClientUserRecords(u: User): Promise<{
  role: UserRole;
  accountStatus: AccountStatus;
  isAdmin: boolean;
  isSuperAdmin: boolean;
}> {
  const isBootSuper =
    !u.isAnonymous && u.emailVerified && isBootstrappedSuperAdminEmail(u.email);

  if (!dbFs) {
    return {
      role: isBootSuper ? 'super_admin' : 'user',
      accountStatus: 'active',
      isAdmin: isBootSuper,
      isSuperAdmin: isBootSuper,
    };
  }

  const uid = u.uid;
  const userDocRef = doc(dbFs, 'users', uid);
  const privateDocRef = doc(dbFs, 'users', uid, 'private', 'info');
  const adminDocRef = doc(dbFs, 'admins', uid);

  const safeDisplayName = (
    u.displayName ||
    (u.isAnonymous ? 'Tài khoản ẩn danh' : u.email?.split('@')[0] || 'LookEng User')
  ).slice(0, 120);

  let resolvedRole: UserRole = isBootSuper ? 'super_admin' : 'user';
  let resolvedStatus: AccountStatus = 'active';
  let isAdmin = isBootSuper;

  try {
    const userSnap = await getDoc(userDocRef);
    if (!userSnap.exists()) {
      await setDoc(userDocRef, {
        uid,
        displayName: safeDisplayName,
        photoURL: (u.photoURL || '').slice(0, 512),
        role: 'user',
        accountStatus: 'active',
        learningStreak: 0,
        learningPoints: 0,
        totalSavedWords: 0,
        totalReviewedCards: 0,
        activeDaysCount: 0,
        revision: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const data = userSnap.data() as { role?: UserRole; accountStatus?: AccountStatus };
      if (data.accountStatus === 'locked') resolvedStatus = 'locked';
      if (!u.isAnonymous && (data.role === 'admin' || data.role === 'super_admin')) {
        resolvedRole = data.role;
      }
      await setDoc(
        userDocRef,
        {
          displayName: safeDisplayName,
          photoURL: (u.photoURL || '').slice(0, 512),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
  }

  try {
    const privSnap = await getDoc(privateDocRef);
    if (!privSnap.exists()) {
      await setDoc(privateDocRef, {
        uid,
        email: (u.email || '').slice(0, 254),
        lastPlatform: detectPlatform(),
        lastSeenBucket: formatDayBucket(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(
        privateDocRef,
        {
          email: (u.email || '').slice(0, 254),
          lastPlatform: detectPlatform(),
          lastSeenBucket: formatDayBucket(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/private/info`);
  }

  if (!u.isAnonymous && u.emailVerified) {
    try {
      const adminSnap = await getDoc(adminDocRef);
      if (adminSnap.exists()) {
        const adminData = adminSnap.data() as { role?: 'admin' | 'super_admin' };
        isAdmin = true;
        resolvedRole = adminData.role === 'super_admin' || isBootSuper ? 'super_admin' : 'admin';
      } else if (isBootSuper) {
        await setDoc(adminDocRef, {
          uid,
          email: (u.email || '').toLowerCase(),
          role: 'super_admin',
          protected: true,
          grantedBy: 'system-bootstrap',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        isAdmin = true;
        resolvedRole = 'super_admin';
      }
    } catch {
      if (isBootSuper) {
        isAdmin = true;
        resolvedRole = 'super_admin';
      }
    }
  } else {
    isAdmin = false;
    resolvedRole = 'user';
  }

  if (resolvedStatus === 'locked' && !isBootSuper) {
    return {
      role: resolvedRole,
      accountStatus: 'locked',
      isAdmin: false,
      isSuperAdmin: false,
    };
  }

  return {
    role: isBootSuper ? 'super_admin' : resolvedRole,
    accountStatus: isBootSuper ? 'active' : resolvedStatus,
    isAdmin: isBootSuper || isAdmin,
    isSuperAdmin: isBootSuper || resolvedRole === 'super_admin',
  };
}

async function callAccountBootstrap(idToken: string): Promise<{
  iamStatus: IamBackendStatus;
  iamMessage: string | null;
  role?: UserRole;
  accountStatus?: AccountStatus;
}> {
  try {
    const res = await fetch('/api/account/bootstrap', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ platform: detectPlatform() }),
    });
    if (!res.ok) {
      return { iamStatus: 'unavailable', iamMessage: null };
    }
    const data = (await res.json()) as {
      iamStatus?: IamBackendStatus;
      iamMessage?: string | null;
      role?: UserRole;
      accountStatus?: AccountStatus;
    };
    return {
      iamStatus: data.iamStatus || 'ready',
      iamMessage: data.iamMessage || null,
      role: data.role,
      accountStatus: data.accountStatus,
    };
  } catch {
    return { iamStatus: 'unavailable', iamMessage: null };
  }
}

export const useAuth = create<AuthStoreState>((set, get) => ({
  authReady: false,
  sessionReadyUid: null,
  isConfigured: isFirebaseConfigured,
  connectionStatus: 'idle',
  user: null,
  role: 'guest',
  accountStatus: 'active',
  isAdmin: false,
  isSuperAdmin: false,
  isLocked: false,
  iamStatus: 'unknown',
  iamMessage: null,
  signingIn: false,
  authError: null,
  authNotice: null,

  initAuth: () => {
    void testConnection().then((connectionStatus) => {
      set({ connectionStatus });
    });

    if (!auth) {
      set({ authReady: true, role: 'guest' });
      return () => {};
    }

    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        stopRealtimePresence();
        set({
          authReady: true,
          sessionReadyUid: null,
          user: null,
          role: 'guest',
          accountStatus: 'active',
          isAdmin: false,
          isSuperAdmin: false,
          isLocked: false,
          iamStatus: 'unknown',
          iamMessage: null,
        });
        return;
      }

      const snapshot = toUserSnapshot(fbUser);
      set({ user: snapshot, sessionReadyUid: null, authError: null });

      try {
        const token = await fbUser.getIdToken();
        const [clientState, bootResult] = await Promise.all([
          ensureClientUserRecords(fbUser),
          callAccountBootstrap(token),
        ]);

        const finalRole =
          clientState.isSuperAdmin || (fbUser.emailVerified && !fbUser.isAnonymous && bootResult.role === 'super_admin')
            ? 'super_admin'
            : clientState.isAdmin || (fbUser.emailVerified && !fbUser.isAnonymous && bootResult.role === 'admin')
              ? 'admin'
              : 'user';
        const finalStatus =
          bootResult.accountStatus === 'locked' && !clientState.isSuperAdmin
            ? 'locked'
            : clientState.accountStatus;

        if (finalStatus !== 'locked') {
          startRealtimePresence(fbUser.uid);
        }

        set({
          authReady: true,
          sessionReadyUid: fbUser.uid,
          user: snapshot,
          role: finalRole,
          accountStatus: finalStatus,
          isLocked: finalStatus === 'locked',
          isAdmin: finalStatus !== 'locked' && (finalRole === 'admin' || finalRole === 'super_admin'),
          isSuperAdmin: finalRole === 'super_admin',
          iamStatus: bootResult.iamStatus,
          iamMessage: bootResult.iamMessage,
        });
      } catch (err) {
        const isBootSuper =
          !fbUser.isAnonymous && fbUser.emailVerified && isBootstrappedSuperAdminEmail(fbUser.email);
        set({
          authReady: true,
          sessionReadyUid: fbUser.uid,
          user: snapshot,
          role: isBootSuper ? 'super_admin' : 'user',
          accountStatus: 'active',
          isLocked: false,
          isAdmin: isBootSuper,
          isSuperAdmin: isBootSuper,
          authError: err instanceof Error ? err.message : 'Không thể khởi tạo phiên tài khoản',
        });
      }
    });

    return () => {
      unsub();
    };
  },

  signInWithGoogle: async () => {
    if (!auth) {
      set({ authError: 'Firebase chưa được cấu hình.' });
      return false;
    }
    set({ signingIn: true, authError: null, authNotice: null });
    try {
      await signInWithPopup(auth, googleProvider);
      set({ signingIn: false });
      return true;
    } catch (err) {
      set({ signingIn: false, authError: mapFirebaseAuthErrorMessage(err) });
      return false;
    }
  },

  signInWithEmail: async (email, password) => {
    if (!auth) {
      set({ authError: 'Firebase chưa được cấu hình.' });
      return false;
    }
    const emailErr = validateEmailAddress(email);
    if (emailErr) {
      set({ authError: emailErr });
      return false;
    }
    const passErr = validatePasswordInput(password, false);
    if (passErr) {
      set({ authError: passErr });
      return false;
    }
    set({ signingIn: true, authError: null, authNotice: null });
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
      set({ signingIn: false });
      return true;
    } catch (err) {
      set({ signingIn: false, authError: mapFirebaseAuthErrorMessage(err) });
      return false;
    }
  },

  signUpWithEmail: async (email, password, displayName) => {
    if (!auth) {
      set({ authError: 'Firebase chưa được cấu hình.' });
      return false;
    }
    const emailErr = validateEmailAddress(email);
    if (emailErr) {
      set({ authError: emailErr });
      return false;
    }
    const passErr = validatePasswordInput(password, true);
    if (passErr) {
      set({ authError: passErr });
      return false;
    }
    set({ signingIn: true, authError: null, authNotice: null });
    try {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      const cleanName = (displayName || '').trim().slice(0, 120);
      if (cleanName) {
        await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
      }
      await sendEmailVerification(cred.user).catch(() => {});
      set({
        signingIn: false,
        user: toUserSnapshot(cred.user),
        authNotice: 'Đã tạo tài khoản và gửi email xác minh tới hộp thư của bạn.',
      });
      return true;
    } catch (err) {
      set({ signingIn: false, authError: mapFirebaseAuthErrorMessage(err) });
      return false;
    }
  },

  sendPasswordReset: async (email) => {
    if (!auth) {
      set({ authError: 'Firebase chưa được cấu hình.' });
      return false;
    }
    const emailErr = validateEmailAddress(email);
    if (emailErr) {
      set({ authError: emailErr });
      return false;
    }
    set({ signingIn: true, authError: null, authNotice: null });
    try {
      await sendPasswordResetEmail(auth, email.trim());
      set({
        signingIn: false,
        authNotice: 'Đã gửi liên kết đặt lại mật khẩu tới email của bạn (kiểm tra cả mục Spam).',
      });
      return true;
    } catch (err) {
      set({ signingIn: false, authError: mapFirebaseAuthErrorMessage(err) });
      return false;
    }
  },

  resendVerificationEmail: async () => {
    if (!auth?.currentUser) return false;
    set({ authError: null, authNotice: null });
    try {
      await sendEmailVerification(auth.currentUser);
      set({ authNotice: 'Đã gửi lại email xác minh. Vui lòng kiểm tra hộp thư.' });
      return true;
    } catch (err) {
      set({ authError: mapFirebaseAuthErrorMessage(err) });
      return false;
    }
  },

  signInAsAnonymous: async () => {
    if (!auth) {
      set({ authError: 'Firebase chưa được cấu hình.' });
      return false;
    }
    set({ signingIn: true, authError: null, authNotice: null });
    try {
      await signInAnonymously(auth);
      set({
        signingIn: false,
        authNotice: 'Đang dùng phiên đồng bộ ẩn danh. Bạn có thể liên kết Google hoặc Email bất kỳ lúc nào để giữ tài khoản lâu dài.',
      });
      return true;
    } catch (err) {
      set({ signingIn: false, authError: mapFirebaseAuthErrorMessage(err) });
      return false;
    }
  },

  linkAnonymousWithGoogle: async () => {
    if (!auth?.currentUser || !auth.currentUser.isAnonymous) return false;
    set({ signingIn: true, authError: null, authNotice: null });
    try {
      const cred = await linkWithPopup(auth.currentUser, googleProvider);
      const snapshot = toUserSnapshot(cred.user);
      set({
        signingIn: false,
        user: snapshot,
        authNotice: 'Đã liên kết tài khoản ẩn danh sang Google thành công!',
      });
      await get().refreshRoleStatus();
      return true;
    } catch (err) {
      set({ signingIn: false, authError: mapFirebaseAuthErrorMessage(err) });
      return false;
    }
  },

  linkAnonymousWithEmail: async (email, password, displayName) => {
    if (!auth?.currentUser || !auth.currentUser.isAnonymous) return false;
    const emailErr = validateEmailAddress(email);
    if (emailErr) {
      set({ authError: emailErr });
      return false;
    }
    const passErr = validatePasswordInput(password, true);
    if (passErr) {
      set({ authError: passErr });
      return false;
    }
    set({ signingIn: true, authError: null, authNotice: null });
    try {
      const credential = EmailAuthProvider.credential(email.trim(), password);
      const linked = await linkWithCredential(auth.currentUser, credential);
      const cleanName = (displayName || '').trim().slice(0, 120);
      if (cleanName) {
        await updateProfile(linked.user, { displayName: cleanName }).catch(() => {});
      }
      await sendEmailVerification(linked.user).catch(() => {});
      const snapshot = toUserSnapshot(linked.user);
      set({
        signingIn: false,
        user: snapshot,
        authNotice: 'Đã nâng cấp tài khoản ẩn danh sang Email & mật khẩu!',
      });
      await get().refreshRoleStatus();
      return true;
    } catch (err) {
      set({ signingIn: false, authError: mapFirebaseAuthErrorMessage(err) });
      return false;
    }
  },

  signOutAccount: async () => {
    const currentUid = auth?.currentUser?.uid;
    stopRealtimePresence();
    if (currentUid) {
      await markRealtimeOffline(currentUid);
    }
    if (auth) {
      await signOut(auth);
    }
    set({
      sessionReadyUid: null,
      user: null,
      role: 'guest',
      accountStatus: 'active',
      isAdmin: false,
      isSuperAdmin: false,
      isLocked: false,
      authError: null,
      authNotice: null,
    });
  },

  reauthenticateGoogle: async () => {
    if (!auth?.currentUser) return false;
    try {
      await reauthenticateWithPopup(auth.currentUser, googleProvider);
      return true;
    } catch (err) {
      set({ authError: mapFirebaseAuthErrorMessage(err) });
      return false;
    }
  },

  reauthenticateWithPassword: async (password) => {
    if (!auth?.currentUser || !auth.currentUser.email) return false;
    try {
      const cred = EmailAuthProvider.credential(auth.currentUser.email, password);
      await reauthenticateWithCredential(auth.currentUser, cred);
      return true;
    } catch (err) {
      set({ authError: mapFirebaseAuthErrorMessage(err) });
      return false;
    }
  },

  getIdToken: async (forceRefresh = false) => {
    if (!auth?.currentUser) return null;
    try {
      return await auth.currentUser.getIdToken(forceRefresh);
    } catch {
      return null;
    }
  },

  refreshRoleStatus: async () => {
    if (!auth?.currentUser) return;
    const snapshot = toUserSnapshot(auth.currentUser);
    const clientState = await ensureClientUserRecords(auth.currentUser);
    const token = await get().getIdToken(true);
    const bootResult = token
      ? await callAccountBootstrap(token)
      : { iamStatus: get().iamStatus, iamMessage: get().iamMessage };
    set({
      user: snapshot,
      role: clientState.role,
      accountStatus: clientState.accountStatus,
      isLocked: clientState.accountStatus === 'locked',
      isAdmin: clientState.isAdmin,
      isSuperAdmin: clientState.isSuperAdmin,
      iamStatus: bootResult.iamStatus,
      iamMessage: bootResult.iamMessage,
    });
  },

  clearAuthError: () => set({ authError: null }),
  clearAuthNotice: () => set({ authNotice: null }),
}));
