import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { X } from 'lucide-react';
import { useApp } from '../store/useApp';
import { DictionaryResult } from './DictionaryResult';
import { StoryWordPopover } from './StoryWordPopover';

export function LookupModal() {
  const location = useLocation();
  const navigate = useNavigate();
  const lookupModalWord = useApp((s) => s.lookupModalWord);
  const lookupAnchorEl = useApp((s) => s.lookupAnchorEl);
  const lookupLocalTranslation = useApp((s) => s.lookupLocalTranslation);
  const lookupSourceLabel = useApp((s) => s.lookupSourceLabel);
  const lookupSourceRef = useApp((s) => s.lookupSourceRef);
  const openLookupModal = useApp((s) => s.openLookupModal);
  const lastDictTab = useApp((s) => s.lastDictTab);
  const setLastDictTab = useApp((s) => s.setLastDictTab);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  // Dismiss any open word lookup popover when navigating between pages/tabs
  useEffect(() => {
    openLookupModal(null);
  }, [location.pathname, location.search, openLookupModal]);

  useEffect(() => {
    if (lookupModalWord && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    }
  }, [lookupModalWord]);

  useEffect(() => {
    if (!lookupModalWord || lookupAnchorEl) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        openLookupModal(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lookupModalWord, lookupAnchorEl, openLookupModal]);

  if (!lookupModalWord) return null;

  // Compact floating popover anchored beside the clicked word (no giant drawer/bar)
  if (lookupAnchorEl && lookupAnchorEl.isConnected) {
    return (
      <StoryWordPopover
        word={lookupModalWord}
        anchorEl={lookupAnchorEl}
        localTranslation={lookupLocalTranslation}
        sourceLabel={lookupSourceLabel || undefined}
        sourceRef={lookupSourceRef}
        onSelectWord={(nextWord) =>
          openLookupModal(nextWord, lookupAnchorEl, {
            localTranslation: null,
            sourceLabel: lookupSourceLabel,
            sourceRef: lookupSourceRef,
          })
        }
        onOpenFullLookup={(nextWord) => {
          openLookupModal(null);
          navigate(`/?q=${encodeURIComponent(nextWord)}`);
        }}
        onClose={() => openLookupModal(null)}
      />
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Tra từ ${lookupModalWord}`}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#2F3A2C]/35 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) openLookupModal(null);
      }}
    >
      <div
        ref={scrollContainerRef}
        className="w-full max-w-lg bg-[var(--bg)] border border-[var(--border)] rounded-[20px] max-h-[85vh] overflow-y-auto p-4 sm:p-6 shadow-[0_18px_42px_rgba(59,50,41,0.18)]"
      >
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
          sourceRef={lookupSourceRef || undefined}
          onSearchWord={(w) => openLookupModal(w)}
        />
      </div>
    </div>
  );
}
