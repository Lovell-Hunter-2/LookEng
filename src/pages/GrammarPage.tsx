import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  CheckCircle2,
  Layers,
  RefreshCw,
  Search,
  Sparkles,
  ArrowLeft,
  ArrowRight,
  RotateCcw,
} from 'lucide-react';
import { ClickableEnglishText } from '../components/ClickableEnglishText';
import {
  GRAMMAR_CATEGORIES as CATEGORIES,
  GRAMMAR_TOPICS as TOPICS,
  SENTENCE_PATTERNS,
  getStaticGrammarLesson,
  hasStaticGrammarLesson,
  type SentencePatternMeta,
} from '../data/grammar';
import { aiGrammarTopic } from '../services/api';
import {
  clearWrongExercise,
  db,
  markModuleItemLearned,
  saveWrongExercise,
} from '../services/db';
import { checkGrammarExerciseAnswer } from '../services/grammarExercise';
import { recordLearningActivity } from '../services/learningActivity';
import { saveVocabularyEntry, type VocabSourceRefInput } from '../services/vocabFlow';
import { useApp } from '../store/useApp';
import type { GrammarContent, GrammarExercise, StoryLevel } from '../types';

export function GrammarPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const isOnline = useApp((s) => s.isOnline);
  const aiOrder = useApp((s) => s.aiOrder);
  const pushToast = useApp((s) => s.pushToast);

  const [mode, setMode] = useState<'topics' | 'patterns'>('topics');
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('Tất cả');
  const [readIds, setReadIds] = useState<Set<string>>(new Set());

  // Reader state
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [activeTitle, setActiveTitle] = useState('');
  const [secondaryTopicId, setSecondaryTopicId] = useState<number | null>(null);
  const [content, setContent] = useState<GrammarContent | null>(null);
  const [secondaryContent, setSecondaryContent] = useState<GrammarContent | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Interactive exercise state within lesson reader
  const [exerciseInputs, setExerciseInputs] = useState<Record<string, string>>({});
  const [orderIndices, setOrderIndices] = useState<Record<string, number[]>>({});
  const [checkedExercises, setCheckedExercises] = useState<Record<string, boolean>>({});

  const loadReadFlags = async () => {
    const all = await db.grammarRead.toArray();
    setReadIds(new Set(all.map((r) => r.topicId)));
  };

  useEffect(() => {
    void loadReadFlags();
  }, []);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [activeKey]);

  const filteredTopics = useMemo(() => {
    const q = query.trim().toLowerCase();
    return TOPICS.filter((t) => {
      const catOk = selectedCategory === 'Tất cả' || t.category === selectedCategory;
      const qOk = !q || t.title.toLowerCase().includes(q) || String(t.id) === q;
      return catOk && qOk;
    });
  }, [query, selectedCategory]);

  const loadGrammarKey = useCallback(
    async (
      key: string,
      title: string
    ): Promise<{ content: GrammarContent | null; reason?: string }> => {
      const staticLesson = getStaticGrammarLesson(key);
      if (staticLesson) {
        return { content: staticLesson };
      }
      const cached = await db.grammarCache.get(key);
      if (cached) {
        return { content: cached.content };
      }
      if (!navigator.onLine) {
        return { content: null, reason: 'offline' };
      }
      const res = await aiGrammarTopic(title, aiOrder);
      if (res.ok) {
        const result: GrammarContent = { ...res.data, isAi: true };
        await db.grammarCache.put({
          topicId: key,
          content: result,
          cachedAt: Date.now(),
        });
        return { content: result };
      }
      return { content: null, reason: res.reason };
    },
    [aiOrder]
  );

  const openTopic = useCallback(
    async (id: number, title: string, extraId?: number) => {
      const key = String(id);
      setActiveKey(key);
      setActiveTitle(title);
      setSecondaryTopicId(extraId ?? null);
      setSecondaryContent(null);
      setContent(null);
      setErrorMsg(null);
      setExerciseInputs({});
      setOrderIndices({});
      setCheckedExercises({});
      setLoading(true);
      setSearchParams({ topic: key }, { replace: true });
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });

      const main = await loadGrammarKey(key, title);
      if (!main.content) {
        if (!isOnline || main.reason === 'offline') {
          setErrorMsg('Bạn đang offline và bài ngữ pháp này chưa được lưu trên máy.');
        } else if (main.reason === 'not_configured') {
          setErrorMsg(
            'Chủ đề này chưa có dữ liệu offline và máy chủ chưa cấu hình AI API key (Gemini/Groq/OpenRouter) để tự động biên soạn.'
          );
        } else {
          setErrorMsg('Không thể tải bài ngữ pháp lúc này. Vui lòng thử lại.');
        }
        setLoading(false);
        return;
      }
      setContent(main.content);

      if (extraId !== undefined) {
        const extraMeta = TOPICS.find((t) => t.id === extraId);
        const extra = await loadGrammarKey(String(extraId), extraMeta?.title || title);
        if (extra.content) setSecondaryContent(extra.content);
      }
      setLoading(false);
    },
    [isOnline, loadGrammarKey, setSearchParams]
  );

  const openCorePattern = useCallback(
    async (coreId: string, title: string) => {
      setActiveKey(coreId);
      setActiveTitle(title);
      setSecondaryTopicId(null);
      setSecondaryContent(null);
      setErrorMsg(null);
      setExerciseInputs({});
      setOrderIndices({});
      setCheckedExercises({});
      setLoading(true);
      setSearchParams({ topic: coreId }, { replace: true });
      const data = getStaticGrammarLesson(coreId);
      if (data) {
        setContent(data);
      } else {
        setErrorMsg('Không tìm thấy nội dung mẫu câu.');
      }
      setLoading(false);
    },
    [setSearchParams]
  );

  useEffect(() => {
    const topicParam = searchParams.get('topic');
    if (!topicParam || topicParam === activeKey) return;
    if (topicParam.startsWith('core-')) {
      const pattern = SENTENCE_PATTERNS.find((p) => p.coreId === topicParam);
      void openCorePattern(topicParam, pattern?.title || topicParam);
      return;
    }
    const num = Number(topicParam);
    if (!Number.isNaN(num)) {
      const meta = TOPICS.find((t) => t.id === num);
      if (meta) {
        void openTopic(meta.id, meta.title);
      }
    }
  }, [searchParams, activeKey, openCorePattern, openTopic]);

  const handleOpenPattern = (p: SentencePatternMeta) => {
    if (p.route) {
      navigate(p.route);
      return;
    }
    if (p.coreId) {
      void openCorePattern(p.coreId, p.title);
      return;
    }
    if (p.topicIds && p.topicIds.length > 0) {
      const primaryId = p.topicIds[0];
      const primaryMeta = TOPICS.find((t) => t.id === primaryId);
      const secondaryId = p.topicIds[1];
      void openTopic(primaryId, primaryMeta?.title || p.title, secondaryId);
    }
  };

  const handleMarkRead = async () => {
    if (!activeKey) return;
    await db.grammarRead.put({ topicId: activeKey, readAt: Date.now() });
    await markModuleItemLearned('grammar', activeKey, true);
    void recordLearningActivity({
      activityType: 'grammar_learn',
      dedupKey: `read:${activeKey}`,
      label: activeTitle || activeKey,
    });
    await loadReadFlags();
    pushToast('Đã đánh dấu đã đọc', 'success');
  };

  const handleCheckExercise = async (ex: GrammarExercise) => {
    const tokens = ex.tokens || [];
    const userValue =
      ex.type === 'sentence-order'
        ? (orderIndices[ex.id] || []).map((idx) => tokens[idx]).join(' ')
        : exerciseInputs[ex.id] || '';
    if (!userValue.trim()) {
      pushToast('Hãy chọn hoặc nhập đáp án trước khi kiểm tra', 'danger');
      return;
    }
    setCheckedExercises((prev) => ({ ...prev, [ex.id]: true }));
    const isCorrect = checkGrammarExerciseAnswer(ex, userValue);
    if (isCorrect) {
      await clearWrongExercise(ex.id);
      void recordLearningActivity({
        activityType: 'grammar_learn',
        dedupKey: `ex:${ex.id}`,
        label: activeTitle || ex.question.slice(0, 60),
      });
    } else if (activeKey) {
      await saveWrongExercise({
        module: 'grammar',
        topicId: activeKey,
        exerciseId: ex.id,
        question: ex.question,
        userAnswer: userValue,
        correctAnswer: ex.answer,
        explanation: ex.explanation,
      });
    }
  };

  const handleResetExercise = (exId: string) => {
    setExerciseInputs((prev) => {
      const next = { ...prev };
      delete next[exId];
      return next;
    });
    setOrderIndices((prev) => {
      const next = { ...prev };
      delete next[exId];
      return next;
    });
    setCheckedExercises((prev) => {
      const next = { ...prev };
      delete next[exId];
      return next;
    });
  };

  const grammarSourceRef: VocabSourceRefInput | undefined = activeKey
    ? {
        kind: 'grammar',
        sourceId: activeKey,
        label: `Ngữ pháp: ${activeTitle || activeKey}`,
        route: `/grammar?topic=${encodeURIComponent(activeKey)}`,
      }
    : undefined;

  const handleAddExamplesToReview = async () => {
    if (!content) return;
    let added = 0;
    const allSections = [...content.sections, ...(secondaryContent?.sections || [])];
    const validLevels = new Set<StoryLevel>(['A2', 'A2+', 'B1', 'B2', 'C1']);
    const levelHint = content.level && validLevels.has(content.level as StoryLevel)
      ? (content.level as StoryLevel)
      : undefined;

    for (const sec of allSections) {
      for (const ex of sec.examples) {
        const { action } = await saveVocabularyEntry({
          term: ex.en,
          type: 'expression',
          meaningVi: ex.vi,
          exampleEn: ex.en,
          exampleVi: ex.vi,
          level: levelHint,
          topic: activeTitle || 'Ngữ pháp',
          sourceRef: grammarSourceRef,
          legacyCardKey: `grammar:${activeKey}:${ex.en.slice(0, 60)}`,
        });
        if (action === 'created') added += 1;
      }
    }
    pushToast(
      added > 0
        ? `Đã lưu ${added} ví dụ vào Kho từ & Ôn tập`
        : 'Các ví dụ này đã có trong Kho từ & Ôn tập',
      'success'
    );
  };

  const handleAskAiMore = () => {
    if (!activeTitle) return;
    navigate(`/ai?prompt=${encodeURIComponent(`Giải thích thêm và cho 5 bài tập nhỏ về: ${activeTitle}`)}`);
  };

  // Reader View
  if (activeKey !== null) {
    const isRead = readIds.has(activeKey);
    const renderLesson = (lesson: GrammarContent, headingPrefix?: string) => (
      <div className="space-y-5">
        {headingPrefix && <h2 className="text-xl font-bold font-display">{headingPrefix}</h2>}
        {lesson.isAi && (
          <div className="p-3.5 rounded-[16px] bg-[var(--butter)] text-[var(--primary-text)] text-xs font-medium">
            Nội dung do AI biên soạn, nên đối chiếu thêm với sách ngữ pháp.
          </div>
        )}
        <div className="space-y-2">
          {(lesson.titleEn || lesson.level) && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
              {lesson.titleEn && <span className="font-semibold">{lesson.titleEn}</span>}
              {lesson.level && (
                <span className="px-2.5 py-0.5 rounded-full app-surface-2 font-bold">
                  Trình độ {lesson.level}
                </span>
              )}
            </div>
          )}
          <p className="text-base leading-relaxed">{lesson.summary}</p>
        </div>

        {lesson.signals && lesson.signals.length > 0 && (
          <section className="app-card p-5 space-y-2.5">
            <h3 className="text-base font-bold font-display">Dấu hiệu nhận biết nhanh</h3>
            <ul className="list-disc pl-5 text-sm space-y-1">
              {lesson.signals.map((sig, si) => (
                <li key={si}>{sig}</li>
              ))}
            </ul>
          </section>
        )}

        {lesson.sections.map((sec, idx) => (
          <section key={idx} className="app-card p-5 space-y-3">
            <h3 className="text-lg font-bold font-display">{sec.heading}</h3>
            <p className="text-sm leading-relaxed">{sec.body}</p>

            {sec.formulas && sec.formulas.length > 0 && (
              <div className="p-3.5 rounded-[16px] bg-[var(--sky)] border border-[#92B9DC] text-[var(--text)] font-mono text-xs sm:text-sm space-y-1">
                {sec.formulas.map((f, fi) => (
                  <p key={fi}>{f}</p>
                ))}
              </div>
            )}

            {sec.examples && sec.examples.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-bold text-[var(--text-muted)]">Ví dụ:</p>
                {sec.examples.map((ex, ei) => (
                  <div key={ei} className="p-3 rounded-[16px] app-surface-2 text-sm">
                    <p className="font-semibold">
                      <ClickableEnglishText
                        text={ex.en}
                        sourceLabel="Ngữ pháp"
                        sourceRef={grammarSourceRef}
                      />
                    </p>
                    <p className="text-[var(--text-muted)]">{ex.vi}</p>
                  </div>
                ))}
              </div>
            )}

            {sec.commonMistakes && sec.commonMistakes.length > 0 && (
              <div className="p-3.5 rounded-[16px] bg-[var(--peach)] border border-[#E5A48A] text-[var(--text)] space-y-1.5">
                <p className="text-xs font-bold">Lỗi thường gặp cần tránh:</p>
                <ul className="list-disc pl-5 text-sm space-y-1">
                  {sec.commonMistakes.map((m, mi) => (
                    <li key={mi}>{m}</li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        ))}

        {lesson.comparisonTable && lesson.comparisonTable.rows.length > 0 && (
          <section className="app-card p-5 space-y-3">
            <h3 className="text-lg font-bold font-display">Bảng so sánh dễ nhầm lẫn</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[var(--border)] text-xs text-[var(--text-muted)]">
                    <th className="py-2 pr-3">Tiêu chí</th>
                    <th className="py-2 pr-3">{lesson.comparisonTable.leftLabel}</th>
                    <th className="py-2">{lesson.comparisonTable.rightLabel}</th>
                  </tr>
                </thead>
                <tbody>
                  {lesson.comparisonTable.rows.map((row, ri) => (
                    <tr key={ri} className="border-b border-[var(--border)]/60 last:border-b-0">
                      <td className="py-2.5 pr-3 font-semibold">{row.aspect}</td>
                      <td className="py-2.5 pr-3">{row.left}</td>
                      <td className="py-2.5">{row.right}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {lesson.specialCases && lesson.specialCases.length > 0 && (
          <section className="app-card p-5 space-y-2.5">
            <h3 className="text-lg font-bold font-display">Trường hợp đặc biệt &amp; ngoại lệ</h3>
            <ul className="list-disc pl-5 text-sm space-y-1.5">
              {lesson.specialCases.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          </section>
        )}

        {lesson.exercises && lesson.exercises.length > 0 && (
          <section className="app-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-lg font-bold font-display">
                Bài tập thực hành ({lesson.exercises.length} câu)
              </h3>
              <span className="text-xs text-[var(--text-muted)]">
                Đúng:{' '}
                {
                  lesson.exercises.filter((ex) => {
                    if (!checkedExercises[ex.id]) return false;
                    const val =
                      ex.type === 'sentence-order'
                        ? (orderIndices[ex.id] || []).map((i) => (ex.tokens || [])[i]).join(' ')
                        : exerciseInputs[ex.id] || '';
                    return checkGrammarExerciseAnswer(ex, val);
                  }).length
                }
                /{lesson.exercises.length}
              </span>
            </div>

            <div className="space-y-4">
              {lesson.exercises.map((ex, idx) => {
                const isChecked = Boolean(checkedExercises[ex.id]);
                const tokens = ex.tokens || [];
                const picked = orderIndices[ex.id] || [];
                const currentAnswer =
                  ex.type === 'sentence-order'
                    ? picked.map((i) => tokens[i]).join(' ')
                    : exerciseInputs[ex.id] || '';
                const isCorrect = isChecked && checkGrammarExerciseAnswer(ex, currentAnswer);

                return (
                  <div
                    key={ex.id}
                    className="p-4 rounded-[16px] app-surface-2 border border-[var(--border)] space-y-3"
                  >
                    <p className="text-sm font-semibold">
                      Câu {idx + 1}. {ex.question}
                    </p>

                    {ex.type === 'multiple-choice' && ex.options && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {ex.options.map((opt) => {
                          const selected = exerciseInputs[ex.id] === opt;
                          return (
                            <button
                              key={opt}
                              type="button"
                              onClick={() => {
                                setExerciseInputs((prev) => ({ ...prev, [ex.id]: opt }));
                                if (isChecked) {
                                  setCheckedExercises((prev) => {
                                    const next = { ...prev };
                                    delete next[ex.id];
                                    return next;
                                  });
                                }
                              }}
                              className={`px-3.5 py-2 rounded-[16px] text-left text-sm border transition-colors ${
                                selected
                                  ? 'bg-[var(--primary)] text-[var(--primary-text)] border-[var(--primary-hover)] font-semibold'
                                  : 'bg-[var(--surface)] border-[var(--border)] hover:bg-[var(--surface-2)]'
                              }`}
                            >
                              {opt}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {ex.type === 'fill-blank' && (
                      <input
                        type="text"
                        value={exerciseInputs[ex.id] || ''}
                        onChange={(e) => {
                          setExerciseInputs((prev) => ({ ...prev, [ex.id]: e.target.value }));
                          if (isChecked) {
                            setCheckedExercises((prev) => {
                              const next = { ...prev };
                              delete next[ex.id];
                              return next;
                            });
                          }
                        }}
                        placeholder="Nhập đáp án tiếng Anh..."
                        aria-label={`Đáp án câu ${idx + 1}`}
                        className="app-input w-full px-3.5 py-2 text-sm"
                      />
                    )}

                    {ex.type === 'sentence-order' && tokens.length > 0 && (
                      <div className="space-y-2.5">
                        <div className="min-h-[42px] p-2.5 rounded-[16px] bg-[var(--surface)] border border-[var(--border)] flex flex-wrap gap-1.5">
                          {picked.length === 0 ? (
                            <span className="text-xs text-[var(--text-muted)]">
                              Chạm các từ bên dưới theo đúng thứ tự câu...
                            </span>
                          ) : (
                            picked.map((tokenIdx, pos) => (
                              <button
                                key={`${tokenIdx}-${pos}`}
                                type="button"
                                onClick={() =>
                                  setOrderIndices((prev) => ({
                                    ...prev,
                                    [ex.id]: (prev[ex.id] || []).filter((_, p) => p !== pos),
                                  }))
                                }
                                className="px-2.5 py-1 rounded-full bg-[var(--primary)] text-[var(--primary-text)] text-xs font-semibold"
                              >
                                {tokens[tokenIdx]}
                              </button>
                            ))
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {tokens.map((tok, tokenIdx) => {
                            const used = picked.includes(tokenIdx);
                            return (
                              <button
                                key={`${tok}-${tokenIdx}`}
                                type="button"
                                disabled={used}
                                onClick={() =>
                                  setOrderIndices((prev) => ({
                                    ...prev,
                                    [ex.id]: [...(prev[ex.id] || []), tokenIdx],
                                  }))
                                }
                                className="px-2.5 py-1 rounded-full bg-[var(--surface)] border border-[var(--border)] text-xs font-medium"
                              >
                                {tok}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCheckExercise(ex)}
                        className="px-3.5 py-1.5 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)] text-xs font-bold"
                      >
                        Kiểm tra
                      </button>
                      <button
                        type="button"
                        onClick={() => handleResetExercise(ex.id)}
                        className="px-3 py-1.5 rounded-full bg-[var(--surface)] border border-[var(--border)] text-xs font-semibold inline-flex items-center gap-1"
                      >
                        <RotateCcw className="w-3 h-3" strokeWidth={1.75} />
                        Làm lại
                      </button>
                    </div>

                    {isChecked && (
                      <div
                        className={`p-3 rounded-[16px] text-xs space-y-1 border text-[var(--text)] ${
                          isCorrect
                            ? 'bg-[var(--matcha)] border-[#84B68C]'
                            : 'bg-[var(--peach)] border-[#E5A48A]'
                        }`}
                      >
                        <p className="font-bold">
                          {isCorrect ? 'Chính xác!' : `Chưa đúng. Đáp án đúng: ${ex.answer}`}
                        </p>
                        <p>{ex.explanation}</p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    );

    return (
      <div className="mx-auto w-full max-w-[780px] space-y-5">
        <button
          type="button"
          onClick={() => {
            setActiveKey(null);
            setSearchParams({});
          }}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-full app-surface-2 hover:bg-[var(--primary)]/30 text-sm font-semibold"
        >
          <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
          Quay lại danh sách
        </button>

        <div className="app-card p-5 sm:p-6 space-y-4">
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold">{activeTitle}</h1>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleAddExamplesToReview()}
              disabled={!content}
              className="px-4 py-2 rounded-full bg-[var(--mint)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Layers className="w-3.5 h-3.5" strokeWidth={1.75} />
              Thêm ví dụ vào ôn tập
            </button>
            <button
              type="button"
              onClick={() => void handleMarkRead()}
              className={`px-4 py-2 rounded-full text-xs font-bold inline-flex items-center gap-1.5 ${
                isRead
                  ? 'bg-[var(--success)] text-[var(--primary-text)]'
                  : 'app-surface-2 hover:bg-[var(--primary)]/30'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              {isRead ? 'Đã đọc' : 'Đánh dấu đã đọc'}
            </button>
            <button
              type="button"
              onClick={handleAskAiMore}
              className="px-4 py-2 rounded-full bg-[var(--primary)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
              Hỏi AI thêm
            </button>
          </div>
        </div>

        {loading && (
          <div className="app-card p-6 space-y-3 animate-pulse">
            <div className="h-5 w-2/3 rounded bg-[var(--surface-2)]" />
            <div className="h-4 w-full rounded bg-[var(--surface-2)]" />
            <div className="h-4 w-5/6 rounded bg-[var(--surface-2)]" />
          </div>
        )}

        {errorMsg && (
          <div className="app-card p-6 text-center space-y-3">
            <p className="text-sm text-[var(--text-muted)]">{errorMsg}</p>
            <button
              type="button"
              onClick={() => {
                const num = Number(activeKey);
                if (!Number.isNaN(num)) {
                  void openTopic(num, activeTitle, secondaryTopicId ?? undefined);
                }
              }}
              className="px-4 py-2 rounded-full bg-[var(--primary)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />
              Thử lại
            </button>
          </div>
        )}

        {content && renderLesson(content)}
        {secondaryContent && (
          <div className="pt-4 border-t border-[var(--border)]">
            {renderLesson(
              secondaryContent,
              `Phần mở rộng: ${TOPICS.find((t) => t.id === secondaryTopicId)?.title || ''}`
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display text-2xl sm:text-3xl font-extrabold">Ngữ pháp</h1>

        {/* Segmented control: Chủ đề (111) vs Mẫu câu (15) */}
        <div role="tablist" aria-label="Phân mục ngữ pháp" className="inline-flex p-1 rounded-full app-surface-2">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'topics'}
            onClick={() => setMode('topics')}
            className={`px-4 py-2 rounded-full text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
              mode === 'topics'
                ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            Chủ đề ({TOPICS.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'patterns'}
            onClick={() => setMode('patterns')}
            className={`px-4 py-2 rounded-full text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
              mode === 'patterns'
                ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            Mẫu câu ({SENTENCE_PATTERNS.length})
          </button>
        </div>
      </div>

      {mode === 'topics' ? (
        <section className="space-y-4">
          <div className="space-y-3">
            <div className="relative max-w-md">
              <Search
                className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2"
                strokeWidth={1.75}
              />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm chủ đề ngữ pháp..."
                aria-label="Tìm chủ đề ngữ pháp"
                className="app-input w-full pl-10 pr-4 py-2.5 text-sm"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap ${
                    selectedCategory === cat
                      ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                      : 'app-surface-2 text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {filteredTopics.length === 0 ? (
            <div className="app-card p-8 text-center text-sm text-[var(--text-muted)]">
              Không tìm thấy chủ đề ngữ pháp phù hợp.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {filteredTopics.map((topic) => {
                const isRead = readIds.has(String(topic.id));
                const isStatic = hasStaticGrammarLesson(String(topic.id));
                return (
                  <button
                    key={topic.id}
                    type="button"
                    onClick={() => void openTopic(topic.id, topic.title)}
                    className="app-card p-4 text-left hover:border-[var(--primary-hover)] transition-colors flex flex-col justify-between gap-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-bold text-[var(--text-muted)] tabular-nums">
                        {String(topic.id).padStart(2, '0')} · {topic.category}
                      </span>
                      {isRead && (
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-[var(--mint)] text-[var(--primary-text)]">
                          Đã đọc
                        </span>
                      )}
                    </div>
                    <h2 className="text-base font-bold font-display leading-snug">{topic.title}</h2>
                    <span className="text-[11px] text-[var(--text-muted)]">
                      {isStatic ? 'Có sẵn offline' : 'Biên soạn & lưu khi mở'}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {SENTENCE_PATTERNS.map((p) => {
            const readKey = p.coreId || (p.topicIds ? String(p.topicIds[0]) : '');
            const isRead = readKey ? readIds.has(readKey) : false;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => handleOpenPattern(p)}
                className="app-card p-4 text-left hover:border-[var(--primary-hover)] transition-colors flex flex-col justify-between gap-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--text-muted)] tabular-nums">
                    Mẫu câu {String(p.order).padStart(2, '0')}
                  </span>
                  {isRead && (
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-[var(--mint)] text-[var(--primary-text)]">
                      Đã đọc
                    </span>
                  )}
                </div>
                <h2 className="text-base font-bold font-display leading-snug">{p.title}</h2>
                <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                  <span>
                    {p.route
                      ? 'Mở trang Thành ngữ & Tục ngữ'
                      : p.topicIds && p.topicIds.length > 1
                      ? `Liên kết chủ đề ${p.topicIds.join(' & ')}`
                      : p.topicIds
                      ? `Liên kết chủ đề ${p.topicIds[0]}`
                      : 'Có sẵn offline'}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                </div>
              </button>
            );
          })}
        </section>
      )}
    </div>
  );
}
