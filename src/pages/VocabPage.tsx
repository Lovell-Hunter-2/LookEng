import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Edit3,
  FolderPlus,
  Layers,
  Plus,
  Trash2,
  Volume2,
} from 'lucide-react';
import { ClickableEnglishText } from '../components/ClickableEnglishText';
import { IrregularVerbsSection } from '../components/IrregularVerbsSection';
import { PARTS_OF_SPEECH, PRONUNCIATION_DATA } from '../data/vocab';
import { speakText } from '../services/audio';
import { addCardIfNotExists, db, type ListRecord, type ListWordRecord } from '../services/db';
import { useApp } from '../store/useApp';
import type { ReferenceItem } from '../types';

type VocabTab = 'irregular' | 'pos' | 'pronunciation' | 'lists';

const POS_ITEMS: ReferenceItem[] = PARTS_OF_SPEECH;

export function VocabPage() {
  const navigate = useNavigate();
  const pushToast = useApp((s) => s.pushToast);

  const [tab, setTab] = useState<VocabTab>('irregular');

  // My Lists state
  const [lists, setLists] = useState<ListRecord[]>([]);
  const [selectedListId, setSelectedListId] = useState<number | null>(null);
  const [listWords, setListWords] = useState<ListWordRecord[]>([]);
  const [newListName, setNewListName] = useState('');
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameText, setRenameText] = useState('');

  // Manual word form
  const [newWord, setNewWord] = useState('');
  const [newMeaning, setNewMeaning] = useState('');
  const [newNotes, setNewNotes] = useState('');

  const loadLists = async () => {
    const all = await db.lists.orderBy('createdAt').reverse().toArray();
    setLists(all);
    if (all.length > 0 && selectedListId === null && all[0].id !== undefined) {
      setSelectedListId(all[0].id);
    }
  };

  const loadListWords = async (listId: number | null) => {
    if (listId === null) {
      setListWords([]);
      return;
    }
    const words = await db.listWords.where('listId').equals(listId).reverse().toArray();
    setListWords(words);
  };

  useEffect(() => {
    if (tab === 'lists') {
      void loadLists();
    }
  }, [tab]);

  useEffect(() => {
    void loadListWords(selectedListId);
  }, [selectedListId]);

  const handleCreateList = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newListName.trim();
    if (!name) return;
    const id = await db.lists.add({ name, createdAt: Date.now() });
    setNewListName('');
    await loadLists();
    setSelectedListId(id);
    pushToast(`Đã tạo danh sách "${name}"`, 'success');
  };

  const handleRenameList = async (id: number) => {
    const name = renameText.trim();
    if (!name) return;
    await db.lists.update(id, { name });
    setRenamingId(null);
    setRenameText('');
    await loadLists();
    pushToast('Đã đổi tên danh sách', 'success');
  };

  const handleDeleteList = async (id: number, name: string) => {
    await db.listWords.where('listId').equals(id).delete();
    await db.lists.delete(id);
    if (selectedListId === id) setSelectedListId(null);
    await loadLists();
    pushToast(`Đã xóa danh sách "${name}"`);
  };

  const handleAddManualWord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedListId === null) return;
    const word = newWord.trim();
    if (!word) return;
    await db.listWords.add({
      listId: selectedListId,
      word,
      meaningVi: newMeaning.trim(),
      notes: newNotes.trim(),
      addedAt: Date.now(),
    });
    setNewWord('');
    setNewMeaning('');
    setNewNotes('');
    await loadListWords(selectedListId);
    pushToast(`Đã thêm "${word}"`, 'success');
  };

  const handleDeleteWord = async (id?: number) => {
    if (id === undefined) return;
    await db.listWords.delete(id);
    await loadListWords(selectedListId);
  };

  const handleAddWholeListToReview = async () => {
    if (listWords.length === 0) {
      pushToast('Danh sách đang trống', 'danger');
      return;
    }
    let added = 0;
    for (const w of listWords) {
      const status = await addCardIfNotExists({
        cardKey: `listword:${w.word.toLowerCase()}`,
        front: w.word,
        back: w.meaningVi || `Từ vựng: ${w.word}`,
        example: w.notes,
        source: 'Danh sách của tôi',
      });
      if (status === 'added') added += 1;
    }
    pushToast(
      added > 0
        ? `Đã thêm ${added} thẻ mới vào Ôn tập`
        : 'Tất cả từ trong danh sách đã có trong Ôn tập',
      'success'
    );
  };

  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-6">
      <div className="space-y-3">
        <h1 className="font-display text-2xl sm:text-3xl font-extrabold">Từ vựng</h1>
        <div
          role="tablist"
          aria-label="Mục từ vựng"
          className="inline-flex flex-wrap gap-1 p-1 rounded-[16px] sm:rounded-full app-surface-2"
        >
          {[
            { id: 'irregular' as const, label: 'Động từ bất quy tắc' },
            { id: 'pos' as const, label: 'Từ loại' },
            { id: 'pronunciation' as const, label: 'Phát âm' },
            { id: 'lists' as const, label: 'Danh sách của tôi' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              className={`px-4 py-2 rounded-full text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                tab === item.id
                  ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: Irregular Verbs (360 verbs: search, filter, flashcard, quiz) */}
      {tab === 'irregular' && <IrregularVerbsSection />}

      {/* TAB 2: Parts of Speech (10 reference items in exact order) */}
      {tab === 'pos' && (
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {POS_ITEMS.map((item) => (
            <article key={item.id} className="app-card p-5 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="text-xs font-bold text-[var(--text-muted)] tabular-nums">
                    Mục {item.order}
                  </span>
                  <h2 className="text-lg font-bold font-display">{item.title}</h2>
                  {item.subtitle && (
                    <p className="text-xs text-[var(--text-muted)]">{item.subtitle}</p>
                  )}
                </div>
                {item.linkToIrregular && (
                  <button
                    type="button"
                    onClick={() => setTab('irregular')}
                    className="px-3.5 py-1.5 rounded-full bg-[var(--primary)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center gap-1 shrink-0"
                  >
                    Mở bảng <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </button>
                )}
              </div>

              <p className="text-sm leading-relaxed">{item.explanation}</p>

              {item.patterns && item.patterns.length > 0 && (
                <div className="space-y-1.5 p-3.5 rounded-[16px] app-surface-2">
                  {item.patterns.map((p, idx) => (
                    <div key={idx} className="text-xs space-y-1">
                      <p className="font-semibold">{p.rule}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {p.examples.map((exWord) => (
                          <button
                            key={exWord}
                            type="button"
                            onClick={() => speakText(exWord.replace(/'/g, ''), 'us')}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--sky)]/40 font-mono"
                            title="Nhấn để nghe phát âm"
                          >
                            <span>{exWord}</span>
                            <Volume2 className="w-3 h-3" strokeWidth={1.75} />
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-2 pt-1">
                <p className="text-xs font-semibold text-[var(--text-muted)]">Ví dụ minh họa:</p>
                {item.examples.map((ex, i) => (
                  <div
                    key={i}
                    className="p-3 rounded-[16px] bg-[var(--surface-2)]/60 border border-[var(--border)]/60 text-sm flex items-start justify-between gap-2"
                  >
                    <div>
                      <p className="font-medium">
                        <ClickableEnglishText
                          text={ex.en}
                          boldWords={ex.focusWord ? [ex.focusWord] : undefined}
                          sourceLabel="Từ loại"
                        />
                      </p>
                      <p className="text-xs text-[var(--text-muted)] mt-0.5">{ex.vi}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => speakText(ex.focusWord || ex.en, 'us')}
                      aria-label={`Nghe ví dụ ${ex.focusWord || i + 1}`}
                      className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-full app-surface-2 hover:bg-[var(--sky)]/50 shrink-0"
                    >
                      <Volume2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                ))}
              </div>
            </article>
          ))}
        </section>
      )}

      {/* TAB 3: Pronunciation */}
      {tab === 'pronunciation' && (
        <section className="space-y-6">
          {/* Stress Rules */}
          <div className="app-card p-5 space-y-4">
            <h2 className="text-xl font-bold font-display">
              Quy tắc trọng âm ({PRONUNCIATION_DATA.stressRules.length} quy tắc chính)
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {PRONUNCIATION_DATA.stressRules.map((r) => (
                <div key={r.id} className="p-3.5 rounded-[16px] app-surface-2 space-y-2">
                  <p className="text-sm font-semibold">
                    {r.id}. {r.rule}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {r.examples.map((w) => (
                      <button
                        key={w}
                        type="button"
                        onClick={() => speakText(w.replace(/'/g, ''), 'us')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--surface)] border border-[var(--border)] text-xs font-mono hover:bg-[var(--primary)]/30"
                      >
                        <span>{w}</span>
                        <Volume2 className="w-3 h-3" strokeWidth={1.75} />
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* s/es and ed rules */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="app-card p-5 space-y-3">
              <h2 className="text-lg font-bold font-display">Phát âm đuôi &ldquo;s / es&rdquo;</h2>
              {PRONUNCIATION_DATA.sEsRules.map((group) => (
                <div key={group.sound} className="p-3.5 rounded-[16px] app-surface-2 space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-full bg-[var(--mint)] text-[var(--primary-text)] font-mono text-xs font-bold">
                      {group.sound}
                    </span>
                    <span className="text-xs font-medium">{group.condition}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {group.examples.map((ex) => (
                      <button
                        key={ex.word}
                        type="button"
                        onClick={() => speakText(ex.word, 'us')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--surface)] border border-[var(--border)] text-xs hover:bg-[var(--sky)]/40"
                      >
                        <span className="font-semibold">{ex.word}</span>
                        <span className="text-[var(--text-muted)] font-mono">{ex.ipa}</span>
                        <Volume2 className="w-3 h-3" strokeWidth={1.75} />
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="app-card p-5 space-y-3">
              <h2 className="text-lg font-bold font-display">Phát âm đuôi &ldquo;ed&rdquo;</h2>
              {PRONUNCIATION_DATA.edRules.map((group) => (
                <div key={group.sound} className="p-3.5 rounded-[16px] app-surface-2 space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-full bg-[var(--peach)] text-[var(--accent-text)] font-mono text-xs font-bold">
                      {group.sound}
                    </span>
                    <span className="text-xs font-medium">{group.condition}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {group.examples.map((ex) => (
                      <button
                        key={ex.word}
                        type="button"
                        onClick={() => speakText(ex.word, 'us')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--surface)] border border-[var(--border)] text-xs hover:bg-[var(--sky)]/40"
                      >
                        <span className="font-semibold">{ex.word}</span>
                        <span className="text-[var(--text-muted)] font-mono">{ex.ipa}</span>
                        <Volume2 className="w-3 h-3" strokeWidth={1.75} />
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* IPA Key Chart */}
          <div className="app-card p-5 space-y-4">
            <h2 className="text-xl font-bold font-display">Bảng phiên âm IPA cơ bản</h2>
            <div className="space-y-4">
              <div>
                <h3 className="text-sm font-bold text-[var(--text-muted)] mb-2">Nguyên âm (Vowels)</h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                  {PRONUNCIATION_DATA.ipaChart.vowels.map((v) => (
                    <button
                      key={v.symbol}
                      type="button"
                      onClick={() => speakText(v.example, 'uk')}
                      className="p-3 rounded-[16px] app-surface-2 hover:bg-[var(--primary)]/30 text-left space-y-1 transition-colors"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-bold text-base">{v.symbol}</span>
                        <Volume2 className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.75} />
                      </div>
                      <p className="text-xs font-semibold">{v.example}</p>
                      <p className="text-[11px] text-[var(--text-muted)]">{v.vi}</p>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <h3 className="text-sm font-bold text-[var(--text-muted)] mb-2">Phụ âm (Consonants)</h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                  {PRONUNCIATION_DATA.ipaChart.consonants.map((c) => (
                    <button
                      key={c.symbol}
                      type="button"
                      onClick={() => speakText(c.example, 'uk')}
                      className="p-3 rounded-[16px] app-surface-2 hover:bg-[var(--mint)]/40 text-left space-y-1 transition-colors"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-bold text-base">{c.symbol}</span>
                        <Volume2 className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.75} />
                      </div>
                      <p className="text-xs font-semibold">{c.example}</p>
                      <p className="text-[11px] text-[var(--text-muted)]">{c.vi}</p>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* TAB 4: My Lists */}
      {tab === 'lists' && (
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Lists Column */}
          <div className="app-card p-5 space-y-4">
            <h2 className="text-lg font-bold font-display">Danh sách từ của tôi</h2>
            <form onSubmit={handleCreateList} className="flex gap-2">
              <input
                type="text"
                value={newListName}
                onChange={(e) => setNewListName(e.target.value)}
                placeholder="Tên danh sách mới..."
                aria-label="Tên danh sách mới"
                className="app-input flex-1 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={!newListName.trim()}
                aria-label="Tạo danh sách"
                className="px-4 py-2 rounded-full bg-[var(--primary)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center gap-1"
              >
                <FolderPlus className="w-4 h-4" strokeWidth={1.75} />
                Tạo
              </button>
            </form>

            {lists.length === 0 ? (
              <p className="text-sm text-[var(--text-muted)]">
                Chưa có danh sách nào. Tạo danh sách để gom từ vựng theo chủ đề.
              </p>
            ) : (
              <div className="space-y-2">
                {lists.map((l) => (
                  <div
                    key={l.id}
                    className={`p-3 rounded-[16px] border transition-colors ${
                      selectedListId === l.id
                        ? 'bg-[var(--primary)]/30 border-[var(--primary-hover)]'
                        : 'app-surface-2 border-[var(--border)]'
                    }`}
                  >
                    {renamingId === l.id ? (
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={renameText}
                          onChange={(e) => setRenameText(e.target.value)}
                          className="app-input flex-1 px-2.5 py-1 text-sm"
                        />
                        <button
                          type="button"
                          onClick={() => l.id !== undefined && void handleRenameList(l.id)}
                          className="px-3 py-1 rounded-full bg-[var(--mint)] text-[var(--primary-text)] text-xs font-bold"
                        >
                          Lưu
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => l.id !== undefined && setSelectedListId(l.id)}
                          className="flex-1 text-left text-sm font-semibold truncate"
                        >
                          {l.name}
                        </button>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setRenamingId(l.id ?? null);
                              setRenameText(l.name);
                            }}
                            aria-label={`Đổi tên ${l.name}`}
                            className="p-1.5 rounded-full hover:bg-[var(--surface)]"
                          >
                            <Edit3 className="w-3.5 h-3.5" strokeWidth={1.75} />
                          </button>
                          <button
                            type="button"
                            onClick={() => l.id !== undefined && void handleDeleteList(l.id, l.name)}
                            aria-label={`Xóa danh sách ${l.name}`}
                            className="p-1.5 rounded-full hover:bg-[var(--danger)]/40"
                          >
                            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Words inside selected list */}
          <div className="lg:col-span-2 app-card p-5 space-y-4">
            {selectedListId === null ? (
              <div className="py-12 text-center text-sm text-[var(--text-muted)]">
                Chọn hoặc tạo một danh sách bên trái để xem và thêm từ vựng.
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-lg font-bold font-display">
                    {lists.find((l) => l.id === selectedListId)?.name || 'Từ trong danh sách'} (
                    {listWords.length})
                  </h2>
                  <button
                    type="button"
                    onClick={() => void handleAddWholeListToReview()}
                    className="px-4 py-2 rounded-full bg-[var(--mint)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Layers className="w-3.5 h-3.5" strokeWidth={1.75} />
                    Thêm vào ôn tập
                  </button>
                </div>

                <form onSubmit={handleAddManualWord} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={newWord}
                    onChange={(e) => setNewWord(e.target.value)}
                    placeholder="Từ tiếng Anh *"
                    aria-label="Từ tiếng Anh"
                    className="app-input px-3 py-2 text-sm"
                  />
                  <input
                    type="text"
                    value={newMeaning}
                    onChange={(e) => setNewMeaning(e.target.value)}
                    placeholder="Nghĩa tiếng Việt"
                    aria-label="Nghĩa tiếng Việt"
                    className="app-input px-3 py-2 text-sm"
                  />
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newNotes}
                      onChange={(e) => setNewNotes(e.target.value)}
                      placeholder="Ghi chú"
                      aria-label="Ghi chú"
                      className="app-input flex-1 px-3 py-2 text-sm min-w-0"
                    />
                    <button
                      type="submit"
                      disabled={!newWord.trim()}
                      aria-label="Thêm từ"
                      className="px-4 py-2 rounded-full bg-[var(--primary)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center gap-1 shrink-0"
                    >
                      <Plus className="w-4 h-4" strokeWidth={1.75} />
                      Thêm
                    </button>
                  </div>
                </form>

                {listWords.length === 0 ? (
                  <p className="text-sm text-[var(--text-muted)] py-6 text-center">
                    Danh sách chưa có từ nào. Thêm từ ở trên hoặc từ trang Tra từ.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {listWords.map((item) => (
                      <div
                        key={item.id}
                        className="p-3.5 rounded-[16px] app-surface-2 flex items-center justify-between gap-3"
                      >
                        <button
                          type="button"
                          onClick={() => navigate(`/?q=${encodeURIComponent(item.word)}`)}
                          className="flex-1 text-left"
                        >
                          <p className="font-bold text-base">{item.word}</p>
                          {item.meaningVi && (
                            <p className="text-sm text-[var(--text-muted)]">{item.meaningVi}</p>
                          )}
                          {item.notes && (
                            <p className="text-xs text-[var(--text-muted)] italic mt-0.5">{item.notes}</p>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteWord(item.id)}
                          aria-label={`Xóa từ ${item.word}`}
                          className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-full hover:bg-[var(--danger)]/40"
                        >
                          <Trash2 className="w-4 h-4" strokeWidth={1.75} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
