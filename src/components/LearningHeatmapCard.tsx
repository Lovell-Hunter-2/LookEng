import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, ChevronLeft, ChevronRight, X } from 'lucide-react';
import {
  aggregateActivitiesByDay,
  buildMonthHeatmapData,
  formatVietnameseDate,
  formatVietnameseMonthYear,
  getLocalDayKey,
  getMonthDateRange,
  getMonthKeyFromDayKey,
  getNonEmptyCategoryBreakdown,
  shiftMonthKey,
  type HeatmapIntensityLevel,
  type MonthHeatmapCell,
} from '../services/learningActivityCore';
import { getLearningActivitiesInRange } from '../services/learningActivity';
import { useApp } from '../store/useApp';
import type { LearningActivityRecord } from '../types';

const POPOVER_WIDTH = 276;

const LEVEL_SWATCH_CLASSES: Record<HeatmapIntensityLevel, string> = {
  0: 'bg-[#EFE8DD] border-[#E3D8C8] text-[#7A6E61]',
  1: 'bg-[#DDF2E5] border-[#BFE4CE] text-[#1E5245]',
  2: 'bg-[#B9E0CA] border-[#96CEAF] text-[#18473B]',
  3: 'bg-[#7DC69D] border-[#5EB183] text-[#0F382D]',
  4: 'bg-[#3F9E6E] border-[#2F8459] text-white',
};

const LEVEL_LABEL_VI: Record<HeatmapIntensityLevel, string> = {
  0: 'Chưa có hoạt động',
  1: 'Mức nhẹ (1–2 điểm)',
  2: 'Mức vừa (3–5 điểm)',
  3: 'Mức tích cực (6–9 điểm)',
  4: 'Mức xuất sắc (10+ điểm)',
};

// Static Tailwind grid classes so desktop renders all days of the month in 1 horizontal row
const DESKTOP_MONTH_COLS_CLASS: Record<number, string> = {
  28: 'sm:grid-cols-[repeat(28,minmax(0,1fr))]',
  29: 'sm:grid-cols-[repeat(29,minmax(0,1fr))]',
  30: 'sm:grid-cols-[repeat(30,minmax(0,1fr))]',
  31: 'sm:grid-cols-[repeat(31,minmax(0,1fr))]',
};

export function LearningHeatmapCard() {
  const activityVersion = useApp((s) => s.activityVersion);
  const [todayKey, setTodayKey] = useState(() => getLocalDayKey());
  const currentMonthKey = useMemo(() => getMonthKeyFromDayKey(todayKey), [todayKey]);
  const [selectedMonthKey, setSelectedMonthKey] = useState(() => getMonthKeyFromDayKey(getLocalDayKey()));
  const [records, setRecords] = useState<LearningActivityRecord[]>([]);
  const [selectedCell, setSelectedCell] = useState<MonthHeatmapCell | null>(null);
  const [anchorEl, setAnchorEl] = useState<HTMLButtonElement | null>(null);
  const [popoverCoords, setPopoverCoords] = useState<{
    top: number;
    left: number;
    maxWidth: number;
  } | null>(null);

  const popoverRef = useRef<HTMLDivElement | null>(null);
  const cellRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const prevCurrentMonthRef = useRef(currentMonthKey);

  // Detect midnight / focus rollover without requiring manual reload
  useEffect(() => {
    const syncToday = () => {
      const next = getLocalDayKey();
      setTodayKey((prev) => (prev === next ? prev : next));
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') syncToday();
    };
    window.addEventListener('focus', syncToday);
    document.addEventListener('visibilitychange', onVisibility);
    const timer = window.setInterval(syncToday, 60_000);
    return () => {
      window.removeEventListener('focus', syncToday);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(timer);
    };
  }, []);

  // If the month rolls over while user was viewing the previous current month, advance automatically
  useEffect(() => {
    if (prevCurrentMonthRef.current !== currentMonthKey) {
      setSelectedMonthKey((prev) =>
        prev === prevCurrentMonthRef.current || prev > currentMonthKey ? currentMonthKey : prev
      );
      prevCurrentMonthRef.current = currentMonthKey;
    }
  }, [currentMonthKey]);

  const activeRange = useMemo(() => getMonthDateRange(selectedMonthKey), [selectedMonthKey]);

  useEffect(() => {
    let active = true;
    void getLearningActivitiesInRange(activeRange.startDayKey, activeRange.endDayKey).then((rows) => {
      if (active) setRecords(rows);
    });
    return () => {
      active = false;
    };
  }, [activeRange.startDayKey, activeRange.endDayKey, activityVersion]);

  const daySummaries = useMemo(() => aggregateActivitiesByDay(records), [records]);

  const monthData = useMemo(
    () =>
      buildMonthHeatmapData(daySummaries, {
        monthKey: selectedMonthKey,
        today: todayKey,
      }),
    [daySummaries, selectedMonthKey, todayKey]
  );

  // Keep selectedCell synced if activityVersion updates while popover is open
  useEffect(() => {
    if (!selectedCell) return;
    const updated = monthData.days.find((c) => c.day === selectedCell.day);
    if (updated) {
      setSelectedCell(updated);
    }
  }, [monthData.days, selectedCell]);

  const updatePopoverPosition = useCallback(() => {
    if (!anchorEl) return;
    const rect = anchorEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 12;
    const width = Math.min(POPOVER_WIDTH, vw - margin * 2);
    const estHeight = popoverRef.current?.offsetHeight || 168;

    let left = rect.left + rect.width / 2 - width / 2;
    left = Math.max(margin, Math.min(vw - width - margin, left));

    let top = rect.bottom + 8;
    if (top + estHeight > vh - margin) {
      const aboveTop = rect.top - estHeight - 8;
      top = aboveTop >= margin ? aboveTop : Math.max(margin, vh - estHeight - margin);
    }

    setPopoverCoords({ top, left, maxWidth: width });
  }, [anchorEl]);

  useEffect(() => {
    if (!selectedCell || !anchorEl) {
      setPopoverCoords(null);
      return;
    }
    updatePopoverPosition();
    const raf = window.requestAnimationFrame(updatePopoverPosition);
    const onScrollOrResize = () => updatePopoverPosition();
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [selectedCell, anchorEl, updatePopoverPosition]);

  // Close popover on Escape or outside click
  useEffect(() => {
    if (!selectedCell) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (anchorEl?.contains(target)) return;
      setSelectedCell(null);
      setAnchorEl(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedCell(null);
        setAnchorEl(null);
        anchorEl?.focus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [selectedCell, anchorEl]);

  const handleShiftMonth = (delta: number) => {
    setSelectedCell(null);
    setAnchorEl(null);
    setSelectedMonthKey((prev) => {
      const next = shiftMonthKey(prev, delta);
      return next > currentMonthKey ? currentMonthKey : next;
    });
  };

  const handleCellClick = (cell: MonthHeatmapCell, buttonEl: HTMLButtonElement) => {
    if (cell.isFuture) return;
    if (selectedCell?.day === cell.day) {
      setSelectedCell(null);
      setAnchorEl(null);
      return;
    }
    setSelectedCell(cell);
    setAnchorEl(buttonEl);
  };

  const handleCellKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex = index;
    if (e.key === 'ArrowRight') nextIndex += 1;
    else if (e.key === 'ArrowLeft') nextIndex -= 1;
    else if (e.key === 'ArrowDown') nextIndex += 16;
    else if (e.key === 'ArrowUp') nextIndex -= 16;
    else return;

    const targetCell = monthData.days[nextIndex];
    if (!targetCell || targetCell.isFuture) return;
    e.preventDefault();
    cellRefs.current.get(targetCell.day)?.focus();
  };

  const selectedBreakdown = useMemo(
    () => getNonEmptyCategoryBreakdown(selectedCell?.summary),
    [selectedCell]
  );

  const desktopColsClass =
    DESKTOP_MONTH_COLS_CLASS[monthData.daysInMonth] ?? DESKTOP_MONTH_COLS_CLASS[31];

  return (
    <section
      aria-label="Hành trình học tập"
      data-testid="learning-heatmap-card"
      className="app-card px-3 py-2 sm:px-4 sm:py-3.5 space-y-1.5 sm:space-y-2.5"
    >
      {/* Compact Header + Month Navigation */}
      <div className="space-y-0.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Calendar className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.85} />
            <h2 className="font-display text-[13px] sm:text-[15px] font-extrabold text-[var(--text)] whitespace-nowrap truncate">
              Hành trình học tập
            </h2>
          </div>

          {/* Month Switcher (< Tháng MM, YYYY >) */}
          <div
            role="group"
            aria-label="Chọn tháng xem hành trình học tập"
            className="flex items-center gap-0.5 shrink-0 bg-[var(--surface-2)] border border-[var(--border)] rounded-[10px] px-0.5 py-0.5"
          >
            <button
              type="button"
              data-testid="heatmap-prev-month"
              onClick={() => handleShiftMonth(-1)}
              aria-label="Xem tháng trước"
              className="w-6 h-6 sm:w-7 sm:h-7 rounded-[7px] flex items-center justify-center text-[var(--text)] hover:bg-[var(--surface)] transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4" strokeWidth={2} />
            </button>
            <span
              data-testid="heatmap-month-label"
              className="px-1 text-[11px] sm:text-xs font-bold text-[var(--text)] tabular-nums whitespace-nowrap sm:min-w-[100px] text-center select-none"
            >
              {formatVietnameseMonthYear(monthData.monthKey)}
            </span>
            <button
              type="button"
              data-testid="heatmap-next-month"
              onClick={() => handleShiftMonth(1)}
              disabled={!monthData.canGoNext}
              aria-label="Xem tháng sau"
              className="w-6 h-6 sm:w-7 sm:h-7 rounded-[7px] flex items-center justify-center text-[var(--text)] hover:bg-[var(--surface)] disabled:opacity-35 disabled:pointer-events-none transition-colors"
            >
              <ChevronRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" strokeWidth={2} />
            </button>
          </div>
        </div>

        <p
          data-testid="heatmap-summary-text"
          aria-live="polite"
          className="text-[11px] sm:text-xs font-medium text-[var(--text-muted)] tabular-nums leading-snug"
        >
          <span className="font-bold text-[var(--text)]">
            {monthData.activeDaysCount} ngày hoạt động
          </span>
          <span aria-hidden="true"> · </span>
          <span>{monthData.totalPoints} điểm</span>
          <span className="hidden sm:inline" aria-hidden="true">
            {' '}
            ·{' '}
          </span>
          <span className="hidden sm:inline">
            Mỗi ô là một ngày bạn dành thời gian học tiếng Anh
          </span>
        </p>
      </div>

      {/* Horizontal Month Strip: 1 row on desktop, 2 compact rows on mobile */}
      <div
        role="grid"
        aria-label={`Lịch hoạt động ${formatVietnameseMonthYear(monthData.monthKey)}`}
        className={`grid grid-cols-[repeat(16,minmax(0,1fr))] ${desktopColsClass} gap-[2px] sm:gap-[3px]`}
      >
        {monthData.days.map((cell, idx) => {
          const isSelected = selectedCell?.day === cell.day;
          const dateText = formatVietnameseDate(cell.day);

          if (cell.isFuture) {
            return (
              <span
                key={cell.day}
                role="gridcell"
                aria-hidden="true"
                className="h-[20px] sm:h-[24px] rounded-[4px] sm:rounded-[5px] bg-[#F5EFE6] border border-dashed border-[#E6DAC9] text-[#B8AC9E] opacity-70 flex items-center justify-center text-[9.5px] sm:text-[10px] font-semibold tabular-nums select-none"
              >
                {cell.dayOfMonth}
              </span>
            );
          }

          const statusLabel =
            cell.points > 0
              ? `${dateText}: ${cell.points} điểm học tập (${cell.actionCount} hoạt động)`
              : `${dateText}: Chưa có hoạt động học tập`;

          return (
            <button
              key={cell.day}
              ref={(el) => {
                if (el) cellRefs.current.set(cell.day, el);
                else cellRefs.current.delete(cell.day);
              }}
              type="button"
              role="gridcell"
              data-testid={`heatmap-cell-${cell.day}`}
              data-level={cell.level}
              data-today={cell.isToday ? 'true' : undefined}
              aria-label={statusLabel}
              aria-selected={isSelected}
              aria-expanded={isSelected}
              title={statusLabel}
              onClick={(e) => handleCellClick(cell, e.currentTarget)}
              onKeyDown={(e) => handleCellKeyDown(e, idx)}
              className={`h-[20px] sm:h-[24px] rounded-[4px] sm:rounded-[5px] border flex items-center justify-center text-[9.5px] sm:text-[10px] font-semibold tabular-nums leading-none transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--text)] focus-visible:ring-offset-1 ${
                LEVEL_SWATCH_CLASSES[cell.level]
              } ${
                isSelected
                  ? 'ring-2 ring-[var(--text)] ring-offset-1 ring-offset-[var(--surface)] scale-105 font-bold'
                  : cell.isToday
                    ? 'ring-1.5 ring-[#3B3229]/70 ring-offset-1 ring-offset-[var(--surface)] font-extrabold'
                    : 'hover:border-[#6B5F52]'
              }`}
            >
              {cell.dayOfMonth}
            </button>
          );
        })}
      </div>

      {/* Compact Legend Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] sm:text-[11px] leading-tight text-[var(--text-muted)]">
        <span>Chạm vào từng ô ngày để xem chi tiết</span>
        <div className="flex items-center gap-1" aria-label="Thang mức độ hoạt động">
          <span>Ít</span>
          {([0, 1, 2, 3, 4] as HeatmapIntensityLevel[]).map((lvl) => (
            <span
              key={lvl}
              title={LEVEL_LABEL_VI[lvl]}
              className={`w-2.5 h-2.5 rounded-[3px] border inline-block ${LEVEL_SWATCH_CLASSES[lvl]}`}
            />
          ))}
          <span>Nhiều</span>
        </div>
      </div>

      {/* Viewport-Safe Day Details Popover */}
      {selectedCell &&
        popoverCoords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label={`Chi tiết học tập ngày ${selectedCell.day}`}
            data-testid="heatmap-day-popover"
            style={{
              position: 'fixed',
              top: `${popoverCoords.top}px`,
              left: `${popoverCoords.left}px`,
              width: `${popoverCoords.maxWidth}px`,
              zIndex: 70,
            }}
            className="app-card p-3.5 shadow-[0_10px_28px_rgba(59,50,41,0.16)] space-y-2.5 text-left"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5 min-w-0">
                <p className="text-xs font-extrabold text-[var(--text)] leading-snug">
                  {formatVietnameseDate(selectedCell.day)}
                </p>
                <p className="text-xs font-semibold text-[var(--text-muted)] tabular-nums">
                  {selectedCell.points} điểm học tập
                  {selectedCell.isToday ? ' · Hôm nay' : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedCell(null);
                  setAnchorEl(null);
                }}
                aria-label="Đóng chi tiết ngày"
                className="w-6 h-6 rounded-full hover:bg-[var(--surface-2)] flex items-center justify-center text-[var(--text-muted)] shrink-0"
              >
                <X className="w-3.5 h-3.5" strokeWidth={2} />
              </button>
            </div>

            {selectedBreakdown.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] py-1 border-t border-[var(--border)]">
                Hôm nay chưa có hoạt động học tập.
              </p>
            ) : (
              <ul className="space-y-1.5 pt-2 border-t border-[var(--border)]">
                {selectedBreakdown.map((item) => (
                  <li
                    key={item.category}
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="font-medium text-[var(--text)]">{item.label}</span>
                    <span className="font-bold text-[var(--text)] tabular-nums">
                      +{item.points} điểm
                      {item.count > 1 ? ` (${item.count})` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>,
          document.body
        )}
    </section>
  );
}
