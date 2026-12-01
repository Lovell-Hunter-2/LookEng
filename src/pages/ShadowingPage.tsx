import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Headphones,
  Play,
  Search,
  X,
} from 'lucide-react';
import { ShadowingQuickDrill } from '../components/ShadowingQuickDrill';
import { ShadowingScriptPlayer } from '../components/ShadowingScriptPlayer';
import {
  SHADOWING_CATEGORIES,
  SHADOWING_CATEGORY_VI_MAP,
  SHADOWING_SCRIPT_LEVELS,
  SHADOWING_SCRIPTS,
  SHADOWING_SENTENCES,
  type ShadowingScript,
} from '../data/shadowing';
import { db, markModuleItemLearned } from '../services/db';
import {
  computeScriptCompletion,
  countScriptWords,
  filterShadowingScripts,
  type ShadowingScriptCategoryFilter,
  type ShadowingScriptLevelFilter,
} from '../services/shadowingUtils';

type ShadowingTabMode = 'scripts' | 'sentences';

const LEVEL_TABS: Array<{ value: ShadowingScriptLevelFilter; label: string }> = [
  { value: 'all', label: 'Tất cả' },
  ...SHADOWING_SCRIPT_LEVELS.map((lvl) => ({ value: lvl, label: lvl })),
];

const CATEGORY_TABS: Array<{ value: ShadowingScriptCategoryFilter; label: string }> = [
  { value: 'all', label: 'Tất cả chủ đề' },
  ...SHADOWING_CATEGORIES.map((cat) => ({ value: cat, label: cat })),
];

export function ShadowingPage() {
  const [tabMode, setTabMode] = useState<ShadowingTabMode>('scripts');
  const [levelFilter, setLevelFilter] = useState<ShadowingScriptLevelFilter>('all');
  const [categoryFilter, setCategoryFilter] =
    useState<ShadowingScriptCategoryFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeScript, setActiveScript] = useState<ShadowingScript | null>(null);
  const [completedIds, setCompletedIds] = useState<Set<string>>(() => new Set());

  const loadCompletedProgress = useCallback(async () => {
    try {
      const records = await db.moduleProgress
        .where('module')
        .equals('shadowing')
        .toArray();
      const next = new Set<string>();
      for (const r of records) {
        if (r.completed) next.add(r.itemId);
      }
      setCompletedIds(next);
    } catch {
      // IndexedDB unavailable in restricted environments
    }
  }, []);

  useEffect(() => {
    void loadCompletedProgress();
  }, [loadCompletedProgress]);

  useEffect(() => {
    if (activeScript && typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [activeScript]);

  const handleToggleCompleted = useCallback(
    async (scriptId: string, nextValue: boolean) => {
      setCompletedIds((prev) => {
        const next = new Set(prev);
        if (nextValue) {
          next.add(scriptId);
        } else {
          next.delete(scriptId);
        }
        return next;
      });
      try {
        await markModuleItemLearned('shadowing', scriptId, nextValue);
      } catch {
        // Ignore storage write failure in private contexts
      }
    },
    []
  );

  const filteredScripts = useMemo(
    () =>
      filterShadowingScripts(
        SHADOWING_SCRIPTS,
        levelFilter,
        categoryFilter,
        searchQuery
      ),
    [levelFilter, categoryFilter, searchQuery]
  );

  const overallCompletion = useMemo(
    () => computeScriptCompletion(SHADOWING_SCRIPTS, completedIds),
    [completedIds]
  );

  const hasActiveFilters =
    levelFilter !== 'all' || categoryFilter !== 'all' || searchQuery.trim().length > 0;

  return (
    <div className="mx-auto w-full max-w-[960px] space-y-5">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-full bg-[var(--peach)] border border-[#E5A48A] text-[var(--text)] flex items-center justify-center shrink-0">
              <Headphones className="w-4 h-4" strokeWidth={1.75} />
            </span>
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold">
              Shadowing
            </h1>
          </div>
          <p className="text-xs sm:text-sm text-[var(--text-muted)]">
            Luyện nghe–nói theo đoạn hội thoại và bài nói chuẩn A2–C1 với giọng US/UK và tra từ ngay trên bản chép lời.
          </p>
        </div>

        {/* Mode Switcher Tabs */}
        <div
          className="inline-flex items-center p-1 rounded-full app-surface-2"
          role="tablist"
          aria-label="Chế độ luyện Shadowing"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tabMode === 'scripts'}
            onClick={() => setTabMode('scripts')}
            className={`px-4 py-2 rounded-full text-xs sm:text-sm font-bold transition-colors whitespace-nowrap shrink-0 ${
              tabMode === 'scripts'
                ? 'bg-[var(--matcha)] text-[var(--text)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            Bài luyện A2–C1 ({SHADOWING_SCRIPTS.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tabMode === 'sentences'}
            onClick={() => {
              setActiveScript(null);
              setTabMode('sentences');
            }}
            className={`px-4 py-2 rounded-full text-xs sm:text-sm font-bold transition-colors whitespace-nowrap shrink-0 ${
              tabMode === 'sentences'
                ? 'bg-[var(--matcha)] text-[var(--text)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            Câu lẻ luyện nhanh ({SHADOWING_SENTENCES.length})
          </button>
        </div>
      </div>

      {tabMode === 'sentences' ? (
        <ShadowingQuickDrill />
      ) : activeScript ? (
        <ShadowingScriptPlayer
          script={activeScript}
          isCompleted={completedIds.has(activeScript.id)}
          onToggleCompleted={(id, next) => void handleToggleCompleted(id, next)}
          onBack={() => setActiveScript(null)}
        />
      ) : (
        <div className="space-y-4 sm:space-y-5">
          {/* Library Progress Summary */}
          <section className="rounded-[16px] bg-[var(--lavender)]/65 border border-[#AE9BD6] shadow-[var(--shadow-card)] p-4 sm:p-5 text-[var(--text)] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.85} />
                <h2 className="font-display text-sm sm:text-base font-bold">
                  Tiến độ kho bài luyện A2–C1
                </h2>
              </div>
              <span className="text-xs sm:text-sm font-extrabold tabular-nums">
                Đã hoàn thành {overallCompletion.completedCount} / {overallCompletion.totalCount} bài ({overallCompletion.percent}%)
              </span>
            </div>

            <div
              role="progressbar"
              aria-valuenow={overallCompletion.percent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Tiến độ hoàn thành thư viện Shadowing"
              className="w-full h-2.5 rounded-full bg-[var(--surface)]/85 overflow-hidden border border-[#AE9BD6]"
            >
              <div
                className="h-full rounded-full bg-[var(--matcha)] transition-all duration-300"
                style={{ width: `${overallCompletion.percent}%` }}
              />
            </div>
          </section>

          {/* Search & Level / Category Filters */}
          <section className="app-card p-4 sm:p-5 space-y-3.5" aria-label="Tìm kiếm và lọc bài Shadowing">
            <div className="relative">
              <Search
                className="w-4 h-4 text-[var(--text-subtle)] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
                strokeWidth={1.75}
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm theo tiêu đề, tình huống hoặc từ vựng..."
                aria-label="Tìm bài luyện Shadowing"
                className="app-input w-full pl-11 pr-10 py-2.5 text-sm"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Xóa từ khóa tìm kiếm"
                  className="absolute right-3 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full hover:bg-[var(--surface-alt)] flex items-center justify-center text-[var(--text-muted)]"
                >
                  <X className="w-4 h-4" strokeWidth={1.75} />
                </button>
              )}
            </div>

            <div className="space-y-1.5">
              <p className="text-xs font-bold text-[var(--text-muted)]">Trình độ CEFR</p>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Lọc theo trình độ">
                {LEVEL_TABS.map((lvl) => {
                  const active = levelFilter === lvl.value;
                  return (
                    <button
                      key={lvl.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setLevelFilter(lvl.value)}
                      className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-[var(--matcha)] text-[var(--text)]'
                          : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
                      }`}
                    >
                      {lvl.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="text-xs font-bold text-[var(--text-muted)]">Nhóm chủ đề</p>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Lọc theo chủ đề">
                {CATEGORY_TABS.map((cat) => {
                  const active = categoryFilter === cat.value;
                  return (
                    <button
                      key={cat.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setCategoryFilter(cat.value)}
                      className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-[var(--sky)] text-[var(--text)]'
                          : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
                      }`}
                    >
                      {cat.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-[var(--text-muted)]">
              <span className="tabular-nums font-semibold">
                Hiển thị {filteredScripts.length} / {SHADOWING_SCRIPTS.length} bài luyện
              </span>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setLevelFilter('all');
                    setCategoryFilter('all');
                    setSearchQuery('');
                  }}
                  className="font-bold text-[var(--text)] underline underline-offset-2 hover:opacity-80 whitespace-nowrap shrink-0"
                >
                  Xóa bộ lọc
                </button>
              )}
            </div>
          </section>

          {/* Script Cards Grid */}
          {filteredScripts.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {filteredScripts.map((script) => {
                const done = completedIds.has(script.id);
                const words = countScriptWords(script, 'us');
                return (
                  <article
                    key={script.id}
                    className="app-card p-5 flex flex-col justify-between gap-4 hover:border-[#9ACBAE] transition-colors"
                  >
                    <div className="space-y-2">
                      {/* Zero-pill inline typographic metadata */}
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                        <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                          <span className="font-extrabold text-[var(--text)]">
                            {script.level}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{script.category}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{script.durationLabel}</span>
                        </div>
                        {done && (
                          <span className="inline-flex items-center gap-1 font-bold text-[var(--text)]">
                            <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={2} />
                            Đã xong
                          </span>
                        )}
                      </div>

                      <div className="space-y-0.5">
                        <h3 className="font-display text-base sm:text-lg font-extrabold text-[var(--text)] leading-snug">
                          {script.title}
                        </h3>
                        <p className="text-xs sm:text-sm font-semibold text-[var(--text-muted)]">
                          {script.titleVi}
                        </p>
                      </div>

                      <p className="text-xs sm:text-sm text-[var(--text-muted)] leading-relaxed line-clamp-2">
                        {script.summary}
                      </p>
                    </div>

                    <div className="pt-2 border-t border-[var(--border)] flex items-center justify-between gap-3">
                      <span className="text-xs text-[var(--text-subtle)] tabular-nums">
                        {script.segments.length} câu · {words} từ ·{' '}
                        {SHADOWING_CATEGORY_VI_MAP[script.category]}
                      </span>

                      <button
                        type="button"
                        onClick={() => setActiveScript(script)}
                        className="min-h-[40px] px-4 py-2 rounded-full bg-[var(--matcha)] hover:bg-[var(--matcha-hover)] text-[var(--text)] text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                      >
                        <Play className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                        <span>Luyện bài này</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="app-card p-8 text-center space-y-3">
              <p className="text-sm font-semibold text-[var(--text)]">
                Không tìm thấy bài luyện nào khớp với bộ lọc hiện tại.
              </p>
              <button
                type="button"
                onClick={() => {
                  setLevelFilter('all');
                  setCategoryFilter('all');
                  setSearchQuery('');
                }}
                className="px-4 py-2 rounded-full bg-[var(--matcha)] hover:bg-[var(--matcha-hover)] text-[var(--text)] text-xs font-bold whitespace-nowrap"
              >
                Hiển thị tất cả {SHADOWING_SCRIPTS.length} bài
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
