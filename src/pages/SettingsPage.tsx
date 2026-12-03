import { useRef, useState } from 'react';
import { Download, Smartphone, Trash2, Upload } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import {
  DEFAULT_SETTINGS,
  db,
  exportAllDataJson,
  importAllDataJson,
} from '../services/db';
import { migrateLegacyVocabularyToUnified } from '../services/vocabFlow';
import { backfillLegacyLearningActivities } from '../services/learningActivity';
import { OfflineDictionarySettingsSection } from '../components/OfflineDictionarySettingsSection';
import { useApp } from '../store/useApp';
import type { DictTab, FontSizeMode } from '../types';

export function SettingsPage() {
  const defaultDictTab = useApp((s) => s.defaultDictTab);
  const fontSize = useApp((s) => s.fontSize);
  const reduceMotion = useApp((s) => s.reduceMotion);
  const updateSettings = useApp((s) => s.updateSettings);
  const pushToast = useApp((s) => s.pushToast);

  const { isInstallable, isInstalled, install } = usePWAInstall();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [confirmClearCache, setConfirmClearCache] = useState(false);
  const [deleteAllStep, setDeleteAllStep] = useState<0 | 1 | 2>(0);

  const handleExport = async () => {
    try {
      const json = await exportAllDataJson();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `lookeng-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      pushToast('Đã xuất tệp sao lưu JSON', 'success');
    } catch {
      pushToast('Xuất dữ liệu thất bại', 'danger');
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const raw = await file.text();
      await importAllDataJson(raw);
      await migrateLegacyVocabularyToUnified(true);
      await backfillLegacyLearningActivities(true);
      useApp.getState().bumpActivityVersion();
      await useApp.getState().init();
      pushToast('Đã nhập dữ liệu thành công', 'success');
    } catch {
      pushToast('Tệp JSON không hợp lệ hoặc bị lỗi', 'danger');
    }
  };

  const handleClearCaches = async () => {
    await db.transaction(
      'rw',
      [db.lookups, db.grammarCache, db.storyCache, db.quoteVocabCache],
      async () => {
        await db.lookups.clear();
        await db.grammarCache.clear();
        await db.storyCache.clear();
        await db.quoteVocabCache.clear();
      }
    );
    setConfirmClearCache(false);
    pushToast('Đã xóa bộ nhớ đệm tra cứu & bài học', 'success');
  };

  const handleDeleteAllData = async () => {
    await db.transaction('rw', db.tables, async () => {
      for (const table of db.tables) {
        await table.clear();
      }
      await db.settings.put(DEFAULT_SETTINGS);
    });
    setDeleteAllStep(0);
    useApp.getState().bumpActivityVersion();
    await useApp.getState().init();
    pushToast('Đã xóa toàn bộ dữ liệu trên thiết bị', 'info');
  };

  const handleInstallPwa = async () => {
    const accepted = await install();
    if (accepted) {
      pushToast('Đã cài đặt ứng dụng LookEng', 'success');
    }
  };

  return (
    <div className="mx-auto w-full max-w-[780px] space-y-5">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-extrabold">Cài đặt</h1>
        <p className="text-sm text-[var(--text-muted)]">
          Tùy chỉnh giao diện, từ điển offline và sao lưu dữ liệu.
        </p>
      </div>

      {/* PWA Install Card */}
      {(isInstallable || isInstalled) && (
        <section className="app-card p-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Smartphone className="w-5 h-5 shrink-0" strokeWidth={1.75} />
            <div>
              <h2 className="font-display font-bold text-base">Ứng dụng trên thiết bị (PWA)</h2>
              <p className="text-xs text-[var(--text-muted)]">
                {isInstalled
                  ? 'LookEng đã được cài đặt trên thiết bị của bạn.'
                  : 'Cài đặt vào màn hình chính để mở nhanh và dùng offline mượt mà.'}
              </p>
            </div>
          </div>
          {isInstallable && (
            <button
              type="button"
              onClick={() => void handleInstallPwa()}
              className="px-4 py-2 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)] text-xs font-bold transition-colors"
            >
              Cài đặt ứng dụng
            </button>
          )}
        </section>
      )}

      {/* Display & Appearance */}
      <section className="app-card p-5 space-y-4">
        <h2 className="font-display font-bold text-lg">Giao diện &amp; hiển thị</h2>

        <div className="space-y-1.5">
          <p className="text-sm font-semibold">Chế độ màu</p>
          <div className="inline-flex flex-wrap items-center gap-2">
            <span className="px-4 py-2 rounded-full bg-[var(--primary)] text-[var(--primary-text)] text-xs font-bold">
              Sáng (Light Mode)
            </span>
            <span className="text-xs text-[var(--text-muted)]">
              Giao diện sáng ấm dịu được áp dụng đồng nhất trên toàn ứng dụng.
            </span>
          </div>
        </div>

        <div className="space-y-1.5">
          <p className="text-sm font-semibold">Từ điển mặc định</p>
          <div className="inline-flex flex-wrap gap-2">
            {(
              [
                { value: 'en', label: 'Anh – Anh' },
                { value: 'vi', label: 'Anh – Việt' },
              ] as Array<{ value: DictTab; label: string }>
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => void updateSettings({ defaultDictTab: opt.value })}
                className={`px-4 py-2 rounded-full text-xs font-bold transition-colors ${
                  defaultDictTab === opt.value
                    ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                    : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <p className="text-sm font-semibold">Cỡ chữ</p>
          <div className="inline-flex gap-2">
            {(['S', 'M', 'L'] as FontSizeMode[]).map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => void updateSettings({ fontSize: sz })}
                className={`w-10 h-10 rounded-full text-xs font-bold transition-colors ${
                  fontSize === sz
                    ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                    : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                {sz}
              </button>
            ))}
          </div>
        </div>

        <label className="flex items-center justify-between gap-3 pt-1 cursor-pointer">
          <div>
            <p className="text-sm font-semibold">Giảm chuyển động</p>
            <p className="text-xs text-[var(--text-muted)]">
              Tắt hiệu ứng chuyển động mượt cho người thích giao diện tĩnh.
            </p>
          </div>
          <input
            type="checkbox"
            checked={reduceMotion}
            onChange={(e) => void updateSettings({ reduceMotion: e.target.checked })}
            className="w-5 h-5 accent-[var(--primary)]"
          />
        </label>
      </section>

      {/* Offline Dictionary Management */}
      <OfflineDictionarySettingsSection />

      {/* Backup & Data Management */}
      <section className="app-card p-5 space-y-4">
        <h2 className="font-display font-bold text-lg">Sao lưu &amp; dữ liệu</h2>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleExport()}
            className="px-4 py-2 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
          >
            <Download className="w-3.5 h-3.5" strokeWidth={1.75} />
            Xuất dữ liệu JSON
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2 rounded-full app-surface-2 text-xs font-bold inline-flex items-center gap-1.5"
          >
            <Upload className="w-3.5 h-3.5" strokeWidth={1.75} />
            Nhập dữ liệu JSON
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={(e) => void handleImportFile(e)}
            className="hidden"
          />
        </div>

        <div className="pt-2 border-t border-[var(--border)] space-y-3">
          {/* Clear caches */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold">Xóa bộ nhớ đệm đã tải</p>
              <p className="text-xs text-[var(--text-muted)]">
                Chỉ xóa cache từ điển, ngữ pháp, truyện; giữ nguyên danh sách, thẻ ôn và lịch sử.
              </p>
            </div>
            {!confirmClearCache ? (
              <button
                type="button"
                onClick={() => setConfirmClearCache(true)}
                className="px-3.5 py-2 rounded-full app-surface-2 text-xs font-bold"
              >
                Xóa cache
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleClearCaches()}
                  className="px-3.5 py-2 rounded-full bg-[var(--peach)] text-[var(--accent-text)] text-xs font-bold"
                >
                  Xác nhận xóa cache
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearCache(false)}
                  className="px-3 py-2 rounded-full app-surface-2 text-xs font-semibold"
                >
                  Hủy
                </button>
              </div>
            )}
          </div>

          {/* Delete all data with double confirmation */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border)]">
            <div>
              <p className="text-sm font-semibold text-[var(--danger-text)]">
                Xóa toàn bộ dữ liệu trên máy
              </p>
              <p className="text-xs text-[var(--text-muted)]">
                Xóa vĩnh viễn từ đã lưu, thẻ ôn tập, danh sách, lịch sử, bản dịch và cài đặt.
              </p>
            </div>
            {deleteAllStep === 0 && (
              <button
                type="button"
                onClick={() => setDeleteAllStep(1)}
                className="px-3.5 py-2 rounded-full bg-[var(--danger)] border border-[#E2A8A8] text-[var(--danger-text)] text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                Xóa toàn bộ dữ liệu
              </button>
            )}
            {deleteAllStep === 1 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDeleteAllStep(2)}
                  className="px-3.5 py-2 rounded-full bg-[var(--accent)] text-[var(--accent-text)] text-xs font-bold"
                >
                  Bạn chắc chắn chứ? (Bước 1/2)
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteAllStep(0)}
                  className="px-3 py-2 rounded-full app-surface-2 text-xs font-semibold"
                >
                  Hủy
                </button>
              </div>
            )}
            {deleteAllStep === 2 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleDeleteAllData()}
                  className="px-3.5 py-2 rounded-full bg-[var(--danger)] border border-[#E2A8A8] text-[var(--danger-text)] text-xs font-bold"
                >
                  Xác nhận xóa vĩnh viễn (Bước 2/2)
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteAllStep(0)}
                  className="px-3 py-2 rounded-full app-surface-2 text-xs font-semibold"
                >
                  Hủy
                </button>
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
