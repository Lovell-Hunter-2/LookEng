import { useEffect, useState } from 'react';
import { Copy, MessageSquareHeart, Send } from 'lucide-react';
import { db, type FeedbackRecord } from '../services/db';
import { useApp } from '../store/useApp';

export function FeedbackPage() {
  const pushToast = useApp((s) => s.pushToast);

  const [content, setContent] = useState('');
  const [email, setEmail] = useState('');
  const [savedList, setSavedList] = useState<FeedbackRecord[]>([]);
  const [saving, setSaving] = useState(false);

  const loadSaved = async () => {
    const all = await db.feedback.orderBy('createdAt').reverse().limit(10).toArray();
    setSavedList(all);
  };

  useEffect(() => {
    void loadSaved();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = content.trim();
    if (!trimmed) {
      pushToast('Vui lòng nhập nội dung góp ý', 'danger');
      return;
    }
    setSaving(true);
    await db.feedback.add({
      content: trimmed,
      email: email.trim(),
      createdAt: Date.now(),
    });
    setContent('');
    setEmail('');
    setSaving(false);
    await loadSaved();
    pushToast('Cảm ơn bạn', 'success');
  };

  const handleCopyContent = async () => {
    const trimmed = content.trim();
    if (!trimmed) {
      pushToast('Chưa có nội dung để sao chép', 'info');
      return;
    }
    const formatted = email.trim() ? `${trimmed}\n\nEmail liên hệ: ${email.trim()}` : trimmed;
    try {
      await navigator.clipboard.writeText(formatted);
      pushToast('Đã sao chép nội dung góp ý', 'success');
    } catch {
      pushToast('Không thể sao chép', 'danger');
    }
  };

  return (
    <div className="mx-auto w-full max-w-[780px] space-y-5">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-extrabold">Góp ý</h1>
        <p className="text-sm text-[var(--text-muted)]">
          Ghi nhận ý kiến cải thiện từ điển, ngữ pháp hoặc báo lỗi hiển thị. Góp ý được lưu trên
          thiết bị và bạn có thể sao chép để gửi cho người phát triển.
        </p>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="app-card p-5 space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="feedback-content" className="text-sm font-bold block">
            Nội dung góp ý *
          </label>
          <textarea
            id="feedback-content"
            rows={5}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="Ví dụ: Mong muốn bổ sung thêm ví dụ ở chủ điểm câu điều kiện..."
            className="app-input w-full p-3.5 text-sm resize-y"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="feedback-email" className="text-sm font-bold block">
            Email liên hệ (không bắt buộc)
          </label>
          <input
            id="feedback-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="ten@example.com"
            className="app-input w-full min-h-[44px] px-3.5 text-sm"
          />
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)] font-bold text-sm inline-flex items-center gap-1.5 transition-colors"
          >
            <Send className="w-4 h-4" strokeWidth={1.75} />
            Lưu góp ý
          </button>
          <button
            type="button"
            onClick={() => void handleCopyContent()}
            className="px-4 py-2.5 rounded-full app-surface-2 hover:bg-[var(--primary)]/25 font-semibold text-sm inline-flex items-center gap-1.5"
          >
            <Copy className="w-4 h-4" strokeWidth={1.75} />
            Sao chép nội dung
          </button>
        </div>
      </form>

      {savedList.length > 0 && (
        <section className="space-y-2.5">
          <h2 className="font-display font-bold text-base flex items-center gap-2">
            <MessageSquareHeart className="w-4 h-4" strokeWidth={1.75} />
            Góp ý đã lưu trên máy ({savedList.length})
          </h2>
          <div className="space-y-2">
            {savedList.map((item) => (
              <div key={item.id} className="app-card p-4 space-y-1">
                <p className="text-sm whitespace-pre-wrap">{item.content}</p>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                  <span>{item.email || 'Không để lại email'}</span>
                  <span>{new Date(item.createdAt).toLocaleString('vi-VN')}</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
