import { Link } from 'react-router-dom';
import {
  BookMarked,
  BookText,
  ChevronRight,
  Headphones,
  History,
  Info,
  Languages,
  MessageSquareHeart,
  Quote,
  ScrollText,
  Settings,
  Sparkles,
  Star,
} from 'lucide-react';

const MORE_ITEMS = [
  { to: '/phrases', label: 'Phrases & Collocations', desc: '300 phrasal verbs, collocations & cách diễn đạt thông dụng', icon: BookMarked },
  { to: '/stories', label: 'Truyện song ngữ', desc: '7 thể loại đọc song ngữ & tra từ trực tiếp', icon: BookText },
  { to: '/quotes', label: 'Danh ngôn', desc: 'Danh ngôn phân tích từ vựng & Châm ngôn hay', icon: Quote },
  { to: '/idioms', label: 'Thành ngữ & Tục ngữ', desc: 'Thành ngữ tiếng Anh và tục ngữ tiếng Việt', icon: ScrollText },
  { to: '/shadowing', label: 'Shadowing', desc: 'Luyện nghe và nói nhại câu giao tiếp hằng ngày', icon: Headphones },
  { to: '/translate', label: 'Dịch văn bản', desc: 'Dịch đoạn văn Anh – Việt theo từng đoạn', icon: Languages },
  { to: '/ai', label: 'Hỏi AI', desc: 'Gia sư tiếng Anh trực tuyến', icon: Sparkles },
  { to: '/favorites', label: 'Yêu thích', desc: 'Từ vựng và danh ngôn đã đánh dấu', icon: Star },
  { to: '/history', label: 'Lịch sử', desc: 'Các từ đã tra và đoạn văn đã dịch', icon: History },
  { to: '/feedback', label: 'Góp ý', desc: 'Lưu góp ý và sao chép nội dung', icon: MessageSquareHeart },
  { to: '/settings', label: 'Cài đặt', desc: 'Giao diện, từ điển offline, sao lưu dữ liệu', icon: Settings },
  { to: '/about', label: 'Giới thiệu & nguồn', desc: 'Thông tin phiên bản, PWA và nguồn từ điển', icon: Info },
];

export function MorePage() {
  return (
    <div className="mx-auto w-full max-w-[780px] space-y-5">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-extrabold">Khác</h1>
        <p className="text-sm text-[var(--text-muted)]">
          Toàn bộ chuyên mục mở rộng và tiện ích học tập của LookEng.
        </p>
      </div>

      <div className="app-card divide-y divide-[var(--border)] overflow-hidden">
        {MORE_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.to}
              to={item.to}
              className="flex items-center justify-between gap-3 px-4 py-3.5 hover:bg-[var(--surface-2)] transition-colors"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <span className="w-10 h-10 rounded-[16px] app-surface-2 flex items-center justify-center shrink-0">
                  <Icon className="w-5 h-5" strokeWidth={1.75} />
                </span>
                <div className="min-w-0">
                  <p className="font-display font-bold text-base truncate">{item.label}</p>
                  <p className="text-xs text-[var(--text-muted)] truncate">{item.desc}</p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.75} />
            </Link>
          );
        })}
      </div>
    </div>
  );
}
