import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BookOpen,
  Database,
  FileText,
  Lock,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  Trash2,
  Unlock,
  Users,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { onValue, ref } from 'firebase/database';
import {
  FIREBASE_RUNTIME_INFO,
  dbFs,
  isBootstrappedSuperAdminEmail,
  rtdb,
} from '../../services/firebase/config';
import { getRtdbPresenceState } from '../../services/firebase/presence';
import {
  formatUtcDay,
  getCutoffDay,
  isLastSeenStale,
  summarizeAnalytics,
  type AnalyticsRangeFilter,
  type DailyMetricRecord,
  type TrackedSessionRecord,
} from '../../services/analytics/retentionCore';
import {
  DICTIONARY_INVENTORY_SNAPSHOT,
  getLearningContentInventory,
} from '../../services/inventory/staticInventory';
import { useApp } from '../../store/useApp';
import { useAuth } from '../../store/useAuth';
import { AiAndServiceAdminSection } from './AiAndServiceAdminSection';

type AdminTab =
  | 'overview'
  | 'users'
  | 'user_analytics'
  | 'learning_analytics'
  | 'dictionary'
  | 'content'
  | 'sources'
  | 'system';

interface AdminUserRow {
  uid: string;
  displayName: string;
  photoURL: string;
  email: string;
  role: 'user' | 'admin' | 'super_admin';
  accountStatus: 'active' | 'locked';
  lastSeenBucket: string;
  lastPlatform: string;
  learningPoints: number;
  learningStreak: number;
  totalSavedWords: number;
  totalReviewedCards: number;
  activeDaysCount: number;
  createdAtMs: number;
}

interface AdminLogRow {
  logId: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  targetUid: string;
  details: string;
  createdAtMs: number;
}

interface SyncErrorRow {
  errorId: string;
  uid: string;
  code: string;
  area: string;
  message: string;
  createdAtMs: number;
}

interface RetentionHealthState {
  lastCleanupAtMs: number;
  deletedExpiredSessions: number;
  deletedExpiredErrors: number;
  clearedStaleLastSeen: number;
  status: string;
}

function formatBytesMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateTime(ms: number | null | undefined): string {
  if (!ms) return 'Chưa có dữ liệu';
  return new Date(ms).toLocaleString('vi-VN');
}

export function AdminDashboardSection() {
  const { user, isAdmin, iamStatus, getIdToken } = useAuth();
  const pushToast = useApp((s) => s.pushToast);

  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [rangePreset, setRangePreset] = useState<AnalyticsRangeFilter['preset']>('7d');
  const [customStart, setCustomStart] = useState(getCutoffDay(Date.now(), 6));
  const [customEnd, setCustomEnd] = useState(formatUtcDay());

  const [loading, setLoading] = useState(false);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [sessions, setSessions] = useState<TrackedSessionRecord[]>([]);
  const [dailyMetrics, setDailyMetrics] = useState<DailyMetricRecord[]>([]);
  const [adminLogs, setAdminLogs] = useState<AdminLogRow[]>([]);
  const [syncErrors, setSyncErrors] = useState<SyncErrorRow[]>([]);
  const [retentionMeta, setRetentionMeta] = useState<RetentionHealthState | null>(null);
  const [rtdbOnlineUids, setRtdbOnlineUids] = useState<string[]>([]);

  const [userSearch, setUserSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'user' | 'admin' | 'super_admin'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'locked'>('all');
  const [userPage, setUserPage] = useState(1);

  const [sourceQuery, setSourceQuery] = useState('');
  const [busyActionUid, setBusyActionUid] = useState<string | null>(null);
  const [cleaningRetention, setCleaningRetention] = useState(false);

  const learningInventory = useMemo(() => getLearningContentInventory(), []);

  useEffect(() => {
    if (!isAdmin || !rtdb) return;
    const presenceRef = ref(rtdb, 'presence');
    try {
      const unsub = onValue(
        presenceRef,
        (snap) => {
          const val = snap.val() as Record<string, { state?: string }> | null;
          if (!val) {
            setRtdbOnlineUids([]);
            return;
          }
          const online = Object.entries(val)
            .filter(([, item]) => item?.state === 'online')
            .map(([uid]) => uid);
          setRtdbOnlineUids(online);
        },
        () => {
          setRtdbOnlineUids([]);
        }
      );
      return () => unsub();
    } catch {
      return undefined;
    }
  }, [isAdmin]);

  const loadAdminData = useCallback(async () => {
    if (!isAdmin || !dbFs) return;
    setLoading(true);
    try {
      const [
        usersSnap,
        sessionsSnap,
        metricsSnap,
        logsSnap,
        errorsSnap,
        retentionSnap,
      ] = await Promise.all([
        getDocs(query(collection(dbFs, 'users'), limit(200))),
        getDocs(query(collection(dbFs, 'activitySessions'), limit(400))),
        getDocs(query(collection(dbFs, 'dailyMetrics'), orderBy('day', 'desc'), limit(60))),
        getDocs(query(collection(dbFs, 'adminLogs'), orderBy('createdAt', 'desc'), limit(60))),
        getDocs(query(collection(dbFs, 'syncErrors'), orderBy('createdAt', 'desc'), limit(60))),
        getDoc(doc(dbFs, 'systemMeta', 'retention')).catch(() => null),
      ]);

      const userRows: AdminUserRow[] = await Promise.all(
        usersSnap.docs.map(async (uDoc) => {
          const d = uDoc.data() as Record<string, unknown>;
          const privSnap = await getDoc(doc(dbFs!, 'users', uDoc.id, 'private', 'info')).catch(
            () => null
          );
          const priv = privSnap?.exists()
            ? (privSnap.data() as {
                email?: string;
                lastSeenBucket?: string;
                lastPlatform?: string;
              })
            : {};
          return {
            uid: uDoc.id,
            displayName: String(d.displayName || 'Người học LookEng'),
            photoURL: String(d.photoURL || ''),
            email: priv.email || '',
            role: (d.role as AdminUserRow['role']) || 'user',
            accountStatus: (d.accountStatus as AdminUserRow['accountStatus']) || 'active',
            lastSeenBucket: isLastSeenStale(priv.lastSeenBucket) ? '' : priv.lastSeenBucket || '',
            lastPlatform: priv.lastPlatform || 'web',
            learningPoints: Number(d.learningPoints || 0),
            learningStreak: Number(d.learningStreak || 0),
            totalSavedWords: Number(d.totalSavedWords || 0),
            totalReviewedCards: Number(d.totalReviewedCards || 0),
            activeDaysCount: Number(d.activeDaysCount || 0),
            createdAtMs:
              (d.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() || Date.now(),
          };
        })
      );

      setUsers(userRows.sort((a, b) => b.createdAtMs - a.createdAtMs));
      setSessions(
        sessionsSnap.docs.map((d) => {
          const raw = d.data() as TrackedSessionRecord & { updatedAt?: { toMillis?: () => number } };
          return {
            ...raw,
            updatedAtMs: raw.updatedAt?.toMillis?.(),
          };
        })
      );
      setDailyMetrics(metricsSnap.docs.map((d) => d.data() as DailyMetricRecord));
      setAdminLogs(
        logsSnap.docs.map((d) => {
          const raw = d.data() as Omit<AdminLogRow, 'createdAtMs'> & {
            createdAt?: { toMillis?: () => number };
          };
          return {
            logId: raw.logId,
            actorUid: raw.actorUid,
            actorEmail: raw.actorEmail,
            action: raw.action,
            targetUid: raw.targetUid,
            details: raw.details,
            createdAtMs: raw.createdAt?.toMillis?.() || Date.now(),
          };
        })
      );
      setSyncErrors(
        errorsSnap.docs.map((d) => {
          const raw = d.data() as Omit<SyncErrorRow, 'createdAtMs'> & {
            createdAt?: { toMillis?: () => number };
          };
          return {
            errorId: raw.errorId,
            uid: raw.uid,
            code: raw.code,
            area: raw.area,
            message: raw.message,
            createdAtMs: raw.createdAt?.toMillis?.() || Date.now(),
          };
        })
      );
      if (retentionSnap?.exists()) {
        setRetentionMeta(retentionSnap.data() as RetentionHealthState);
      }
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Không tải được dữ liệu quản trị.',
        'danger'
      );
    } finally {
      setLoading(false);
    }
  }, [isAdmin, pushToast]);

  useEffect(() => {
    if (isAdmin) {
      void loadAdminData();
    }
  }, [isAdmin, loadAdminData]);

  const analyticsFilter: AnalyticsRangeFilter = useMemo(
    () => ({
      preset: rangePreset,
      startDay: customStart,
      endDay: customEnd,
    }),
    [rangePreset, customStart, customEnd]
  );

  const analyticsSummary = useMemo(
    () =>
      summarizeAnalytics({
        sessions,
        dailyMetrics,
        filter: analyticsFilter,
        rtdbOnlineUids,
      }),
    [sessions, dailyMetrics, analyticsFilter, rtdbOnlineUids]
  );

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'all' && u.role !== roleFilter) return false;
      if (statusFilter !== 'all' && u.accountStatus !== statusFilter) return false;
      if (q) {
        return (
          u.uid.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          u.displayName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [users, userSearch, roleFilter, statusFilter]);

  const pageSize = 8;
  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / pageSize));
  const pagedUsers = filteredUsers.slice((userPage - 1) * pageSize, userPage * pageSize);

  const aggregateLearningStats = useMemo(() => {
    const totalSavedWords = users.reduce((a, u) => a + u.totalSavedWords, 0);
    const totalReviewedCards = users.reduce((a, u) => a + u.totalReviewedCards, 0);
    const totalLearningPoints = users.reduce((a, u) => a + u.learningPoints, 0);
    const maxStreak = users.reduce((m, u) => Math.max(m, u.learningStreak), 0);
    const avgActiveDays =
      users.length > 0
        ? Math.round((users.reduce((a, u) => a + u.activeDaysCount, 0) / users.length) * 10) / 10
        : 0;
    return {
      totalSavedWords,
      totalReviewedCards,
      totalLearningPoints,
      maxStreak,
      avgActiveDays,
    };
  }, [users]);

  const newUsersTodayCount = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setUTCHours(0, 0, 0, 0);
    return users.filter((u) => u.createdAtMs >= startOfToday.getTime()).length;
  }, [users]);

  if (!isAdmin || !user) {
    return null;
  }

  const writeClientAdminLog = async (action: string, targetUid: string, details: string) => {
    if (!dbFs) return;
    const logId = `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    await setDoc(doc(dbFs, 'adminLogs', logId), {
      logId,
      actorUid: user.uid,
      actorEmail: user.email,
      action: action.slice(0, 100),
      targetUid: targetUid.slice(0, 128),
      details: details.slice(0, 1000),
      createdAt: serverTimestamp(),
    });
  };

  const handleToggleLock = async (target: AdminUserRow) => {
    if (isBootstrappedSuperAdminEmail(target.email) || target.role === 'super_admin') {
      pushToast('Không thể khóa Super Admin mặc định.', 'danger');
      return;
    }
    const nextStatus = target.accountStatus === 'locked' ? 'active' : 'locked';
    setBusyActionUid(target.uid);
    try {
      const token = await getIdToken();
      let handledServer = false;
      if (token && iamStatus === 'ready') {
        const res = await fetch(`/api/admin/users/${target.uid}`, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ accountStatus: nextStatus }),
        });
        handledServer = res.ok;
      }
      if (!handledServer && dbFs) {
        await updateDoc(doc(dbFs, 'users', target.uid), {
          accountStatus: nextStatus,
          updatedAt: serverTimestamp(),
        });
        await writeClientAdminLog(`user_${nextStatus}`, target.uid, `Status -> ${nextStatus}`);
      }
      pushToast(
        nextStatus === 'locked'
          ? `Đã khóa tài khoản ${target.displayName}`
          : `Đã mở khóa tài khoản ${target.displayName}`,
        'success'
      );
      await loadAdminData();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Cập nhật trạng thái thất bại', 'danger');
    } finally {
      setBusyActionUid(null);
    }
  };

  const handleToggleRole = async (target: AdminUserRow) => {
    if (isBootstrappedSuperAdminEmail(target.email) || target.role === 'super_admin') {
      pushToast('Không thể hạ quyền Super Admin được bảo vệ.', 'danger');
      return;
    }
    const nextRole: 'user' | 'admin' = target.role === 'admin' ? 'user' : 'admin';
    setBusyActionUid(target.uid);
    try {
      const token = await getIdToken();
      let handledServer = false;
      if (token && iamStatus === 'ready') {
        const res = await fetch(`/api/admin/users/${target.uid}`, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ role: nextRole }),
        });
        handledServer = res.ok;
      }
      if (!handledServer && dbFs) {
        await updateDoc(doc(dbFs, 'users', target.uid), {
          role: nextRole,
          updatedAt: serverTimestamp(),
        });
        if (nextRole === 'admin') {
          await setDoc(doc(dbFs, 'admins', target.uid), {
            uid: target.uid,
            email: target.email || 'admin@lookeng',
            role: 'admin',
            protected: false,
            grantedBy: user.email,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          await deleteDoc(doc(dbFs, 'admins', target.uid)).catch(() => {});
        }
        await writeClientAdminLog(`role_${nextRole}`, target.uid, `Role -> ${nextRole}`);
      }
      pushToast(`Đã đổi vai trò thành ${nextRole}`, 'success');
      await loadAdminData();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Đổi vai trò thất bại', 'danger');
    } finally {
      setBusyActionUid(null);
    }
  };

  const handleDeleteUser = async (target: AdminUserRow) => {
    if (isBootstrappedSuperAdminEmail(target.email) || target.role === 'super_admin') {
      pushToast('Không thể xóa Super Admin mặc định.', 'danger');
      return;
    }
    setBusyActionUid(target.uid);
    try {
      const token = await getIdToken();
      let handledServer = false;
      if (token && iamStatus === 'ready') {
        const res = await fetch(`/api/admin/users/${target.uid}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        });
        handledServer = res.ok;
      }
      if (!handledServer && dbFs) {
        const subs = ['vocab', 'favorites', 'history', 'progress', 'learningDays', 'lists'];
        for (const sub of subs) {
          const snap = await getDocs(
            query(collection(dbFs, 'users', target.uid, sub), where('uid', '==', target.uid), limit(500))
          ).catch(() => null);
          if (snap) {
            await Promise.all(snap.docs.map((d) => deleteDoc(d.ref).catch(() => {})));
          }
        }
        await deleteDoc(doc(dbFs, 'users', target.uid, 'settings', 'preferences')).catch(() => {});
        await deleteDoc(doc(dbFs, 'users', target.uid, 'syncMeta', 'state')).catch(() => {});
        await deleteDoc(doc(dbFs, 'users', target.uid, 'private', 'info')).catch(() => {});
        await deleteDoc(doc(dbFs, 'admins', target.uid)).catch(() => {});
        await deleteDoc(doc(dbFs, 'users', target.uid));
        await writeClientAdminLog('delete_user', target.uid, `Admin deleted profile ${target.uid}`);
      }
      pushToast(`Đã xóa dữ liệu người dùng ${target.displayName}`, 'info');
      await loadAdminData();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Xóa người dùng thất bại', 'danger');
    } finally {
      setBusyActionUid(null);
    }
  };

  const handleRunRetentionCleanup = async () => {
    setCleaningRetention(true);
    try {
      const token = await getIdToken();
      let handledServer = false;
      if (token && iamStatus === 'ready') {
        const res = await fetch('/api/admin/retention/cleanup', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          handledServer = true;
          const json = (await res.json()) as {
            deletedExpiredSessions: number;
            deletedExpiredErrors: number;
          };
          pushToast(
            `Đã dọn ${json.deletedExpiredSessions} phiên & ${json.deletedExpiredErrors} lỗi quá 7 ngày`,
            'success'
          );
        }
      }
      if (!handledServer && dbFs) {
        const nowMs = Date.now();
        const expiredSess = await getDocs(
          query(collection(dbFs, 'activitySessions'), where('expiresAtMs', '<=', nowMs), limit(200))
        );
        await Promise.all(expiredSess.docs.map((d) => deleteDoc(d.ref)));

        const expiredErr = await getDocs(
          query(collection(dbFs, 'syncErrors'), where('expiresAtMs', '<=', nowMs), limit(200))
        );
        await Promise.all(expiredErr.docs.map((d) => deleteDoc(d.ref)));

        let clearedLastSeen = 0;
        for (const u of users) {
          if (u.lastSeenBucket && isLastSeenStale(u.lastSeenBucket, nowMs)) {
            await updateDoc(doc(dbFs, 'users', u.uid, 'private', 'info'), {
              lastSeenBucket: '',
              updatedAt: serverTimestamp(),
            }).catch(() => {});
            clearedLastSeen += 1;
          }
        }

        await setDoc(doc(dbFs, 'systemMeta', 'retention'), {
          docId: 'retention',
          lastCleanupAtMs: nowMs,
          deletedExpiredSessions: expiredSess.size,
          deletedExpiredErrors: expiredErr.size,
          clearedStaleLastSeen: clearedLastSeen,
          status: 'ok',
          updatedAt: serverTimestamp(),
        });
        await writeClientAdminLog(
          'retention_cleanup',
          '',
          `Sessions: ${expiredSess.size}, Errors: ${expiredErr.size}, StaleLastSeen: ${clearedLastSeen}`
        );
        pushToast(
          `Đã dọn ${expiredSess.size} phiên & ${expiredErr.size} lỗi quá 7 ngày`,
          'success'
        );
      }
      await loadAdminData();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Dọn dữ liệu 7 ngày thất bại', 'danger');
    } finally {
      setCleaningRetention(false);
    }
  };

  const handleClearSyncErrors = async () => {
    if (!dbFs || syncErrors.length === 0) return;
    try {
      await Promise.all(
        syncErrors.map((errItem) => deleteDoc(doc(dbFs!, 'syncErrors', errItem.errorId)))
      );
      await writeClientAdminLog(
        'clear_sync_errors',
        '',
        `Cleared ${syncErrors.length} resolved sync error logs`
      );
      pushToast(`Đã xóa ${syncErrors.length} log lỗi đồng bộ cũ`, 'success');
      await loadAdminData();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Không xóa được log lỗi', 'danger');
    }
  };

  const TABS: Array<{ id: AdminTab; label: string; icon: typeof Activity }> = [
    { id: 'overview', label: 'A. Tổng quan', icon: Activity },
    { id: 'users', label: 'B. Người dùng', icon: Users },
    { id: 'user_analytics', label: 'C. Phân tích ND', icon: BarChart3 },
    { id: 'learning_analytics', label: 'D. Học tập', icon: BookOpen },
    { id: 'dictionary', label: 'E. Kho từ điển', icon: Database },
    { id: 'content', label: 'F. Nội dung', icon: FileText },
    { id: 'sources', label: 'G. Nguồn & License', icon: Shield },
    { id: 'system', label: 'H. Hệ thống & Log', icon: ShieldAlert },
  ];

  const filteredSources = DICTIONARY_INVENTORY_SNAPSHOT.sources.filter((s) => {
    const q = sourceQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      s.name.toLowerCase().includes(q) ||
      s.repo.toLowerCase().includes(q) ||
      s.license.toLowerCase().includes(q)
    );
  });

  return (
    <section
      data-testid="admin-dashboard-section"
      className="app-card p-5 space-y-5 border-2 border-[var(--primary)]/35"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-2">
            <Shield className="w-5 h-5 text-[var(--primary-text)]" />
            <h2 className="font-display font-extrabold text-xl">Admin Dashboard</h2>
            <span className="px-2.5 py-0.5 rounded-full bg-[var(--butter)] text-xs font-bold">
              {user.email}
            </span>
          </div>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            Quản trị hệ thống LookEng • Lưu giữ chi tiết hoạt động tối đa 7 ngày • Không truy cập nội
            dung tra cứu cá nhân.
          </p>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => void loadAdminData()}
          className="px-3.5 py-2 rounded-full app-surface-2 text-xs font-bold inline-flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Làm mới
        </button>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 pb-1 border-b border-[var(--border)]">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`px-3 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
                active
                  ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                  : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Range Filter Bar for Analytics Tabs */}
      {(activeTab === 'overview' || activeTab === 'user_analytics') && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-[var(--text-muted)]">Khoảng thời gian:</span>
          {(
            [
              { id: 'today', label: 'Hôm nay' },
              { id: '7d', label: '7 ngày' },
              { id: '30d', label: '30 ngày' },
              { id: 'custom', label: 'Tùy chỉnh' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setRangePreset(opt.id)}
              className={`px-3 py-1 rounded-full font-bold ${
                rangePreset === opt.id
                  ? 'bg-[var(--mint)] text-[var(--text)]'
                  : 'app-surface-2 text-[var(--text-muted)]'
              }`}
            >
              {opt.label}
            </button>
          ))}
          {rangePreset === 'custom' && (
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="px-2.5 py-1 rounded-full app-surface-2 border border-[var(--border)]"
              />
              <span>–</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="px-2.5 py-1 rounded-full app-surface-2 border border-[var(--border)]"
              />
            </div>
          )}
        </div>
      )}

      {/* A. OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            {[
              { label: 'Tổng tài khoản', value: users.length },
              { label: 'Người dùng mới hôm nay', value: newUsersTodayCount },
              { label: 'Đang online', value: analyticsSummary.onlineNow },
              { label: 'DAU / WAU / MAU', value: `${analyticsSummary.dau} / ${analyticsSummary.wau} / ${analyticsSummary.mau}` },
              { label: 'Phiên trong kỳ', value: analyticsSummary.sessionsInRange },
              {
                label: 'Thời gian hoạt động TB',
                value: `${Math.round(analyticsSummary.avgActiveSeconds / 60)} phút`,
              },
              { label: 'Lỗi đồng bộ (7 ngày)', value: syncErrors.length },
              {
                label: 'Cảnh báo hệ thống',
                value: iamStatus === 'iam_required' ? 'Cần IAM preview' : 'Bình thường',
              },
            ].map((kpi) => (
              <div key={kpi.label} className="p-3.5 rounded-[16px] app-surface-2">
                <p className="text-[var(--text-muted)]">{kpi.label}</p>
                <p className="font-display font-extrabold text-base mt-1">{kpi.value}</p>
              </div>
            ))}
          </div>
          {users.length === 0 && (
            <p className="text-xs text-[var(--text-muted)]">
              Chưa có dữ liệu thống kê khác ngoài tài khoản hiện tại. Dữ liệu hiển thị trung thực 0 khi chưa phát sinh.
            </p>
          )}
        </div>
      )}

      {/* B. USER MANAGEMENT */}
      {activeTab === 'users' && (
        <div className="space-y-3">
          <div className="p-3 rounded-[14px] bg-[var(--mint)]/40 text-xs">
            <strong>Quy tắc riêng tư:</strong> Danh sách chỉ hiển thị thông tin tài khoản cơ bản và
            mốc hoạt động trong vòng 7 ngày. Admin không thể xem từ vựng, lịch sử tra cứu hay nội dung
            cá nhân của người dùng.
          </div>

          <div className="flex flex-wrap gap-2 text-xs">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => {
                  setUserSearch(e.target.value);
                  setUserPage(1);
                }}
                placeholder="Tìm theo email, tên hoặc UID..."
                className="w-full pl-8 pr-3 py-2 rounded-full app-surface-2 border border-[var(--border)] outline-none"
              />
            </div>
            <select
              value={roleFilter}
              onChange={(e) => {
                setRoleFilter(e.target.value as typeof roleFilter);
                setUserPage(1);
              }}
              className="px-3 py-2 rounded-full app-surface-2 border border-[var(--border)]"
            >
              <option value="all">Tất cả vai trò</option>
              <option value="super_admin">Super Admin</option>
              <option value="admin">Admin</option>
              <option value="user">User</option>
            </select>
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as typeof statusFilter);
                setUserPage(1);
              }}
              className="px-3 py-2 rounded-full app-surface-2 border border-[var(--border)]"
            >
              <option value="all">Mọi trạng thái</option>
              <option value="active">Đang hoạt động</option>
              <option value="locked">Bị khóa</option>
            </select>
          </div>

          {pagedUsers.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)] py-4 text-center">
              Không tìm thấy người dùng phù hợp.
            </p>
          ) : (
            <div className="space-y-2">
              {pagedUsers.map((row) => {
                const isProtectedSuper =
                  isBootstrappedSuperAdminEmail(row.email) || row.role === 'super_admin';
                const busy = busyActionUid === row.uid;
                return (
                  <div
                    key={row.uid}
                    className="p-3 rounded-[16px] app-surface-2 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold">{row.displayName}</span>
                        <span className="px-2 py-0.5 rounded-full bg-[var(--surface)] font-semibold">
                          {row.role}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full font-bold ${
                            row.accountStatus === 'locked'
                              ? 'bg-[var(--danger)] text-[var(--danger-text)]'
                              : 'bg-[var(--matcha)]'
                          }`}
                        >
                          {row.accountStatus}
                        </span>
                      </div>
                      <p className="text-[var(--text-muted)] truncate">
                        {row.email || '(email ẩn)'} • UID: {row.uid}
                      </p>
                      <p className="text-[var(--text-muted)]">
                        Nền tảng: {row.lastPlatform} • Hoạt động gần nhất (≤7 ngày):{' '}
                        {row.lastSeenBucket || 'Quá 7 ngày / Chưa ghi'}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isProtectedSuper || busy}
                        onClick={() => void handleToggleLock(row)}
                        title={isProtectedSuper ? 'Super Admin được bảo vệ' : undefined}
                        className="px-2.5 py-1.5 rounded-full bg-[var(--surface)] border border-[var(--border)] font-semibold inline-flex items-center gap-1 disabled:opacity-45"
                      >
                        {row.accountStatus === 'locked' ? (
                          <>
                            <Unlock className="w-3 h-3" /> Mở khóa
                          </>
                        ) : (
                          <>
                            <Lock className="w-3 h-3" /> Khóa
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={isProtectedSuper || busy}
                        onClick={() => void handleToggleRole(row)}
                        className="px-2.5 py-1.5 rounded-full bg-[var(--surface)] border border-[var(--border)] font-semibold disabled:opacity-45"
                      >
                        {row.role === 'admin' ? 'Hạ User' : 'Cấp Admin'}
                      </button>

                      <button
                        type="button"
                        disabled={isProtectedSuper || busy}
                        onClick={() => void handleDeleteUser(row)}
                        className="px-2.5 py-1.5 rounded-full bg-[var(--danger)] text-[var(--danger-text)] font-bold inline-flex items-center gap-1 disabled:opacity-45"
                      >
                        <Trash2 className="w-3 h-3" /> Xóa
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex items-center justify-between text-xs pt-1">
            <span>
              Trang {userPage}/{totalPages} ({filteredUsers.length} người dùng)
            </span>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={userPage <= 1}
                onClick={() => setUserPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 rounded-full app-surface-2 disabled:opacity-45"
              >
                Trước
              </button>
              <button
                type="button"
                disabled={userPage >= totalPages}
                onClick={() => setUserPage((p) => Math.min(totalPages, p + 1))}
                className="px-3 py-1 rounded-full app-surface-2 disabled:opacity-45"
              >
                Sau
              </button>
            </div>
          </div>
        </div>
      )}

      {/* C. USER ANALYTICS */}
      {activeTab === 'user_analytics' && (
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 rounded-[14px] app-surface-2">
              <p className="text-[var(--text-muted)]">DAU (Hôm nay)</p>
              <p className="font-display font-extrabold text-lg mt-0.5">{analyticsSummary.dau}</p>
            </div>
            <div className="p-3 rounded-[14px] app-surface-2">
              <p className="text-[var(--text-muted)]">WAU (7 ngày)</p>
              <p className="font-display font-extrabold text-lg mt-0.5">{analyticsSummary.wau}</p>
            </div>
            <div className="p-3 rounded-[14px] app-surface-2">
              <p className="text-[var(--text-muted)]">MAU (30 ngày tổng hợp)</p>
              <p className="font-display font-extrabold text-lg mt-0.5">{analyticsSummary.mau}</p>
            </div>
            <div className="p-3 rounded-[14px] app-surface-2">
              <p className="text-[var(--text-muted)]">Tổng phiên / TB phiên</p>
              <p className="font-display font-extrabold text-lg mt-0.5">
                {analyticsSummary.sessionsInRange} • {analyticsSummary.avgActiveSeconds}s
              </p>
            </div>
          </div>

          <div className="p-4 rounded-[16px] app-surface-2 space-y-2">
            <p className="font-bold">Phân bố nền tảng (trong kỳ)</p>
            {(
              [
                { label: 'Web Desktop', count: analyticsSummary.platformBreakdown.web },
                { label: 'Mobile Web', count: analyticsSummary.platformBreakdown.mobile_web },
                { label: 'PWA Đã cài', count: analyticsSummary.platformBreakdown.pwa },
              ] as const
            ).map((plat) => {
              const total = Math.max(
                1,
                analyticsSummary.platformBreakdown.web +
                  analyticsSummary.platformBreakdown.mobile_web +
                  analyticsSummary.platformBreakdown.pwa
              );
              const pct = Math.round((plat.count / total) * 100);
              return (
                <div key={plat.label} className="space-y-1">
                  <div className="flex justify-between">
                    <span>{plat.label}</span>
                    <span className="font-bold">
                      {plat.count} ({pct}%)
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[var(--surface)] overflow-hidden">
                    <div
                      className="h-full bg-[var(--primary)] rounded-full"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* D. LEARNING ANALYTICS (Aggregate Only) */}
      {activeTab === 'learning_analytics' && (
        <div className="space-y-3 text-xs">
          <p className="text-[var(--text-muted)]">
            Thống kê tổng hợp toàn hệ thống (không chứa danh sách từ riêng tư hay lịch sử tra cứu cá
            nhân).
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-[16px] app-surface-2">
              <p className="text-[var(--text-muted)]">Tổng từ vựng đã lưu (toàn user)</p>
              <p className="font-display font-extrabold text-lg mt-1">
                {aggregateLearningStats.totalSavedWords.toLocaleString('vi-VN')}
              </p>
            </div>
            <div className="p-3.5 rounded-[16px] app-surface-2">
              <p className="text-[var(--text-muted)]">Tổng lượt ôn tập thẻ SM-2</p>
              <p className="font-display font-extrabold text-lg mt-1">
                {aggregateLearningStats.totalReviewedCards.toLocaleString('vi-VN')}
              </p>
            </div>
            <div className="p-3.5 rounded-[16px] app-surface-2">
              <p className="text-[var(--text-muted)]">Tổng điểm hoạt động</p>
              <p className="font-display font-extrabold text-lg mt-1">
                {aggregateLearningStats.totalLearningPoints.toLocaleString('vi-VN')}
              </p>
            </div>
            <div className="p-3.5 rounded-[16px] app-surface-2">
              <p className="text-[var(--text-muted)]">Chuỗi streak cao nhất</p>
              <p className="font-display font-extrabold text-lg mt-1">
                {aggregateLearningStats.maxStreak} ngày
              </p>
            </div>
            <div className="p-3.5 rounded-[16px] app-surface-2">
              <p className="text-[var(--text-muted)]">Số ngày học TB / user</p>
              <p className="font-display font-extrabold text-lg mt-1">
                {aggregateLearningStats.avgActiveDays} ngày
              </p>
            </div>
          </div>
        </div>
      )}

      {/* E. DICTIONARY INVENTORY */}
      {activeTab === 'dictionary' && (
        <div className="space-y-4 text-xs">
          <div className="p-3.5 rounded-[16px] bg-[var(--mint)]/45 space-y-1">
            <p className="font-bold">
              Release Public: {DICTIONARY_INVENTORY_SNAPSHOT.datasetVersion} (Pack v
              {DICTIONARY_INVENTORY_SNAPSHOT.packVersion})
            </p>
            <p>
              Chỉ lưu dữ liệu từ điển dưới dạng static packs &amp; IndexedDB cục bộ — tuyệt đối không
              đẩy lên Firestore.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 rounded-[14px] app-surface-2">
              <p className="text-[var(--text-muted)]">Entries công khai</p>
              <p className="font-display font-extrabold text-base mt-0.5">
                {DICTIONARY_INVENTORY_SNAPSHOT.publicEntries.toLocaleString('vi-VN')}
              </p>
            </div>
            <div className="p-3 rounded-[14px] app-surface-2">
              <p className="text-[var(--text-muted)]">Senses công khai</p>
              <p className="font-display font-extrabold text-base mt-0.5">
                {DICTIONARY_INVENTORY_SNAPSHOT.publicSenses.toLocaleString('vi-VN')}
              </p>
            </div>
            <div className="p-3 rounded-[14px] app-surface-2">
              <p className="text-[var(--text-muted)]">Biến thể (Inflections)</p>
              <p className="font-display font-extrabold text-base mt-0.5">
                {DICTIONARY_INVENTORY_SNAPSHOT.publicInflections.toLocaleString('vi-VN')}
              </p>
            </div>
            <div className="p-3 rounded-[14px] app-surface-2">
              <p className="text-[var(--text-muted)]">Shards &amp; Dung lượng nén</p>
              <p className="font-display font-extrabold text-base mt-0.5">
                {DICTIONARY_INVENTORY_SNAPSHOT.packShardsTotal} shards •{' '}
                {formatBytesMb(DICTIONARY_INVENTORY_SNAPSHOT.totalCompressedBytes)}
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <p className="font-bold">5 Gói từ điển offline (public/dict-pack)</p>
            {DICTIONARY_INVENTORY_SNAPSHOT.packs.map((pack) => (
              <div
                key={pack.packId}
                className="p-3 rounded-[14px] app-surface-2 flex flex-wrap justify-between gap-2"
              >
                <div>
                  <p className="font-bold">{pack.displayName}</p>
                  <p className="text-[var(--text-muted)]">
                    ID: {pack.packId} • {pack.shardCount} shards • {pack.license}
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-bold">
                    {pack.entryCount.toLocaleString('vi-VN')} từ /{' '}
                    {pack.senseCount.toLocaleString('vi-VN')} nghĩa
                  </p>
                  <p className="text-[var(--text-muted)]">
                    Gzip: {formatBytesMb(pack.compressedSizeBytes)}
                  </p>
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3.5 rounded-[16px] app-surface-2 space-y-2">
              <p className="font-bold">
                10 Chuyên ngành (
                {DICTIONARY_INVENTORY_SNAPSHOT.publicDomainSensesTotal.toLocaleString('vi-VN')} nghĩa
                chuyên ngành)
              </p>
              {DICTIONARY_INVENTORY_SNAPSHOT.domains.map((dom) => (
                <div key={dom.domainId} className="flex justify-between">
                  <span>{dom.labelVi}</span>
                  <span className="font-bold">{dom.senseCount.toLocaleString('vi-VN')}</span>
                </div>
              ))}
            </div>

            <div className="p-3.5 rounded-[16px] app-surface-2 space-y-2">
              <p className="font-bold">Trạng thái dịch nghĩa chuyên ngành</p>
              <div className="flex justify-between">
                <span>SOURCE_VERIFIED (Nguồn xác minh)</span>
                <span className="font-bold">
                  {DICTIONARY_INVENTORY_SNAPSHOT.translationStatusCounts.SOURCE_VERIFIED.toLocaleString('vi-VN')}
                </span>
              </div>
              <div className="flex justify-between">
                <span>MODEL_TRANSLATED (LLM dịch ngữ cảnh)</span>
                <span className="font-bold">
                  {DICTIONARY_INVENTORY_SNAPSHOT.translationStatusCounts.MODEL_TRANSLATED.toLocaleString('vi-VN')}
                </span>
              </div>
              <div className="flex justify-between">
                <span>HUMAN_REVIEW_REQUIRED</span>
                <span className="font-bold">
                  {DICTIONARY_INVENTORY_SNAPSHOT.translationStatusCounts.HUMAN_REVIEW_REQUIRED.toLocaleString('vi-VN')}
                </span>
              </div>
              <div className="flex justify-between">
                <span>PENDING</span>
                <span className="font-bold">
                  {DICTIONARY_INVENTORY_SNAPSHOT.translationStatusCounts.PENDING.toLocaleString('vi-VN')}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* F. LEARNING CONTENT */}
      {activeTab === 'content' && (
        <div className="space-y-3 text-xs">
          <div className="p-3.5 rounded-[16px] app-surface-2 flex flex-wrap justify-between gap-2">
            <span className="font-bold">Tổng số mục học liệu tĩnh offline</span>
            <span className="font-display font-extrabold text-base">
              {learningInventory.totalReadyAllModules.toLocaleString('vi-VN')} /{' '}
              {learningInventory.totalItemsAllModules.toLocaleString('vi-VN')} mục (Sẵn sàng)
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {learningInventory.modules.map((mod) => (
              <div
                key={mod.id}
                className="p-3 rounded-[14px] app-surface-2 flex items-center justify-between gap-2"
              >
                <div>
                  <p className="font-bold">{mod.name}</p>
                  <p className="text-[var(--text-muted)]">{mod.dataFiles.length} tệp dữ liệu</p>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-[var(--matcha)] font-bold shrink-0">
                  {mod.readyItems}/{mod.totalItems}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* G. DATA SOURCES & LICENSE */}
      {activeTab === 'sources' && (
        <div className="space-y-4 text-xs">
          <div className="p-3.5 rounded-[16px] bg-[var(--butter)]/70 space-y-1.5">
            <p className="font-bold">
              Nguồn bị giữ lại / không phân phối công khai (Held-back Summary — Leaked:{' '}
              {DICTIONARY_INVENTORY_SNAPSHOT.heldBackSummary.leakedHeldOrProhibitedCount})
            </p>
            <p>
              Tổng cộng{' '}
              <strong>
                {DICTIONARY_INVENTORY_SNAPSHOT.heldBackSummary.totalEntriesExcluded.toLocaleString('vi-VN')}
              </strong>{' '}
              mục từ đã bị loại hoàn toàn khỏi gói công khai:
            </p>
            {DICTIONARY_INVENTORY_SNAPSHOT.heldBackSummary.reasons.map((r) => (
              <p key={r.source}>
                • <strong>{r.source}</strong> ({r.entries.toLocaleString('vi-VN')} mục): {r.reason}
              </p>
            ))}
            <p className="text-[var(--text-muted)]">
              Các nguồn HOLD khác bị loại trừ:{' '}
              {DICTIONARY_INVENTORY_SNAPSHOT.heldBackSummary.otherExcludedSources.join(', ')}
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold">
                {DICTIONARY_INVENTORY_SNAPSHOT.sources.length} Nguồn công khai đủ quyền tái phân
                phối
              </p>
              <input
                type="text"
                value={sourceQuery}
                onChange={(e) => setSourceQuery(e.target.value)}
                placeholder="Lọc theo tên nguồn hoặc license..."
                className="px-3 py-1.5 rounded-full app-surface-2 border border-[var(--border)] outline-none"
              />
            </div>

            <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
              {filteredSources.map((src) => (
                <div
                  key={src.repo}
                  className="p-2.5 rounded-[12px] app-surface-2 flex flex-wrap items-center justify-between gap-2"
                >
                  <div>
                    <p className="font-bold">{src.name}</p>
                    <p className="text-[var(--text-muted)]">{src.repo}</p>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full bg-[var(--surface)] font-semibold">
                    {src.license}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* H. SYSTEM HEALTH & LOGS */}
      {activeTab === 'system' && (
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3.5 rounded-[16px] app-surface-2 space-y-1">
              <p className="font-bold">Cấu hình Firebase Runtime</p>
              <p>Project ID: {FIREBASE_RUNTIME_INFO.projectId}</p>
              <p className="truncate">Database ID: {FIREBASE_RUNTIME_INFO.firestoreDatabaseId}</p>
              <p>
                RTDB Presence:{' '}
                {FIREBASE_RUNTIME_INFO.hasRtdbUrl
                  ? getRtdbPresenceState()
                  : 'Chưa cấu hình databaseURL (đang dùng fallback Firestore)'}
              </p>
              <p>Admin SDK IAM Status: {iamStatus}</p>
            </div>

            <div className="p-3.5 rounded-[16px] app-surface-2 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="font-bold">Dọn dữ liệu 7 ngày (Retention)</p>
                <button
                  type="button"
                  disabled={cleaningRetention}
                  onClick={() => void handleRunRetentionCleanup()}
                  className="px-3 py-1 rounded-full bg-[var(--primary)] text-[var(--primary-text)] font-bold"
                >
                  {cleaningRetention ? 'Đang dọn...' : 'Chạy dọn ngay'}
                </button>
              </div>
              <p>Lần chạy gần nhất: {formatDateTime(retentionMeta?.lastCleanupAtMs)}</p>
              <p>
                Đã xóa: {retentionMeta?.deletedExpiredSessions ?? 0} phiên •{' '}
                {retentionMeta?.deletedExpiredErrors ?? 0} lỗi •{' '}
                {retentionMeta?.clearedStaleLastSeen ?? 0} lastSeen cũ
              </p>
            </div>
          </div>

          <div className="p-3.5 rounded-[16px] app-surface-2 space-y-1">
            <p className="font-bold">Toàn vẹn Manifest từ điển (SHA-256)</p>
            <p className="font-mono break-all text-[11px]">
              shard-manifest: {DICTIONARY_INVENTORY_SNAPSHOT.shardManifestSha256}
            </p>
            <p className="font-mono break-all text-[11px]">
              packs-manifest: {DICTIONARY_INVENTORY_SNAPSHOT.packsManifestSha256}
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold">Lỗi đồng bộ gần đây ({syncErrors.length})</p>
              {syncErrors.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleClearSyncErrors()}
                  className="px-3 py-1 rounded-full app-surface-2 hover:bg-[var(--danger)]/40 text-[11px] font-bold inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" />
                  Xóa log lỗi cũ
                </button>
              )}
            </div>
            {syncErrors.length === 0 ? (
              <p className="text-[var(--text-muted)]">Chưa có lỗi đồng bộ nào được ghi nhận.</p>
            ) : (
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {syncErrors.map((err) => (
                  <div
                    key={err.errorId}
                    className="p-2.5 rounded-[12px] bg-[var(--danger)]/40 flex justify-between gap-2"
                  >
                    <div>
                      <p className="font-bold">
                        <AlertTriangle className="w-3 h-3 inline mr-1" />
                        {err.code} ({err.area})
                      </p>
                      <p>{err.message}</p>
                    </div>
                    <span className="text-[var(--text-muted)] shrink-0">
                      {formatDateTime(err.createdAtMs)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <p className="font-bold">Nhật ký quản trị bất biến ({adminLogs.length})</p>
            {adminLogs.length === 0 ? (
              <p className="text-[var(--text-muted)]">Chưa có thao tác quản trị nào.</p>
            ) : (
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {adminLogs.map((log) => (
                  <div
                    key={log.logId}
                    className="p-2.5 rounded-[12px] app-surface-2 flex flex-wrap justify-between gap-2"
                  >
                    <div>
                      <p className="font-bold">
                        {log.action} • {log.actorEmail}
                      </p>
                      <p className="text-[var(--text-muted)]">
                        {log.targetUid ? `Target: ${log.targetUid} • ` : ''}
                        {log.details}
                      </p>
                    </div>
                    <span className="text-[var(--text-muted)]">{formatDateTime(log.createdAtMs)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Mounted existing AI Priority & /api/health Diagnostics */}
          <AiAndServiceAdminSection />
        </div>
      )}
    </section>
  );
}
