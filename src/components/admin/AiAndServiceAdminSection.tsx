import { useState } from 'react';
import { ArrowDown, ArrowUp, CheckCircle2, RefreshCw, XCircle } from 'lucide-react';
import { useApp } from '../../store/useApp';
import type { AiProvider } from '../../types';

const AI_NAMES: Record<AiProvider, string> = {
  gemini: 'Google Gemini',
  groq: 'Groq',
  openrouter: 'OpenRouter',
};

/**
 * Modular admin/diagnostic settings section extracted from the public SettingsPage.
 * Kept intact and self-contained so it can be re-mounted in an internal diagnostics view if needed.
 */
export function AiAndServiceAdminSection() {
  const aiOrder = useApp((s) => s.aiOrder);
  const health = useApp((s) => s.health);
  const isOnline = useApp((s) => s.isOnline);
  const updateSettings = useApp((s) => s.updateSettings);
  const refreshHealth = useApp((s) => s.refreshHealth);
  const pushToast = useApp((s) => s.pushToast);

  const [checkingHealth, setCheckingHealth] = useState(false);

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

  return (
    <div className="space-y-5">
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
    </div>
  );
}
