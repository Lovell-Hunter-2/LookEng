import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { useApp } from '../store/useApp';
import { DictionaryResult } from './DictionaryResult';

export function LookupModal() {
  const lookupModalWord = useApp((s) => s.lookupModalWord);
  const openLookupModal = useApp((s) => s.openLookupModal);
  const lastDictTab = useApp((s) => s.lastDictTab);
  const setLastDictTab = useApp((s) => s.setLastDictTab);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (lookupModalWord && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    }
  }, [lookupModalWord]);

  if (!lookupModalWord) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Tra từ ${lookupModalWord}`}
      className="fixed inset-0 z-50 flex items-end lg:items-stretch lg:justify-end bg-[#2F3A2C]/35 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) openLookupModal(null);
      }}
    >
      <div
        ref={scrollContainerRef}
        className="w-full lg:max-w-lg bg-[var(--bg)] border-t lg:border-t-0 lg:border-l border-[var(--border)] rounded-t-[16px] lg:rounded-none max-h-[85vh] lg:max-h-screen overflow-y-auto p-4 sm:p-6 shadow-[0_12px_32px_rgba(60,70,50,0.14)]"
      >
        <div className="w-10 h-1.5 bg-[var(--border)] rounded-full mx-auto mb-3 lg:hidden" />

        <div className="flex items-center justify-between gap-3 mb-4">
          <div className="inline-flex items-center p-1 rounded-full app-surface-2">
            <button
              type="button"
              onClick={() => void setLastDictTab('en')}
              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                lastDictTab === 'en'
                  ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              Anh – Anh
            </button>
            <button
              type="button"
              onClick={() => void setLastDictTab('vi')}
              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                lastDictTab === 'vi'
                  ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              Anh – Việt
            </button>
          </div>

          <button
            type="button"
            onClick={() => openLookupModal(null)}
            aria-label="Đóng bảng tra từ"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full app-surface-2 hover:bg-[var(--border)]"
          >
            <X className="w-5 h-5" strokeWidth={1.75} />
          </button>
        </div>

        <DictionaryResult
          word={lookupModalWord}
          mode={lastDictTab}
          onSearchWord={(w) => openLookupModal(w)}
        />
      </div>
    </div>
  );
}
