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
            <p className="font-bold">Từ điển Anh–Việt offline (đa nguồn & chuyên ngành)</p>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              Tổng hợp từ các nguồn từ điển mở đạt chuẩn phân phối công khai: Wiktionary / Kaikki
              (CC BY-SA 4.0), Thichhoc Dictionary (CC BY-SA 4.0), KOReader English–Vietnamese
              (CC BY-SA 4.0), EnglishCue Datasets (CC BY 4.0), Open English WordNet 2025+
              (CC BY 4.0), SlangLane (CC BY 4.0) và 10 lĩnh vực chuyên ngành (Công nghệ & IT, Tài
              chính – Ngân hàng, Kinh tế – Kinh doanh, Luật, Học thuật, Ngôn ngữ học, Văn học, Báo
              chí – Truyền thông, Marketing, Khoa học – Giáo dục) từ MDN, IUPAC Gold Book, CNCF,
              EuroVoc, Google ML, Schema.org, Wikipedia/Wikidata và NIST/SEC/CFTC/USCourts.
            </p>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              Toàn bộ gói từ điển offline công khai đều đã qua kiểm định bản quyền; các nguồn chưa
              xác minh giấy phép phân phối công khai đều được tách riêng và loại trừ khỏi gói phát
              hành.
            </p>
          </div>

          <div className="p-3.5 rounded-[16px] app-surface-2 space-y-1.5" data-testid="about-englishcue-source">
            <p className="font-bold">EnglishCue Datasets (CC BY 4.0)</p>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              Bổ sung dữ liệu cụm động từ, thành ngữ, collocations theo từ gốc, từ vựng theo chủ
              đề, cặp từ dễ nhầm lẫn và bảng dạng động từ phát hành theo giấy phép Creative Commons
              Ghi công 4.0 Quốc tế (CC BY 4.0).
            </p>
            <a
              href="https://englishcue.app/datasets"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block text-xs font-semibold underline hover:text-[var(--text)]"
            >
              https://englishcue.app/datasets
            </a>
          </div>

          <div className="p-3.5 rounded-[16px] app-surface-2 space-y-1.5" data-testid="about-oewn-source">
            <p className="font-bold">Open English WordNet 2025+ (CC BY 4.0)</p>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              Bổ sung nghĩa mở rộng, nghĩa chuyên ngành, ví dụ sử dụng và mạng lưới quan hệ ngữ nghĩa
              (đồng nghĩa, trái nghĩa, nghĩa rộng hơn, nghĩa hẹp hơn, thành phần/toàn thể, từ liên
              quan) từ Open English WordNet 2025+ (Global WordNet Association, giấy phép CC BY 4.0),
              xây dựng trên nền tảng Princeton WordNet (Princeton University).
            </p>
            <div className="flex flex-wrap gap-3 text-xs font-semibold">
              <a
                href="https://en-word.net"
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-[var(--text)]"
              >
                https://en-word.net
              </a>
              <a
                href="https://github.com/globalwordnet/english-wordnet"
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-[var(--text)]"
              >
                github.com/globalwordnet/english-wordnet
              </a>
            </div>
          </div>

          <div className="p-3.5 rounded-[16px] app-surface-2 space-y-1.5" data-testid="about-slanglane-source">
            <p className="font-bold">SlangLane (CC BY 4.0)</p>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              Bổ sung nghĩa tiếng lóng hiện đại, viết tắt mạng xã hội/nhắn tin, ngữ cảnh sử dụng và
              biến thể tương đương từ bộ dữ liệu tóm tắt SlangLane (bản{' '}
              <span className="font-mono">daily-2026-12-04</span>, giấy phép Creative Commons Ghi
              công 4.0 Quốc tế — CC BY 4.0).
            </p>
            <div className="flex flex-wrap gap-3 text-xs font-semibold">
              <a
                href="https://slanglane.com/data"
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-[var(--text)]"
              >
                https://slanglane.com/data
              </a>
              <a
                href="https://slanglane.com"
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-[var(--text)]"
              >
                slanglane.com
              </a>
            </div>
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
          Khi trực tuyến và có khóa API trên máy chủ, ứng dụng hỗ trợ giải thích từ, tạo thêm ví
          dụ, dịch nâng cao theo ngữ cảnh, tạo bài đọc song ngữ và hỏi đáp gia sư. Các câu nói do AI
          tạo đều được gắn nhãn rõ ràng.
        </p>
        <p className="text-xs text-[var(--text-muted)] flex items-center gap-1.5 pt-1">
          <Info className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
          Mọi dữ liệu cá nhân (lịch sử, thẻ ôn, yêu thích) được lưu hoàn toàn ngay trên thiết bị của
          bạn.
        </p>
      </section>
    </div>
  );
}
