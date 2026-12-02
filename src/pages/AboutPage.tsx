import { BookOpen, Globe, Info, Smartphone, Sparkles } from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useApp } from '../store/useApp';

export function AboutPage() {
  const pushToast = useApp((s) => s.pushToast);
  const { isInstallable, isInstalled, install } = usePWAInstall();

  const handleInstall = async () => {
    const ok = await install();
    if (ok) {
      pushToast('Đã cài đặt ứng dụng LookEng', 'success');
    }
  };

  return (
    <div className="mx-auto w-full max-w-[780px] space-y-5">
      <div className="app-card p-6 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <img
              src="/icons/LookEng-192x192.png"
              alt="Logo LookEng"
              className="w-12 h-12 rounded-[16px] object-contain shrink-0"
            />
            <div>
              <h1 className="flex items-center">
                <BrandLogo className="h-7 w-auto" />
                <span className="sr-only">LookEng Up</span>
              </h1>
              <p className="text-xs text-[var(--text-muted)]">Phiên bản 1.0.0 — Từ điển &amp; Học tiếng Anh offline-first</p>
            </div>
          </div>

          {isInstallable && (
            <button
              type="button"
              onClick={() => void handleInstall()}
              className="px-4 py-2 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
            >
              <Smartphone className="w-3.5 h-3.5" strokeWidth={1.75} />
              Cài đặt ứng dụng
            </button>
          )}
        </div>

        <p className="text-sm leading-relaxed text-[var(--text)]">
          LookEng là ứng dụng học tiếng Anh dành cho người Việt, kết hợp tra từ điển Anh – Anh và
          Anh – Việt, 111 chủ điểm ngữ pháp và mẫu câu thông dụng, 360 động từ bất quy tắc, luyện
          nghe phát âm, ôn tập thẻ nhớ SM-2, truyện song ngữ, danh ngôn, thành ngữ tục ngữ và dịch
          văn bản. Mọi dữ liệu học tập đều được lưu trữ ngay trên thiết bị để hoạt động mượt mà kể
          cả khi mất kết nối mạng.
        </p>

        {isInstalled && (
          <p className="text-xs font-semibold text-[var(--text-muted)]">
            Ứng dụng đang chạy ở chế độ cài đặt độc lập (PWA).
          </p>
        )}
      </div>

      {/* Dictionary & Content Sources */}
      <section className="app-card p-6 space-y-3">
        <h2 className="font-display font-bold text-lg flex items-center gap-2">
          <Globe className="w-4 h-4" strokeWidth={1.75} />
          Nguồn dữ liệu &amp; bản quyền
        </h2>

        <div className="space-y-2.5 text-sm">
          <div className="p-3.5 rounded-[16px] app-surface-2 space-y-1">
            <p className="font-bold">Free Dictionary API</p>
            <p className="text-xs text-[var(--text-muted)]">
              Cung cấp định nghĩa Anh – Anh, phiên âm IPA và audio phát âm (dictionaryapi.dev).
            </p>
          </div>

          <div className="p-3.5 rounded-[16px] app-surface-2 space-y-1">
            <p className="font-bold">Tra Câu (tracau.vn)</p>
            <p className="text-xs text-[var(--text-muted)]">
              Nguồn: Tra Câu (tracau.vn) — tra cứu nghĩa tiếng Việt và cặp câu ví dụ song ngữ.
            </p>
          </div>

          <div className="p-3.5 rounded-[16px] app-surface-2 space-y-1">
            <p className="font-bold">Wiktionary tiếng Việt</p>
            <p className="text-xs text-[var(--text-muted)]">
              Dữ liệu từ điển mở phát hành theo giấy phép Creative Commons Ghi công – Chia sẻ tương
              tự 4.0 (CC BY-SA 4.0).
            </p>
          </div>

          <div className="p-3.5 rounded-[16px] app-surface-2 space-y-1.5" data-testid="about-offline-dict-source">
            <p className="font-bold">
              Từ điển Anh–Việt offline (4D2.1.0-personal-skypedia · Bản cá nhân)
            </p>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              Nền tảng Clean Core 4B0.1.0 từ thichhoc-dict (thichhoc.com) và KOReader EN–VI
              (DanielGregorini/koreader-dicts) theo giấy phép Creative Commons Ghi công – Chia sẻ
              tương tự 4.0 (CC BY-SA 4.0 · Đã chỉnh sửa, phân mảnh theo tiền tố).
            </p>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              Bổ sung 171.357 nghĩa từ SkyPedia EN–VI (skypediacode/english-vietnamese-dictionary)
              theo quyết định ngoại lệ sử dụng cá nhân của chủ sở hữu dự án. Nguồn bổ sung này vẫn
              giữ trạng thái chưa hoàn tất rà soát bản quyền thượng nguồn (
              <span className="font-mono">hold_unresolved_license</span> đối với OVDP GPLv2, Hồ
              Ngọc Đức và IPA g2p_en) và <strong>không được phê duyệt phân phối công khai</strong>.
            </p>
          </div>

          <div className="p-3.5 rounded-[16px] app-surface-2 space-y-1">
            <p className="font-bold">MyMemory Translation</p>
            <p className="text-xs text-[var(--text-muted)]">
              Dịch vụ dịch đoạn văn chuẩn miễn phí (mymemory.translated.net) không cần khóa API.
            </p>
          </div>

          <div className="p-3.5 rounded-[16px] app-surface-2 space-y-1">
            <p className="font-bold flex items-center gap-1.5">
              <BookOpen className="w-3.5 h-3.5" strokeWidth={1.75} />
              Dữ liệu học tập tích hợp sẵn
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              Ngữ pháp, mẫu câu, từ loại, quy tắc phát âm, danh ngôn phạm vi công cộng, tục ngữ
              dân gian và truyện song ngữ được biên soạn sẵn trong ứng dụng.
            </p>
          </div>
        </div>
      </section>

      {/* AI note */}
      <section className="app-card p-6 space-y-2">
        <h2 className="font-display font-bold text-lg flex items-center gap-2">
          <Sparkles className="w-4 h-4" strokeWidth={1.75} />
          Tính năng AI hỗ trợ
        </h2>
        <p className="text-sm text-[var(--text-muted)] leading-relaxed">
          Khi trực tuyến và có khóa API trên máy chủ (Gemini, Groq, OpenRouter), ứng dụng hỗ trợ
          giải thích từ, tạo thêm ví dụ, dịch nâng cao theo ngữ cảnh, tạo bài đọc song ngữ và hỏi
          đáp gia sư. Các câu nói do AI tạo đều được gắn nhãn rõ ràng là nội dung do AI biên soạn.
        </p>
        <p className="text-xs text-[var(--text-muted)] flex items-center gap-1.5 pt-1">
          <Info className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
          Mọi dữ liệu cá nhân (lịch sử, thẻ ôn, yêu thích) được lưu hoàn toàn trong trình duyệt của
          bạn (IndexedDB).
        </p>
      </section>
    </div>
  );
}
