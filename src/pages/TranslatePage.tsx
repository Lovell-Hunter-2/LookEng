import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeftRight, Copy, History, Languages, Sparkles, WifiOff } from 'lucide-react';
import { ClickableEnglishText } from '../components/ClickableEnglishText';
import { aiTranslateText, standardTranslateText } from '../services/api';
import { db, type TranslationRecord } from '../services/db';
import { useApp } from '../store/useApp';
import type { TranslationParagraph } from '../types';

const MAX_CHARS = 2000;

export function TranslatePage() {
  const [searchParams] = useSearchParams();
  const isOnline = useApp((s) => s.isOnline);
  const health = useApp((s) => s.health);
  const aiOrder = useApp((s) => s.aiOrder);
  const pushToast = useApp((s) => s.pushToast);

  const [direction, setDirection] = useState<'en-vi' | 'vi-en'>('en-vi');
  const [text, setText] = useState('');
  const [loadingMode, setLoadingMode] = useState<'standard' | 'advanced' | null>(null);
  const [resultMode, setResultMode] = useState<'standard' | 'advanced' | null>(null);
  const [paragraphs, setParagraphs] = useState<TranslationParagraph[]>([]);
  const [savedList, setSavedList] = useState<TranslationRecord[]>([]);

  const aiReady = (health?.ai?.length ?? 1) > 0;

  const loadSaved = async () => {
    const all = await db.translations.orderBy('createdAt').reverse().limit(15).toArray();
    setSavedList(all);
  };

  useEffect(() => {
    void loadSaved();
  }, []);

  useEffect(() => {
    const idStr = searchParams.get('id');
    if (!idStr) return;
    const id = Number(idStr);
    if (Number.isNaN(id)) return;
    void (async () => {
      const rec = await db.translations.get(id);
      if (rec) {
        setDirection(rec.direction);
        setText(rec.sourceText);
        setParagraphs(rec.paragraphs);
        setResultMode(rec.mode || 'standard');
      }
    })();
  }, [searchParams]);

  const handleTranslate = async (mode: 'standard' | 'advanced') => {
    if (!isOnline || loadingMode) return;
    const trimmed = text.trim();
    if (!trimmed) {
      pushToast('Vui lòng nhập văn bản cần dịch', 'danger');
      return;
    }

    setLoadingMode(mode);
    const res =
      mode === 'standard'
        ? await standardTranslateText(trimmed, direction)
        : await aiTranslateText(trimmed, direction, aiOrder);
    setLoadingMode(null);

    if (res.ok && Array.isArray(res.data.paragraphs)) {
      setParagraphs(res.data.paragraphs);
      setResultMode(mode);
      const translationId = await db.translations.add({
        direction,
        mode,
        sourceText: trimmed,
        paragraphs: res.data.paragraphs,
        createdAt: Date.now(),
      });
      await db.history.add({
        word: trimmed.slice(0, 80) + (trimmed.length > 80 ? '...' : ''),
        lang: 'translate',
        type: 'translate',
        translationId,
        searchedAt: Date.now(),
      });
      await loadSaved();
      pushToast(
        mode === 'advanced'
          ? 'Đã dịch nâng cao (AI) và lưu vào lịch sử'
          : 'Đã dịch xong và lưu vào lịch sử',
        'success'
      );
    } else {
      pushToast('Không thể dịch lúc này. Vui lòng thử lại.', 'danger');
    }
  };

  const handleCopyText = async (content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      pushToast('Đã sao chép bản dịch', 'success');
    } catch {
      pushToast('Không thể sao chép', 'danger');
    }
  };

  const handleCopyAll = async () => {
    if (paragraphs.length === 0) return;
    const combined = paragraphs.map((p) => p.target).join('\n\n');
    await handleCopyText(combined);
  };

  return (
    <div className="mx-auto w-full max-w-[900px] space-y-6">
      <div className="space-y-1">
        <h1 className="font-display text-2xl sm:text-3xl font-extrabold">Dịch văn bản</h1>
        <p className="text-sm text-[var(--text-muted)]">
          Dịch nhanh theo từng đoạn không tốn lượt AI với nút Dịch, hoặc chọn Dịch nâng cao (AI) để
          câu văn mượt theo ngữ cảnh. Chạm vào từ tiếng Anh để tra từ điển ngay.
        </p>
      </div>

      <div className="app-card p-5 space-y-4">
        {/* Direction Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="tablist" aria-label="Chiều dịch" className="inline-flex p-1 rounded-full app-surface-2">
            <button
              type="button"
              role="tab"
              aria-selected={direction === 'en-vi'}
              onClick={() => setDirection('en-vi')}
              className={`px-4 py-2 rounded-full text-xs sm:text-sm font-semibold whitespace-nowrap ${
                direction === 'en-vi'
                  ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              Anh → Việt
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={direction === 'vi-en'}
              onClick={() => setDirection('vi-en')}
              className={`px-4 py-2 rounded-full text-xs sm:text-sm font-semibold whitespace-nowrap ${
                direction === 'vi-en'
                  ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              Việt → Anh
            </button>
          </div>

          <button
            type="button"
            onClick={() => setDirection((d) => (d === 'en-vi' ? 'vi-en' : 'en-vi'))}
            aria-label="Đảo chiều dịch"
            className="p-2 rounded-full app-surface-2 hover:bg-[var(--primary)]/35"
          >
            <ArrowLeftRight className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </div>

        <div>
          <label htmlFor="translate-textarea" className="sr-only">
            Văn bản cần dịch
          </label>
          <textarea
            id="translate-textarea"
            rows={6}
            maxLength={MAX_CHARS}
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, MAX_CHARS))}
            placeholder={
              direction === 'en-vi'
                ? 'Nhập hoặc dán đoạn văn tiếng Anh vào đây...'
                : 'Nhập hoặc dán đoạn văn tiếng Việt vào đây...'
            }
            className="app-input w-full p-4 text-sm sm:text-base resize-y"
          />
          <div className="flex flex-wrap items-center justify-between gap-3 mt-2.5">
            <span className="text-xs text-[var(--text-muted)] tabular-nums">
              {text.length} / {MAX_CHARS} ký tự
            </span>

            {!isOnline ? (
              <div className="inline-flex items-center gap-2 text-xs font-semibold px-3.5 py-2 rounded-full bg-[var(--butter)] text-[var(--text)]">
                <WifiOff className="w-3.5 h-3.5" strokeWidth={1.75} />
                Dịch cần kết nối mạng
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleTranslate('standard')}
                  disabled={loadingMode !== null || !isOnline || !text.trim()}
                  data-loading={loadingMode === 'standard' ? 'true' : undefined}
                  title="Dịch nhanh miễn phí qua MyMemory (không tốn AI API)"
                  className={`px-5 py-2.5 rounded-full text-sm font-bold inline-flex items-center gap-2 transition-colors ${
                    loadingMode === 'standard'
                      ? 'bg-[var(--peach)] text-[var(--text)]'
                      : 'bg-[var(--matcha)] hover:bg-[var(--matcha-hover)] text-[var(--text)]'
                  }`}
                >
                  <Languages className="w-4 h-4" strokeWidth={1.75} />
                  {loadingMode === 'standard' ? 'Đang dịch...' : 'Dịch'}
                </button>

                <button
                  type="button"
                  onClick={() => void handleTranslate('advanced')}
                  disabled={loadingMode !== null || !isOnline || !text.trim() || !aiReady}
                  data-loading={loadingMode === 'advanced' ? 'true' : undefined}
                  title="Dịch ngữ cảnh tự nhiên bằng AI API"
                  className="px-4 py-2.5 rounded-full bg-[var(--peach)] hover:bg-[var(--peach-hover)] text-[var(--text)] text-sm font-bold inline-flex items-center gap-2 transition-colors"
                >
                  <Sparkles className="w-4 h-4" strokeWidth={1.75} />
                  {loadingMode === 'advanced' ? 'Đang dịch AI...' : 'Dịch nâng cao'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Translation Result */}
      {paragraphs.length > 0 && (
        <div className="app-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-lg font-bold">Kết quả dịch ({paragraphs.length} đoạn)</h2>
              {resultMode && (
                <span
                  className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                    resultMode === 'advanced'
                      ? 'bg-[var(--peach)] text-[var(--text)]'
                      : 'bg-[var(--sky)] text-[var(--text)]'
                  }`}
                >
                  {resultMode === 'advanced' ? 'Dịch nâng cao (AI)' : 'Dịch thường (MyMemory)'}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => void handleCopyAll()}
              className="px-3.5 py-1.5 rounded-full bg-[var(--mint)] hover:bg-[var(--primary)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
            >
              <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
              Copy tất cả
            </button>
          </div>

          <div className="space-y-3">
            {paragraphs.map((pair, idx) => (
              <div key={idx} className="p-4 rounded-[16px] app-surface-2 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex-1 space-y-1.5 text-sm leading-relaxed">
                    <p className="text-[var(--text-muted)]">
                      {direction === 'en-vi' ? (
                        <ClickableEnglishText text={pair.source} />
                      ) : (
                        pair.source
                      )}
                    </p>
                    <p className="font-medium text-base">
                      {direction === 'vi-en' ? (
                        <ClickableEnglishText text={pair.target} />
                      ) : (
                        pair.target
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyText(pair.target)}
                    aria-label={`Sao chép đoạn ${idx + 1}`}
                    className="p-2 rounded-full bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--primary)]/30 shrink-0"
                  >
                    <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Recent translations */}
      {savedList.length > 0 && (
        <div className="app-card p-5 space-y-3">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.75} />
            <h2 className="font-display text-base font-bold">Bản dịch gần đây (đã lưu offline)</h2>
          </div>
          <div className="space-y-2">
            {savedList.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setDirection(item.direction);
                  setText(item.sourceText);
                  setParagraphs(item.paragraphs);
                  setResultMode(item.mode || 'standard');
                }}
                className="w-full p-3 rounded-[16px] app-surface-2 hover:bg-[var(--primary)]/25 text-left text-sm flex items-center justify-between gap-3 transition-colors"
              >
                <div className="min-w-0">
                  <p className="font-semibold truncate">{item.sourceText}</p>
                  <p className="text-xs text-[var(--text-muted)]">
                    {item.direction === 'en-vi' ? 'Anh → Việt' : 'Việt → Anh'} ·{' '}
                    {item.mode === 'advanced' ? 'Dịch nâng cao (AI)' : 'Dịch thường'} ·{' '}
                    {new Date(item.createdAt).toLocaleString('vi-VN')}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
