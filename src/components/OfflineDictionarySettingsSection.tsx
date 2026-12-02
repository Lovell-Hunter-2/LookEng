import { useCallback, useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Database,
  HardDrive,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import {
  OFFLINE_CACHE_LIMIT_PRESETS,
  enforceOfflineCacheLimit,
  formatByteSize,
  getOfflineDictionaryPreferences,
  offlineDictionaryEngine,
  saveOfflineDictionaryPreferences,
  type DictionaryStorageStats,
  type InstalledShardStatusSummary,
  type OfflineDictionaryPreferences,
} from '../services/offlineDictionary';
import { useApp } from '../store/useApp';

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
  not_installed: 'Chưa cài shard nào',
  partial_lazy: 'Đang dùng một phần (tải theo nhu cầu)',
  staging_update: 'Đang chuẩn bị cập nhật',
  installed_full: 'Đã cài đầy đủ',
  rollback_available: 'Có thể khôi phục phiên bản trước',
  failed: 'Lỗi gần nhất',
};

export function OfflineDictionarySettingsSection() {
  const isOnline = useApp((s) => s.isOnline);
  const pushToast = useApp((s) => s.pushToast);

  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<InstalledShardStatusSummary | null>(null);
  const [stats, setStats] = useState<DictionaryStorageStats | null>(null);
  const [prefs, setPrefs] = useState<OfflineDictionaryPreferences>(() =>
    getOfflineDictionaryPreferences()
  );

  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [applyingUpdate, setApplyingUpdate] = useState(false);
  const [rollingBack, setRollingBack] = useState(false);
  const [updateCheck, setUpdateCheck] = useState<UpdateCheckState | null>(null);

  const [showShardList, setShowShardList] = useState(false);
  const [removingShardId, setRemovingShardId] = useState<string | null>(null);
  const [confirmClearOffline, setConfirmClearOffline] = useState(false);
  const [clearingOffline, setClearingOffline] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);

  const loadOfflineStats = useCallback(async () => {
    try {
      setStorageError(null);
      const [nextStatus, nextStats] = await Promise.all([
        offlineDictionaryEngine.getInstalledShardStatus(),
        offlineDictionaryEngine.getDictionaryStorageStats(),
      ]);
      setStatus(nextStatus);
      setStats(nextStats);
    } catch (err) {
      setStorageError(
        err instanceof Error
          ? err.message
          : 'Không thể đọc trạng thái cơ sở dữ liệu từ điển offline.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOfflineStats();
  }, [loadOfflineStats]);

  const handleToggleAutoDownload = (enabled: boolean) => {
    const next = saveOfflineDictionaryPreferences({ autoDownloadWhenOnline: enabled });
    setPrefs(next);
    pushToast(
      enabled
        ? 'Đã bật tự động tải gói từ offline khi online'
        : 'Đã tắt tự động tải thêm gói từ offline',
      'info'
    );
  };

  const handleChangeMaxCache = async (bytes: number | null) => {
    const next = saveOfflineDictionaryPreferences({ maxCacheBytes: bytes });
    setPrefs(next);

    if (bytes !== null) {
      try {
        const eviction = await enforceOfflineCacheLimit(offlineDictionaryEngine, bytes);
        await loadOfflineStats();
        if (eviction && eviction.evictedShardIds.length > 0) {
          pushToast(
            `Đã đặt giới hạn ${formatByteSize(bytes)} và dọn ${eviction.evictedShardIds.length} shard cũ (${formatByteSize(eviction.freedBytes)})`,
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
        ? 'Đã đặt giới hạn cache từ điển offline: Không giới hạn'
        : `Đã đặt giới hạn cache từ điển offline: ${formatByteSize(bytes)}`,
      'success'
    );
  };

  const handleCheckUpdate = async () => {
    if (!isOnline) {
      pushToast('Cần kết nối mạng để kiểm tra phiên bản gói từ điển', 'danger');
      return;
    }
    setCheckingUpdate(true);
    try {
      const res = await offlineDictionaryEngine.checkForDatasetUpdate({ allowNetwork: true });
      setUpdateCheck({
        checkedAt: Date.now(),
        ok: res.ok,
        currentVersion: res.currentVersion,
        remoteVersion: res.remoteVersion,
        hasUpdate: res.hasUpdate,
        totalAvailableShards: res.totalAvailableShards,
        errorDetail: res.errorDetail,
      });
      await loadOfflineStats();
      if (!res.ok) {
        pushToast('Không thể kiểm tra cập nhật gói từ điển lúc này', 'danger');
      } else if (res.hasUpdate) {
        pushToast(`Có phiên bản mới: ${res.remoteVersion}`, 'info');
      } else {
        pushToast(`Gói từ điển đang ở phiên bản mới nhất (${res.remoteVersion})`, 'success');
      }
    } catch {
      pushToast('Lỗi khi kiểm tra cập nhật gói từ điển', 'danger');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleApplySafeUpdate = async () => {
    if (!isOnline) {
      pushToast('Cần kết nối mạng để cập nhật gói từ điển', 'danger');
      return;
    }
    const installedIds = [
      ...(status?.installedEntryShards.map((s) => s.shardId) ?? []),
      ...(status?.installedInflectionShards.map((s) => s.shardId) ?? []),
    ];
    setApplyingUpdate(true);
    try {
      const res = await offlineDictionaryEngine.stageAndActivateDatasetUpdate(installedIds, {
        allowNetwork: true,
      });
      await loadOfflineStats();
      if (res.ok) {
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
            : 'Không thể cập nhật gói từ điển',
          'danger'
        );
      }
    } catch {
      pushToast('Cập nhật gói từ điển thất bại', 'danger');
    } finally {
      setApplyingUpdate(false);
    }
  };

  const handleRollback = async () => {
    setRollingBack(true);
    try {
      const res = await offlineDictionaryEngine.rollbackDatasetVersion();
      await loadOfflineStats();
      if (res.ok) {
        pushToast(`Đã khôi phục phiên bản ${res.activeDatasetVersion}`, 'success');
      } else {
        pushToast(res.errorDetail || 'Không có phiên bản trước để khôi phục', 'danger');
      }
    } catch {
      pushToast('Không thể khôi phục phiên bản trước', 'danger');
    } finally {
      setRollingBack(false);
    }
  };

  const handleRemoveShard = async (shardId: string) => {
    setRemovingShardId(shardId);
    try {
      const res = await offlineDictionaryEngine.removeInstalledShard(shardId);
      await loadOfflineStats();
      if (res.removed) {
        pushToast(`Đã xóa shard ${shardId}`, 'info');
      } else {
        pushToast(
          res.reason === 'shard_in_use'
            ? 'Shard đang được sử dụng, thử lại sau'
            : 'Không tìm thấy shard để xóa',
          'danger'
        );
      }
    } catch {
      pushToast('Không thể xóa shard này', 'danger');
    } finally {
      setRemovingShardId(null);
    }
  };

  const handleClearOfflineDictionary = async () => {
    setClearingOffline(true);
    try {
      await offlineDictionaryEngine.clearOfflineDictionary();
      setConfirmClearOffline(false);
      setUpdateCheck(null);
      await loadOfflineStats();
      pushToast(
        'Đã xóa dữ liệu từ điển offline. Dữ liệu học tập cá nhân được giữ nguyên.',
        'success'
      );
    } catch {
      pushToast('Xóa dữ liệu từ điển offline thất bại', 'danger');
    } finally {
      setClearingOffline(false);
    }
  };

  const allInstalledShards = [
    ...(status?.installedEntryShards ?? []),
    ...(status?.installedInflectionShards ?? []),
  ].sort((a, b) => b.lastAccessedAt - a.lastAccessedAt);

  const totalAvailableShards =
    status?.totalAvailableShards ?? updateCheck?.totalAvailableShards ?? null;

  const browserEst = stats?.browserEstimate;
  const activeVersionLabel =
    status?.activeDatasetVersion || status?.manifestDatasetVersion || 'Chưa tải gói dữ liệu';

  return (
    <section
      className="app-card p-5 space-y-4"
      data-testid="offline-dictionary-settings"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <Database className="w-5 h-5 mt-0.5 shrink-0 text-[var(--primary)]" strokeWidth={1.75} />
          <div>
            <h2 className="font-display font-bold text-lg">Từ điển offline</h2>
            <p className="text-xs text-[var(--text-muted)]">
              Dữ liệu sạch Anh–Việt (thichhoc-dict &amp; KOReader, CC BY-SA 4.0) lưu riêng trong{' '}
              <span className="font-mono">LookEngOfflineDictDB</span>, tải từng phần theo nhu cầu.
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={!isOnline || checkingUpdate}
          data-loading={checkingUpdate ? 'true' : undefined}
          onClick={() => void handleCheckUpdate()}
          className={`px-3.5 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
            checkingUpdate ? 'bg-[var(--accent)] text-[var(--accent-text)]' : 'app-surface-2 hover:bg-[var(--border)]/60'
          }`}
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`}
            strokeWidth={1.75}
          />
          {checkingUpdate ? 'Đang kiểm tra...' : 'Kiểm tra cập nhật'}
        </button>
      </div>

      {storageError && (
        <div className="p-3 rounded-[14px] bg-[var(--danger)] text-[var(--danger-text)] text-xs font-medium">
          {storageError}
        </div>
      )}

      {/* Real statistics grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-sm">
        <div className="p-3.5 rounded-[16px] app-surface-2 space-y-1">
          <p className="text-xs text-[var(--text-muted)]">Phiên bản đang hoạt động</p>
          <p className="font-bold tabular-nums" data-testid="offline-dict-active-version">
            {loading ? 'Đang đọc...' : activeVersionLabel}
          </p>
          {status && (
            <p className="text-xs text-[var(--text-muted)]">
              {INSTALL_STATUS_LABELS[status.installStatus]}
            </p>
          )}
        </div>

        <div className="p-3.5 rounded-[16px] app-surface-2 space-y-1">
          <p className="text-xs text-[var(--text-muted)]">Số shard đã cài / Tổng shard</p>
          <p className="font-bold tabular-nums" data-testid="offline-dict-shard-count">
            {loading
              ? '—'
              : `${stats?.installedShardCount ?? 0} / ${
                  totalAvailableShards !== null ? totalAvailableShards : '—'
                } shard`}
          </p>
          {!loading && stats && (
            <p className="text-xs text-[var(--text-muted)] tabular-nums">
              {stats.installedEntryShardCount} mục từ · {stats.installedInflectionShardCount} biến thể
            </p>
          )}
        </div>

        <div className="p-3.5 rounded-[16px] app-surface-2 space-y-1">
          <p className="text-xs text-[var(--text-muted)]">Dung lượng dữ liệu đã cài</p>
          <p className="font-bold tabular-nums" data-testid="offline-dict-stored-size">
            {loading ? '—' : formatByteSize(stats?.estimatedStoredBytes ?? 0)}
          </p>
          {!loading && stats && (
            <p className="text-xs text-[var(--text-muted)] tabular-nums">
              {stats.entryRecordCount.toLocaleString('vi-VN')} mục từ ·{' '}
              {stats.inflectionRecordCount.toLocaleString('vi-VN')} biến thể · nén{' '}
              {formatByteSize(stats.totalGzipBytes)}
            </p>
          )}
        </div>

        <div className="p-3.5 rounded-[16px] app-surface-2 space-y-1">
          <p className="text-xs text-[var(--text-muted)] flex items-center gap-1">
            <HardDrive className="w-3.5 h-3.5" strokeWidth={1.75} />
            Dung lượng trình duyệt còn trống
          </p>
          {loading ? (
            <p className="font-bold tabular-nums">—</p>
          ) : browserEst?.supported ? (
            <>
              <p className="font-bold tabular-nums" data-testid="offline-dict-browser-quota">
                {browserEst.availableBytes !== null
                  ? `Còn ${formatByteSize(browserEst.availableBytes)}`
                  : 'Đã hỗ trợ Storage API'}
              </p>
              <p className="text-xs text-[var(--text-muted)] tabular-nums">
                Đang dùng {formatByteSize(browserEst.usageBytes)} / Hạn mức{' '}
                {formatByteSize(browserEst.quotaBytes)}
              </p>
            </>
          ) : (
            <p className="text-xs font-semibold text-[var(--text-muted)]" data-testid="offline-dict-browser-quota">
              Trình duyệt không hỗ trợ Storage API để ước lượng dung lượng trống.
            </p>
          )}
        </div>
      </div>

      {/* Update check / Safe activation / Rollback banner */}
      {(updateCheck || status?.previousDatasetVersion) && (
        <div className="p-3.5 rounded-[16px] app-surface-2 space-y-2 text-xs">
          {updateCheck && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                {updateCheck.ok ? (
                  <p className="font-semibold text-[var(--text)]">
                    {updateCheck.hasUpdate
                      ? `Có phiên bản mới: ${updateCheck.remoteVersion} (hiện tại: ${
                          updateCheck.currentVersion || 'chưa kích hoạt'
                        })`
                      : `Gói từ điển đã mới nhất: ${updateCheck.remoteVersion}`}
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
                  className="px-3.5 py-1.5 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)] font-bold transition-colors"
                >
                  {applyingUpdate ? 'Đang cập nhật an toàn...' : 'Cập nhật an toàn'}
                </button>
              )}
            </div>
          )}

          {status?.previousDatasetVersion && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border)]/70">
              <span className="text-[var(--text-muted)]">
                Có bản sao lưu trước đó: <strong className="text-[var(--text)]">{status.previousDatasetVersion}</strong>
              </span>
              <button
                type="button"
                disabled={rollingBack}
                data-loading={rollingBack ? 'true' : undefined}
                onClick={() => void handleRollback()}
                className="px-3 py-1 rounded-full bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--border)]/40 font-semibold inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" strokeWidth={1.75} />
                {rollingBack ? 'Đang khôi phục...' : 'Khôi phục phiên bản trước'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Preferences: auto-download & max cache size */}
      <div className="pt-2 border-t border-[var(--border)] space-y-3.5">
        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <div>
            <p className="text-sm font-semibold">Tự động tải shard khi đang online</p>
            <p className="text-xs text-[var(--text-muted)]">
              Khi nguồn online không trả về nghĩa, LookEng tự tải đúng shard cần thiết để lưu dùng
              offline về sau.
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

        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold">Giới hạn dung lượng cache từ điển offline</p>
              <p className="text-xs text-[var(--text-muted)]">
                Khi vượt giới hạn, hệ thống tự dọn các shard ít dùng gần đây (LRU).
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 pt-0.5">
            {OFFLINE_CACHE_LIMIT_PRESETS.map((preset) => {
              const selected = prefs.maxCacheBytes === preset.bytes;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => void handleChangeMaxCache(preset.bytes)}
                  data-testid={`cache-limit-${preset.bytes === null ? 'unlimited' : preset.bytes}`}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-colors ${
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
      </div>

      {/* Expandable list of installed shards */}
      {allInstalledShards.length > 0 && (
        <div className="pt-2 border-t border-[var(--border)] space-y-2">
          <button
            type="button"
            onClick={() => setShowShardList((prev) => !prev)}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text)] hover:underline"
          >
            {showShardList ? (
              <ChevronUp className="w-3.5 h-3.5" strokeWidth={2} />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" strokeWidth={2} />
            )}
            <span>
              {showShardList
                ? 'Ẩn danh sách shard đã cài'
                : `Xem ${allInstalledShards.length} shard đã cài trên máy`}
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
                    className="px-2.5 py-1 rounded-full bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--danger)] hover:text-[var(--danger-text)] font-semibold shrink-0 transition-colors"
                  >
                    {removingShardId === shard.shardId ? 'Đang xóa...' : 'Xóa'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Clear offline dictionary with confirmation */}
      <div className="pt-2 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold">Xóa dữ liệu từ điển offline</p>
          <p className="text-xs text-[var(--text-muted)]">
            Chỉ xóa kho từ điển offline (<span className="font-mono">LookEngOfflineDictDB</span>); giữ
            nguyên toàn bộ từ vựng đã lưu, thẻ ôn tập, danh sách, yêu thích và lịch sử học tập.
          </p>
        </div>

        {!confirmClearOffline ? (
          <button
            type="button"
            disabled={(stats?.installedShardCount ?? 0) === 0 && !status?.activeDatasetVersion}
            onClick={() => setConfirmClearOffline(true)}
            data-testid="clear-offline-dict-btn"
            className="px-3.5 py-2 rounded-full app-surface-2 hover:bg-[var(--danger)] hover:text-[var(--danger-text)] text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            Xóa từ điển offline
          </button>
        ) : (
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={clearingOffline}
              data-loading={clearingOffline ? 'true' : undefined}
              onClick={() => void handleClearOfflineDictionary()}
              data-testid="confirm-clear-offline-dict-btn"
              className="px-3.5 py-2 rounded-full bg-[var(--danger)] border border-[#E2A8A8] text-[var(--danger-text)] text-xs font-bold"
            >
              {clearingOffline ? 'Đang xóa...' : 'Xác nhận xóa từ điển offline'}
            </button>
            <button
              type="button"
              onClick={() => setConfirmClearOffline(false)}
              className="px-3 py-2 rounded-full app-surface-2 text-xs font-semibold"
            >
              Hủy
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
