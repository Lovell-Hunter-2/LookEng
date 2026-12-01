import { useEffect, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  Copy,
  Layers,
  Share2,
  Sparkles,
  Star,
  Volume2,
  WifiOff,
} from 'lucide-react';
import {
  aiExplainWord,
  aiMoreExamples,
  lookupEnglish,
  lookupVietnamese,
  type ApiResult,
} from '../services/api';
import { playPronunciation } from '../services/audio';
import { addCardIfNotExists, db } from '../services/db';
import { getSuggestions } from '../services/wordIndex';
import { useApp } from '../store/useApp';
import type {
  AiExplainWord,
  DictSource,
  DictTab,
  EnLookupResponse,
  ViLookupResponse,
} from '../types';
import { AddToListModal } from './AddToListModal';

interface DictionaryResultProps {
  word: string;
  mode: DictTab;
  onSearchWord: (w: string) => void;
}

const POS_COLORS: Record<string, string> = {
  noun: 'bg-[var(--matcha)] text-[var(--text)]',
  verb: 'bg-[var(--peach)] text-[var(--text)]',
  adjective: 'bg-[var(--butter)] text-[var(--text)]',
  adverb: 'bg-[var(--sky)] text-[var(--text)]',
};

function getPosClass(pos: string): string {
  const lower = pos.toLowerCase();
  if (lower.includes('noun') || lower.includes('danh từ')) return POS_COLORS.noun;
  if (lower.includes('verb') || lower.includes('động từ')) return POS_COLORS.verb;
  if (lower.includes('adj') || lower.includes('tính từ')) return POS_COLORS.adjective;
  if (lower.includes('adv') || lower.includes('trạng từ')) return POS_COLORS.adverb;
  return 'bg-[var(--lavender)] text-[var(--text)]';
}

function renderSourceFooter(sources: DictSource[]) {
  if (!sources || sources.length === 0) return null;
  return (
    <footer className="mt-6 pt-4 border-t border-[var(--border)] text-xs text-[var(--text-muted)] flex flex-wrap items-center gap-x-2 gap-y-1">
      <span>Nguồn:</span>
      {sources.map((src, idx) => {
        const isTracau = src.name.toLowerCase().includes('tra câu') || src.url.includes('tracau.vn');
        return (
          <span key={`${src.name}-${idx}`} className="inline-flex items-center gap-1">
            {idx > 0 && <span aria-hidden="true">·</span>}
            {isTracau ? (
              <a
                href="https://tracau.vn"
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-[var(--text)]"
              >
                Tra Câu (tracau.vn)
              </a>
            ) : (
              <a
                href={src.url}
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-[var(--text)]"
              >
                {src.name} ({src.license})
              </a>
            )}
          </span>
        );
      })}
    </footer>
  );
}

export function DictionaryResult({ word, mode, onSearchWord }: DictionaryResultProps) {
  const isOnline = useApp((s) => s.isOnline);
  const aiOrder = useApp((s) => s.aiOrder);
  const pushToast = useApp((s) => s.pushToast);

  const [loading, setLoading] = useState(true);
  const [fromCache, setFromCache] = useState(false);
  const [enData, setEnData] = useState<EnLookupResponse | null>(null);
  const [viData, setViData] = useState<ViLookupResponse | null>(null);
  const [errorState, setErrorState] = useState<
    null | { reason: 'not_found' | 'offline' | 'unavailable'; suggestions: string[] }
  >(null);

  const [isFavorite, setIsFavorite] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showListModal, setShowListModal] = useState(false);

  const [aiExplanations, setAiExplanations] = useState<Record<string, AiExplainWord>>({});
  const [aiExplainLoading, setAiExplainLoading] = useState<Record<string, boolean>>({});
  const [extraExamples, setExtraExamples] = useState<Array<{ en: string; vi: string }>>([]);
  const [extraExLoading, setExtraExLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const normalized = word.trim().toLowerCase();
    if (!normalized) return;

    setLoading(true);
    setFromCache(false);
    setEnData(null);
    setViData(null);
    setErrorState(null);
    setAiExplanations({});
    setExtraExamples([]);

    void (async () => {
      const fav = await db.favorites.get(`word:${normalized}`);
      if (!cancelled) setIsFavorite(Boolean(fav));

      const cacheKey = `${mode}:${normalized}`;
      const cached = await db.lookups.get(cacheKey);
      if (cached && !cancelled) {
        setFromCache(true);
        if (mode === 'en') {
          setEnData(cached.data as EnLookupResponse);
        } else {
          setViData(cached.data as ViLookupResponse);
        }
        setLoading(false);

        // Save history without duplicating consecutive identical entry
        const lastHist = await db.history.orderBy('searchedAt').last();
        if (!lastHist || lastHist.word !== normalized || lastHist.lang !== mode) {
          await db.history.add({
            word: normalized,
            lang: mode,
            type: 'lookup',
            searchedAt: Date.now(),
          });
        }
        return;
      }

      if (!navigator.onLine) {
        if (!cancelled) {
          setErrorState({
            reason: 'offline',
            suggestions: getSuggestions(normalized, 6),
          });
          setLoading(false);
        }
        return;
      }

      const res: ApiResult<EnLookupResponse | ViLookupResponse> =
        mode === 'en' ? await lookupEnglish(normalized) : await lookupVietnamese(normalized);

      if (cancelled) return;

      if (res.ok) {
        if (mode === 'en') {
          setEnData(res.data as EnLookupResponse);
        } else {
          setViData(res.data as ViLookupResponse);
        }
        await db.lookups.put({
          key: cacheKey,
          word: normalized,
          lang: mode,
          data: res.data,
          cachedAt: Date.now(),
        });
        const lastHist = await db.history.orderBy('searchedAt').last();
        if (!lastHist || lastHist.word !== normalized || lastHist.lang !== mode) {
          await db.history.add({
            word: normalized,
            lang: mode,
            type: 'lookup',
            searchedAt: Date.now(),
          });
        }
      } else {
        const localSug = getSuggestions(normalized, 6);
        const serverSug = res.suggestions && res.suggestions.length > 0 ? res.suggestions : localSug;
        setErrorState({
          reason: res.reason === 'not_found' ? 'not_found' : res.reason === 'offline' ? 'offline' : 'unavailable',
          suggestions: serverSug,
        });
      }
      setLoading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [word, mode]);

  const handleToggleFavorite = async () => {
    const normalized = word.trim().toLowerCase();
    const id = `word:${normalized}`;
    if (isFavorite) {
      await db.favorites.delete(id);
      setIsFavorite(false);
      pushToast(`Đã bỏ "${normalized}" khỏi Yêu thích`);
    } else {
      const meaningSummary =
        mode === 'vi'
          ? viData?.senses?.[0]?.meaningVi || ''
          : enData?.entries?.[0]?.senses?.[0]?.definition || '';
      await db.favorites.put({
        id,
        type: 'word',
        payload: { word: normalized, meaning: meaningSummary },
        addedAt: Date.now(),
      });
      await addCardIfNotExists({
        cardKey: `word:${normalized}`,
        front: normalized,
        back: meaningSummary || `Từ vựng: ${normalized}`,
        source: 'Yêu thích',
      });
      setIsFavorite(true);
      pushToast(`Đã lưu "${normalized}" vào Yêu thích & Ôn tập`, 'success');
    }
  };

  const handleAddToReview = async () => {
    const normalized = word.trim().toLowerCase();
    const back =
      viData?.senses?.[0]?.meaningVi ||
      enData?.entries?.[0]?.senses?.[0]?.definition ||
      aiExplanations['global']?.vi ||
      `Từ tiếng Anh: ${normalized}`;
    const ex =
      viData?.senses?.[0]?.examples?.[0]?.en ||
      enData?.entries?.[0]?.senses?.[0]?.examples?.[0]?.en ||
      '';
    const status = await addCardIfNotExists({
      cardKey: `word:${normalized}`,
      front: normalized,
      back,
      example: ex,
      source: 'Tra từ',
    });
    pushToast(
      status === 'added' ? `Đã thêm "${normalized}" vào Ôn tập` : `"${normalized}" đã có trong Ôn tập`,
      'success'
    );
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(word);
      setCopied(true);
      pushToast('Đã sao chép từ vào khay nhớ tạm', 'success');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      pushToast('Không thể sao chép', 'danger');
    }
  };

  const handleShare = async () => {
    if (typeof navigator !== 'undefined' && 'share' in navigator) {
      try {
        await navigator.share({
          title: `LookEng: ${word}`,
          text: `Tra nghĩa từ "${word}" trên LookEng`,
        });
      } catch {
        // User cancelled
      }
    } else {
      await handleCopy();
    }
  };

  const handleExplainAi = async (key: string) => {
    if (!isOnline) {
      pushToast('Cần kết nối mạng để dùng AI giải thích', 'danger');
      return;
    }
    setAiExplainLoading((prev) => ({ ...prev, [key]: true }));
    const res = await aiExplainWord(word, aiOrder);
    setAiExplainLoading((prev) => ({ ...prev, [key]: false }));
    if (res.ok) {
      setAiExplanations((prev) => ({ ...prev, [key]: res.data }));
    } else {
      pushToast('AI hiện chưa phản hồi được, thử lại sau nhé', 'danger');
    }
  };

  const handleMoreExamples = async () => {
    if (!isOnline) {
      pushToast('Cần kết nối mạng để tạo thêm ví dụ bằng AI', 'danger');
      return;
    }
    setExtraExLoading(true);
    const res = await aiMoreExamples(word, aiOrder);
    setExtraExLoading(false);
    if (res.ok && Array.isArray(res.data.examples)) {
      setExtraExamples(res.data.examples);
    } else {
      pushToast('Không thể lấy thêm ví dụ lúc này', 'danger');
    }
  };

  if (loading) {
    return (
      <div className="app-card p-6 space-y-4 animate-pulse" aria-busy="true">
        <div className="h-8 w-44 rounded-xl bg-[var(--surface-2)]" />
        <div className="flex gap-3">
          <div className="h-9 w-28 rounded-full bg-[var(--surface-2)]" />
          <div className="h-9 w-28 rounded-full bg-[var(--surface-2)]" />
        </div>
        <div className="h-5 w-24 rounded-full bg-[var(--surface-2)]" />
        <div className="space-y-2">
          <div className="h-4 w-full rounded bg-[var(--surface-2)]" />
          <div className="h-4 w-5/6 rounded bg-[var(--surface-2)]" />
          <div className="h-4 w-2/3 rounded bg-[var(--surface-2)]" />
        </div>
      </div>
    );
  }

  if (errorState) {
    if (errorState.reason === 'offline') {
      return (
        <div className="app-card p-6 text-center space-y-4">
          <div className="w-12 h-12 rounded-[16px] bg-[var(--accent)] text-[var(--accent-text)] flex items-center justify-center mx-auto">
            <WifiOff className="w-6 h-6" strokeWidth={1.75} />
          </div>
          <h2 className="text-xl font-bold">{word}</h2>
          <p className="text-sm text-[var(--text-muted)] max-w-md mx-auto">
            Bạn đang offline và từ này chưa được lưu. Hãy thử lại khi có mạng.
          </p>
          {errorState.suggestions.length > 0 && (
            <div className="pt-2">
              <p className="text-xs text-[var(--text-muted)] mb-2">Gợi ý từ gần giống:</p>
              <div className="flex flex-wrap justify-center gap-2">
                {errorState.suggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => onSearchWord(s)}
                    className="px-3.5 py-1.5 rounded-full bg-[var(--lavender)] hover:bg-[var(--lavender-deep)] text-[var(--text)] text-sm font-semibold transition-colors"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      );
    }

    const isViEmpty = mode === 'vi' && errorState.reason === 'not_found';

    return (
      <div className="app-card p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold">{word}</h2>
            <p className="text-sm text-[var(--text-muted)] mt-1">
              {isViEmpty
                ? 'Chưa có nghĩa tiếng Việt cho từ này.'
                : errorState.reason === 'unavailable'
                ? 'Máy chủ từ điển tạm thời không phản hồi. Vui lòng thử lại sau.'
                : 'Không tìm thấy từ này trong từ điển.'}
            </p>
          </div>
        </div>

        {errorState.suggestions.length > 0 && (
          <div>
            <p className="text-xs font-medium text-[var(--text-muted)] mb-2">Có phải bạn muốn tìm:</p>
            <div className="flex flex-wrap gap-2">
              {errorState.suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => onSearchWord(s)}
                  className="px-3.5 py-1.5 rounded-full bg-[var(--lavender)] hover:bg-[var(--lavender-deep)] text-[var(--text)] text-sm font-semibold transition-colors"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="pt-2">
          <button
            type="button"
            onClick={() => handleExplainAi('global')}
            disabled={aiExplainLoading['global']}
            data-loading={aiExplainLoading['global'] ? 'true' : undefined}
            className={`px-4 py-2.5 rounded-full text-sm font-semibold inline-flex items-center gap-2 transition-colors ${
              aiExplainLoading['global']
                ? 'bg-[var(--accent)] text-[var(--accent-text)]'
                : 'bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)]'
            }`}
          >
            <Sparkles className="w-4 h-4" strokeWidth={1.75} />
            {aiExplainLoading['global']
              ? 'Đang hỏi AI...'
              : isViEmpty
              ? 'Hỏi AI'
              : 'Hỏi AI về từ này'}
          </button>
        </div>

        {aiExplanations['global'] && (
          <div className="mt-4 p-4 rounded-[16px] app-surface-2 space-y-2">
            <p className="text-xs font-medium text-[var(--text-muted)]">
              Nội dung do AI tạo ({aiExplanations['global'].provider || 'AI'})
            </p>
            <p className="text-sm font-semibold">{aiExplanations['global'].simple}</p>
            <p className="text-sm">{aiExplanations['global'].vi}</p>
            <ul className="space-y-1.5 pt-1">
              {aiExplanations['global'].examples?.map((ex, i) => (
                <li key={i} className="text-sm">
                  <p className="italic">{ex.en}</p>
                  <p className="text-[var(--text-muted)]">{ex.vi}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    );
  }

  const headword = enData?.word || viData?.word || word;
  const firstEntry = enData?.entries?.[0];
  const ukPron = firstEntry?.pronunciations?.uk;
  const usPron = firstEntry?.pronunciations?.us;
  const defaultMeaning =
    viData?.senses?.[0]?.meaningVi || enData?.entries?.[0]?.senses?.[0]?.definition || '';

  return (
    <article className="app-card p-5 sm:p-6">
      {/* Header row */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-3xl font-extrabold tracking-tight font-display">{headword}</h2>
            {fromCache && (
              <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-[var(--sky)] text-[var(--text)]">
                Đã lưu offline
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleToggleFavorite}
            aria-label={isFavorite ? 'Bỏ khỏi yêu thích' : 'Lưu vào yêu thích'}
            className={`min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full border border-[var(--border)] transition-colors ${
              isFavorite
                ? 'bg-[var(--butter)] text-[var(--text)]'
                : 'bg-[var(--surface)] hover:bg-[var(--surface-2)]'
            }`}
          >
            <Star className="w-4 h-4" fill={isFavorite ? 'currentColor' : 'none'} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={() => setShowListModal(true)}
            aria-label="Thêm vào danh sách từ"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-2)]"
          >
            <BookmarkPlus className="w-4 h-4" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={handleAddToReview}
            aria-label="Thêm vào ôn tập"
            title="Thêm vào ôn tập"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-2)]"
          >
            <Layers className="w-4 h-4" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={handleCopy}
            aria-label="Sao chép từ"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-2)]"
          >
            {copied ? <Check className="w-4 h-4" strokeWidth={1.75} /> : <Copy className="w-4 h-4" strokeWidth={1.75} />}
          </button>
          <button
            type="button"
            onClick={handleShare}
            aria-label="Chia sẻ từ"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-2)]"
          >
            <Share2 className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {/* Pronunciation row for EN or fallback TTS */}
      <div className="flex flex-wrap items-center gap-2.5 mt-4">
        <button
          type="button"
          onClick={() => playPronunciation(ukPron?.audio, headword, 'uk')}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full app-surface-2 hover:bg-[var(--sky)] text-sm transition-colors"
        >
          <span className="font-bold text-xs">UK</span>
          <span className="font-mono text-xs text-[var(--text-muted)]">
            {ukPron?.ipa || 'Phát âm'}
          </span>
          <Volume2 className="w-4 h-4" strokeWidth={1.75} />
        </button>

        <button
          type="button"
          onClick={() => playPronunciation(usPron?.audio, headword, 'us')}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full app-surface-2 hover:bg-[var(--peach)] text-sm transition-colors"
        >
          <span className="font-bold text-xs">US</span>
          <span className="font-mono text-xs text-[var(--text-muted)]">
            {usPron?.ipa || 'Phát âm'}
          </span>
          <Volume2 className="w-4 h-4" strokeWidth={1.75} />
        </button>
      </div>

      {/* EN-EN Result */}
      {mode === 'en' && enData && (
        <div className="mt-6 space-y-6">
          {enData.entries.map((entry, eIdx) => (
            <section key={`${entry.partOfSpeech}-${eIdx}`} className="space-y-3">
              <div>
                <span
                  className={`inline-block px-3 py-1 rounded-full text-xs font-bold capitalize ${getPosClass(
                    entry.partOfSpeech
                  )}`}
                >
                  {entry.partOfSpeech}
                </span>
              </div>

              <ol className="space-y-4">
                {entry.senses.map((sense, sIdx) => {
                  const aiKey = `${eIdx}-${sIdx}`;
                  return (
                    <li key={sIdx} className="space-y-2 pb-3 border-b border-[var(--border)]/60 last:border-b-0">
                      <div className="flex items-start gap-2.5">
                        <span className="text-xs font-bold text-[var(--text-muted)] mt-1 tabular-nums">
                          {sIdx + 1}.
                        </span>
                        <div className="flex-1 space-y-2">
                          <p className="text-base leading-relaxed">{sense.definition}</p>

                          {sense.labels.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 text-xs text-[var(--text-muted)]">
                              {sense.labels.map((lbl, li) => (
                                <span key={li}>
                                  {li > 0 ? '· ' : ''}
                                  {lbl}
                                </span>
                              ))}
                            </div>
                          )}

                          {sense.examples.length > 0 && (
                            <div className="space-y-1.5 pl-3 border-l-2 border-[var(--primary)] bg-[var(--surface-2)]/60 rounded-r-xl py-2 pr-3">
                              {sense.examples.map((ex, exIdx) => (
                                <p key={exIdx} className="text-sm italic text-[var(--text)]">
                                  &ldquo;{ex.en}&rdquo;
                                </p>
                              ))}
                            </div>
                          )}

                          {sense.synonyms.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-1">
                              <span className="text-xs text-[var(--text-muted)] mr-1">Đồng nghĩa:</span>
                              {sense.synonyms.map((syn) => (
                                <button
                                  key={syn}
                                  type="button"
                                  onClick={() => onSearchWord(syn)}
                                  className="px-2.5 py-0.5 rounded-full bg-[var(--lavender)] hover:bg-[var(--lavender-deep)] text-[var(--text)] text-xs font-semibold transition-colors"
                                >
                                  {syn}
                                </button>
                              ))}
                            </div>
                          )}

                          <div className="pt-1">
                            <button
                              type="button"
                              onClick={() => handleExplainAi(aiKey)}
                              disabled={aiExplainLoading[aiKey]}
                              data-loading={aiExplainLoading[aiKey] ? 'true' : undefined}
                              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold transition-colors ${
                                aiExplainLoading[aiKey]
                                  ? 'bg-[var(--peach)] text-[var(--text)]'
                                  : 'app-surface-2 hover:bg-[var(--peach)] text-[var(--text)]'
                              }`}
                            >
                              <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
                              {aiExplainLoading[aiKey] ? 'Đang giải thích...' : 'Giải thích bằng AI'}
                            </button>
                          </div>

                          {aiExplanations[aiKey] && (
                            <div className="mt-2 p-3.5 rounded-[16px] app-surface-2 space-y-2 text-sm">
                              <p className="text-xs font-medium text-[var(--text-muted)]">
                                Nội dung do AI tạo ({aiExplanations[aiKey].provider || 'AI'})
                              </p>
                              <p className="font-semibold">{aiExplanations[aiKey].simple}</p>
                              <p>{aiExplanations[aiKey].vi}</p>
                              {aiExplanations[aiKey].examples?.map((ex, i) => (
                                <div key={i} className="pt-1">
                                  <p className="italic">{ex.en}</p>
                                  <p className="text-xs text-[var(--text-muted)]">{ex.vi}</p>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>
          ))}

          {/* More AI examples */}
          <div className="pt-2 border-t border-[var(--border)] space-y-3">
            <button
              type="button"
              onClick={handleMoreExamples}
              disabled={extraExLoading}
              data-loading={extraExLoading ? 'true' : undefined}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-semibold transition-colors ${
                extraExLoading
                  ? 'bg-[var(--peach)] text-[var(--text)]'
                  : 'bg-[var(--sky)] hover:bg-[var(--sky-deep)] text-[var(--text)]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
              {extraExLoading ? 'Đang tạo ví dụ...' : 'Thêm ví dụ'}
            </button>

            {extraExamples.length > 0 && (
              <div className="p-4 rounded-[16px] app-surface-2 space-y-2.5">
                <p className="text-xs font-medium text-[var(--text-muted)]">Nội dung do AI tạo — Ví dụ mở rộng</p>
                {extraExamples.map((ex, i) => (
                  <div key={i} className="text-sm">
                    <p className="font-medium">{ex.en}</p>
                    <p className="text-[var(--text-muted)]">{ex.vi}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {renderSourceFooter(enData.sources)}
        </div>
      )}

      {/* EN-VI Result */}
      {mode === 'vi' && viData && (
        <div className="mt-6 space-y-5">
          {viData.senses.length === 0 ? (
            <div className="space-y-3">
              <p className="text-sm text-[var(--text-muted)]">Chưa có nghĩa tiếng Việt cho từ này.</p>
              <button
                type="button"
                onClick={() => handleExplainAi('global')}
                disabled={aiExplainLoading['global']}
                data-loading={aiExplainLoading['global'] ? 'true' : undefined}
                className={`px-4 py-2 rounded-full text-sm font-semibold inline-flex items-center gap-2 transition-colors ${
                  aiExplainLoading['global']
                    ? 'bg-[var(--accent)] text-[var(--accent-text)]'
                    : 'bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)]'
                }`}
              >
                <Sparkles className="w-4 h-4" strokeWidth={1.75} />
                {aiExplainLoading['global'] ? 'Đang hỏi AI...' : 'Hỏi AI'}
              </button>
            </div>
          ) : (
            <ol className="space-y-4">
              {viData.senses.map((sense, idx) => (
                <li key={idx} className="pb-3 border-b border-[var(--border)]/60 last:border-b-0 space-y-2">
                  {sense.partOfSpeech && (
                    <span className={`inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold ${getPosClass(sense.partOfSpeech)}`}>
                      {sense.partOfSpeech}
                    </span>
                  )}
                  <p className="text-base font-bold leading-relaxed">{sense.meaningVi}</p>
                  {sense.examples.length > 0 && (
                    <div className="space-y-2 pl-3 border-l-2 border-[var(--mint)] bg-[var(--surface-2)]/60 rounded-r-xl py-2 pr-3">
                      {sense.examples.map((ex, exIdx) => (
                        <div key={exIdx} className="text-sm">
                          {ex.en && <p className="font-medium">{ex.en}</p>}
                          {ex.vi && <p className="text-[var(--text-muted)]">{ex.vi}</p>}
                        </div>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ol>
          )}

          <div className="pt-2 border-t border-[var(--border)] flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => handleExplainAi('global')}
              disabled={aiExplainLoading['global']}
              data-loading={aiExplainLoading['global'] ? 'true' : undefined}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                aiExplainLoading['global']
                  ? 'bg-[var(--peach)] text-[var(--text)]'
                  : 'app-surface-2 hover:bg-[var(--peach)] text-[var(--text)]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
              {aiExplainLoading['global'] ? 'Đang giải thích...' : 'Giải thích bằng AI'}
            </button>
            <button
              type="button"
              onClick={handleMoreExamples}
              disabled={extraExLoading}
              data-loading={extraExLoading ? 'true' : undefined}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                extraExLoading
                  ? 'bg-[var(--peach)] text-[var(--text)]'
                  : 'bg-[var(--sky)] hover:bg-[var(--sky-deep)] text-[var(--text)]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
              {extraExLoading ? 'Đang tạo...' : 'Thêm ví dụ'}
            </button>
          </div>

          {aiExplanations['global'] && (
            <div className="p-4 rounded-[16px] app-surface-2 space-y-2 text-sm">
              <p className="text-xs font-medium text-[var(--text-muted)]">
                Nội dung do AI tạo ({aiExplanations['global'].provider || 'AI'})
              </p>
              <p className="font-semibold">{aiExplanations['global'].simple}</p>
              <p>{aiExplanations['global'].vi}</p>
              {aiExplanations['global'].examples?.map((ex, i) => (
                <div key={i} className="pt-1">
                  <p className="italic">{ex.en}</p>
                  <p className="text-xs text-[var(--text-muted)]">{ex.vi}</p>
                </div>
              ))}
            </div>
          )}

          {extraExamples.length > 0 && (
            <div className="p-4 rounded-[16px] app-surface-2 space-y-2.5">
              <p className="text-xs font-medium text-[var(--text-muted)]">Nội dung do AI tạo — Ví dụ mở rộng</p>
              {extraExamples.map((ex, i) => (
                <div key={i} className="text-sm">
                  <p className="font-medium">{ex.en}</p>
                  <p className="text-[var(--text-muted)]">{ex.vi}</p>
                </div>
              ))}
            </div>
          )}

          {renderSourceFooter(viData.sources)}
        </div>
      )}

      {showListModal && (
        <AddToListModal
          word={headword}
          defaultMeaningVi={defaultMeaning}
          onClose={() => setShowListModal(false)}
        />
      )}
    </article>
  );
}
