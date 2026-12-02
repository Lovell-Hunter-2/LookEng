import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BookOpen,
  ExternalLink,
  Layers,
  Save,
  Star,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { playPronunciation, speakText } from '../services/audio';
import {
  deleteVocabEntry,
  resolveVocabSourceLink,
  toggleVocabFavorite,
  updateVocabNotes,
} from '../services/vocabFlow';
import { useApp } from '../store/useApp';
import type { VocabEntry, VocabEntryType, VocabLearningStatus } from '../types';

export const VOCAB_TYPE_LABELS: Record<VocabEntryType, string> = {
  word: 'Từ đơn',
  'phrasal verb': 'Phrasal Verb',
  collocation: 'Collocation',
  expression: 'Cụm / Thành ngữ',
};

export const VOCAB_STATUS_LABELS: Record<VocabLearningStatus, string> = {
  new: 'Mới lưu',
  learning: 'Đang học',
  reviewing: 'Đang ôn',
  mastered: 'Đã thuộc',
};

export function formatShortDateTime(ts?: number): string {
  if (!ts) return '—';
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(ts));
}

export function formatNextReviewLabel(nextReviewAt: number): string {
  const now = Date.now();
  const diff = nextReviewAt - now;
  if (diff <= 0) return 'Đến hạn ngay';
  const days = Math.ceil(diff / (24 * 60 * 60 * 1000));
  if (days <= 1) return 'Ngày mai';
  return `Sau ${days} ngày (${formatShortDateTime(nextReviewAt)})`;
}

interface VocabDetailModalProps {
  entry: VocabEntry | null;
  dynamicStoryIds?: ReadonlySet<string>;
  dynamicQuoteIds?: ReadonlySet<string>;
  onClose: () => void;
  onUpdated: (updated: VocabEntry) => void;
  onDeleted: (deletedId: string) => void;
}

export function VocabDetailModal({
  entry,
  dynamicStoryIds,
  dynamicQuoteIds,
  onClose,
  onUpdated,
  onDeleted,
}: VocabDetailModalProps) {
  const navigate = useNavigate();
  const pushToast = useApp((s) => s.pushToast);

  const [notesDraft, setNotesDraft] = useState('');
  const [savingNotes, setSavingNotes] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setNotesDraft(entry?.notes || '');
    setConfirmDelete(false);
  }, [entry]);

  useEffect(() => {
    if (!entry) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [entry, onClose]);

  if (!entry) return null;

  const metaParts = [
    VOCAB_TYPE_LABELS[entry.type],
    entry.level,
    entry.topic,
    entry.partOfSpeech,
  ].filter(Boolean);

  const examplesList =
    entry.examples && entry.examples.length > 0
      ? entry.examples
      : entry.exampleEn
        ? [{ en: entry.exampleEn, vi: entry.exampleVi }]
        : [];

  const ukIpa = entry.ukPronunciation?.ipa || entry.pronunciation;
  const usIpa = entry.usPronunciation?.ipa || entry.pronunciation;

  const handleSaveNotes = async () => {
    setSavingNotes(true);
    const updated = await updateVocabNotes(entry.id, notesDraft);
    setSavingNotes(false);
    if (updated) {
      onUpdated(updated);
      pushToast('Đã lưu ghi chú cá nhân offline', 'success');
    }
  };

  const handleToggleFav = async () => {
    const res = await toggleVocabFavorite(entry.id);
    if (res.entry) {
      onUpdated(res.entry);
      pushToast(
        res.isFavorite ? 'Đã đánh dấu Yêu thích' : 'Đã bỏ Yêu thích',
        res.isFavorite ? 'success' : 'info'
      );
    }
  };

  const handleConfirmDelete = async () => {
    await deleteVocabEntry(entry.id);
    onDeleted(entry.id);
    pushToast(`Đã xóa "${entry.term}" khỏi Kho từ vựng`);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Chi tiết từ vựng ${entry.term}`}
      className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="app-card w-full max-w-[660px] max-h-[88vh] overflow-y-auto p-5 sm:p-6 space-y-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <p className="text-xs font-semibold text-[var(--text-muted)]">
              {metaParts.join(' · ')}
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-extrabold break-words">
              {entry.term}
            </h2>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleToggleFav()}
              aria-label={entry.isFavorite ? 'Bỏ yêu thích' : 'Đánh dấu yêu thích'}
              className={`min-w-[38px] min-h-[38px] rounded-full flex items-center justify-center transition-colors ${
                entry.isFavorite
                  ? 'bg-[var(--butter)] text-[var(--text)]'
                  : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              <Star
                className="w-4 h-4"
                fill={entry.isFavorite ? 'currentColor' : 'none'}
                strokeWidth={1.75}
              />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng chi tiết từ vựng"
              className="min-w-[38px] min-h-[38px] rounded-full app-surface-2 hover:bg-[var(--border)] flex items-center justify-center"
            >
              <X className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>

        {/* Pronunciation UK / US */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              void playPronunciation(entry.ukPronunciation?.audio, entry.term, 'uk')
            }
            className="px-3 py-1.5 rounded-full app-surface-2 hover:bg-[var(--sky)] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Volume2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>UK</span>
            {ukIpa && <span className="font-mono font-normal text-[var(--text-muted)]">{ukIpa}</span>}
          </button>

          <button
            type="button"
            onClick={() =>
              void playPronunciation(entry.usPronunciation?.audio, entry.term, 'us')
            }
            className="px-3 py-1.5 rounded-full app-surface-2 hover:bg-[var(--peach)] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Volume2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>US</span>
            {usIpa && <span className="font-mono font-normal text-[var(--text-muted)]">{usIpa}</span>}
          </button>

          <span className="ml-auto px-3 py-1 rounded-full bg-[var(--mint)] text-[var(--primary-text)] text-xs font-bold whitespace-nowrap">
            {VOCAB_STATUS_LABELS[entry.learningStatus]}
          </span>
        </div>

        {/* Meaning & English definition */}
        <div className="p-4 rounded-[16px] app-surface-2 space-y-1.5">
          <p className="text-base font-bold text-[var(--text)]">
            {entry.meaningVi || 'Chưa có nghĩa tiếng Việt'}
          </p>
          {entry.definitionEn && (
            <p className="text-sm text-[var(--text-muted)] leading-relaxed">{entry.definitionEn}</p>
          )}
        </div>

        {/* Examples */}
        {examplesList.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-bold text-[var(--text-muted)]">
              Ví dụ ngữ cảnh ({examplesList.length})
            </p>
            <div className="space-y-2">
              {examplesList.map((ex, idx) => (
                <div
                  key={`${ex.en}-${idx}`}
                  className="p-3 rounded-[14px] app-surface-2 flex items-start justify-between gap-2.5 text-sm"
                >
                  <div className="space-y-0.5 min-w-0">
                    <p className="font-semibold leading-relaxed">{ex.en}</p>
                    {ex.vi && <p className="text-xs text-[var(--text-muted)]">{ex.vi}</p>}
                    {ex.source && (
                      <p className="text-[11px] text-[var(--text-muted)]">Nguồn: {ex.source}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => speakText(ex.en, 'us')}
                    aria-label="Nghe câu ví dụ"
                    className="p-1.5 rounded-full hover:bg-[var(--surface)] shrink-0"
                  >
                    <Volume2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Personal Notes */}
        <div className="space-y-2">
          <label htmlFor="vocab-detail-notes" className="block text-xs font-bold text-[var(--text-muted)]">
            Ghi chú cá nhân (lưu offline)
          </label>
          <textarea
            id="vocab-detail-notes"
            value={notesDraft}
            onChange={(e) => setNotesDraft(e.target.value)}
            rows={3}
            placeholder="Thêm mẹo nhớ, ngữ cảnh hoặc lưu ý riêng..."
            className="app-input w-full px-3.5 py-2.5 text-sm resize-y"
          />
          <div className="flex justify-end">
            <button
              type="button"
              disabled={savingNotes || notesDraft.trim() === (entry.notes || '').trim()}
              onClick={() => void handleSaveNotes()}
              className="px-3.5 py-1.5 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] disabled:opacity-50 text-[var(--primary-text)] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" strokeWidth={1.75} />
              {savingNotes ? 'Đang lưu...' : 'Lưu ghi chú'}
            </button>
          </div>
        </div>

        {/* SM-2 Progress Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
          <div className="p-3 rounded-[14px] app-surface-2">
            <p className="text-[var(--text-muted)]">Số lần ôn</p>
            <p className="font-bold text-sm tabular-nums mt-0.5">{entry.reviewCount}</p>
          </div>
          <div className="p-3 rounded-[14px] app-surface-2">
            <p className="text-[var(--text-muted)]">Đúng / Sai</p>
            <p className="font-bold text-sm tabular-nums mt-0.5">
              {entry.correctCount} / {entry.incorrectCount}
            </p>
          </div>
          <div className="p-3 rounded-[14px] app-surface-2">
            <p className="text-[var(--text-muted)]">Chu kỳ SM-2</p>
            <p className="font-bold text-sm tabular-nums mt-0.5">{entry.interval} ngày</p>
          </div>
          <div className="p-3 rounded-[14px] app-surface-2">
            <p className="text-[var(--text-muted)]">Lần ôn tới</p>
            <p className="font-bold text-xs mt-0.5">{formatNextReviewLabel(entry.nextReviewAt)}</p>
          </div>
        </div>

        {/* Source References (verified backlinks) */}
        <div className="space-y-2">
          <p className="text-xs font-bold text-[var(--text-muted)]">
            Nguồn đã gặp &amp; lưu ({entry.sourceReferences?.length || 0})
          </p>
          {!entry.sourceReferences || entry.sourceReferences.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">Lưu thủ công hoặc từ kho mặc định.</p>
          ) : (
            <div className="space-y-2">
              {entry.sourceReferences.map((ref, idx) => {
                const resolved = resolveVocabSourceLink(ref, {
                  storyIds: dynamicStoryIds,
                  quoteIds: dynamicQuoteIds,
                });
                return (
                  <div
                    key={`${ref.kind}-${ref.sourceId || ref.label}-${idx}`}
                    className="p-3 rounded-[14px] app-surface-2 text-xs flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0 space-y-0.5 flex-1">
                      <p className="font-bold text-[var(--text)] truncate">{ref.label}</p>
                      {ref.contextSnippet && (
                        <p className="text-[var(--text-muted)] line-clamp-2 italic">
                          &ldquo;{ref.contextSnippet}&rdquo;
                        </p>
                      )}
                      {!resolved.valid && resolved.fallbackMessage && (
                        <p className="text-[11px] text-[var(--text-muted)]">
                          {resolved.fallbackMessage}
                        </p>
                      )}
                    </div>
                    {resolved.valid && resolved.route && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          navigate(resolved.route!);
                        }}
                        className="px-3 py-1.5 rounded-full bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--matcha)] text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                      >
                        <span>Mở nguồn</span>
                        <ExternalLink className="w-3 h-3" strokeWidth={1.75} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--border)]">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                navigate(`/review?entry=${encodeURIComponent(entry.id)}`);
              }}
              className="px-4 py-2 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Layers className="w-3.5 h-3.5" strokeWidth={1.75} />
              Ôn từ này
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                navigate(`/?q=${encodeURIComponent(entry.term)}`);
              }}
              className="px-4 py-2 rounded-full app-surface-2 hover:bg-[var(--sky)] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <BookOpen className="w-3.5 h-3.5" strokeWidth={1.75} />
              Mở Từ điển
            </button>
          </div>

          {!confirmDelete ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="px-3.5 py-2 rounded-full app-surface-2 hover:bg-[var(--danger)]/35 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              Xóa
            </button>
          ) : (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                className="px-3.5 py-2 rounded-full bg-[var(--danger)] text-[var(--danger-text)] text-xs font-bold whitespace-nowrap"
              >
                Xóa khỏi Kho
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="px-3 py-2 rounded-full app-surface-2 text-xs font-semibold whitespace-nowrap"
              >
                Hủy
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
