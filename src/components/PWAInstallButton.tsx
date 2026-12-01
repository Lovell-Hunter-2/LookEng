import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  Compass,
  Download,
  MonitorDown,
  MoreVertical,
  Smartphone,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useApp } from '../store/useApp';

/**
 * Exact iOS Safari Share icon (square with upward arrow) so iPhone users immediately recognize it.
 */
function IOSShareGlyph({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M12 3v12" />
      <path d="m7.5 7.5 4.5-4.5 4.5 4.5" />
      <path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" />
    </svg>
  );
}

/**
 * Exact iOS "Add to Home Screen" icon (rounded square with centered plus).
 */
function IOSAddHomeGlyph({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <path d="M12 8v8" />
      <path d="M8 12h8" />
    </svg>
  );
}

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstallable, isInstalled, isIOS, isIOSSafari, isAndroid, install } = usePWAInstall();
  const pushToast = useApp((s) => s.pushToast);

  const [showGuide, setShowGuide] = useState(false);
  const [guideTab, setGuideTab] = useState<'ios' | 'other'>(() => (isIOS ? 'ios' : 'other'));

  useEffect(() => {
    if (isIOS) {
      setGuideTab('ios');
    }
  }, [isIOS]);

  useEffect(() => {
    if (!showGuide) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowGuide(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showGuide]);

  // Hide install button when already running in standalone installed PWA mode
  if (isInstalled) {
    return null;
  }

  const handleTriggerClick = async () => {
    if (isInstallable) {
      const outcome = await install();
      if (outcome === 'accepted') {
        pushToast('Đã cài đặt LookEng về máy thành công!', 'success');
        return;
      }
      if (outcome === 'dismissed') {
        return;
      }
    }
    setGuideTab(isIOS ? 'ios' : 'other');
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleTriggerClick()}
        aria-label="Tải web app PWA LookEng"
        title={
          isInstallable
            ? 'Cài đặt LookEng về máy ngay'
            : isIOS
            ? 'Hướng dẫn cài đặt LookEng trên iPhone / iPad'
            : 'Cài đặt ứng dụng web LookEng (PWA)'
        }
        className={`inline-flex items-center gap-1.5 rounded-full bg-[var(--matcha)] hover:bg-[var(--matcha-hover)] border border-[var(--border)] text-[var(--text)] font-bold whitespace-nowrap shrink-0 transition-colors ${
          compact ? 'px-2.5 py-1 text-[11px]' : 'px-2.5 py-1 text-xs'
        }`}
      >
        <Download className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
        <span>Tải app</span>
      </button>

      {showGuide &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowGuide(false);
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="pwa-install-title"
              className="w-full max-w-md app-card bg-[var(--surface)] p-5 sm:p-6 space-y-4 max-h-[90vh] overflow-y-auto shadow-xl"
            >
              {/* Modal Header */}
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <img
                    src="/icons/LookEng-192x192.png"
                    alt="Biểu tượng LookEng"
                    className="w-12 h-12 rounded-2xl border border-[var(--border)] object-contain shrink-0 bg-[var(--bg)]"
                  />
                  <div className="min-w-0">
                    <h2 id="pwa-install-title" className="font-display text-lg font-extrabold text-[var(--text)]">
                      Cài đặt LookEng
                    </h2>
                    <p className="text-xs text-[var(--text-muted)]">
                      Mở nhanh từ màn hình chính &amp; học offline mọi lúc
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  aria-label="Đóng hướng dẫn cài đặt"
                  className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-full hover:bg-[var(--surface-2)] text-[var(--text-muted)] shrink-0"
                >
                  <X className="w-4 h-4" strokeWidth={2} />
                </button>
              </div>

              {/* Device Switcher */}
              <div
                role="tablist"
                aria-label="Chọn thiết bị hướng dẫn cài đặt"
                className="grid grid-cols-2 p-1 rounded-full app-surface-2"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={guideTab === 'ios'}
                  onClick={() => setGuideTab('ios')}
                  className={`py-1.5 px-3 rounded-full text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                    guideTab === 'ios'
                      ? 'bg-[var(--matcha)] text-[var(--text)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                  iPhone / iPad
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={guideTab === 'other'}
                  onClick={() => setGuideTab('other')}
                  className={`py-1.5 px-3 rounded-full text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                    guideTab === 'other'
                      ? 'bg-[var(--matcha)] text-[var(--text)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  <MonitorDown className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                  Android / Máy tính
                </button>
              </div>

              {/* iPhone / iPad Detailed Visual Guide */}
              {guideTab === 'ios' ? (
                <div className="space-y-3">
                  {(!isIOS || !isIOSSafari) && (
                    <div className="p-3 rounded-[14px] bg-[var(--butter)]/70 border border-[var(--border)] flex items-start gap-2.5 text-xs text-[var(--text)]">
                      <Compass className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} />
                      <p className="leading-relaxed">
                        Trên iPhone/iPad, hãy mở trang này bằng trình duyệt{' '}
                        <strong>Safari</strong> để thấy nút <strong>Thêm vào MH chính</strong>.
                      </p>
                    </div>
                  )}

                  <ol className="space-y-2.5">
                    {/* Step 1: Share icon */}
                    <li className="p-3.5 rounded-[14px] app-surface-2 flex items-start gap-3">
                      <span className="w-10 h-10 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-[#007AFF] flex items-center justify-center shrink-0 shadow-xs">
                        <IOSShareGlyph className="w-5 h-5" />
                      </span>
                      <div className="space-y-1 min-w-0">
                        <p className="text-sm font-bold text-[var(--text)]">
                          1. Nhấn vào nút Chia sẻ (Share)
                        </p>
                        <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                          Tìm biểu tượng <strong>hình vuông có mũi tên hướng lên</strong> ở thanh
                          công cụ dưới cùng trên iPhone (hoặc góc trên bên phải trên iPad).
                        </p>
                      </div>
                    </li>

                    {/* Step 2: Add to Home Screen */}
                    <li className="p-3.5 rounded-[14px] app-surface-2 flex items-start gap-3">
                      <span className="w-10 h-10 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-[var(--text)] flex items-center justify-center shrink-0 shadow-xs">
                        <IOSAddHomeGlyph className="w-5 h-5" />
                      </span>
                      <div className="space-y-1 min-w-0">
                        <p className="text-sm font-bold text-[var(--text)]">
                          2. Chọn &ldquo;Thêm vào MH chính&rdquo;
                        </p>
                        <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                          Kéo xuống danh sách tùy chọn và nhấn vào dòng có biểu tượng{' '}
                          <strong>dấu cộng trong ô vuông [+]</strong> (<em>Add to Home Screen</em>).
                        </p>
                      </div>
                    </li>

                    {/* Step 3: Tap Add */}
                    <li className="p-3.5 rounded-[14px] app-surface-2 flex items-start gap-3">
                      <span className="w-10 h-10 rounded-xl bg-[var(--matcha)] border border-[var(--border)] text-[var(--text)] flex items-center justify-center shrink-0 shadow-xs">
                        <CheckCircle2 className="w-5 h-5" strokeWidth={2} />
                      </span>
                      <div className="space-y-1.5 min-w-0">
                        <p className="text-sm font-bold text-[var(--text)]">
                          3. Nhấn &ldquo;Thêm&rdquo; (Add) ở góc trên phải
                        </p>
                        <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                          Biểu tượng LookEng sẽ xuất hiện ngay trên Màn hình chính như một ứng dụng
                          độc lập.
                        </p>
                      </div>
                    </li>
                  </ol>
                </div>
              ) : (
                <div className="space-y-3">
                  {isInstallable ? (
                    <div className="p-4 rounded-[14px] bg-[var(--matcha)]/40 border border-[var(--border)] space-y-3 text-center">
                      <p className="text-sm font-semibold text-[var(--text)]">
                        Trình duyệt của bạn đã sẵn sàng cài đặt LookEng ngay!
                      </p>
                      <button
                        type="button"
                        onClick={() => void handleTriggerClick()}
                        className="px-4 py-2 rounded-full bg-[var(--matcha)] hover:bg-[var(--matcha-hover)] border border-[var(--border)] text-sm font-bold inline-flex items-center gap-2 whitespace-nowrap"
                      >
                        <Download className="w-4 h-4" strokeWidth={2} />
                        Cài đặt ngay
                      </button>
                    </div>
                  ) : (
                    <ol className="space-y-2.5">
                      <li className="p-3.5 rounded-[14px] app-surface-2 flex items-start gap-3">
                        <span className="w-10 h-10 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-[var(--text)] flex items-center justify-center shrink-0">
                          {isAndroid ? (
                            <MoreVertical className="w-5 h-5" strokeWidth={2} />
                          ) : (
                            <MonitorDown className="w-5 h-5" strokeWidth={2} />
                          )}
                        </span>
                        <div className="space-y-1 min-w-0">
                          <p className="text-sm font-bold text-[var(--text)]">
                            {isAndroid
                              ? '1. Mở menu trình duyệt (⋮)'
                              : '1. Nhấn biểu tượng Cài đặt trên thanh địa chỉ'}
                          </p>
                          <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                            {isAndroid
                              ? 'Trên Chrome Android, nhấn nút 3 chấm góc trên bên phải.'
                              : 'Trên Chrome hoặc Edge máy tính, nhấn icon màn hình có mũi tên tải xuống ở cuối thanh địa chỉ (hoặc mở menu ⋮).'}
                          </p>
                        </div>
                      </li>

                      <li className="p-3.5 rounded-[14px] app-surface-2 flex items-start gap-3">
                        <span className="w-10 h-10 rounded-xl bg-[var(--matcha)] border border-[var(--border)] text-[var(--text)] flex items-center justify-center shrink-0">
                          <Download className="w-5 h-5" strokeWidth={2} />
                        </span>
                        <div className="space-y-1 min-w-0">
                          <p className="text-sm font-bold text-[var(--text)]">
                            2. Chọn &ldquo;Cài đặt ứng dụng LookEng&rdquo;
                          </p>
                          <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                            Nếu bạn đang mở trong khung xem thử, hãy mở trực tiếp URL web trên tab
                            trình duyệt riêng để cài đặt nhanh bằng 1 chạm.
                          </p>
                        </div>
                      </li>
                    </ol>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="w-full py-2.5 rounded-full bg-[var(--surface-2)] hover:bg-[var(--peach)] border border-[var(--border)] text-sm font-bold text-[var(--text)] transition-colors"
              >
                Đã hiểu
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
