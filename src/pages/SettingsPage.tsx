import { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  RefreshCw,
  Smartphone,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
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
import type { AiProvider, DictTab, FontSizeMode } from '../types';

const AI_NAMES: Record<AiProvider, string> = {
  gemini: 'Google Gemini',
  groq: 'Groq',
  openrouter: 'OpenRouter',
};

export function SettingsPage() {
  const defaultDictTab = useApp((s) => s.defaultDictTab);
  const fontSize = useApp((s) => s.fontSize);
  const reduceMotion = useApp((s) => s.reduceMotion);
  const aiOrder = useApp((s) => s.aiOrder);
  const health = useApp((s) => s.health);
  const isOnline = useApp((s) => s.isOnline);
  const updateSettings = useApp((s) => s.updateSettings);
  const refreshHealth = useApp((s) => s.refreshHealth);
  const pushToast = useApp((s) => s.pushToast);

  const { isInstallable, isInstalled, install } = usePWAInstall();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [checkingHealth, setCheckingHealth] = useState(false);
  const [confirmClearCache, setConfirmClearCache] = useState(false);
  const [deleteAllStep, setDeleteAllStep] = useState<0 | 1 | 2>(0);

  const moveProvider = async (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= aiOrder.length) return;
    const next = [...aiOrder];
    const [picked] = next.splice(index, 1);
    next.splice(target, 0, picked);
    await updateSettings({ aiOrder: next });
    pushToast('Đã cập nhật thứ tự AI', 'success');
  };

  const handleRefreshHealth = async () => {
    setCheckingHealth(true);
    await refreshHealth();
    setCheckingHealth(false);
    pushToast('Đã kiểm tra trạng thái dịch vụ', 'info');
  };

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
          Tùy chỉnh giao diện, thứ tự AI, kiểm tra dịch vụ và sao lưu dữ liệu.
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

      {/* AI Provider Priority */}
      <section className="app-card p-5 space-y-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display font-bold text-lg">Thứ tự ưu tiên AI</h2>
            <span className="px-2.5 py-0.5 rounded-full bg-[var(--butter)] text-[var(--text)] text-xs font-bold">
              Ưu tiên
            </span>
          </div>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            Khi một nhà cung cấp bận hoặc chưa cấu hình khóa trên máy chủ, hệ thống tự chuyển sang
            nhà cung cấp kế tiếp.
          </p>
        </div>

        <div className="space-y-2">
          {aiOrder.map((prov, idx) => (
            <div
              key={prov}
              className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-[16px] app-surface-2"
            >
              <div className="flex items-center gap-2.5">
                <span
                  className={`w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center ${
                    idx === 0
                      ? 'bg-[var(--butter)] text-[var(--text)]'
                      : 'bg-[var(--surface)] text-[var(--text)]'
                  }`}
                >
                  {idx + 1}
                </span>
                <span className="text-sm font-semibold">{AI_NAMES[prov]}</span>
                {idx === 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-[var(--butter)] text-[var(--text)] text-[11px] font-bold">
                    Ưu tiên #1
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => void moveProvider(idx, -1)}
                  aria-label={`Di chuyển ${AI_NAMES[prov]} lên`}
                  className="min-w-[34px] min-h-[34px] rounded-full bg-[var(--surface)] border border-[var(--border)] flex items-center justify-center"
                >
                  <ArrowUp className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  disabled={idx === aiOrder.length - 1}
                  onClick={() => void moveProvider(idx, 1)}
                  aria-label={`Di chuyển ${AI_NAMES[prov]} xuống`}
                  className="min-w-[34px] min-h-[34px] rounded-full bg-[var(--surface)] border border-[var(--border)] flex items-center justify-center"
                >
                  <ArrowDown className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Service Status (/api/health) */}
      <section className="app-card p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display font-bold text-lg">Trạng thái dịch vụ</h2>
          <button
            type="button"
            disabled={!isOnline || checkingHealth}
            data-loading={checkingHealth ? 'true' : undefined}
            onClick={() => void handleRefreshHealth()}
            className={`px-3.5 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 ${
              checkingHealth ? 'bg-[var(--accent)] text-[var(--accent-text)]' : 'app-surface-2'
            }`}
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${checkingHealth ? 'animate-spin' : ''}`}
              strokeWidth={1.75}
            />
            Kiểm tra lại
          </button>
        </div>

        {!isOnline ? (
          <p className="text-sm text-[var(--text-muted)]">
            Đang ở chế độ offline — chỉ sử dụng dữ liệu cục bộ trên thiết bị.
          </p>
        ) : !health ? (
          <p className="text-sm text-[var(--text-muted)]">Chưa lấy được trạng thái máy chủ.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-sm">
            {[
              { label: 'Tra Câu (tracau.vn)', active: health.sources.tracau },
              { label: 'dictionaryapi.dev', active: health.sources.dictionaryapi },
              { label: 'Wiktionary tiếng Việt', active: health.sources.wiktionary },
              { label: 'MyMemory (Dịch thường)', active: health.sources.mymemory !== false },
            ].map((row) => (
              <div
                key={row.label}
                className="px-3.5 py-2.5 rounded-[16px] app-surface-2 flex items-center justify-between gap-2"
              >
                <span className="font-medium">{row.label}</span>
                {row.active ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[var(--matcha)] text-[var(--text)] text-xs font-bold">
                    <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={2} />
                    Sẵn sàng
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-xs text-[var(--text-muted)]">
                    <XCircle className="w-4 h-4" strokeWidth={1.75} />
                    Chưa bật
                  </span>
                )}
              </div>
            ))}
            <div className="px-3.5 py-2.5 rounded-[16px] app-surface-2 flex items-center justify-between gap-2">
              <span className="font-medium">Dịch vụ AI</span>
              <span className="text-xs font-bold">
                {health.ai.length > 0 ? health.ai.join(', ') : 'Chưa cấu hình khóa'}
              </span>
            </div>
          </div>
        )}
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
