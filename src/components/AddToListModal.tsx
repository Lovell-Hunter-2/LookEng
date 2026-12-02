import React, { useEffect, useState } from 'react';
import { FolderPlus, Plus, X } from 'lucide-react';
import { db, type ListRecord } from '../services/db';
import { saveVocabularyEntry } from '../services/vocabFlow';
import { useApp } from '../store/useApp';

interface AddToListModalProps {
  word: string;
  defaultMeaningVi?: string;
  onClose: () => void;
}

export function AddToListModal({ word, defaultMeaningVi = '', onClose }: AddToListModalProps) {
  const pushToast = useApp((s) => s.pushToast);
  const [lists, setLists] = useState<ListRecord[]>([]);
  const [newListName, setNewListName] = useState('');
  const [meaningVi, setMeaningVi] = useState(defaultMeaningVi);
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void (async () => {
      const all = await db.lists.orderBy('createdAt').reverse().toArray();
      setLists(all);
      setLoading(false);
    })();
  }, []);

  const handleAddToList = async (list: ListRecord) => {
    if (!list.id) return;
    await db.listWords.add({
      listId: list.id,
      word,
      meaningVi: meaningVi.trim(),
      notes: notes.trim(),
      addedAt: Date.now(),
    });
    await saveVocabularyEntry({
      term: word,
      meaningVi: meaningVi.trim() || undefined,
      notes: notes.trim() || undefined,
      sourceRef: {
        kind: 'list',
        sourceId: String(list.id),
        label: `Danh sách: ${list.name}`,
        route: '/vocab?tab=lists',
      },
      legacyCardKey: `listword:${word.trim().toLowerCase()}`,
    });
    pushToast(`Đã thêm "${word}" vào "${list.name}" & Kho từ vựng`, 'success');
    onClose();
  };

  const handleCreateAndAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newListName.trim();
    if (!name) return;
    const listId = await db.lists.add({ name, createdAt: Date.now() });
    await db.listWords.add({
      listId,
      word,
      meaningVi: meaningVi.trim(),
      notes: notes.trim(),
      addedAt: Date.now(),
    });
    await saveVocabularyEntry({
      term: word,
      meaningVi: meaningVi.trim() || undefined,
      notes: notes.trim() || undefined,
      sourceRef: {
        kind: 'list',
        sourceId: String(listId),
        label: `Danh sách: ${name}`,
        route: '/vocab?tab=lists',
      },
      legacyCardKey: `listword:${word.trim().toLowerCase()}`,
    });
    pushToast(`Đã tạo "${name}" và lưu "${word}" vào Kho từ vựng`, 'success');
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-list-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#2F3A2C]/35 backdrop-blur-xs p-0 sm:p-4"
    >
      <div className="app-card w-full sm:max-w-md rounded-t-[16px] sm:rounded-[16px] p-5 max-h-[85vh] overflow-y-auto">
        <div className="flex items-center justify-between gap-3 mb-4">
          <h3 id="add-list-title" className="text-lg font-bold">
            Lưu &ldquo;{word}&rdquo; vào danh sách
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full hover:bg-[var(--surface-2)]"
          >
            <X className="w-5 h-5" strokeWidth={1.75} />
          </button>
        </div>

        <div className="space-y-3 mb-4">
          <div>
            <label htmlFor="list-meaning-input" className="block text-xs font-medium text-[var(--text-muted)] mb-1">
              Nghĩa tiếng Việt (tuỳ chọn)
            </label>
            <input
              id="list-meaning-input"
              type="text"
              value={meaningVi}
              onChange={(e) => setMeaningVi(e.target.value)}
              placeholder="Nhập nghĩa ngắn gọn..."
              className="app-input w-full px-3.5 py-2.5 text-sm"
            />
          </div>
          <div>
            <label htmlFor="list-notes-input" className="block text-xs font-medium text-[var(--text-muted)] mb-1">
              Ghi chú (tuỳ chọn)
            </label>
            <input
              id="list-notes-input"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ví dụ, cách nhớ..."
              className="app-input w-full px-3.5 py-2.5 text-sm"
            />
          </div>
        </div>

        <div className="mb-4">
          <p className="text-xs font-medium text-[var(--text-muted)] mb-2">Chọn danh sách có sẵn</p>
          {loading ? (
            <p className="text-sm text-[var(--text-muted)]">Đang tải danh sách...</p>
          ) : lists.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)]">Chưa có danh sách nào. Hãy tạo danh sách mới bên dưới.</p>
          ) : (
            <div className="space-y-2">
              {lists.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => handleAddToList(l)}
                  className="w-full flex items-center justify-between px-4 py-3 rounded-[16px] app-surface-2 hover:bg-[var(--primary)]/30 text-left text-sm font-medium transition-colors"
                >
                  <span className="truncate">{l.name}</span>
                  <Plus className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                </button>
              ))}
            </div>
          )}
        </div>

        <form onSubmit={handleCreateAndAdd} className="pt-3 border-t border-[var(--border)]">
          <label htmlFor="new-list-name" className="block text-xs font-medium text-[var(--text-muted)] mb-1.5">
            Hoặc tạo danh sách mới
          </label>
          <div className="flex gap-2">
            <input
              id="new-list-name"
              type="text"
              value={newListName}
              onChange={(e) => setNewListName(e.target.value)}
              placeholder="Tên danh sách mới..."
              className="app-input flex-1 px-3.5 py-2.5 text-sm"
            />
            <button
              type="submit"
              disabled={!newListName.trim()}
              className="px-4 py-2.5 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)] text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <FolderPlus className="w-4 h-4" strokeWidth={1.75} />
              Tạo &amp; Lưu
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
