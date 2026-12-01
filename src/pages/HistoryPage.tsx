import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { History, Languages, Search, Trash2 } from 'lucide-react';
import { db, type HistoryRecord } from '../services/db';
import { useApp } from '../store/useApp';

function formatDayGroup(ts: number): string {
  const target = new Date(ts);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
  const targetStart = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime();

  if (targetStart === startOfToday) return 'Hôm nay';
  if (targetStart === startOfYesterday) return 'Hôm qua';
  const dd = String(target.getDate()).padStart(2, '0');
  const mm = String(target.getMonth() + 1).padStart(2, '0');
  const yyyy = target.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function HistoryPage() {
  const navigate = useNavigate();
  const pushToast = useApp((s) => s.pushToast);

  const [records, setRecords] = useState<HistoryRecord[]>([]);
  const [confirmClear, setConfirmClear] = useState(false);

  const loadHistory = async () => {
    const all = await db.history.orderBy('searchedAt').reverse().toArray();
    setRecords(all);
  };

  useEffect(() => {
    void loadHistory();
  }, []);

  const grouped = useMemo(() => {
    const groups: Array<{ day: string; items: HistoryRecord[] }> = [];
    const map = new Map<string, HistoryRecord[]>();
    for (const item of records) {
      const label = formatDayGroup(item.searchedAt);
      const arr = map.get(label);
      if (arr) {
        arr.push(item);
      } else {
        const fresh = [item];
        map.set(label, fresh);
        groups.push({ day: label, items: fresh });
      }
    }
    return groups;
  }, [records]);

  const handleOpenItem = (item: HistoryRecord) => {
    if (item.type === 'translate' || item.lang === 'translate') {
      if (item.translationId) {
        navigate(`/translate?id=${item.translationId}`);
      } else {
        navigate('/translate');
      }
      return;
    }
    navigate(`/?q=${encodeURIComponent(item.word)}&tab=${item.lang}`);
  };

  const handleClearAll = async () => {
    await db.history.clear();
    setRecords([]);
    setConfirmClear(false);
    pushToast('Đã xóa toàn bộ lịch sử', 'info');
  };

  return (
    <div className="mx-auto w-full max-w-[780px] space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold">Lịch sử</h1>
          <p className="text-sm text-[var(--text-muted)]">
            Các từ đã tra và văn bản đã dịch gần đây trên thiết bị này.
          </p>
        </div>

        {records.length > 0 && (
          <div className="flex items-center gap-2">
            {!confirmClear ? (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="px-4 py-2 rounded-full app-surface-2 hover:bg-[var(--danger)]/20 text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                Xóa lịch sử
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void handleClearAll()}
                  className="px-4 py-2 rounded-full bg-[var(--danger)] border border-[#E2A8A8] text-[var(--danger-text)] text-xs font-bold"
                >
                  Xác nhận xóa
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="px-3 py-2 rounded-full app-surface-2 text-xs font-semibold"
                >
                  Hủy
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {records.length === 0 ? (
        <div className="app-card p-8 text-center space-y-2">
          <History className="w-7 h-7 mx-auto text-[var(--text-muted)]" strokeWidth={1.75} />
          <p className="text-sm text-[var(--text-muted)]">Chưa có lịch sử tra từ hoặc dịch văn bản.</p>
        </div>
      ) : (
        <div className="space-y-5">
          {grouped.map((group) => (
            <section key={group.day} className="space-y-2">
              <h2 className="text-xs font-bold text-[var(--text-muted)] px-1">{group.day}</h2>
              <div className="app-card divide-y divide-[var(--border)] overflow-hidden">
                {group.items.map((item) => {
                  const isTranslate = item.type === 'translate' || item.lang === 'translate';
                  const timeStr = new Date(item.searchedAt).toLocaleTimeString('vi-VN', {
                    hour: '2-digit',
                    minute: '2-digit',
                  });
                  return (
                    <button
                      key={item.id ?? `${item.word}-${item.searchedAt}`}
                      type="button"
                      onClick={() => handleOpenItem(item)}
                      className="w-full px-4 py-3 text-left flex items-center justify-between gap-3 hover:bg-[var(--surface-2)] transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-8 h-8 rounded-full app-surface-2 flex items-center justify-center shrink-0">
                          {isTranslate ? (
                            <Languages className="w-4 h-4" strokeWidth={1.75} />
                          ) : (
                            <Search className="w-4 h-4" strokeWidth={1.75} />
                          )}
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-bold truncate">{item.word}</p>
                          <p className="text-xs text-[var(--text-muted)]">
                            {isTranslate
                              ? 'Dịch văn bản'
                              : item.lang === 'vi'
                                ? 'Anh – Việt'
                                : 'Anh – Anh'}
                          </p>
                        </div>
                      </div>
                      <span className="text-xs text-[var(--text-muted)] shrink-0">{timeStr}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
