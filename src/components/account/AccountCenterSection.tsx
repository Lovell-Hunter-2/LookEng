import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Cloud,
  CloudOff,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogIn,
  LogOut,
  Mail,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  UserRound,
  WifiOff,
} from 'lucide-react';
import { deleteUser } from 'firebase/auth';
import { collection, deleteDoc, doc, getDocs, limit, query, where } from 'firebase/firestore';
import { auth, dbFs } from '../../services/firebase/config';
import { removeRealtimePresence } from '../../services/firebase/presence';
import { stopPrivacySafeSessionTracking } from '../../services/analytics/activityTracker';
import { DEFAULT_SETTINGS, db } from '../../services/db';
import { runWithSyncSuppressed } from '../../services/cloudSync/syncManager';
import { useApp } from '../../store/useApp';
import { useAuth } from '../../store/useAuth';
import { useSync } from '../../store/useSync';

type EmailAuthMode = 'signin' | 'signup' | 'reset';

function formatSyncTime(ms: number | null): string {
  if (!ms) return 'Chưa có';
  return new Date(ms).toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
  });
}

export function AccountCenterSection() {
  const {
    authReady,
    isConfigured,
    user,
    role,
    isAdmin,
    isLocked,
    iamStatus,
    iamMessage,
    signingIn,
    authError,
    authNotice,
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    sendPasswordReset,
    resendVerificationEmail,
    signInAsAnonymous,
    linkAnonymousWithGoogle,
    linkAnonymousWithEmail,
    signOutAccount,
    reauthenticateGoogle,
    reauthenticateWithPassword,
    refreshRoleStatus,
    getIdToken,
    clearAuthError,
    clearAuthNotice,
  } = useAuth();

  const {
    status: syncStatus,
    pendingCount,
    lastSyncAt,
    lastError,
    lastGuestSummary,
    syncNow,
    onSignedOut,
  } = useSync();

  const pushToast = useApp((s) => s.pushToast);
  const isOnline = useApp((s) => s.isOnline);
  const activityVersion = useApp((s) => s.activityVersion);

  const [guestStats, setGuestStats] = useState({ vocab: 0, favs: 0, history: 0, acts: 0 });
  const [emailMode, setEmailMode] = useState<EmailAuthMode>('signin');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [displayNameInput, setDisplayNameInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Anonymous -> Email upgrade form
  const [showAnonLinkEmail, setShowAnonLinkEmail] = useState(false);
  const [linkEmailInput, setLinkEmailInput] = useState('');
  const [linkPasswordInput, setLinkPasswordInput] = useState('');
  const [linkNameInput, setLinkNameInput] = useState('');

  // Deletion modal state
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteLocalToo, setDeleteLocalToo] = useState(false);
  const [confirmWord, setConfirmWord] = useState('');
  const [deleteReauthPassword, setDeleteReauthPassword] = useState('');
  const [needsPasswordReauth, setNeedsPasswordReauth] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let active = true;
    void Promise.all([
      db.vocabEntries.count(),
      db.favorites.count(),
      db.history.count(),
      db.learningActivities.count(),
    ]).then(([vocab, favs, history, acts]) => {
      if (active) setGuestStats({ vocab, favs, history, acts });
    });
    return () => {
      active = false;
    };
  }, [activityVersion, user?.uid, lastSyncAt]);

  const handleGoogleSignIn = async () => {
    clearAuthError();
    const ok = await signInWithGoogle();
    if (ok) {
      pushToast('Đăng nhập Google thành công', 'success');
    }
  };

  const handleAnonymousSignIn = async () => {
    clearAuthError();
    const ok = await signInAsAnonymous();
    if (ok) {
      pushToast('Đã tạo phiên đồng bộ ẩn danh', 'success');
    }
  };

  const handleEmailSubmit = async (e: FormEvent) => {
    e.preventDefault();
    clearAuthError();
    clearAuthNotice();

    if (emailMode === 'reset') {
      const ok = await sendPasswordReset(emailInput);
      if (ok) {
        pushToast('Đã gửi email đặt lại mật khẩu', 'success');
      }
      return;
    }

    if (emailMode === 'signup') {
      const ok = await signUpWithEmail(emailInput, passwordInput, displayNameInput);
      if (ok) {
        setPasswordInput('');
        pushToast('Đăng ký tài khoản thành công', 'success');
      }
      return;
    }

    const ok = await signInWithEmail(emailInput, passwordInput);
    if (ok) {
      setPasswordInput('');
      pushToast('Đăng nhập Email thành công', 'success');
    }
  };

  const handleAnonLinkEmailSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await linkAnonymousWithEmail(linkEmailInput, linkPasswordInput, linkNameInput);
    if (ok) {
      setShowAnonLinkEmail(false);
      setLinkPasswordInput('');
      pushToast('Đã liên kết tài khoản ẩn danh với Email', 'success');
    }
  };

  const handleSignOut = async () => {
    await stopPrivacySafeSessionTracking();
    await onSignedOut();
    await signOutAccount();
    pushToast('Đã đăng xuất. Dữ liệu cục bộ vẫn được giữ nguyên.', 'info');
  };

  const performReauthentication = async (): Promise<boolean> => {
    if (!user) return false;
    if (user.isAnonymous) {
      return true;
    }
    if (user.provider === 'password') {
      if (!deleteReauthPassword) {
        setNeedsPasswordReauth(true);
        pushToast('Vui lòng nhập mật khẩu hiện tại để xác thực lại trước khi xóa.', 'info');
        return false;
      }
      const ok = await reauthenticateWithPassword(deleteReauthPassword);
      if (!ok) {
        setNeedsPasswordReauth(true);
      }
      return ok;
    }
    return await reauthenticateGoogle();
  };

  const handleDeleteAccount = async () => {
    if (!user || confirmWord.trim().toUpperCase() !== 'XOA') return;
    setDeleting(true);
    try {
      const uid = user.uid;
      await stopPrivacySafeSessionTracking();

      if (needsPasswordReauth && user.provider === 'password') {
        const reauthed = await performReauthentication();
        if (!reauthed) {
          setDeleting(false);
          return;
        }
      }

      let token = await getIdToken(true);
      let serverDone = false;
      if (token) {
        const res = await fetch('/api/account/me', {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.status === 403) {
          const payload = (await res.json()) as { code?: string };
          if (payload.code === 'REAUTH_REQUIRED') {
            const reauthed = await performReauthentication();
            if (!reauthed) {
              setDeleting(false);
              return;
            }
            token = await getIdToken(true);
            if (token) {
              const retry = await fetch('/api/account/me', {
                method: 'DELETE',
                headers: { Authorization: `Bearer ${token}` },
              });
              const retryJson = (await retry.json()) as { mode?: string };
              serverDone = retry.ok && retryJson.mode === 'server_admin';
            }
          }
        } else if (res.ok) {
          const payload = (await res.json()) as { mode?: string };
          serverDone = payload.mode === 'server_admin';
        }
      }

      if (!serverDone && dbFs && auth?.currentUser) {
        const subs = ['vocab', 'favorites', 'history', 'progress', 'learningDays', 'lists'];
        for (const sub of subs) {
          const snap = await getDocs(
            query(collection(dbFs, 'users', uid, sub), where('uid', '==', uid), limit(500))
          );
          await Promise.all(snap.docs.map((d) => deleteDoc(d.ref)));
        }
        await deleteDoc(doc(dbFs, 'users', uid, 'settings', 'preferences')).catch(() => {});
        await deleteDoc(doc(dbFs, 'users', uid, 'syncMeta', 'state')).catch(() => {});
        await deleteDoc(doc(dbFs, 'users', uid, 'private', 'info')).catch(() => {});
        await deleteDoc(doc(dbFs, 'users', uid)).catch(() => {});
        await removeRealtimePresence(uid);
        try {
          await deleteUser(auth.currentUser);
        } catch (err) {
          const code = (err as { code?: string })?.code;
          if (code === 'auth/requires-recent-login') {
            const reauthed = await performReauthentication();
            if (reauthed && auth.currentUser) {
              await deleteUser(auth.currentUser);
            } else {
              setDeleting(false);
              return;
            }
          } else {
            throw err;
          }
        }
      }

      if (deleteLocalToo) {
        await runWithSyncSuppressed(async () => {
          await db.transaction('rw', db.tables, async () => {
            for (const table of db.tables) {
              await table.clear();
            }
            await db.settings.put(DEFAULT_SETTINGS);
          });
        });
      }

      await onSignedOut();
      await useApp.getState().init();
      useApp.getState().bumpActivityVersion();
      setDeleteModalOpen(false);
      setConfirmWord('');
      setDeleteReauthPassword('');
      setNeedsPasswordReauth(false);
      pushToast(
        deleteLocalToo
          ? 'Đã xóa vĩnh viễn tài khoản và dữ liệu cục bộ'
          : 'Đã xóa tài khoản đám mây. Dữ liệu học tập trên máy vẫn được giữ lại.',
        'info'
      );
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Xóa tài khoản thất bại. Vui lòng thử lại.',
        'danger'
      );
    } finally {
      setDeleting(false);
    }
  };

  const renderSyncBadge = () => {
    if (!isOnline || syncStatus === 'offline') {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--butter)] text-[var(--text)] text-xs font-bold">
          <WifiOff className="w-3.5 h-3.5" />
          Ngoại tuyến {pendingCount > 0 ? `(${pendingCount} chờ)` : ''}
        </span>
      );
    }
    if (syncStatus === 'locked' || isLocked) {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--danger)] text-[var(--danger-text)] text-xs font-bold">
          <Lock className="w-3.5 h-3.5" />
          Tài khoản bị khóa
        </span>
      );
    }
    if (syncStatus === 'syncing') {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--mint)] text-[var(--text)] text-xs font-bold">
          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
          Đang đồng bộ...
        </span>
      );
    }
    if (syncStatus === 'pending') {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--peach)] text-[var(--accent-text)] text-xs font-bold">
          <Cloud className="w-3.5 h-3.5" />
          Chờ đồng bộ ({pendingCount})
        </span>
      );
    }
    if (syncStatus === 'error') {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--danger)] text-[var(--danger-text)] text-xs font-bold">
          <AlertCircle className="w-3.5 h-3.5" />
          Lỗi đồng bộ
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--matcha)] text-[var(--text)] text-xs font-bold">
        <CheckCircle2 className="w-3.5 h-3.5" />
        Đã đồng bộ đám mây
      </span>
    );
  };

  return (
    <section id="account-center" className="app-card p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display font-bold text-lg">Tài khoản &amp; đồng bộ đám mây</h2>
          <p className="text-xs text-[var(--text-muted)]">
            Học ngoại tuyến trên máy (Local-first) hoặc chọn đăng nhập Google, Email hay Ẩn danh để
            đồng bộ dữ liệu.
          </p>
        </div>
        {user && renderSyncBadge()}
      </div>

      {!isConfigured && (
        <div className="p-3 rounded-[16px] bg-[var(--butter)] text-xs font-medium">
          Firebase chưa được cấu hình cho môi trường này. Bạn vẫn học bình thường ở chế độ khách.
        </div>
      )}

      {authError && (
        <div
          role="alert"
          className="p-3 rounded-[16px] bg-[var(--danger)] text-[var(--danger-text)] text-xs font-medium flex items-center justify-between gap-2"
        >
          <span>{authError}</span>
          <button type="button" onClick={clearAuthError} className="underline shrink-0 font-bold">
            Đóng
          </button>
        </div>
      )}

      {authNotice && (
        <div
          role="status"
          className="p-3 rounded-[16px] bg-[var(--matcha)]/65 text-[var(--text)] text-xs font-medium flex items-center justify-between gap-2"
        >
          <span>{authNotice}</span>
          <button type="button" onClick={clearAuthNotice} className="underline shrink-0 font-bold">
            Đóng
          </button>
        </div>
      )}

      {!authReady ? (
        <div className="p-4 rounded-[16px] app-surface-2 text-xs text-[var(--text-muted)]">
          Đang kiểm tra trạng thái tài khoản...
        </div>
      ) : !user ? (
        <div className="space-y-4">
          {/* Guest Summary Strip */}
          <div className="p-3.5 rounded-[16px] app-surface-2 space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text)]">
              <CloudOff className="w-4 h-4 text-[var(--text-muted)]" />
              Chế độ Khách (Dữ liệu đang lưu trên thiết bị)
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              Hiện có <strong>{guestStats.vocab}</strong> từ vựng,{' '}
              <strong>{guestStats.favs}</strong> mục yêu thích,{' '}
              <strong>{guestStats.history}</strong> lịch sử tra cứu và{' '}
              <strong>{guestStats.acts}</strong> lượt hoạt động trên máy này. Khi đăng nhập, dữ
              liệu sẽ được gộp an toàn lên tài khoản của bạn.
            </p>
          </div>

          {/* Multi-method Login Box ("Khung đăng nhập đa dạng") */}
          <div
            data-testid="auth-signin-box"
            className="p-4 sm:p-5 rounded-[20px] border border-[var(--border)] bg-[var(--surface)] space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display font-bold text-base">Khung đăng nhập</h3>

              <div
                className="inline-flex rounded-full p-1 app-surface-2"
                role="tablist"
                aria-label="Chế độ tài khoản Email"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={emailMode === 'signin'}
                  onClick={() => {
                    clearAuthError();
                    setEmailMode('signin');
                  }}
                  className={`px-3 py-1 rounded-full text-xs font-bold transition-colors ${
                    emailMode === 'signin'
                      ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  Đăng nhập
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={emailMode === 'signup'}
                  onClick={() => {
                    clearAuthError();
                    setEmailMode('signup');
                  }}
                  className={`px-3 py-1 rounded-full text-xs font-bold transition-colors ${
                    emailMode === 'signup'
                      ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  Đăng ký
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={emailMode === 'reset'}
                  onClick={() => {
                    clearAuthError();
                    setEmailMode('reset');
                  }}
                  className={`px-3 py-1 rounded-full text-xs font-bold transition-colors ${
                    emailMode === 'reset'
                      ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  Quên MK
                </button>
              </div>
            </div>

            {/* Email & Password Form */}
            <form onSubmit={(e) => void handleEmailSubmit(e)} className="space-y-3" noValidate>
              {emailMode === 'signup' && (
                <div className="space-y-1">
                  <label htmlFor="auth-display-name" className="text-xs font-semibold block">
                    Tên hiển thị (tùy chọn)
                  </label>
                  <input
                    id="auth-display-name"
                    type="text"
                    autoComplete="name"
                    value={displayNameInput}
                    onChange={(e) => setDisplayNameInput(e.target.value)}
                    placeholder="Ví dụ: Minh Thuận"
                    className="w-full px-3.5 py-2.5 rounded-[14px] app-surface-2 border border-[var(--border)] text-sm outline-none focus:border-[var(--primary)]"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className={emailMode === 'reset' ? 'sm:col-span-2 space-y-1' : 'space-y-1'}>
                  <label htmlFor="auth-email" className="text-xs font-semibold block">
                    Địa chỉ Email
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    autoComplete="email"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder="ban@example.com"
                    className="w-full px-3.5 py-2.5 rounded-[14px] app-surface-2 border border-[var(--border)] text-sm outline-none focus:border-[var(--primary)]"
                  />
                </div>

                {emailMode !== 'reset' && (
                  <div className="space-y-1">
                    <label htmlFor="auth-password" className="text-xs font-semibold block">
                      Mật khẩu {emailMode === 'signup' ? '(tối thiểu 6 ký tự)' : ''}
                    </label>
                    <div className="relative">
                      <input
                        id="auth-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete={
                          emailMode === 'signup' ? 'new-password' : 'current-password'
                        }
                        value={passwordInput}
                        onChange={(e) => setPasswordInput(e.target.value)}
                        placeholder="••••••••"
                        className="w-full pl-3.5 pr-10 py-2.5 rounded-[14px] app-surface-2 border border-[var(--border)] text-sm outline-none focus:border-[var(--primary)]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[var(--text-muted)] hover:text-[var(--text)]"
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={!isConfigured || signingIn || !isOnline}
                className="w-full px-4 py-2.5 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
              >
                {emailMode === 'reset' ? (
                  <KeyRound className="w-4 h-4" strokeWidth={2} />
                ) : emailMode === 'signup' ? (
                  <UserPlus className="w-4 h-4" strokeWidth={2} />
                ) : (
                  <Mail className="w-4 h-4" strokeWidth={2} />
                )}
                {signingIn
                  ? 'Đang xử lý...'
                  : emailMode === 'reset'
                    ? 'Gửi email đặt lại mật khẩu'
                    : emailMode === 'signup'
                      ? 'Đăng ký tài khoản bằng Email'
                      : 'Đăng nhập bằng Email'}
              </button>
            </form>

            {/* Divider */}
            <div className="flex items-center gap-3">
              <span className="h-px flex-1 bg-[var(--border)]" />
              <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                Hoặc tiếp tục nhanh với
              </span>
              <span className="h-px flex-1 bg-[var(--border)]" />
            </div>

            {/* Quick Provider Buttons: Google & Anonymous */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={!isConfigured || signingIn || !isOnline}
                onClick={() => void handleGoogleSignIn()}
                className="px-4 py-2.5 rounded-full bg-[var(--mint)] hover:bg-[var(--primary)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
              >
                <LogIn className="w-4 h-4" strokeWidth={2} />
                Đăng nhập bằng Google
              </button>

              <button
                type="button"
                disabled={!isConfigured || signingIn || !isOnline}
                onClick={() => void handleAnonymousSignIn()}
                className="px-4 py-2.5 rounded-full bg-[var(--butter)] hover:brightness-95 text-[var(--text)] text-xs font-bold inline-flex items-center justify-center gap-2 transition-all disabled:opacity-50"
              >
                <UserRound className="w-4 h-4" strokeWidth={2} />
                Dùng ẩn danh (Cloud tạm)
              </button>
            </div>

            <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
              Chế độ <strong>Ẩn danh</strong> tạo mã đồng bộ ngay không cần email (có thể liên kết
              sang Google hoặc Email sau). Khi đăng nhập, bạn đồng ý với{' '}
              <Link to="/terms" className="underline font-semibold text-[var(--text)]">
                Điều khoản sử dụng
              </Link>{' '}
              và{' '}
              <Link to="/privacy" className="underline font-semibold text-[var(--text)]">
                Chính sách bảo mật
              </Link>{' '}
              của LookEng.
            </p>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* User Identity Card */}
          <div className="p-4 rounded-[18px] app-surface-2 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName}
                  referrerPolicy="no-referrer"
                  className="w-11 h-11 rounded-full object-cover border border-[var(--border)] shrink-0"
                />
              ) : (
                <div className="w-11 h-11 rounded-full bg-[var(--mint)] flex items-center justify-center font-display font-bold text-base shrink-0">
                  {user.isAnonymous ? (
                    <UserRound className="w-5 h-5" />
                  ) : (
                    user.displayName.charAt(0).toUpperCase()
                  )}
                </div>
              )}
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="font-display font-bold text-sm truncate">{user.displayName}</p>
                  {isAdmin ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--butter)] text-[var(--text)] text-[11px] font-bold">
                      <ShieldCheck className="w-3 h-3" />
                      {role === 'super_admin' ? 'Super Admin' : 'Admin'}
                    </span>
                  ) : user.isAnonymous ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--butter)] text-[var(--text)] text-[11px] font-bold">
                      <Sparkles className="w-3 h-3" />
                      Ẩn danh
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--surface)] text-[var(--text-muted)] text-[11px] font-semibold">
                      <UserCheck className="w-3 h-3" />
                      {user.provider === 'password' ? 'Tài khoản Email' : 'Thành viên Google'}
                    </span>
                  )}
                </div>
                <p className="text-xs text-[var(--text-muted)] truncate">
                  {user.email || `Mã phiên: ${user.uid.slice(0, 12)}...`}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={syncStatus === 'syncing' || !isOnline || isLocked}
                onClick={() => void syncNow()}
                className="px-3.5 py-2 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 transition-colors"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${syncStatus === 'syncing' ? 'animate-spin' : ''}`}
                />
                Đồng bộ ngay
              </button>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="px-3.5 py-2 rounded-full bg-[var(--surface)] border border-[var(--border)] text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[var(--mint)]/40 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                Đăng xuất
              </button>
            </div>
          </div>

          {/* Email verification reminder for password accounts */}
          {user.provider === 'password' && !user.emailVerified && (
            <div className="p-3.5 rounded-[16px] bg-[var(--butter)]/70 text-xs flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium">
                Email <strong>{user.email}</strong> chưa xác minh. Hãy mở hộp thư để xác nhận tài
                khoản.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void resendVerificationEmail()}
                  className="px-3 py-1.5 rounded-full bg-[var(--surface)] font-bold text-[11px]"
                >
                  Gửi lại email
                </button>
                <button
                  type="button"
                  onClick={() => void refreshRoleStatus()}
                  className="px-3 py-1.5 rounded-full bg-[var(--primary)] text-[var(--primary-text)] font-bold text-[11px]"
                >
                  Tôi đã xác minh
                </button>
              </div>
            </div>
          )}

          {/* Anonymous Upgrade Banner */}
          {user.isAnonymous && (
            <div className="p-4 rounded-[16px] bg-[var(--butter)]/60 space-y-3">
              <div>
                <p className="text-xs font-bold">
                  Liên kết tài khoản để giữ dữ liệu lâu dài &amp; đồng bộ đa thiết bị
                </p>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  Nếu xóa trình duyệt trước khi liên kết, phiên ẩn danh sẽ không khôi phục lại được.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={signingIn || !isOnline}
                  onClick={() => void linkAnonymousWithGoogle()}
                  className="px-3.5 py-2 rounded-full bg-[var(--primary)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  Liên kết Google
                </button>
                <button
                  type="button"
                  disabled={signingIn || !isOnline}
                  onClick={() => setShowAnonLinkEmail((v) => !v)}
                  className="px-3.5 py-2 rounded-full bg-[var(--surface)] border border-[var(--border)] text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Mail className="w-3.5 h-3.5" />
                  {showAnonLinkEmail ? 'Ẩn form Email' : 'Liên kết Email & mật khẩu'}
                </button>
              </div>

              {showAnonLinkEmail && (
                <form
                  onSubmit={(e) => void handleAnonLinkEmailSubmit(e)}
                  className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-[var(--border)]"
                  noValidate
                >
                  <input
                    type="text"
                    value={linkNameInput}
                    onChange={(e) => setLinkNameInput(e.target.value)}
                    placeholder="Tên hiển thị"
                    className="px-3 py-2 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] text-xs"
                  />
                  <input
                    type="email"
                    value={linkEmailInput}
                    onChange={(e) => setLinkEmailInput(e.target.value)}
                    placeholder="Email liên kết"
                    className="px-3 py-2 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] text-xs"
                  />
                  <div className="flex gap-2">
                    <input
                      type="password"
                      value={linkPasswordInput}
                      onChange={(e) => setLinkPasswordInput(e.target.value)}
                      placeholder="Mật khẩu (>=6 ký tự)"
                      className="min-w-0 flex-1 px-3 py-2 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] text-xs"
                    />
                    <button
                      type="submit"
                      disabled={signingIn}
                      className="px-3 py-2 rounded-[12px] bg-[var(--primary)] text-[var(--primary-text)] text-xs font-bold shrink-0"
                    >
                      Lưu
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* Sync Details & Guest Merge Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="p-3 rounded-[14px] app-surface-2">
              <p className="text-[var(--text-muted)]">Đồng bộ gần nhất</p>
              <p className="font-bold mt-0.5">{formatSyncTime(lastSyncAt)}</p>
            </div>
            <div className="p-3 rounded-[14px] app-surface-2">
              <p className="text-[var(--text-muted)]">Thay đổi chờ gửi</p>
              <p className="font-bold mt-0.5">{pendingCount} mục</p>
            </div>
            <div className="p-3 rounded-[14px] app-surface-2">
              <p className="text-[var(--text-muted)]">Dữ liệu học tập trên máy</p>
              <p className="font-bold mt-0.5">
                {guestStats.vocab} từ • {guestStats.acts} hoạt động
              </p>
            </div>
          </div>

          {lastGuestSummary && lastGuestSummary.total > 0 && (
            <div className="p-3 rounded-[14px] bg-[var(--matcha)]/55 text-xs">
              Đã gộp an toàn dữ liệu trên máy với tài khoản đám mây ({lastGuestSummary.vocabCount} từ
              vựng, {lastGuestSummary.favoritesCount} yêu thích, {lastGuestSummary.historyCount} lịch
              sử, {lastGuestSummary.learningActivitiesCount} hoạt động).
            </div>
          )}

          {lastError && (
            <div className="p-3 rounded-[14px] bg-[var(--danger)] text-[var(--danger-text)] text-xs">
              Chi tiết đồng bộ: {lastError}
            </div>
          )}

          {isAdmin && iamStatus === 'iam_required' && iamMessage && (
            <div className="p-3 rounded-[14px] bg-[var(--butter)] text-xs text-[var(--text)]">
              <strong>Lưu ý Admin SDK:</strong> {iamMessage}
            </div>
          )}

          {/* Account Deletion Entry */}
          <div className="pt-2 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-[var(--danger-text)]">
                Xóa tài khoản LookEng
              </p>
              <p className="text-xs text-[var(--text-muted)]">
                Xóa dữ liệu đám mây và gỡ tài khoản hiện tại khỏi hệ thống LookEng.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDeleteModalOpen(true)}
              className="px-3.5 py-2 rounded-full bg-[var(--danger)] border border-[#E2A8A8] text-[var(--danger-text)] text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Xóa tài khoản
            </button>
          </div>
        </div>
      )}

      {/* Account Deletion Confirmation Modal */}
      {deleteModalOpen && user && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="app-card max-w-md w-full p-5 space-y-4">
            <h3 className="font-display text-lg font-extrabold text-[var(--danger-text)]">
              Xác nhận xóa tài khoản
            </h3>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              Thao tác này sẽ xóa toàn bộ dữ liệu đã đồng bộ trên đám mây của tài khoản{' '}
              <strong>{user.email || user.displayName}</strong> (từ vựng, tiến độ, cài đặt, lịch
              sử, phiên hoạt động) và gỡ tài khoản khỏi hệ thống.
            </p>

            <label className="flex items-start gap-2 text-xs cursor-pointer p-2.5 rounded-[12px] app-surface-2">
              <input
                type="checkbox"
                checked={deleteLocalToo}
                onChange={(e) => setDeleteLocalToo(e.target.checked)}
                className="mt-0.5 accent-[var(--primary)]"
              />
              <span>
                Đồng thời xóa sạch dữ liệu học tập đang lưu trên thiết bị này (mặc định giữ lại dưới
                chế độ Khách).
              </span>
            </label>

            {needsPasswordReauth && user.provider === 'password' && (
              <div className="space-y-1">
                <label className="text-xs font-semibold block">
                  Nhập mật khẩu hiện tại để xác thực lại:
                </label>
                <input
                  type="password"
                  value={deleteReauthPassword}
                  onChange={(e) => setDeleteReauthPassword(e.target.value)}
                  placeholder="Mật khẩu của bạn"
                  className="w-full px-3.5 py-2 rounded-[12px] app-surface-2 border border-[var(--border)] text-sm outline-none focus:border-[var(--primary)]"
                />
              </div>
            )}

            <div className="space-y-1">
              <label className="text-xs font-semibold block">
                Nhập chữ <span className="font-mono font-bold">XOA</span> để xác nhận:
              </label>
              <input
                type="text"
                value={confirmWord}
                onChange={(e) => setConfirmWord(e.target.value)}
                placeholder="XOA"
                className="w-full px-3.5 py-2 rounded-[12px] app-surface-2 border border-[var(--border)] text-sm outline-none focus:border-[var(--primary)]"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deleting}
                onClick={() => {
                  setDeleteModalOpen(false);
                  setConfirmWord('');
                  setDeleteReauthPassword('');
                  setNeedsPasswordReauth(false);
                }}
                className="px-4 py-2 rounded-full app-surface-2 text-xs font-semibold"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={deleting || confirmWord.trim().toUpperCase() !== 'XOA'}
                onClick={() => void handleDeleteAccount()}
                className="px-4 py-2 rounded-full bg-[var(--danger)] border border-[#E2A8A8] text-[var(--danger-text)] text-xs font-bold disabled:opacity-50"
              >
                {deleting ? 'Đang xóa...' : 'Xóa vĩnh viễn tài khoản'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
