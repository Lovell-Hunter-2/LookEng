import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeftRight,
  BookOpen,
  Copy,
  History,
  Languages,
  Sparkles,
  WifiOff,
} from 'lucide-react';
import { ClickableEnglishText } from '../components/ClickableEnglishText';
import { aiTranslateText, standardTranslateText } from '../services/api';
import { db, type TranslationRecord } from '../services/db';
import {
  fetchFreeDictionaryEntry,
  findExpressionsInText,
  translateWordByWordFallback,
  type WordByWordToken,
} from '../services/smartDictionary';
import { useApp } from '../store/useApp';
import type { TranslationParagraph } from '../types';

const MAX_CHARS = 2000;

interface TranslationOutcome {
  ok: boolean;
  paragraphs: TranslationParagraph[];
  isWordByWord: boolean;
  fallbackNotice?: string;
  tokensByParagraph?: WordByWordToken[][];
  fromCache?: boolean;
  translationId?: number;
}

export function TranslatePage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const isOnline = useApp((s) => s.isOnline);
  const health = useApp((s) => s.health);
  const aiOrder = useApp((s) => s.aiOrder);
  const pushToast = useApp((s) => s.pushToast);

  const direction = useApp((s) => s.translateDirection);
  const setDirection = useApp((s) => s.setTranslateDirection);
  const text = useApp((s) => s.translateDraft);
  const setText = useApp((s) => s.setTranslateDraft);
  const pendingHandoff = useApp((s) => s.pendingTranslateHandoff);
  const clearTranslateHandoff = useApp((s) => s.clearTranslateHandoff);

  const [loadingMode, setLoadingMode] = useState<'standard' | 'advanced' | null>(null);
  const [resultMode, setResultMode] = useState<'standard' | 'advanced' | 'word-by-word' | null>(
    null
  );
  const [resultDirection, setResultDirection] = useState<'en-vi' | 'vi-en'>(direction);
  const [resultFromCache, setResultFromCache] = useState(false);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const [tokensByParagraph, setTokensByParagraph] = useState<WordByWordToken[][] | null>(null);
  const [paragraphs, setParagraphs] = useState<TranslationParagraph[]>([]);
  const [savedList, setSavedList] = useState<TranslationRecord[]>([]);

  const inFlightRef = useRef<Map<string, Promise<TranslationOutcome>>>(new Map());
  const lastCompletedKeyRef = useRef<string | null>(null);

  const aiReady = (health?.ai?.length ?? 1) > 0;

  const loadSaved = useCallback(async () => {
    const all = await db.translations.orderBy('createdAt').reverse().limit(15).toArray();
    setSavedList(all);
  }, []);

  useEffect(() => {
    void loadSaved();
  }, [loadSaved]);

  const executeTranslate = useCallback(
    async (
      mode: 'standard' | 'advanced',
      overrideText?: string,
      overrideDirection?: 'en-vi' | 'vi-en',
      options?: { silentToast?: boolean }
    ) => {
      const targetDir = overrideDirection ?? direction;
      const trimmed = (overrideText ?? text).trim();
      if (!trimmed) {
        pushToast('Vui lòng nhập văn bản cần dịch', 'danger');
        return;
      }

      const requestKey = `${targetDir}:${mode}:${trimmed}`;

      // Avoid repeating identical completed translation back-to-back while already displayed
      if (
        lastCompletedKeyRef.current === requestKey &&
        paragraphs.length > 0 &&
        resultDirection === targetDir
      ) {
        return;
      }

      // Deduplicate in-flight identical requests
      const existingPromise = inFlightRef.current.get(requestKey);
      if (existingPromise) {
        setLoadingMode(mode);
        const shared = await existingPromise;
        setLoadingMode(null);
        if (shared.ok) {
          setParagraphs(shared.paragraphs);
          setResultDirection(targetDir);
          setResultMode(shared.isWordByWord ? 'word-by-word' : mode);
          setResultFromCache(Boolean(shared.fromCache));
          setFallbackNotice(shared.fallbackNotice ?? null);
          setTokensByParagraph(shared.tokensByParagraph ?? null);
        }
        return;
      }

      setLoadingMode(mode);

      const work = (async (): Promise<TranslationOutcome> => {
        // 1. Check cached natural translation in IndexedDB
        const cachedMatches = await db.translations
          .where('direction')
          .equals(targetDir)
          .reverse()
          .toArray();
        const cached = cachedMatches.find(
          (item) =>
            item.sourceText === trimmed &&
            (item.mode || 'standard') === mode &&
            !item.isWordByWord &&
            Array.isArray(item.paragraphs) &&
            item.paragraphs.length > 0
        );

        if (cached) {
          return {
            ok: true,
            paragraphs: cached.paragraphs,
            isWordByWord: false,
            fromCache: true,
            translationId: cached.id,
          };
        }

        // 2. Try natural online translation when connected
        if (isOnline && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
          const res =
            mode === 'standard'
              ? await standardTranslateText(trimmed, targetDir)
              : await aiTranslateText(trimmed, targetDir, aiOrder);

          if (res.ok && Array.isArray(res.data.paragraphs) && res.data.paragraphs.length > 0) {
            const translationId = await db.translations.add({
              direction: targetDir,
              mode,
              sourceText: trimmed,
              paragraphs: res.data.paragraphs,
              createdAt: Date.now(),
            });
            await db.history.add({
              word: trimmed.slice(0, 80) + (trimmed.length > 80 ? '...' : ''),
              lang: 'translate',
              type: 'translate',
              translationId,
              searchedAt: Date.now(),
            });
            return {
              ok: true,
              paragraphs: res.data.paragraphs,
              isWordByWord: false,
              fromCache: false,
              translationId,
            };
          }
        }

        // 3. Fallback to word-by-word translation ONLY when natural translation is unavailable/offline
        const wbw = await translateWordByWordFallback(trimmed, targetDir, {
          onlineWordLookup:
            isOnline && (typeof navigator === 'undefined' || navigator.onLine !== false)
              ? async (w) => {
                  const dictRes = await fetchFreeDictionaryEntry(w);
                  if (dictRes.ok) {
                    return dictRes.data.entries[0]?.senses[0]?.definition?.split(/[.;]/)[0] || null;
                  }
                  return null;
                }
              : undefined,
        });

        return {
          ok: true,
          paragraphs: wbw.paragraphs,
          isWordByWord: true,
          fallbackNotice: wbw.notice,
          tokensByParagraph: wbw.tokensByParagraph,
          fromCache: false,
        };
      })();

      inFlightRef.current.set(requestKey, work);
      try {
        const outcome = await work;
        if (outcome.ok) {
          lastCompletedKeyRef.current = requestKey;
          setParagraphs(outcome.paragraphs);
          setResultDirection(targetDir);
          setResultMode(outcome.isWordByWord ? 'word-by-word' : mode);
          setResultFromCache(Boolean(outcome.fromCache));
          setFallbackNotice(outcome.fallbackNotice ?? null);
          setTokensByParagraph(outcome.tokensByParagraph ?? null);

          if (!outcome.fromCache && !outcome.isWordByWord) {
            await loadSaved();
            if (!options?.silentToast) {
              pushToast(
                mode === 'advanced'
                  ? 'Đã dịch nâng cao (AI) và lưu vào lịch sử'
                  : 'Đã dịch xong và lưu vào lịch sử',
                'success'
              );
            }
          } else if (outcome.isWordByWord && !options?.silentToast) {
            pushToast('Đang dùng bản dịch từng từ tham khảo', 'info');
          }
        }
      } finally {
        inFlightRef.current.delete(requestKey);
        setLoadingMode(null);
      }
    },
    [aiOrder, direction, isOnline, loadSaved, paragraphs.length, pushToast, resultDirection, text]
  );

  // Load saved translation when ?id= is present
  useEffect(() => {
    const idStr = searchParams.get('id');
    if (!idStr) return;
    const id = Number(idStr);
    if (Number.isNaN(id)) return;
    void (async () => {
      const rec = await db.translations.get(id);
      if (rec) {
        setDirection(rec.direction);
        setText(rec.sourceText);
        setParagraphs(rec.paragraphs);
        setResultDirection(rec.direction);
        setResultMode(rec.isWordByWord ? 'word-by-word' : rec.mode || 'standard');
        setFallbackNotice(rec.fallbackNotice ?? null);
        setTokensByParagraph(null);
        setResultFromCache(true);
      }
    })();
  }, [searchParams, setDirection, setText]);

  // Handle smart sentence/paragraph handoff from Dictionary page
  useEffect(() => {
    if (!pendingHandoff) return;
    const { text: handoffText, direction: handoffDir, autoRun } = pendingHandoff;
    clearTranslateHandoff();
    setDirection(handoffDir);
    setText(handoffText);
    if (autoRun && handoffText.trim()) {
      void executeTranslate('standard', handoffText, handoffDir, { silentToast: true });
    }
  }, [pendingHandoff, clearTranslateHandoff, setDirection, setText, executeTranslate]);

  const detectedExpressions = useMemo(() => {
    if (paragraphs.length === 0) return [];
    const englishText =
      resultDirection === 'en-vi'
        ? paragraphs.map((p) => p.source).join('\n')
        : paragraphs.map((p) => p.target).join('\n');
    return findExpressionsInText(englishText);
  }, [paragraphs, resultDirection]);

  const handleCopyText = async (content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      pushToast('Đã sao chép bản dịch', 'success');
    } catch {
      pushToast('Không thể sao chép', 'danger');
    }
  };

  const handleCopyAll = async () => {
    if (paragraphs.length === 0) return;
    const combined = paragraphs.map((p) => p.target).join('\n\n');
    await handleCopyText(combined);
  };

  const resultModeLabel =
    resultMode === 'advanced'
      ? 'Dịch nâng cao (AI)'
      : resultMode === 'word-by-word'
      ? 'Dịch từng từ (Word-by-word)'
      : resultFromCache
      ? 'Dịch thường · Đã lưu offline'
      : 'Dịch thường (MyMemory)';

  return (
    <div className="mx-auto w-full max-w-[900px] space-y-6">
      <div className="space-y-1">
        <h1 className="font-display text-2xl sm:text-3xl font-extrabold">Dịch văn bản</h1>
        <p className="text-sm text-[var(--text-muted)]">
          Dịch nhanh theo từng đoạn với nút Dịch, hoặc chọn Dịch nâng cao (AI) để câu văn mượt
          theo ngữ cảnh. Chạm vào từ tiếng Anh để tra từ điển ngay.
        </p>
      </div>

      <div className="app-card p-5 space-y-4">
        {/* Direction Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="tablist" aria-label="Chiều dịch" className="inline-flex p-1 rounded-full app-surface-2">
            <button
              type="button"
              role="tab"
              aria-selected={direction === 'en-vi'}
              onClick={() => setDirection('en-vi')}
              className={`px-4 py-2 rounded-full text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 ${
                direction === 'en-vi'
                  ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              Anh → Việt
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={direction === 'vi-en'}
              onClick={() => setDirection('vi-en')}
              className={`px-4 py-2 rounded-full text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 ${
                direction === 'vi-en'
                  ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              Việt → Anh
            </button>
          </div>

          <button
            type="button"
            onClick={() => setDirection(direction === 'en-vi' ? 'vi-en' : 'en-vi')}
            aria-label="Đảo chiều dịch"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full app-surface-2 hover:bg-[var(--primary)]/35 shrink-0"
          >
            <ArrowLeftRight className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </div>

        <div>
          <label htmlFor="translate-textarea" className="sr-only">
            Văn bản cần dịch
          </label>
          <textarea
            id="translate-textarea"
            rows={6}
            maxLength={MAX_CHARS}
            value={text}
            onChange={(e) => {
              lastCompletedKeyRef.current = null;
              setText(e.target.value.slice(0, MAX_CHARS));
            }}
            placeholder={
              direction === 'en-vi'
                ? 'Nhập hoặc dán câu/đoạn văn tiếng Anh vào đây...'
                : 'Nhập hoặc dán câu/đoạn văn tiếng Việt vào đây...'
            }
            className="app-input w-full p-4 text-sm sm:text-base resize-y"
          />
          <div className="flex flex-wrap items-center justify-between gap-3 mt-2.5">
            <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-muted)]">
              <span className="tabular-nums">
                {text.length} / {MAX_CHARS} ký tự
              </span>
              {!isOnline && (
                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text)]">
                  <WifiOff className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                  Đang ngoại tuyến · Dùng bản đã lưu hoặc dịch từng từ
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void executeTranslate('standard')}
                disabled={loadingMode !== null || !text.trim()}
                data-loading={loadingMode === 'standard' ? 'true' : undefined}
                title={
                  isOnline
                    ? 'Dịch nhanh miễn phí qua MyMemory (tự fallback từng từ nếu mất mạng)'
                    : 'Tra bản dịch đã lưu hoặc dịch từng từ offline'
                }
                className={`px-5 py-2.5 rounded-full text-sm font-bold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors ${
                  loadingMode === 'standard'
                    ? 'bg-[var(--peach)] text-[var(--text)]'
                    : 'bg-[var(--matcha)] hover:bg-[var(--matcha-hover)] text-[var(--text)]'
                }`}
              >
                <Languages className="w-4 h-4" strokeWidth={1.75} />
                {loadingMode === 'standard' ? 'Đang dịch...' : 'Dịch'}
              </button>

              {isOnline && (
                <button
                  type="button"
                  onClick={() => void executeTranslate('advanced')}
                  disabled={loadingMode !== null || !text.trim() || !aiReady}
                  data-loading={loadingMode === 'advanced' ? 'true' : undefined}
                  title="Dịch ngữ cảnh tự nhiên bằng AI API"
                  className="px-4 py-2.5 rounded-full bg-[var(--peach)] hover:bg-[var(--peach-hover)] text-[var(--text)] text-sm font-bold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Sparkles className="w-4 h-4" strokeWidth={1.75} />
                  {loadingMode === 'advanced' ? 'Đang dịch AI...' : 'Dịch nâng cao'}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Translation Result */}
      {paragraphs.length > 0 && (
        <div className="app-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h2 className="font-display text-lg font-bold">
                Kết quả dịch ({paragraphs.length} đoạn)
              </h2>
              <p className="text-xs font-medium text-[var(--text-muted)]">
                {resultDirection === 'en-vi' ? 'Anh → Việt' : 'Việt → Anh'} · {resultModeLabel}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyAll()}
              className="px-3.5 py-2 rounded-full bg-[var(--mint)] hover:bg-[var(--primary)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
              Copy tất cả
            </button>
          </div>

          {fallbackNotice && (
            <div
              role="note"
              className="p-3.5 rounded-[14px] bg-[var(--butter)]/70 border border-[var(--border)] flex items-start gap-2.5 text-xs sm:text-sm text-[var(--text)]"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} />
              <p className="font-medium leading-relaxed">{fallbackNotice}</p>
            </div>
          )}

          <div className="space-y-3">
            {paragraphs.map((pair, idx) => {
              const tokenList = tokensByParagraph?.[idx];
              return (
                <div key={idx} className="p-4 rounded-[16px] app-surface-2 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex-1 space-y-1.5 text-sm leading-relaxed">
                      <p className="text-[var(--text-muted)]">
                        {resultDirection === 'en-vi' ? (
                          <ClickableEnglishText text={pair.source} sourceLabel="Dịch văn bản" />
                        ) : (
                          pair.source
                        )}
                      </p>
                      <p className="font-medium text-base">
                        {resultDirection === 'vi-en' ? (
                          <ClickableEnglishText text={pair.target} sourceLabel="Dịch văn bản" />
                        ) : (
                          pair.target
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyText(pair.target)}
                      aria-label={`Sao chép đoạn ${idx + 1}`}
                      className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-full bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--primary)]/30 shrink-0"
                    >
                      <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </button>
                  </div>

                  {tokenList && tokenList.length > 0 && (
                    <div className="pt-2 border-t border-[var(--border)]/60 flex flex-wrap gap-1.5">
                      {tokenList
                        .filter((t) => t.kind !== 'punctuation')
                        .map((tok, tIdx) => (
                          <span
                            key={`${tok.source}-${tIdx}`}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[10px] bg-[var(--surface)] border border-[var(--border)] text-xs"
                          >
                            <span className="font-semibold text-[var(--text)]">{tok.source}</span>
                            <span aria-hidden="true" className="text-[var(--text-muted)]">
                              →
                            </span>
                            <span
                              className={
                                tok.kind === 'unknown'
                                  ? 'text-[var(--text-muted)] italic'
                                  : 'text-[var(--text)]'
                              }
                            >
                              {tok.target}
                            </span>
                          </span>
                        ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Idioms & Phrasal Verbs Found (only rendered when matches exist) */}
      {detectedExpressions.length > 0 && (
        <section
          aria-label="Idioms and Phrasal Verbs Found"
          className="app-card p-5 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.75} />
              <h2 className="font-display text-base sm:text-lg font-bold">
                Idioms &amp; Phrasal Verbs Found
              </h2>
            </div>
            <span className="text-xs font-medium text-[var(--text-muted)] tabular-nums">
              {detectedExpressions.length} cụm phát hiện
            </span>
          </div>

          <div className="space-y-2.5">
            {detectedExpressions.map((expr) => {
              const kindLabel = expr.kind === 'phrasalVerb' ? 'Phrasal verb' : 'Idiom';
              const showCanonical =
                expr.matchedText.toLowerCase() !== expr.term.toLowerCase();
              return (
                <div
                  key={expr.id}
                  className="p-4 rounded-[14px] app-surface-2 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <p className="text-xs font-medium text-[var(--text-muted)]">
                      {kindLabel}
                      {expr.ipa ? ` · ${expr.ipa}` : ''}
                    </p>
                    <p className="font-display text-base font-bold text-[var(--text)]">
                      {expr.term}
                      {showCanonical && (
                        <span className="ml-2 text-xs font-medium text-[var(--text-muted)]">
                          (trong câu: &ldquo;{expr.matchedText}&rdquo;)
                        </span>
                      )}
                    </p>
                    <p className="text-sm font-medium text-[var(--text)]">{expr.meaningVi}</p>
                    {expr.meaningEn && (
                      <p className="text-xs text-[var(--text-muted)]">{expr.meaningEn}</p>
                    )}
                    {expr.literal && (
                      <p className="text-xs text-[var(--text-muted)]">
                        Nghĩa đen: &ldquo;{expr.literal}&rdquo;
                      </p>
                    )}
                    {expr.example && (
                      <p className="text-xs italic text-[var(--text-muted)] pt-0.5">
                        Ví dụ: {expr.example.en} — {expr.example.vi}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => navigate(`/?q=${encodeURIComponent(expr.term)}`)}
                    className="self-start px-3.5 py-2 rounded-full bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--matcha)] text-xs font-semibold text-[var(--text)] whitespace-nowrap shrink-0 transition-colors"
                  >
                    Tra chi tiết
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Recent translations */}
      {savedList.length > 0 && (
        <div className="app-card p-5 space-y-3">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.75} />
            <h2 className="font-display text-base font-bold">Bản dịch gần đây (đã lưu offline)</h2>
          </div>
          <div className="space-y-2">
            {savedList.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setDirection(item.direction);
                  setText(item.sourceText);
                  setParagraphs(item.paragraphs);
                  setResultDirection(item.direction);
                  setResultMode(item.isWordByWord ? 'word-by-word' : item.mode || 'standard');
                  setFallbackNotice(item.fallbackNotice ?? null);
                  setTokensByParagraph(null);
                  setResultFromCache(true);
                }}
                className="w-full p-3 rounded-[16px] app-surface-2 hover:bg-[var(--primary)]/25 text-left text-sm flex items-center justify-between gap-3 transition-colors"
              >
                <div className="min-w-0">
                  <p className="font-semibold truncate">{item.sourceText}</p>
                  <p className="text-xs text-[var(--text-muted)]">
                    {item.direction === 'en-vi' ? 'Anh → Việt' : 'Việt → Anh'} ·{' '}
                    {item.mode === 'advanced' ? 'Dịch nâng cao (AI)' : 'Dịch thường'} ·{' '}
                    {new Date(item.createdAt).toLocaleString('vi-VN')}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

