import { Link } from 'react-router-dom';
import { CheckCircle2, ChevronRight, Database, HardDrive, WifiOff, X } from 'lucide-react';
import type {
  HomeDiscoverabilityModel,
  LookupDiscoverabilityModel,
} from '../services/offlineDictionary';

interface OfflineDictionaryHomeHintProps {
  model: HomeDiscoverabilityModel;
  isOnline: boolean;
  onDismiss: () => void;
}

export function OfflineDictionaryHomeHint({
  model,
  isOnline,
  onDismiss,
}: OfflineDictionaryHomeHintProps) {
  if (model.mode === 'none') return null;

  const isReady = model.mode === 'all_ready' || model.mode === 'packs_ready';
  const isPartial = model.mode === 'partial_cache_only';

  const iconWrapClass = isReady
    ? 'bg-[var(--matcha)]/65 text-[var(--text)]'
    : isPartial
      ? 'bg-[var(--sky)]/65 text-[var(--text)]'
      : 'bg-[var(--surface-alt)] text-[var(--text)]';

  return (
    <aside
      aria-label="Trạng thái từ điển offline"
      data-testid="home-offline-discoverability"
      data-discoverability-mode={model.mode}
      className="rounded-[14px] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 sm:px-4 sm:py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
    >
      <div className="flex items-start sm:items-center gap-2.5 min-w-0">
        <span
          className={`w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 mt-0.5 sm:mt-0 ${iconWrapClass}`}
          aria-hidden="true"
        >
          {isReady ? (
            <CheckCircle2 className="w-4 h-4" strokeWidth={1.9} />
          ) : isPartial ? (
            <HardDrive className="w-4 h-4" strokeWidth={1.75} />
          ) : !isOnline ? (
            <WifiOff className="w-4 h-4" strokeWidth={1.75} />
          ) : (
            <Database className="w-4 h-4" strokeWidth={1.75} />
          )}
        </span>

        <div className="min-w-0 space-y-0.5">
          <p className="text-xs sm:text-sm font-bold text-[var(--text)] leading-snug">
            {model.title}
          </p>
          <p className="text-xs text-[var(--text-muted)] leading-relaxed">{model.description}</p>
        </div>
      </div>

      <div className="flex items-center gap-1.5 self-end sm:self-center shrink-0">
        <Link
          to={model.settingsRoute}
          data-testid="home-offline-settings-link"
          className={`min-h-[44px] px-3.5 py-2 rounded-full text-xs font-bold inline-flex items-center gap-1 whitespace-nowrap transition-colors ${
            model.isPromptToDownload
              ? 'bg-[var(--matcha)] hover:bg-[var(--matcha-hover)] text-[var(--text)]'
              : 'app-surface-2 hover:bg-[var(--border)]/60 text-[var(--text)]'
          }`}
        >
          <span>{model.actionLabel}</span>
          <ChevronRight className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
        </Link>

        {model.canDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Ẩn gợi ý từ điển offline"
            data-testid="dismiss-home-offline-discoverability"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)] transition-colors"
          >
            <X className="w-4 h-4" strokeWidth={1.75} />
          </button>
        )}
      </div>
    </aside>
  );
}

interface OfflineDictionaryLookupHintProps {
  model: LookupDiscoverabilityModel;
  onDismiss: () => void;
}

export function OfflineDictionaryLookupHint({
  model,
  onDismiss,
}: OfflineDictionaryLookupHintProps) {
  if (model.mode === 'none') return null;

  return (
    <aside
      aria-label="Thông tin khả dụng offline"
      data-testid="lookup-offline-discoverability"
      className="mt-3 rounded-[14px] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 sm:px-4 sm:py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
    >
      <div className="flex items-start sm:items-center gap-2.5 min-w-0">
        <span
          className="w-7 h-7 rounded-[9px] bg-[var(--surface-alt)] text-[var(--text-muted)] flex items-center justify-center shrink-0 mt-0.5 sm:mt-0"
          aria-hidden="true"
        >
          <Database className="w-3.5 h-3.5" strokeWidth={1.75} />
        </span>

        <div className="min-w-0 space-y-0.5">
          <p className="text-xs font-bold text-[var(--text)] leading-snug">{model.title}</p>
          <p className="text-xs text-[var(--text-muted)] leading-relaxed">{model.description}</p>
        </div>
      </div>

      <div className="flex items-center gap-1.5 self-end sm:self-center shrink-0">
        <Link
          to={model.settingsRoute}
          data-testid="lookup-offline-settings-link"
          className="min-h-[44px] px-3.5 py-2 rounded-full app-surface-2 hover:bg-[var(--border)]/60 text-[var(--text)] text-xs font-bold inline-flex items-center gap-1 whitespace-nowrap transition-colors"
        >
          <span>{model.actionLabel}</span>
          <ChevronRight className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
        </Link>

        {model.canDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Ẩn gợi ý từ điển offline"
            data-testid="dismiss-lookup-offline-discoverability"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)] transition-colors"
          >
            <X className="w-4 h-4" strokeWidth={1.75} />
          </button>
        )}
      </div>
    </aside>
  );
}
