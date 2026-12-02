import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BookmarkPlus, Check, Layers, Search, Sparkles, Volume2 } from 'lucide-react';
import { ClickableEnglishText } from '../components/ClickableEnglishText';
import { ALL_IDIOMS as IDIOMS, EN_IDIOMS, VI_IDIOMS } from '../data/expressions';
import { aiExplainWord } from '../services/api';
import { speakText } from '../services/audio';
import { addCardIfNotExists } from '../services/db';
import { recordLearningActivity } from '../services/learningActivity';
import {
  buildVocabEntryId,
  getAllVocabEntries,
  saveVocabularyEntry,
  type VocabSourceRefInput,
} from '../services/vocabFlow';
import { useApp } from '../store/useApp';
import type { AiExplainWord, IdiomItem } from '../types';

export function IdiomsPage() {
  const [searchParams] = useSearchParams();
  const isOnline = useApp((s) => s.isOnline);
  const aiOrder = useApp((s) => s.aiOrder);
  const pushToast = useApp((s) => s.pushToast);

  const [subTab, setSubTab] = useState<'en' | 'vi'>(() =>
    searchParams.get('tab') === 'vi' ? 'vi' : 'en'
  );
  const [query, setQuery] = useState(() => searchParams.get('q') || '');
  const [aiExplanations, setAiExplanations] = useState<Record<string, AiExplainWord>>({});
  const [aiLoading, setAiLoading] = useState<Record<string, boolean>>({});
  const [savedVocabIds, setSavedVocabIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    const t = searchParams.get('tab');
    if (t === 'en' || t === 'vi') setSubTab(t);
    const qParam = searchParams.get('q');
    if (qParam !== null) setQuery(qParam);
  }, [searchParams]);

  useEffect(() => {
    let active = true;
    void getAllVocabEntries().then((entries) => {
      if (active) setSavedVocabIds(new Set(entries.map((e) => e.id)));
    });
    return () => {
      active = false;
    };
  }, []);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    return IDIOMS.filter((item) => {
      if (item.type !== subTab) return false;
      if (!q) return true;
      return (
        item.text.toLowerCase().includes(q) ||
        item.meaning.toLowerCase().includes(q) ||
        item.example.en.toLowerCase().includes(q) ||
        item.example.vi.toLowerCase().includes(q)
      );
    });
  }, [subTab, query]);

  const handleExplainAi = async (item: IdiomItem) => {
    if (!isOnline) {
      pushToast('Cần kết nối mạng để dùng AI giải thích thêm', 'danger');
      return;
    }
    setAiLoading((prev) => ({ ...prev, [item.id]: true }));
    const res = await aiExplainWord(item.text, aiOrder);
    setAiLoading((prev) => ({ ...prev, [item.id]: false }));
    if (res.ok) {
      setAiExplanations((prev) => ({ ...prev, [item.id]: res.data }));
    } else {
      pushToast('AI hiện chưa phản hồi được', 'danger');
    }
  };

  const getIdiomSourceRef = (item: IdiomItem): VocabSourceRefInput => ({
    kind: 'idiom',
    sourceId: item.id,
    label: `Thành ngữ: ${item.text}`,
    contextSnippet: item.example.en.slice(0, 180),
    route: `/idioms?tab=en&q=${encodeURIComponent(item.text)}`,
  });

  const handleAddToReview = async (item: IdiomItem) => {
    if (item.type === 'en') {
      const { entry, action } = await saveVocabularyEntry(
        {
          term: item.text,
          type: 'expression',
          meaningVi: item.meaning,
          definitionEn: item.literal ? `Nghĩa đen: ${item.literal}` : undefined,
          exampleEn: item.example.en,
          exampleVi: item.example.vi,
          topic: 'Thành ngữ tiếng Anh',
          sourceRef: getIdiomSourceRef(item),
          legacyCardKey: `idiom:${item.id}`,
        },
        { skipActivityLog: true }
      );
      void recordLearningActivity({
        activityType: 'idiom_learn',
        dedupKey: item.id,
        label: item.text,
      });
      setSavedVocabIds((prev) => new Set(prev).add(entry.id));
      pushToast(
        action === 'created'
          ? `Đã lưu "${item.text}" vào Kho từ & Ôn tập`
          : `"${item.text}" đã được cập nhật trong Kho từ & Ôn tập`,
        'success'
      );
      return;
    }

    const status = await addCardIfNotExists({
      cardKey: `idiom:${item.id}`,
      front: item.text,
      back: item.meaning,
      example: `${item.example.en} — ${item.example.vi}`,
      source: 'Tục ngữ & Ca dao',
    });
    if (status === 'added') {
      void recordLearningActivity({
        activityType: 'idiom_learn',
        dedupKey: item.id,
        label: item.text,
      });
    }
    pushToast(
      status === 'added' ? 'Đã thêm vào Ôn tập' : 'Mục này đã có trong Ôn tập',
      'success'
    );
  };

  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold">Thành ngữ &amp; Tục ngữ</h1>
          <p className="text-sm text-[var(--text-muted)]">
            Kho thành ngữ tiếng Anh thông dụng và tục ngữ, ca dao Việt Nam dùng được hoàn toàn offline.
          </p>
        </div>

        <div role="tablist" aria-label="Ngôn ngữ thành ngữ" className="inline-flex p-1 rounded-full app-surface-2">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'en'}
            onClick={() => setSubTab('en')}
            className={`px-4 py-2 rounded-full text-xs sm:text-sm font-semibold whitespace-nowrap ${
              subTab === 'en'
                ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                : 'text-[var(--text-muted)]'
            }`}
          >
            Tiếng Anh ({EN_IDIOMS.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'vi'}
            onClick={() => setSubTab('vi')}
            className={`px-4 py-2 rounded-full text-xs sm:text-sm font-semibold whitespace-nowrap ${
              subTab === 'vi'
                ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                : 'text-[var(--text-muted)]'
            }`}
          >
            Tiếng Việt ({VI_IDIOMS.length})
          </button>
        </div>
      </div>

      <div className="relative max-w-md">
        <Search
          className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2"
          strokeWidth={1.75}
        />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Tìm thành ngữ, tục ngữ hoặc nghĩa..."
          aria-label="Tìm thành ngữ hoặc tục ngữ"
          className="app-input w-full pl-10 pr-4 py-2.5 text-sm"
        />
      </div>

      {items.length === 0 ? (
        <div className="app-card p-8 text-center text-sm text-[var(--text-muted)]">
          Không tìm thấy kết quả phù hợp.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {items.map((item) => {
            const isEn = item.type === 'en';
            const sourceRef = isEn ? getIdiomSourceRef(item) : undefined;
            const isSavedInVocab = isEn && savedVocabIds.has(buildVocabEntryId(item.text));
            return (
              <article key={item.id} className="app-card p-5 flex flex-col justify-between gap-3">
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="font-display text-lg font-extrabold">
                      {isEn ? (
                        <ClickableEnglishText
                          text={item.text}
                          sourceLabel="Thành ngữ"
                          sourceRef={sourceRef}
                        />
                      ) : (
                        item.text
                      )}
                    </h2>
                    {isEn && (
                      <button
                        type="button"
                        onClick={() => speakText(item.text, 'us')}
                        aria-label={`Phát âm ${item.text}`}
                        className="p-1.5 rounded-full app-surface-2 hover:bg-[var(--sky)]/50 shrink-0"
                      >
                        <Volume2 className="w-4 h-4" strokeWidth={1.75} />
                      </button>
                    )}
                  </div>

                  {item.literal && (
                    <p className="text-xs text-[var(--text-muted)]">Nghĩa đen: {item.literal}</p>
                  )}
                  <p className="text-sm font-medium">{item.meaning}</p>

                  <div className="p-3 rounded-[16px] app-surface-2 text-xs space-y-1">
                    <p className="font-semibold italic">
                      <ClickableEnglishText
                        text={item.example.en}
                        sourceLabel="Thành ngữ"
                        sourceRef={sourceRef}
                      />
                    </p>
                    <p className="text-[var(--text-muted)]">{item.example.vi}</p>
                  </div>

                  {aiExplanations[item.id] && (
                    <div className="p-3 rounded-[16px] bg-[var(--sky)] border border-[#92B9DC] text-[var(--text)] text-xs space-y-1">
                      <p className="font-bold">
                        Giải thích thêm bởi AI ({aiExplanations[item.id].provider || 'AI'})
                      </p>
                      <p className="font-semibold">{aiExplanations[item.id].simple}</p>
                      <p>{aiExplanations[item.id].vi}</p>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--border)]">
                  <button
                    type="button"
                    onClick={() => void handleExplainAi(item)}
                    disabled={aiLoading[item.id]}
                    data-loading={aiLoading[item.id] ? 'true' : undefined}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                      aiLoading[item.id]
                        ? 'bg-[var(--accent)] text-[var(--accent-text)]'
                        : 'app-surface-2 hover:bg-[var(--primary)]/35'
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
                    {aiLoading[item.id] ? 'Đang hỏi AI...' : 'Giải thích thêm bằng AI'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleAddToReview(item)}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                      isSavedInVocab
                        ? 'bg-[var(--matcha)] text-[var(--text)]'
                        : 'bg-[var(--mint)] text-[var(--primary-text)] hover:bg-[var(--matcha)]'
                    }`}
                  >
                    {isSavedInVocab ? (
                      <Check className="w-3.5 h-3.5" strokeWidth={2} />
                    ) : isEn ? (
                      <BookmarkPlus className="w-3.5 h-3.5" strokeWidth={1.75} />
                    ) : (
                      <Layers className="w-3.5 h-3.5" strokeWidth={1.75} />
                    )}
                    {isEn
                      ? isSavedInVocab
                        ? 'Đã lưu vào Kho'
                        : 'Lưu & Ôn tập'
                      : 'Thêm vào ôn tập'}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
