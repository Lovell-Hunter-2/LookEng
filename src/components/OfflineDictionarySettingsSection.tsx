import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Database,
  Download,
  HardDrive,
  Layers,
  Package,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  WifiOff,
  XCircle,
} from 'lucide-react';
import {
  OFFLINE_CACHE_LIMIT_PRESETS,
  buildInstallConfirmDetails,
  buildRemoveConfirmDetails,
  cancelPackInstallInSession,
  classifyPackInstallError,
  clearAllPackSessionState,
  clearPackSessionError,
  computeInstalledPacksOverview,
  enforceOfflineCacheLimit,
  formatByteSize,
  formatProgressSummaryText,
  getFriendlyPackDescription,
  getOfflineDictionaryPreferences,
  getPackInstallerSessionSnapshot,
  getPackScopeNote,
  getPackStatusLabel,
  notifyOfflinePacksUpdated,
  offlineDictionaryEngine,
  resolvePackUiStatus,
  runPackInstallInSession,
  saveOfflineDictionaryPreferences,
  sortPackSummaries,
  subscribePackInstallerSession,
  type DictionaryStorageStats,
  type InstalledShardStatusSummary,
  type OfflineDictionaryPreferences,
  type OfflinePackStatusSummary,
  type PackInstallConfirmDetails,
  type PackRemoveConfirmDetails,
  type PackUiStatus,
  type PacksManifest,
} from '../services/offlineDictionary';
import { useApp } from '../store/useApp';
import {
  OfflinePackInstallDialog,
  OfflinePackRemoveDialog,
} from './OfflinePackDialogs';

interface UpdateCheckState {
  checkedAt: number;
  ok: boolean;
  currentVersion: string | null;
  remoteVersion: string | null;
  hasUpdate: boolean;
  totalAvailableShards: number | null;
  errorDetail?: string;
}

const INSTALL_STATUS_LABELS: Record<InstalledShardStatusSummary['installStatus'], string> = {
  not_installed: 'Chưa tải dữ liệu nào',
  partial_lazy: 'Đang dùng một phần (theo gói hoặc tra từ)',
  staging_update: 'Đang chuẩn bị cập nhật',
  installed_full: 'Đã cài đầy đủ',
  rollback_available: 'Có thể khôi phục phiên bản trước',
  failed: 'Lỗi gần nhất',
};

function getPackStatusAppearance(uiStatus: PackUiStatus) {
  switch (uiStatus) {
    case 'installed':
      return {
        bgClass: 'bg-[var(--matcha)] text-[var(--text)]',
        Icon: CheckCircle2,
      };
    case 'downloading':
      return {
        bgClass: 'bg-[var(--sky)] text-[var(--text)]',
        Icon: RefreshCw,
      };
    case 'partial':
      return {
        bgClass: 'bg-[var(--butter)] text-[var(--text)]',
        Icon: Clock,
      };
    case 'needs_update':
      return {
        bgClass: 'bg-[var(--peach)] text-[var(--text)]',
        Icon: RefreshCw,
      };
    case 'failed':
      return {
        bgClass: 'bg-[var(--danger)] text-[var(--danger-text)]',
        Icon: AlertCircle,
      };
    case 'not_installed':
    default:
      return {
        bgClass: 'text-[var(--text-muted)]',
        Icon: Package,
      };
  }
}

export function OfflineDictionarySettingsSection() {
  const isOnline = useApp((s) => s.isOnline);
  const reduceMotion = useApp((s) => s.reduceMotion);
  const pushToast = useApp((s) => s.pushToast);
  const [searchParams] = useSearchParams();

  const mountedRef = useRef(true);
  const sectionRef = useRef<HTMLElement | null>(null);
  const handledAnchorKeyRef = useRef<string | null>(null);
  const session = useSyncExternalStore(
    subscribePackInstallerSession,
    getPackInstallerSessionSnapshot,
    getPackInstallerSessionSnapshot
  );

  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<InstalledShardStatusSummary | null>(null);
  const [stats, setStats] = useState<DictionaryStorageStats | null>(null);
  const [packsManifest, setPacksManifest] = useState<PacksManifest | null>(null);
  const [packSummaries, setPackSummaries] = useState<OfflinePackStatusSummary[]>([]);
  const [manifestError, setManifestError] = useState<{
    reason: 'unavailable_offline' | 'corrupted' | 'aborted' | 'failed';
    detail: string;
  } | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);

  const [prefs, setPrefs] = useState<OfflineDictionaryPreferences>(() =>
    getOfflineDictionaryPreferences()
  );

  const [installConfirmDetails, setInstallConfirmDetails] =
    useState<PackInstallConfirmDetails | null>(null);
  const [preparingInstallPackId, setPreparingInstallPackId] = useState<string | null>(null);
  const [removeConfirmDetails, setRemoveConfirmDetails] =
    useState<PackRemoveConfirmDetails | null>(null);
  const [removingPackId, setRemovingPackId] = useState<string | null>(null);

  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showShardList, setShowShardList] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [applyingUpdate, setApplyingUpdate] = useState(false);
  const [rollingBack, setRollingBack] = useState(false);
  const [updateCheck, setUpdateCheck] = useState<UpdateCheckState | null>(null);
  const [removingShardId, setRemovingShardId] = useState<string | null>(null);
  const [confirmClearOffline, setConfirmClearOffline] = useState(false);
  const [clearingOffline, setClearingOffline] = useState(false);

  const loadOfflineData = useCallback(async (options?: { allowNetworkForManifest?: boolean }) => {
    try {
      if (mountedRef.current) {
        setStorageError(null);
      }
      const allowNetwork = options?.allowNetworkForManifest ?? true;
      const [nextStatus, nextStats, nextPacks] = await Promise.all([
        offlineDictionaryEngine.getInstalledShardStatus(),
        offlineDictionaryEngine.getDictionaryStorageStats(),
        offlineDictionaryEngine.listPacksWithStatus({
          allowNetwork,
        }),
      ]);

      if (!mountedRef.current) return;

      setStatus(nextStatus);
      setStats(nextStats);

      if (nextPacks.ok) {
        setPacksManifest(nextPacks.manifest);
        setPackSummaries(sortPackSummaries(nextPacks.packs));
        setManifestError(null);
      } else {
        setManifestError({
          reason: nextPacks.reason,
          detail: nextPacks.detail,
        });
      }

      if (
        allowNetwork &&
        nextStatus.activeDatasetVersion &&
        (typeof navigator === 'undefined' || navigator.onLine !== false)
      ) {
        try {
          const remoteUpdate = await offlineDictionaryEngine.checkForDatasetUpdate({
            allowNetwork: true,
          });
          if (mountedRef.current && remoteUpdate.ok) {
            setUpdateCheck({
              checkedAt: Date.now(),
              ok: remoteUpdate.ok,
              currentVersion: remoteUpdate.currentVersion,
              remoteVersion: remoteUpdate.remoteVersion,
              hasUpdate: remoteUpdate.hasUpdate,
              totalAvailableShards: remoteUpdate.totalAvailableShards,
              errorDetail: remoteUpdate.errorDetail,
            });
          }
        } catch {
          // Non-fatal background update check
        }
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setStorageError(
        err instanceof Error
          ? err.message
          : 'Không thể đọc trạng thái cơ sở dữ liệu từ điển offline.'
      );
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void loadOfflineData();
    return () => {
      mountedRef.current = false;
    };
  }, [loadOfflineData]);

  // Reload packs manifest automatically when transitioning back online if previous load was offline
  useEffect(() => {
    if (isOnline && manifestError?.reason === 'unavailable_offline') {
      void loadOfflineData({ allowNetworkForManifest: true });
    }
  }, [isOnline, manifestError?.reason, loadOfflineData]);

  useEffect(() => {
    const targetSection = searchParams.get('section');
    if (targetSection !== 'offline-dictionary') {
      handledAnchorKeyRef.current = null;
      return;
    }
    if (loading) return;

    const anchorKey = `offline-dictionary:${searchParams.toString()}`;
    if (handledAnchorKeyRef.current === anchorKey) return;
    handledAnchorKeyRef.current = anchorKey;

    let rafId = 0;
    rafId = window.requestAnimationFrame(() => {
      const el = sectionRef.current;
      if (!el) return;
      el.scrollIntoView({
        behavior: reduceMotion ? 'auto' : 'smooth',
        block: 'start',
      });
      el.focus({ preventScroll: true });
    });

    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [searchParams, loading, reduceMotion]);

  const executePackInstall = useCallback(
    async (packId: string, packDisplayName: string) => {
      setInstallConfirmDetails(null);
      const res = await runPackInstallInSession(offlineDictionaryEngine, packId, {
        allowNetwork: true,
        concurrency: 2,
        onFinished: () => {
          notifyOfflinePacksUpdated();
          void loadOfflineData({ allowNetworkForManifest: false });
        },
      });

      if (!mountedRef.current) return;
      await loadOfflineData({ allowNetworkForManifest: false });

      if (res.ok) {
        notifyOfflinePacksUpdated();
        pushToast(`Đã cài đặt xong gói "${packDisplayName}"`, 'success');
      } else if (res.errorCode === 'aborted') {
        pushToast(`Đã hủy tải gói "${packDisplayName}"`, 'info');
      } else if (res.errorCode === 'insufficient_storage' || res.errorCode === 'quota_exceeded') {
        pushToast(`Không đủ bộ nhớ để cài gói "${packDisplayName}"`, 'danger');
      } else if (res.errorCode === 'unavailable_offline') {
        pushToast('Mất kết nối mạng khi đang tải gói từ điển', 'danger');
      } else if (res.errorCode === 'version_mismatch' || res.errorCode === 'http_404') {
        void loadOfflineData({ allowNetworkForManifest: true });
        pushToast(
          `Dữ liệu gói trên máy chủ đã cập nhật — hãy bấm cập nhật danh sách gói rồi thử lại`,
          'danger'
        );
      } else {
        pushToast(`Tải gói "${packDisplayName}" chưa hoàn tất`, 'danger');
      }
    },
    [loadOfflineData, pushToast]
  );

  const handleRequestInstall = async (summary: OfflinePackStatusSummary) => {
    const packId = summary.pack.packId;
    clearPackSessionError(packId);
    setPreparingInstallPackId(packId);

    try {
      const [planRes, freshStats] = await Promise.all([
        offlineDictionaryEngine.resolvePackInstallPlan(packId, {
          allowNetwork: false,
        }),
        offlineDictionaryEngine.getDictionaryStorageStats(),
      ]);

      if (!mountedRef.current) return;

      const plan = planRes.ok ? planRes.plan : null;
      const details = buildInstallConfirmDetails({
        summary,
        plan,
        manifest: packsManifest,
        browserEstimate: freshStats.browserEstimate,
      });

      if (details.requiresConfirmation || !isOnline || details.hasInsufficientStorageWarning) {
        setInstallConfirmDetails(details);
      } else {
        await executePackInstall(packId, summary.pack.displayName);
      }
    } catch {
      if (!mountedRef.current) return;
      const details = buildInstallConfirmDetails({
        summary,
        manifest: packsManifest,
        browserEstimate: stats?.browserEstimate,
      });
      setInstallConfirmDetails(details);
    } finally {
      if (mountedRef.current) {
        setPreparingInstallPackId(null);
      }
    }
  };

  const handleCancelDownload = (packId: string) => {
    cancelPackInstallInSession(packId);
  };

  const handleRequestRemove = (summary: OfflinePackStatusSummary) => {
    const details = buildRemoveConfirmDetails({
      summary,
      allSummaries: packSummaries,
    });
    setRemoveConfirmDetails(details);
  };

  const handleConfirmRemovePack = async () => {
    if (!removeConfirmDetails) return;
    const { pack } = removeConfirmDetails;
    setRemovingPackId(pack.packId);
    clearPackSessionError(pack.packId);

    try {
      const res = await offlineDictionaryEngine.removeOfflinePack(pack.packId);
      if (!mountedRef.current) return;

      setRemoveConfirmDetails(null);
      await loadOfflineData({ allowNetworkForManifest: false });

      if (res.removed) {
        notifyOfflinePacksUpdated();
        const preservedNote =
          res.retainedSharedShardIds.length > 0
            ? ' (đã giữ nguyên dữ liệu dùng chung với gói khác)'
            : '';
        pushToast(`Đã gỡ gói "${pack.displayName}"${preservedNote}`, 'info');
      } else if (res.reason === 'required_by_installed_pack') {
        pushToast(
          `Gói "${pack.displayName}" đang được sử dụng bởi gói tổng hợp. Hãy gỡ gói tổng hợp trước.`,
          'danger'
        );
      } else if (res.reason === 'pack_in_use') {
        pushToast('Gói đang được sử dụng hoặc đang tải, thử lại sau', 'danger');
      } else if (res.reason === 'storage_error') {
        pushToast('Không thể cập nhật bộ nhớ lưu trữ khi gỡ gói từ điển', 'danger');
      } else {
        pushToast('Không tìm thấy dữ liệu gói để gỡ', 'info');
      }
    } catch {
      if (mountedRef.current) {
        pushToast('Không thể gỡ gói từ điển lúc này', 'danger');
      }
    } finally {
      if (mountedRef.current) {
        setRemovingPackId(null);
      }
    }
  };

  const handleToggleAutoDownload = (enabled: boolean) => {
    const next = saveOfflineDictionaryPreferences({ autoDownloadWhenOnline: enabled });
    setPrefs(next);
    pushToast(
      enabled
        ? 'Đã bật tự động tải phần từ vựng khi tra online'
        : 'Đã tắt tự động tải phần từ vựng khi tra online',
      'info'
    );
  };

  const handleChangeMaxCache = async (bytes: number | null) => {
    const next = saveOfflineDictionaryPreferences({ maxCacheBytes: bytes });
    setPrefs(next);

    if (bytes !== null) {
      try {
        const eviction = await enforceOfflineCacheLimit(offlineDictionaryEngine, bytes);
        await loadOfflineData({ allowNetworkForManifest: false });
        if (eviction && eviction.evictedShardIds.length > 0) {
          pushToast(
            `Đã đặt giới hạn ${formatByteSize(bytes)} và dọn ${eviction.evictedShardIds.length} phần cache tự động (${formatByteSize(eviction.freedBytes)})`,
            'info'
          );
          return;
        }
      } catch {
        pushToast('Đã lưu giới hạn nhưng chưa dọn được bộ nhớ đệm cũ', 'danger');
        return;
      }
    }

    pushToast(
      bytes === null
        ? 'Đã đặt giới hạn cache tự động: Không giới hạn'
        : `Đã đặt giới hạn cache tự động: ${formatByteSize(bytes)}`,
      'success'
    );
  };

  const handleCheckUpdate = async () => {
    if (!isOnline) {
      pushToast('Cần kết nối mạng để kiểm tra cập nhật từ điển', 'danger');
      return;
    }
    setCheckingUpdate(true);
    try {
      const res = await offlineDictionaryEngine.checkForDatasetUpdate({ allowNetwork: true });
      await offlineDictionaryEngine.loadPacksManifest({ forceRefresh: true, allowNetwork: true });
      if (!mountedRef.current) return;

      setUpdateCheck({
        checkedAt: Date.now(),
        ok: res.ok,
        currentVersion: res.currentVersion,
        remoteVersion: res.remoteVersion,
        hasUpdate: res.hasUpdate,
        totalAvailableShards: res.totalAvailableShards,
        errorDetail: res.errorDetail,
      });
      await loadOfflineData({ allowNetworkForManifest: false });

      if (!res.ok) {
        pushToast('Không thể kiểm tra cập nhật gói từ điển lúc này', 'danger');
      } else if (res.hasUpdate) {
        pushToast(`Có phiên bản mới: ${res.remoteVersion}`, 'info');
      } else {
        pushToast(`Dữ liệu từ điển đang ở phiên bản mới nhất (${res.remoteVersion})`, 'success');
      }
    } catch {
      if (mountedRef.current) {
        pushToast('Lỗi khi kiểm tra cập nhật gói từ điển', 'danger');
      }
    } finally {
      if (mountedRef.current) {
        setCheckingUpdate(false);
      }
    }
  };

  const handleApplySafeUpdate = async () => {
    if (!isOnline) {
      pushToast('Cần kết nối mạng để cập nhật dữ liệu từ điển', 'danger');
      return;
    }
    setApplyingUpdate(true);
    try {
      const [remoteShardRes, remotePacksRes] = await Promise.all([
        offlineDictionaryEngine.loadManifest({ forceRefresh: true, allowNetwork: true }),
        offlineDictionaryEngine.loadPacksManifest({ forceRefresh: true, allowNetwork: true }),
      ]);

      const targetShardSet = new Set<string>();
      const installedPackIds = packSummaries
        .filter((s) => s.status === 'installed' || s.status === 'partial')
        .map((s) => s.pack.packId);

      if (remotePacksRes.ok) {
        for (const pid of installedPackIds) {
          const remotePack = remotePacksRes.manifest.packs.find((p) => p.packId === pid);
          if (remotePack) {
            for (const sid of remotePack.requiredShardIds) {
              targetShardSet.add(sid);
            }
          }
        }
      }

      if (remoteShardRes.ok) {
        const remotePrefixIds = new Set([
          ...remoteShardRes.manifest.entryShards.map((s) => s.shardId),
          ...remoteShardRes.manifest.inflectionShards.map((s) => s.shardId),
        ]);
        const currentInstalledIds = [
          ...(status?.installedEntryShards.map((s) => s.shardId) ?? []),
          ...(status?.installedInflectionShards.map((s) => s.shardId) ?? []),
        ];
        for (const sid of currentInstalledIds) {
          if (!sid.includes(':') && remotePrefixIds.has(sid)) {
            targetShardSet.add(sid);
          }
        }
      }

      const res = await offlineDictionaryEngine.stageAndActivateDatasetUpdate(
        Array.from(targetShardSet),
        { allowNetwork: true }
      );
      if (!mountedRef.current) return;
      await loadOfflineData({ allowNetworkForManifest: false });

      if (res.ok) {
        notifyOfflinePacksUpdated();
        setUpdateCheck((prev) =>
          prev
            ? {
                ...prev,
                currentVersion: res.activeDatasetVersion,
                hasUpdate: false,
              }
            : null
        );
        pushToast(`Đã cập nhật an toàn lên phiên bản ${res.activeDatasetVersion}`, 'success');
      } else {
        pushToast(
          res.rolledBack
            ? 'Cập nhật thất bại, hệ thống đã tự khôi phục phiên bản đang dùng'
            : 'Không thể cập nhật dữ liệu từ điển',
          'danger'
        );
      }
    } catch {
      if (mountedRef.current) {
        pushToast('Cập nhật dữ liệu từ điển thất bại', 'danger');
      }
    } finally {
      if (mountedRef.current) {
        setApplyingUpdate(false);
      }
    }
  };

  const handleRollback = async () => {
    setRollingBack(true);
    try {
      const res = await offlineDictionaryEngine.rollbackDatasetVersion();
      if (!mountedRef.current) return;
      await loadOfflineData({ allowNetworkForManifest: false });

      if (res.ok) {
        pushToast(`Đã khôi phục phiên bản ${res.activeDatasetVersion}`, 'success');
      } else {
        pushToast(res.errorDetail || 'Không có phiên bản trước để khôi phục', 'danger');
      }
    } catch {
      if (mountedRef.current) {
        pushToast('Không thể khôi phục phiên bản trước', 'danger');
      }
    } finally {
      if (mountedRef.current) {
        setRollingBack(false);
      }
    }
  };

  const handleRemoveShard = async (shardId: string) => {
    setRemovingShardId(shardId);
    try {
      const res = await offlineDictionaryEngine.removeInstalledShard(shardId);
      if (!mountedRef.current) return;
      await loadOfflineData({ allowNetworkForManifest: false });
      if (res.removed) {
        notifyOfflinePacksUpdated();
        pushToast(`Đã xóa phần dữ liệu ${shardId}`, 'info');
      } else {
        pushToast(
          res.reason === 'shard_in_use'
            ? 'Phần dữ liệu đang được sử dụng, thử lại sau'
            : 'Không tìm thấy phần dữ liệu để xóa',
          'danger'
        );
      }
    } catch {
      if (mountedRef.current) {
        pushToast('Không thể xóa phần dữ liệu này', 'danger');
      }
    } finally {
      if (mountedRef.current) {
        setRemovingShardId(null);
      }
    }
  };

  const handleClearOfflineDictionary = async () => {
    setClearingOffline(true);
    try {
      clearAllPackSessionState();
      await offlineDictionaryEngine.clearOfflineDictionary();
      notifyOfflinePacksUpdated();
      if (!mountedRef.current) return;
      setConfirmClearOffline(false);
      setUpdateCheck(null);
      await loadOfflineData({ allowNetworkForManifest: isOnline });
      pushToast(
        'Đã xóa toàn bộ dữ liệu từ điển offline. Từ vựng và lịch sử học tập cá nhân được giữ nguyên.',
        'success'
      );
    } catch {
      if (mountedRef.current) {
        pushToast('Xóa dữ liệu từ điển offline thất bại', 'danger');
      }
    } finally {
      if (mountedRef.current) {
        setClearingOffline(false);
      }
    }
  };

  const installedOverview = useMemo(
    () => computeInstalledPacksOverview(packSummaries),
    [packSummaries]
  );

  const allInstalledShards = useMemo(
    () =>
      [...(status?.installedEntryShards ?? []), ...(status?.installedInflectionShards ?? [])].sort(
        (a, b) => b.lastAccessedAt - a.lastAccessedAt
      ),
    [status?.installedEntryShards, status?.installedInflectionShards]
  );

  const fullPackShardTotal = useMemo(() => {
    const full = packSummaries.find((s) => s.pack.packId === 'full-offline-dictionary');
    if (full) return full.totalShardCount;
    return status?.totalAvailableShards ?? updateCheck?.totalAvailableShards ?? null;
  }, [packSummaries, status?.totalAvailableShards, updateCheck?.totalAvailableShards]);

  const browserEst = stats?.browserEstimate;
  const hasVersionData = Boolean(
    status?.activeDatasetVersion || packsManifest?.datasetVersion || status?.manifestDatasetVersion
  );
  const activeVersionLabel = !hasVersionData
    ? 'Chưa tải dữ liệu'
    : packsManifest?.privatePersonalUsePromotion?.authorizedByOwner
      ? 'Bản cá nhân đầy đủ'
      : 'Sẵn sàng ngoại tuyến';

  const anyActiveDownload = Object.keys(session.activeDownloads).length > 0;
  const hasAnyInstalledData =
    (stats?.installedShardCount ?? 0) > 0 || Boolean(status?.activeDatasetVersion);

  return (
    <section
      id="offline-dictionary"
      ref={sectionRef}
      tabIndex={-1}
      className="app-card p-5 space-y-6 scroll-mt-16 lg:scroll-mt-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--matcha-deep)]"
      data-testid="offline-dictionary-settings"
      aria-labelledby="offline-dict-heading"
    >
      {/* 1. Section Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-[12px] bg-[var(--matcha)] text-[var(--text)] flex items-center justify-center shrink-0">
            <Database className="w-5 h-5" strokeWidth={1.75} />
          </div>
          <div className="space-y-1 min-w-0">
            <h2 id="offline-dict-heading" className="font-display font-bold text-lg sm:text-xl">
              Từ điển offline
            </h2>
            <p className="text-xs sm:text-sm text-[var(--text-muted)]">
              Tải trước các gói từ điển Anh–Việt để tra từ ngay cả khi không có mạng. Dữ liệu từ
              điển được lưu riêng và không trộn lẫn với kho từ vựng cá nhân của bạn.
            </p>
          </div>
        </div>
      </div>

      {storageError && (
        <div
          role="alert"
          className="p-3.5 rounded-[12px] bg-[var(--danger)] text-[var(--danger-text)] text-xs font-medium flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} />
          <span>{storageError}</span>
        </div>
      )}

      {updateCheck?.ok && updateCheck.hasUpdate && (
        <div
          role="status"
          data-testid="offline-dict-update-banner"
          className="p-3.5 rounded-[12px] bg-[var(--peach)]/35 border border-[var(--border)] flex flex-wrap items-center justify-between gap-3 text-xs"
        >
          <div className="space-y-0.5 min-w-0">
            <p className="font-bold text-[var(--text)]">
              Đã có bộ dữ liệu từ điển mới ({updateCheck.remoteVersion})
            </p>
            <p className="text-[var(--text-muted)]">
              Dữ liệu đang cài trên thiết bị thuộc phiên bản cũ ({updateCheck.currentVersion}). Cập nhật để đồng bộ đầy đủ các gói mới nhất.
            </p>
          </div>
          <button
            type="button"
            disabled={!isOnline || applyingUpdate}
            data-loading={applyingUpdate ? 'true' : undefined}
            data-testid="offline-dict-update-banner-btn"
            onClick={() => void handleApplySafeUpdate()}
            className="min-h-[40px] px-4 py-1.5 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)] font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${applyingUpdate ? 'animate-spin' : ''}`}
              strokeWidth={1.75}
            />
            {applyingUpdate ? 'Đang cập nhật...' : 'Cập nhật ngay'}
          </button>
        </div>
      )}

      {/* 2. Installed Data Overview */}
      <div className="space-y-2.5" aria-labelledby="offline-installed-data-heading">
        <h3 id="offline-installed-data-heading" className="font-display font-bold text-sm">
          Dữ liệu đã cài
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-sm">
          <div className="p-3.5 rounded-[12px] app-surface-2 space-y-1">
            <p className="text-xs text-[var(--text-muted)]">Gói đã cài</p>
            <p className="font-bold tabular-nums" data-testid="offline-dict-installed-packs-count">
              {loading
                ? 'Đang kiểm tra...'
                : packSummaries.length > 0
                  ? installedOverview.summaryLabel
                  : hasAnyInstalledData
                    ? 'Đang dùng bộ nhớ đệm'
                    : 'Chưa cài gói nào'}
            </p>
            {status && (
              <p className="text-xs text-[var(--text-muted)]">
                {INSTALL_STATUS_LABELS[status.installStatus]}
              </p>
            )}
          </div>

          <div className="p-3.5 rounded-[12px] app-surface-2 space-y-1">
            <p className="text-xs text-[var(--text-muted)] flex items-center gap-1">
              <HardDrive className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
              Dung lượng đang sử dụng
            </p>
            <p className="font-bold tabular-nums" data-testid="offline-dict-stored-size">
              {loading ? '—' : formatByteSize(stats?.estimatedStoredBytes ?? 0)}
            </p>
            {!loading && (
              <p className="text-xs text-[var(--text-muted)] tabular-nums">
                {stats && stats.totalGzipBytes > 0
                  ? `Tải nén ${formatByteSize(stats.totalGzipBytes)}`
                  : 'Chưa tốn dung lượng ngoại tuyến'}
                {browserEst?.supported && browserEst.availableBytes !== null
                  ? ` · Còn trống ${formatByteSize(browserEst.availableBytes)}`
                  : ''}
              </p>
            )}
          </div>

          <div className="p-3.5 rounded-[12px] app-surface-2 space-y-1">
            <p className="text-xs text-[var(--text-muted)]">Số mảnh dữ liệu đã cài</p>
            <p className="font-bold tabular-nums" data-testid="offline-dict-shard-count">
              {loading
                ? '—'
                : fullPackShardTotal !== null
                  ? `${stats?.installedShardCount ?? 0} / ${fullPackShardTotal}`
                  : `${stats?.installedShardCount ?? 0}`}
            </p>
            {!loading && stats && (
              <p className="text-xs text-[var(--text-muted)] tabular-nums">
                {stats.entryRecordCount.toLocaleString('vi-VN')} mục từ ·{' '}
                {stats.inflectionRecordCount.toLocaleString('vi-VN')} biến thể
              </p>
            )}
          </div>

          <div className="p-3.5 rounded-[12px] app-surface-2 space-y-1">
            <p className="text-xs text-[var(--text-muted)]">Phiên bản dữ liệu</p>
            <p className="font-bold tabular-nums truncate" data-testid="offline-dict-active-version">
              {loading ? 'Đang đọc...' : activeVersionLabel}
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              {packsManifest?.privatePersonalUsePromotion?.authorizedByOwner
                ? 'Tổng hợp từ Wiktionary tiếng Việt, Thichhoc Dictionary, KOReader English–Vietnamese, EnglishCue (CC BY 4.0), Open English WordNet 2025+ (CC BY 4.0), SlangLane (CC BY 4.0) & SkyPedia EN–VI (bản cá nhân) · Lưu tách biệt với từ vựng cá nhân'
                : 'Tổng hợp từ từ điển mở (Thichhoc, KOReader EN–VI, EnglishCue, Open English WordNet 2025+, SlangLane CC BY 4.0) & 10 lĩnh vực chuyên ngành · Lưu tách biệt với dữ liệu học tập cá nhân'}
            </p>
          </div>
        </div>

        {packsManifest?.privatePersonalUsePromotion?.authorizedByOwner && (
          <div
            data-testid="offline-dict-personal-use-disclosure"
            className="p-3.5 rounded-[12px] bg-[var(--butter)]/35 border border-[var(--border)] space-y-1 text-xs"
          >
            <p className="font-bold text-[var(--text)] flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
              Nguồn dữ liệu bản cá nhân
            </p>
            <p className="text-[var(--text-muted)] leading-relaxed">
              Kết hợp các bộ từ điển mở (Wiktionary tiếng Việt, Thichhoc Dictionary, KOReader
              English–Vietnamese, EnglishCue CC BY 4.0, Open English WordNet 2025+ CC BY 4.0,
              SlangLane CC BY 4.0) cùng dữ liệu bổ sung SkyPedia English–Vietnamese được kích hoạt
              riêng cho mục đích sử dụng cá nhân, không phân phối công khai.
            </p>
          </div>
        )}
      </div>

      {/* 3. Available Packs */}
      <div className="space-y-3" aria-labelledby="offline-available-packs-heading">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 id="offline-available-packs-heading" className="font-display font-bold text-sm">
              Các gói nội dung có sẵn
            </h3>
            <p className="text-xs text-[var(--text-muted)]">
              Chọn cài riêng từng phần nhẹ hoặc tải trọn bộ từ điển để dùng ngoại tuyến hoàn toàn.
            </p>
          </div>
        </div>

        {loading ? (
          <div className="space-y-3" aria-busy="true">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="p-4 rounded-[14px] app-surface-2 animate-pulse space-y-2.5"
              >
                <div className="h-4 w-48 rounded bg-[var(--border)]" />
                <div className="h-3 w-full rounded bg-[var(--border)]/70" />
                <div className="h-3 w-2/3 rounded bg-[var(--border)]/60" />
              </div>
            ))}
          </div>
        ) : manifestError && packSummaries.length === 0 ? (
          <div
            className="p-4 rounded-[14px] app-surface-2 space-y-3 text-xs"
            data-testid="packs-manifest-error"
          >
            <div className="flex items-start gap-2.5">
              <WifiOff className="w-4 h-4 shrink-0 mt-0.5 text-[var(--text)]" strokeWidth={1.75} />
              <div className="space-y-1">
                <p className="font-bold text-sm text-[var(--text)]">
                  {manifestError.reason === 'unavailable_offline'
                    ? 'Chưa thể tải danh sách gói khi đang ngoại tuyến'
                    : 'Không thể đọc danh sách gói từ điển'}
                </p>
                <p className="text-[var(--text-muted)]">
                  {manifestError.reason === 'unavailable_offline'
                    ? 'Hãy kết nối mạng một lần để tải danh mục gói từ điển. Các phần dữ liệu đã cài trước đó vẫn hoạt động bình thường.'
                    : manifestError.detail}
                </p>
              </div>
            </div>
            <div>
              <button
                type="button"
                disabled={!isOnline}
                onClick={() => void loadOfflineData({ allowNetworkForManifest: true })}
                className="min-h-[44px] px-4 py-2 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)] font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />
                Thử tải lại danh sách gói
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3" data-testid="offline-packs-list">
            {packSummaries.map((summary) => {
              const { pack } = summary;
              const activeDownload = session.activeDownloads[pack.packId];
              const liveProgress = activeDownload?.progress ?? null;
              const uiStatus = resolvePackUiStatus(summary, liveProgress);
              const { bgClass: statusBgClass, Icon: StatusIcon } = getPackStatusAppearance(uiStatus);
              const statusLabel = getPackStatusLabel(uiStatus);
              const scopeNote = getPackScopeNote(pack);

              const sessionError = session.errorsByPack[pack.packId];
              const persistedError =
                !sessionError &&
                (uiStatus === 'failed' || uiStatus === 'partial') &&
                summary.record?.lastErrorCode &&
                summary.record.lastErrorCode !== 'aborted'
                  ? classifyPackInstallError(
                      summary.record.lastErrorCode,
                      summary.record.lastErrorDetail,
                      { hasValidatedPartialShards: summary.installedShardCount > 0 }
                    )
                  : null;
              const visibleError = uiStatus === 'downloading' || uiStatus === 'installed'
                ? null
                : sessionError ?? persistedError;

              const hasPartialSavings =
                uiStatus !== 'installed' &&
                uiStatus !== 'needs_update' &&
                summary.downloadedCompressedBytes > 0 &&
                summary.remainingCompressedBytes > 0;

              const progressDisplay =
                uiStatus === 'downloading' && liveProgress
                  ? formatProgressSummaryText(liveProgress)
                  : null;

              const isRecommended = pack.recommendedDefault;
              const isComposite = pack.packKind === 'composite_bundle';
              const isBlockedByDependent =
                summary.installedShardCount > 0 && summary.dependentInstalledPackIds.length > 0;
              const blockingPackNames = summary.dependentInstalledPackIds.map(
                (depId) =>
                  packSummaries.find((s) => s.pack.packId === depId)?.pack.displayName ?? depId
              );

              const cardSurfaceClass = isRecommended
                ? 'bg-[var(--matcha)]/12 border-[var(--border)]'
                : isComposite
                  ? 'bg-[var(--peach)]/12 border-[var(--border)]'
                  : 'bg-[var(--surface)] border-[var(--border)]';

              const iconBadgeClass = isRecommended
                ? 'bg-[var(--matcha)] text-[var(--text)]'
                : isComposite
                  ? 'bg-[var(--peach)] text-[var(--text)]'
                  : pack.packId === 'phrasal-verbs-open'
                    ? 'bg-[var(--sky)] text-[var(--text)]'
                    : pack.packId === 'expressions-koreader'
                      ? 'bg-[var(--lavender)] text-[var(--text)]'
                      : 'bg-[var(--butter)] text-[var(--text)]';

              const statusPaddingClass =
                uiStatus === 'not_installed' ? 'py-1' : 'px-3 py-1 rounded-full';

              return (
                <article
                  key={pack.packId}
                  data-testid={`pack-card-${pack.packId}`}
                  data-pack-status={uiStatus}
                  className={`rounded-[12px] border p-4 space-y-3 transition-colors ${cardSurfaceClass}`}
                >
                  {/* Card Header: Top Meta/Icon Row + Full-Width Title */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div
                          className={`w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 ${iconBadgeClass}`}
                          aria-hidden="true"
                        >
                          {isComposite ? (
                            <Layers className="w-4 h-4" strokeWidth={1.75} />
                          ) : (
                            <BookOpen className="w-4 h-4" strokeWidth={1.75} />
                          )}
                        </div>
                        {isRecommended ? (
                          <span className="text-xs font-bold text-[var(--text)] inline-flex items-center gap-1">
                            <Sparkles className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                            Khuyên dùng để bắt đầu
                          </span>
                        ) : isComposite ? (
                          <span className="text-xs font-semibold text-[var(--text-muted)]">
                            Gói tổng hợp đầy đủ
                          </span>
                        ) : null}
                      </div>

                      <span
                        data-testid={`pack-status-${pack.packId}`}
                        className={`inline-flex items-center gap-1.5 text-xs font-bold whitespace-nowrap shrink-0 ${statusPaddingClass} ${statusBgClass}`}
                      >
                        <StatusIcon
                          className={`w-3.5 h-3.5 shrink-0 ${uiStatus === 'downloading' ? 'animate-spin' : ''}`}
                          strokeWidth={2}
                        />
                        {statusLabel}
                      </span>
                    </div>

                    <h4 className="font-display font-bold text-base leading-snug text-[var(--text)]">
                      {pack.displayName}
                    </h4>
                  </div>

                  {/* Description & Honest Scope */}
                  <div className="space-y-1">
                    <p className="text-xs sm:text-sm text-[var(--text)]">
                      {getFriendlyPackDescription(pack)}
                    </p>
                    <p className="text-xs text-[var(--text-muted)]">{scopeNote}</p>
                  </div>

                  {/* Unboxed Counts & Sizes Metadata */}
                  <div className="space-y-1 text-xs text-[var(--text-muted)] tabular-nums">
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-semibold text-[var(--text)]">
                        {pack.entryCount.toLocaleString('vi-VN')} mục từ
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{pack.senseCount.toLocaleString('vi-VN')} nghĩa</span>
                      <span aria-hidden="true">·</span>
                      <span>{pack.inflectionCount.toLocaleString('vi-VN')} biến thể</span>
                    </p>

                    <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      {uiStatus === 'installed' || uiStatus === 'needs_update' ? (
                        <>
                          <span>
                            Đã cài đặt: {formatByteSize(pack.compressedSizeBytes)} tải nén
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            Bộ nhớ ước tính ~{formatByteSize(summary.estimatedStorageSizeBytes)}
                          </span>
                        </>
                      ) : hasPartialSavings ? (
                        <>
                          <span className="font-semibold text-[var(--text)]">
                            Cần tải thêm {formatByteSize(summary.remainingCompressedBytes)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            Đã có {formatByteSize(summary.downloadedCompressedBytes)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            Bộ nhớ thêm ~{formatByteSize(summary.remainingEstimatedStorageBytes)}
                          </span>
                        </>
                      ) : (
                        <>
                          <span>
                            Tải xuống {formatByteSize(pack.compressedSizeBytes)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            Bộ nhớ ước tính ~{formatByteSize(summary.estimatedStorageSizeBytes)}
                          </span>
                        </>
                      )}
                    </p>
                  </div>

                  {/* Live Download Progress */}
                  {uiStatus === 'downloading' && (
                    <div
                      className="p-3 rounded-[12px] app-surface-2 space-y-2"
                      data-testid={`pack-progress-${pack.packId}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                        <span className="font-semibold text-[var(--text)]">
                          {progressDisplay
                            ? `Đang tải: ${progressDisplay.shardsText}`
                            : 'Đang chuẩn bị tải dữ liệu...'}
                        </span>
                        <span className="font-bold text-[var(--text)]">
                          {progressDisplay
                            ? `${progressDisplay.bytesText} (${progressDisplay.percent}%)`
                            : ''}
                        </span>
                      </div>
                      <div
                        role="progressbar"
                        aria-label={`Tiến độ tải ${pack.displayName}`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={progressDisplay?.percent ?? 0}
                        className="w-full h-2.5 rounded-full bg-[var(--border)] overflow-hidden"
                      >
                        <div
                          className="h-full rounded-full bg-[var(--matcha-deep)] transition-[width] duration-200"
                          style={{ width: `${progressDisplay?.percent ?? 8}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {/* Categorized Error Feedback */}
                  {visibleError && (
                    <div
                      role="alert"
                      data-testid={`pack-error-${pack.packId}`}
                      className={`p-3 rounded-[12px] text-xs space-y-1 ${
                        visibleError.category === 'cancelled'
                          ? 'bg-[var(--surface-alt)] border border-[var(--border)] text-[var(--text)]'
                          : 'bg-[var(--danger)] text-[var(--danger-text)]'
                      }`}
                    >
                      <p className="font-bold flex items-center gap-1.5">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                        {visibleError.title}
                      </p>
                      <p>{visibleError.detail}</p>
                    </div>
                  )}

                  {/* Pack Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      {uiStatus === 'downloading' ? (
                        <>
                          <button
                            type="button"
                            disabled
                            data-loading="true"
                            className="min-h-[44px] px-4 py-2 rounded-full bg-[var(--sky)] text-[var(--text)] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                          >
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" strokeWidth={2} />
                            Đang tải...
                          </button>
                          {activeDownload ? (
                            <button
                              type="button"
                              onClick={() => handleCancelDownload(pack.packId)}
                              aria-label={`Hủy tải ${pack.displayName}`}
                              data-testid={`cancel-pack-${pack.packId}`}
                              className="min-h-[44px] px-4 py-2 rounded-full app-surface-2 hover:bg-[var(--border)]/60 text-xs font-bold whitespace-nowrap shrink-0 transition-colors"
                            >
                              Hủy tải
                            </button>
                          ) : (
                            <span className="text-xs text-[var(--text-muted)]">
                              Đang tiếp tục tiến trình tải từ phiên trước...
                            </span>
                          )}
                        </>
                      ) : uiStatus === 'installed' ? (
                        <>
                          {summary.canRemoveSafely ? (
                            <button
                              type="button"
                              disabled={removingPackId === pack.packId}
                              onClick={() => handleRequestRemove(summary)}
                              aria-label={`Gỡ bỏ ${pack.displayName}`}
                              data-testid={`remove-pack-${pack.packId}`}
                              className="min-h-[44px] px-4 py-2 rounded-full app-surface-2 hover:bg-[var(--danger)] hover:text-[var(--danger-text)] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                              Gỡ bỏ
                            </button>
                          ) : isBlockedByDependent ? (
                            <span className="text-xs text-[var(--text-muted)]">
                              Đang nằm trong {blockingPackNames.join(', ')} — gỡ gói tổng hợp nếu
                              muốn xóa.
                            </span>
                          ) : null}
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={preparingInstallPackId === pack.packId}
                            onClick={() => void handleRequestInstall(summary)}
                            aria-label={`${
                              uiStatus === 'partial'
                                ? 'Tải tiếp'
                                : uiStatus === 'failed'
                                  ? 'Thử lại'
                                  : uiStatus === 'needs_update'
                                    ? 'Cập nhật'
                                    : 'Cài đặt'
                            } ${pack.displayName}`}
                            data-testid={`install-pack-${pack.packId}`}
                            className={`min-h-[44px] px-4 py-2 rounded-full text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                              isRecommended
                                ? 'bg-[var(--matcha)] hover:bg-[var(--matcha-hover)] text-[var(--text)]'
                                : isComposite
                                  ? 'bg-[var(--peach)] hover:bg-[var(--peach-hover)] text-[var(--text)]'
                                  : 'bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)]'
                            }`}
                          >
                            <Download className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                            {preparingInstallPackId === pack.packId
                              ? 'Đang chuẩn bị...'
                              : uiStatus === 'partial'
                                ? 'Tải tiếp'
                                : uiStatus === 'failed'
                                  ? 'Thử lại'
                                  : uiStatus === 'needs_update'
                                    ? 'Cập nhật'
                                    : 'Cài đặt'}
                          </button>

                          {summary.installedShardCount > 0 && summary.canRemoveSafely && (
                            <button
                              type="button"
                              disabled={removingPackId === pack.packId}
                              onClick={() => handleRequestRemove(summary)}
                              aria-label={`Gỡ bỏ dữ liệu đã tải của ${pack.displayName}`}
                              data-testid={`remove-pack-${pack.packId}`}
                              className="min-h-[44px] px-4 py-2 rounded-full app-surface-2 hover:bg-[var(--danger)] hover:text-[var(--danger-text)] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                              Gỡ phần đã tải
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* 4. Collapsed Advanced Management Disclosure */}
      <div className="pt-2 border-t border-[var(--border)] space-y-4">
        <button
          type="button"
          aria-expanded={showAdvanced}
          aria-controls="offline-dict-advanced-panel"
          data-testid="toggle-offline-advanced-btn"
          onClick={() => setShowAdvanced((prev) => !prev)}
          className="w-full min-h-[44px] flex items-center justify-between gap-2 text-left py-1 text-sm font-bold text-[var(--text)] hover:text-[var(--text)]/80"
        >
          <span>Quản lý nâng cao</span>
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--text-muted)]">
            {showAdvanced ? 'Thu gọn' : 'Mở rộng'}
            {showAdvanced ? (
              <ChevronUp className="w-4 h-4 shrink-0" strokeWidth={2} />
            ) : (
              <ChevronDown className="w-4 h-4 shrink-0" strokeWidth={2} />
            )}
          </span>
        </button>

        {showAdvanced && (
          <div
            id="offline-dict-advanced-panel"
            data-testid="offline-dict-advanced-panel"
            className="space-y-4 pt-1"
          >
            {/* Auto-download preference */}
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <p className="text-sm font-semibold">Tự động tải phần từ vựng khi đang online</p>
                <p className="text-xs text-[var(--text-muted)]">
                  Khi nguồn online không trả về nghĩa, LookEng tự tải đúng phần dữ liệu cần thiết để
                  dùng offline về sau.
                </p>
              </div>
              <input
                type="checkbox"
                checked={prefs.autoDownloadWhenOnline}
                onChange={(e) => handleToggleAutoDownload(e.target.checked)}
                data-testid="toggle-auto-download-offline-dict"
                className="w-5 h-5 shrink-0 accent-[var(--primary)]"
              />
            </label>

            {/* Storage limit */}
            <div className="space-y-2 pt-3 border-t border-[var(--border)]">
              <div>
                <p className="text-sm font-semibold">Giới hạn dung lượng cache tự động</p>
                <p className="text-xs text-[var(--text-muted)]">
                  Khi vượt giới hạn, hệ thống tự dọn các phần cache tra cứu ít dùng gần đây (không
                  xóa các gói bạn đã chủ động cài đặt).
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {OFFLINE_CACHE_LIMIT_PRESETS.map((preset) => {
                  const selected = prefs.maxCacheBytes === preset.bytes;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => void handleChangeMaxCache(preset.bytes)}
                      data-testid={`cache-limit-${preset.bytes === null ? 'unlimited' : preset.bytes}`}
                      className={`min-h-[40px] px-3.5 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-colors ${
                        selected
                          ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                          : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Dataset Update Check & Safe Rollback */}
            <div className="space-y-2.5 pt-3 border-t border-[var(--border)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold">Kiểm tra cập nhật bộ dữ liệu</p>
                  <p className="text-xs text-[var(--text-muted)]">
                    Đối chiếu phiên bản gói và mã toàn vẹn dữ liệu trên máy chủ.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!isOnline || checkingUpdate}
                  data-loading={checkingUpdate ? 'true' : undefined}
                  data-testid="check-offline-dict-update-btn"
                  onClick={() => void handleCheckUpdate()}
                  className={`min-h-[40px] px-3.5 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                    checkingUpdate
                      ? 'bg-[var(--accent)] text-[var(--accent-text)]'
                      : 'app-surface-2 hover:bg-[var(--border)]/60'
                  }`}
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`}
                    strokeWidth={1.75}
                  />
                  {checkingUpdate ? 'Đang kiểm tra...' : 'Kiểm tra cập nhật'}
                </button>
              </div>

              {(updateCheck || status?.previousDatasetVersion) && (
                <div className="p-3.5 rounded-[12px] app-surface-2 space-y-2 text-xs">
                  {updateCheck && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="space-y-0.5">
                        {updateCheck.ok ? (
                          <p className="font-semibold text-[var(--text)]">
                            {updateCheck.hasUpdate
                              ? `Có phiên bản mới: ${updateCheck.remoteVersion} (hiện tại: ${
                                  updateCheck.currentVersion || 'chưa kích hoạt'
                                })`
                              : `Bộ dữ liệu đã mới nhất: ${updateCheck.remoteVersion}`}
                          </p>
                        ) : (
                          <p className="font-semibold text-[var(--danger-text)]">
                            Kiểm tra cập nhật thất bại: {updateCheck.errorDetail || 'Lỗi mạng'}
                          </p>
                        )}
                      </div>

                      {updateCheck.ok && updateCheck.hasUpdate && (
                        <button
                          type="button"
                          disabled={!isOnline || applyingUpdate}
                          data-loading={applyingUpdate ? 'true' : undefined}
                          onClick={() => void handleApplySafeUpdate()}
                          className="min-h-[40px] px-3.5 py-1.5 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)] font-bold whitespace-nowrap transition-colors"
                        >
                          {applyingUpdate ? 'Đang cập nhật an toàn...' : 'Cập nhật an toàn'}
                        </button>
                      )}
                    </div>
                  )}

                  {status?.previousDatasetVersion && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border)]/70">
                      <span className="text-[var(--text-muted)]">
                        Có bản sao lưu trước đó:{' '}
                        <strong className="text-[var(--text)]">{status.previousDatasetVersion}</strong>
                      </span>
                      <button
                        type="button"
                        disabled={rollingBack}
                        data-loading={rollingBack ? 'true' : undefined}
                        onClick={() => void handleRollback()}
                        className="min-h-[40px] px-3 py-1 rounded-full bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--border)]/40 font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <RotateCcw className="w-3 h-3" strokeWidth={1.75} />
                        {rollingBack ? 'Đang khôi phục...' : 'Khôi phục phiên bản trước'}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Detailed Installed Shards Technical List */}
            {allInstalledShards.length > 0 && (
              <div className="pt-3 border-t border-[var(--border)] space-y-2">
                <button
                  type="button"
                  aria-expanded={showShardList}
                  onClick={() => setShowShardList((prev) => !prev)}
                  className="min-h-[40px] inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text)] hover:underline"
                >
                  {showShardList ? (
                    <ChevronUp className="w-3.5 h-3.5" strokeWidth={2} />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" strokeWidth={2} />
                  )}
                  <span>
                    {showShardList
                      ? 'Ẩn chi tiết mảnh dữ liệu kỹ thuật'
                      : `Xem chi tiết ${allInstalledShards.length} mảnh dữ liệu kỹ thuật (shards)`}
                  </span>
                </button>

                {showShardList && (
                  <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1">
                    {allInstalledShards.map((shard) => (
                      <div
                        key={shard.pk}
                        className="px-3 py-2 rounded-[12px] app-surface-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-mono font-bold truncate">{shard.shardId}</p>
                          <p className="text-[var(--text-muted)] tabular-nums">
                            {shard.kind === 'entries' ? 'Mục từ' : 'Biến thể'} · {shard.prefixStart}–
                            {shard.prefixEnd} · {shard.recordCount.toLocaleString('vi-VN')} bản ghi ·{' '}
                            {formatByteSize(shard.storageSizeBytes)}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={removingShardId === shard.shardId}
                          onClick={() => void handleRemoveShard(shard.shardId)}
                          aria-label={`Xóa shard ${shard.shardId}`}
                          className="min-h-[36px] px-3 py-1 rounded-full bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--danger)] hover:text-[var(--danger-text)] font-semibold shrink-0 whitespace-nowrap transition-colors"
                        >
                          {removingShardId === shard.shardId ? 'Đang xóa...' : 'Xóa'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Clear ALL Offline Dictionary Data (strictly isolated from TraTuDB) */}
            <div className="pt-3 border-t border-[var(--border)] space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 max-w-lg">
                  <p className="text-sm font-semibold text-[var(--danger-text)]">
                    Xóa toàn bộ dữ liệu từ điển offline
                  </p>
                  <p className="text-xs text-[var(--text-muted)]">
                    Thao tác này xóa tất cả gói từ điển offline đã tải về thiết bị để giải phóng bộ
                    nhớ.
                  </p>
                  <p className="text-xs text-[var(--text)] flex items-start gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0 mt-0.5" strokeWidth={1.75} />
                    <span>
                      Kho từ vựng cá nhân, thẻ ôn tập, danh sách, yêu thích và lịch sử học tập của
                      bạn luôn được lưu tách biệt và giữ nguyên.
                    </span>
                  </p>
                </div>

                {!confirmClearOffline ? (
                  <button
                    type="button"
                    disabled={(!hasAnyInstalledData && !anyActiveDownload) || clearingOffline}
                    onClick={() => setConfirmClearOffline(true)}
                    data-testid="clear-offline-dict-btn"
                    className="min-h-[44px] px-4 py-2 rounded-full app-surface-2 hover:bg-[var(--danger)] hover:text-[var(--danger-text)] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                    Xóa toàn bộ từ điển offline
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={clearingOffline}
                      data-loading={clearingOffline ? 'true' : undefined}
                      onClick={() => void handleClearOfflineDictionary()}
                      data-testid="confirm-clear-offline-dict-btn"
                      className="min-h-[44px] px-4 py-2 rounded-full bg-[var(--danger)] border border-[#E2A8A8] text-[var(--danger-text)] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <XCircle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                      {clearingOffline ? 'Đang xóa...' : 'Xác nhận xóa kho từ điển offline'}
                    </button>
                    <button
                      type="button"
                      disabled={clearingOffline}
                      onClick={() => setConfirmClearOffline(false)}
                      data-testid="cancel-clear-offline-dict-btn"
                      className="min-h-[44px] px-4 py-2 rounded-full app-surface-2 text-xs font-semibold whitespace-nowrap"
                    >
                      Hủy
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Confirmation Dialogs */}
      {installConfirmDetails && (
        <OfflinePackInstallDialog
          details={installConfirmDetails}
          isOnline={isOnline}
          onConfirm={() =>
            void executePackInstall(
              installConfirmDetails.pack.packId,
              installConfirmDetails.pack.displayName
            )
          }
          onCancel={() => setInstallConfirmDetails(null)}
        />
      )}

      {removeConfirmDetails && (
        <OfflinePackRemoveDialog
          details={removeConfirmDetails}
          removing={removingPackId === removeConfirmDetails.pack.packId}
          onConfirm={() => void handleConfirmRemovePack()}
          onCancel={() => setRemoveConfirmDetails(null)}
        />
      )}
    </section>
  );
}
