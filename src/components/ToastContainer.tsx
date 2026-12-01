import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';
import { useApp } from '../store/useApp';

export function ToastContainer() {
  const toasts = useApp((s) => s.toasts);
  const removeToast = useApp((s) => s.removeToast);

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-20 right-4 lg:bottom-6 lg:right-6 z-50 flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)] pointer-events-none"
    >
      {toasts.map((t) => {
        const bgClass =
          t.tone === 'success'
            ? 'bg-[var(--primary)] text-[var(--primary-text)] border border-[var(--primary-hover)]'
            : t.tone === 'danger'
            ? 'bg-[var(--danger)] text-[var(--danger-text)] border border-[#E2A8A8]'
            : 'bg-[var(--surface)] text-[var(--text)] border border-[var(--border)]';
        const Icon =
          t.tone === 'success' ? CheckCircle2 : t.tone === 'danger' ? AlertCircle : Info;

        return (
          <div
            key={t.id}
            role="status"
            className={`pointer-events-auto flex items-center gap-2.5 px-4 py-3 rounded-[16px] shadow-[var(--shadow-card)] text-sm font-medium transition-opacity duration-200 ${bgClass}`}
          >
            <Icon className="w-4 h-4 shrink-0" strokeWidth={1.75} />
            <span className="flex-1">{t.text}</span>
            <button
              type="button"
              onClick={() => removeToast(t.id)}
              aria-label="Đóng thông báo"
              className="p-1 rounded-full hover:bg-[#2F3A2C]/10 focus-visible:outline-2 focus-visible:outline-[var(--text)]"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
