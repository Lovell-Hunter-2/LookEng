import { useEffect } from 'react';
import { AlertTriangle, Download, HardDrive, ShieldCheck, Trash2, X } from 'lucide-react';
import {
  formatByteSize,
  type PackInstallConfirmDetails,
  type PackRemoveConfirmDetails,
} from '../services/offlineDictionary';

interface InstallConfirmDialogProps {
  details: PackInstallConfirmDetails;
  isOnline: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function OfflinePackInstallDialog({
  details,
  isOnline,
  onConfirm,
  onCancel,
}: InstallConfirmDialogProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onCancel]);

  const { pack } = details;
  const isComposite = pack.packKind === 'composite_bundle';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="offline-pack-install-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#2F3A2C]/35 backdrop-blur-xs p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        className="app-card w-full sm:max-w-lg rounded-t-[20px] sm:rounded-[16px] p-5 max-h-[88vh] overflow-y-auto space-y-4"
        data-testid="offline-pack-install-dialog"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-[var(--text-muted)]">
              {details.isResume ? 'Tiếp tục tải gói từ điển' : 'Xác nhận tải gói từ điển'}
            </p>
            <h3 id="offline-pack-install-title" className="font-display text-lg font-bold leading-snug">
              {pack.displayName}
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Đóng hộp thoại xác nhận tải gói"
            className="min-w-[44px] min-h-[44px] -mr-2 -mt-2 flex items-center justify-center rounded-full hover:bg-[var(--surface-alt)] focus-visible:outline-2 focus-visible:outline-[var(--text)]"
          >
            <X className="w-5 h-5" strokeWidth={1.75} />
          </button>
        </div>

        <div className="space-y-2 text-sm text-[var(--text)]">
          <p>{pack.description}</p>
          <p className="text-xs text-[var(--text-muted)]">{details.scopeNote}</p>
        </div>

        {isComposite && details.includedPackNames.length > 0 && (
          <div className="p-3.5 rounded-[12px] app-surface-2 space-y-1.5 text-xs">
            <p className="font-bold text-[var(--text)]">Nội dung được cài đặt offline:</p>
            <ul className="list-disc pl-4 space-y-0.5 text-[var(--text-muted)]">
              {details.includedPackNames.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="p-3.5 rounded-[12px] app-surface-2 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-3">
            <span className="text-[var(--text-muted)]">Dung lượng cần tải thêm</span>
            <span className="font-bold tabular-nums text-[var(--text)]" data-testid="install-dialog-download-size">
              {formatByteSize(details.additionalCompressedBytes)}
            </span>
          </div>

          {details.alreadySavedCompressedBytes > 0 && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-[var(--text-muted)]">Đã có sẵn trên thiết bị (được bỏ qua)</span>
              <span className="font-semibold tabular-nums text-[var(--text)]">
                {formatByteSize(details.alreadySavedCompressedBytes)}
              </span>
            </div>
          )}

          <div className="flex items-center justify-between gap-3">
            <span className="text-[var(--text-muted)]">Bộ nhớ ước tính cần thêm</span>
            <span className="font-bold tabular-nums text-[var(--text)]" data-testid="install-dialog-storage-size">
              ~{formatByteSize(details.additionalStorageBytes)}
            </span>
          </div>

          <div className="flex items-center justify-between gap-3 pt-1.5 border-t border-[var(--border)]">
            <span className="text-[var(--text-muted)] flex items-center gap-1">
              <HardDrive className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
              Bộ nhớ trình duyệt còn trống
            </span>
            <span className="font-semibold tabular-nums text-[var(--text)]">
              {details.storageEstimateSupported && details.availableStorageBytes !== null
                ? formatByteSize(details.availableStorageBytes)
                : 'Không xác định'}
            </span>
          </div>

          {!details.storageEstimateSupported && (
            <p className="text-[11px] text-[var(--text-muted)]">
              Trình duyệt không hỗ trợ ước tính bộ nhớ còn trống; hãy đảm bảo thiết bị đủ khoảng trống
              theo mức ước tính ở trên.
            </p>
          )}
        </div>

        {details.hasInsufficientStorageWarning && (
          <div
            role="alert"
            className="p-3.5 rounded-[12px] bg-[var(--danger)] text-[var(--danger-text)] text-xs space-y-1"
          >
            <p className="font-bold flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" strokeWidth={1.75} />
              Dung lượng trống có thể không đủ
            </p>
            <p>
              Trình duyệt ước tính còn {formatByteSize(details.availableStorageBytes)}, thấp hơn mức
              cần thêm (~{formatByteSize(details.additionalStorageBytes)}). Bạn nên cài gói nhỏ hơn
              hoặc dọn bộ nhớ trước.
            </p>
          </div>
        )}

        {!isOnline && details.additionalCompressedBytes > 0 && (
          <div
            role="status"
            className="p-3.5 rounded-[12px] bg-[var(--butter)] text-[var(--text)] text-xs space-y-1"
          >
            <p className="font-bold">Thiết bị đang ngoại tuyến</p>
            <p>Cần kết nối mạng để tải dữ liệu từ điển mới về thiết bị.</p>
          </div>
        )}

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[44px] px-4 py-2 rounded-full app-surface-2 hover:bg-[var(--border)]/60 text-xs font-bold whitespace-nowrap transition-colors"
          >
            Hủy
          </button>
          <button
            type="button"
            disabled={!isOnline && details.additionalCompressedBytes > 0}
            onClick={onConfirm}
            data-testid="confirm-install-pack-btn"
            className="min-h-[44px] px-5 py-2 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <Download className="w-4 h-4 shrink-0" strokeWidth={1.75} />
            {details.isResume ? 'Tiếp tục tải' : 'Bắt đầu tải xuống'}
          </button>
        </div>
      </div>
    </div>
  );
}

interface RemoveConfirmDialogProps {
  details: PackRemoveConfirmDetails;
  removing: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function OfflinePackRemoveDialog({
  details,
  removing,
  onConfirm,
  onCancel,
}: RemoveConfirmDialogProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !removing) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onCancel, removing]);

  const { pack } = details;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="offline-pack-remove-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#2F3A2C]/35 backdrop-blur-xs p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !removing) onCancel();
      }}
    >
      <div
        className="app-card w-full sm:max-w-lg rounded-t-[20px] sm:rounded-[16px] p-5 max-h-[88vh] overflow-y-auto space-y-4"
        data-testid="offline-pack-remove-dialog"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-[var(--text-muted)]">Gỡ gói từ điển offline</p>
            <h3 id="offline-pack-remove-title" className="font-display text-lg font-bold leading-snug">
              {pack.displayName}
            </h3>
          </div>
          <button
            type="button"
            disabled={removing}
            onClick={onCancel}
            aria-label="Đóng hộp thoại gỡ gói"
            className="min-w-[44px] min-h-[44px] -mr-2 -mt-2 flex items-center justify-center rounded-full hover:bg-[var(--surface-alt)] focus-visible:outline-2 focus-visible:outline-[var(--text)]"
          >
            <X className="w-5 h-5" strokeWidth={1.75} />
          </button>
        </div>

        {!details.canRemoveSafely && details.blockedByPackNames.length > 0 ? (
          <div className="p-3.5 rounded-[12px] bg-[var(--butter)] text-[var(--text)] text-xs space-y-1.5">
            <p className="font-bold">Không thể gỡ trực tiếp gói này</p>
            <p>
              Nội dung của gói này đang được sử dụng bởi:{' '}
              <strong>{details.blockedByPackNames.join(', ')}</strong>. Hãy gỡ gói tổng hợp trước
              nếu bạn muốn xóa toàn bộ dữ liệu.
            </p>
          </div>
        ) : (
          <div className="space-y-3 text-xs text-[var(--text)]">
            <div className="p-3.5 rounded-[12px] app-surface-2 space-y-1.5">
              <p className="font-bold">Nội dung sẽ không còn tra được khi ngoại tuyến:</p>
              <p className="text-[var(--text-muted)] tabular-nums">
                {pack.entryCount.toLocaleString('vi-VN')} mục từ ·{' '}
                {pack.senseCount.toLocaleString('vi-VN')} nghĩa thuộc gói &ldquo;{pack.displayName}
                &rdquo; (giải phóng ước tính ~{formatByteSize(details.estimatedFreedBytes)}).
              </p>
            </div>

            {details.preservedPackNames.length > 0 && (
              <div className="p-3.5 rounded-[12px] bg-[var(--matcha)]/35 border border-[var(--border)] space-y-1">
                <p className="font-bold">Dữ liệu của các gói khác vẫn được giữ nguyên:</p>
                <p className="text-[var(--text-muted)]">{details.preservedPackNames.join(', ')}</p>
              </div>
            )}

            <p className="flex items-start gap-1.5 text-[var(--text-muted)]">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[var(--text)]" strokeWidth={1.75} />
              <span>
                Từ vựng đã lưu, danh sách, thẻ ôn tập và lịch sử học tập cá nhân trong{' '}
                <span className="font-mono">TraTuDB</span> luôn được giữ nguyên.
              </span>
            </p>
          </div>
        )}

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={removing}
            onClick={onCancel}
            className="min-h-[44px] px-4 py-2 rounded-full app-surface-2 hover:bg-[var(--border)]/60 text-xs font-bold whitespace-nowrap transition-colors"
          >
            {details.canRemoveSafely ? 'Hủy' : 'Đóng'}
          </button>
          {details.canRemoveSafely && (
            <button
              type="button"
              disabled={removing}
              data-loading={removing ? 'true' : undefined}
              onClick={onConfirm}
              data-testid="confirm-remove-pack-btn"
              className="min-h-[44px] px-5 py-2 rounded-full bg-[var(--danger)] border border-[#E2A8A8] text-[var(--danger-text)] text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Trash2 className="w-4 h-4 shrink-0" strokeWidth={1.75} />
              {removing ? 'Đang gỡ...' : 'Xác nhận gỡ gói'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
