import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpen, Copy, Search, Star, Trash2, Volume2 } from 'lucide-react';
import { speakText } from '../services/audio';
import { db, type FavoriteRecord } from '../services/db';
import { buildVocabEntryId, toggleVocabFavorite } from '../services/vocabFlow';
import { useApp } from '../store/useApp';

export function FavoritesPage() {
  const navigate = useNavigate();
  const pushToast = useApp((s) => s.pushToast);

  const [tab, setTab] = useState<'word' | 'quote'>('word');
  const [items, setItems] = useState<FavoriteRecord[]>([]);
  const [query, setQuery] = useState('');

  const loadFavorites = async () => {
    const all = await db.favorites.orderBy('addedAt').reverse().toArray();
    setItems(all);
  };

  useEffect(() => {
    void loadFavorites();
  }, []);

  const words = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter(
      (it) =>
        it.type === 'word' &&
        (!q ||
          (it.payload.word || '').toLowerCase().includes(q) ||
          (it.payload.meaning || '').toLowerCase().includes(q))
    );
  }, [items, query]);

  const quotes = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter(
      (it) =>
        it.type === 'quote' &&
        (!q ||
          (it.payload.quote?.en || '').toLowerCase().includes(q) ||
          (it.payload.quote?.vi || '').toLowerCase().includes(q) ||
          (it.payload.quote?.author || '').toLowerCase().includes(q))
    );
  }, [items, query]);

  const handleRemove = async (id: string) => {
    if (id.startsWith('word:')) {
      await toggleVocabFavorite(id, false);
    } else {
      await db.favorites.delete(id);
    }
    setItems((prev) => prev.filter((item) => item.id !== id));
    pushToast('Đã xóa khỏi Yêu thích', 'info');
  };

  const handleCopyQuote = async (en: string, author: string) => {
    try {
      await navigator.clipboard.writeText(`"${en}" — ${author}`);
      pushToast('Đã sao chép câu nói', 'success');
    } catch {
      pushToast('Không thể sao chép', 'danger');
    }
  };

  return (
    <div className="mx-auto w-full max-w-[780px] space-y-5">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-extrabold">Yêu thích</h1>
        <p className="text-sm text-[var(--text-muted)]">
          Các từ vựng và danh ngôn bạn đã đánh dấu để xem lại nhanh.
        </p>
      </div>

      {/* Sub-tabs */}
      <div className="inline-flex rounded-full bg-[var(--surface)] border border-[var(--border)] p-1">
        <button
          type="button"
          onClick={() => setTab('word')}
          className={`px-4 py-2 rounded-full text-sm font-semibold transition-colors ${
            tab === 'word'
              ? 'bg-[var(--primary)] text-[var(--primary-text)] font-bold'
              : 'text-[var(--text-muted)]'
          }`}
        >
          Từ ({items.filter((i) => i.type === 'word').length})
        </button>
        <button
          type="button"
          onClick={() => setTab('quote')}
          className={`px-4 py-2 rounded-full text-sm font-semibold transition-colors ${
            tab === 'quote'
              ? 'bg-[var(--primary)] text-[var(--primary-text)] font-bold'
              : 'text-[var(--text-muted)]'
          }`}
        >
          Câu nói ({items.filter((i) => i.type === 'quote').length})
        </button>
      </div>

      {/* Search */}
      <div className="relative">
        <Search
          className="w-4 h-4 text-[var(--text-muted)] absolute left-4 top-1/2 -translate-y-1/2"
          strokeWidth={1.75}
        />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={tab === 'word' ? 'Tìm trong từ yêu thích...' : 'Tìm trong câu nói yêu thích...'}
          aria-label="Tìm trong mục yêu thích"
          className="app-input w-full min-h-[44px] pl-10 pr-4 text-sm"
        />
      </div>

      {tab === 'word' ? (
        words.length === 0 ? (
          <div className="app-card p-8 text-center space-y-2">
            <Star className="w-7 h-7 mx-auto text-[var(--text-muted)]" strokeWidth={1.75} />
            <p className="text-sm text-[var(--text-muted)]">
              {query.trim()
                ? 'Không tìm thấy từ yêu thích phù hợp.'
                : 'Chưa có từ yêu thích nào. Nhấn biểu tượng ngôi sao khi tra từ để lưu.'}
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {words.map((item) => {
              const word = item.payload.word || item.id.replace(/^word:/, '');
              return (
                <div
                  key={item.id}
                  className="app-card p-4 flex items-center justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => navigate(`/?q=${encodeURIComponent(word)}`)}
                    className="flex-1 text-left min-w-0"
                  >
                    <p className="font-display font-extrabold text-base truncate">{word}</p>
                    {item.payload.meaning && (
                      <p className="text-xs text-[var(--text-muted)] truncate mt-0.5">
                        {item.payload.meaning}
                      </p>
                    )}
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        navigate(
                          `/vocab?tab=saved&entry=${encodeURIComponent(buildVocabEntryId(word))}`
                        )
                      }
                      aria-label={`Mở ${word} trong Kho từ`}
                      title="Mở chi tiết trong Kho từ"
                      className="min-w-[38px] min-h-[38px] rounded-full app-surface-2 hover:bg-[var(--matcha)] flex items-center justify-center"
                    >
                      <BookOpen className="w-4 h-4" strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      onClick={() => speakText(word)}
                      aria-label={`Nghe ${word}`}
                      className="min-w-[38px] min-h-[38px] rounded-full app-surface-2 flex items-center justify-center"
                    >
                      <Volume2 className="w-4 h-4" strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRemove(item.id)}
                      aria-label={`Xóa ${word} khỏi yêu thích`}
                      className="min-w-[38px] min-h-[38px] rounded-full app-surface-2 hover:bg-[var(--danger)]/25 flex items-center justify-center"
                    >
                      <Trash2 className="w-4 h-4" strokeWidth={1.75} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : quotes.length === 0 ? (
        <div className="app-card p-8 text-center space-y-2">
          <Star className="w-7 h-7 mx-auto text-[var(--text-muted)]" strokeWidth={1.75} />
          <p className="text-sm text-[var(--text-muted)]">
            {query.trim()
              ? 'Không tìm thấy câu nói phù hợp.'
              : 'Chưa có câu nói yêu thích nào. Bạn có thể lưu ở mục Danh ngôn.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {quotes.map((item) => {
            const q = item.payload.quote;
            if (!q) return null;
            return (
              <article key={item.id} className="app-card p-5 space-y-2.5">
                <p className="text-base font-medium leading-relaxed">“{q.en}”</p>
                <p className="text-xs font-semibold text-[var(--text-muted)]">— {q.author}</p>
                <p className="text-sm text-[var(--text-muted)]">{q.vi}</p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => speakText(q.en)}
                    className="px-3 py-1.5 rounded-full app-surface-2 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Volume2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    Đọc câu
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyQuote(q.en, q.author)}
                    className="px-3 py-1.5 rounded-full app-surface-2 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                    Sao chép
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRemove(item.id)}
                    className="px-3 py-1.5 rounded-full app-surface-2 hover:bg-[var(--danger)]/25 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    Bỏ lưu
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
