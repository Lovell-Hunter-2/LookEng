import type {
  AiExplainWord,
  AiMoreExamples,
  AiProvider,
  EnLookupResponse,
  GrammarContent,
  QuoteItem,
  QuoteVocabEntry,
  ServerHealth,
  StoryParagraph,
  TranslationParagraph,
  ViLookupResponse,
} from '../types';

export type ApiResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      reason: 'not_found' | 'offline' | 'unavailable' | 'rate_limited' | 'bad_output' | 'not_configured';
      suggestions?: string[];
    };

function isOfflineNow(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

async function fetchJson<T>(
  url: string,
  init?: RequestInit,
  timeoutMs = 10000
): Promise<ApiResult<T>> {
  if (isOfflineNow()) {
    return { ok: false, reason: 'offline' };
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller && timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const res = await fetch(url, {
      ...init,
      signal: init?.signal ?? controller?.signal,
    });
    if (res.status === 404) {
      const body = await res.json().catch(() => ({}));
      return {
        ok: false,
        reason: 'not_found',
        suggestions: Array.isArray(body?.suggestions) ? body.suggestions : [],
      };
    }
    if (res.status === 429) {
      return { ok: false, reason: 'rate_limited' };
    }
    if (res.status === 502) {
      return { ok: false, reason: 'bad_output' };
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      if (body?.error === 'not_configured') {
        return { ok: false, reason: 'not_configured' };
      }
      return { ok: false, reason: 'unavailable' };
    }
    const data = (await res.json()) as T;
    return { ok: true, data };
  } catch {
    return { ok: false, reason: isOfflineNow() ? 'offline' : 'unavailable' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function fixUrlProtocol(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
  return null;
}

async function fetchDirectDictionaryApi(word: string): Promise<ApiResult<EnLookupResponse>> {
  if (isOfflineNow()) return { ok: false, reason: 'offline' };
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 7000) : null;
  try {
    const res = await fetch(
      `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`,
      {
        headers: { Accept: 'application/json' },
        signal: controller?.signal,
      }
    );
    if (res.status === 404) {
      return { ok: false, reason: 'not_found', suggestions: [] };
    }
    if (!res.ok) {
      return { ok: false, reason: 'unavailable' };
    }
    const raw = (await res.json()) as Array<Record<string, unknown>>;
    if (!Array.isArray(raw) || raw.length === 0) {
      return { ok: false, reason: 'not_found', suggestions: [] };
    }

    let globalUkIpa: string | null = null;
    let globalUkAudio: string | null = null;
    let globalUsIpa: string | null = null;
    let globalUsAudio: string | null = null;

    for (const item of raw) {
      const phonetics = Array.isArray(item.phonetics) ? item.phonetics : [];
      for (const p of phonetics as Array<{ audio?: unknown; text?: unknown }>) {
        const audio = fixUrlProtocol(p.audio);
        const text = typeof p.text === 'string' && p.text.trim() ? p.text.trim() : null;
        if (audio) {
          if (audio.includes('-uk') || audio.includes('/uk')) {
            if (!globalUkAudio) globalUkAudio = audio;
            if (text && !globalUkIpa) globalUkIpa = text;
          } else if (audio.includes('-us') || audio.includes('/us')) {
            if (!globalUsAudio) globalUsAudio = audio;
            if (text && !globalUsIpa) globalUsIpa = text;
          } else {
            if (!globalUsAudio) globalUsAudio = audio;
            if (!globalUkAudio) globalUkAudio = audio;
          }
        }
        if (text) {
          if (!globalUkIpa) globalUkIpa = text;
          if (!globalUsIpa) globalUsIpa = text;
        }
      }
      if (typeof item.phonetic === 'string' && item.phonetic.trim()) {
        if (!globalUkIpa) globalUkIpa = item.phonetic.trim();
        if (!globalUsIpa) globalUsIpa = item.phonetic.trim();
      }
    }

    const entries: EnLookupResponse['entries'] = [];
    for (const item of raw) {
      const meanings = Array.isArray(item.meanings) ? item.meanings : [];
      for (const meaning of meanings as Array<{
        partOfSpeech?: unknown;
        synonyms?: unknown[];
        definitions?: Array<{
          definition?: unknown;
          example?: unknown;
          synonyms?: unknown[];
        }>;
      }>) {
        const partOfSpeech =
          typeof meaning.partOfSpeech === 'string' ? meaning.partOfSpeech.toLowerCase() : 'other';
        const meaningSynonyms = Array.isArray(meaning.synonyms)
          ? meaning.synonyms.filter((s): s is string => typeof s === 'string').slice(0, 8)
          : [];
        const senses: EnLookupResponse['entries'][number]['senses'] = [];
        for (const def of meaning.definitions || []) {
          if (typeof def.definition !== 'string' || !def.definition.trim()) continue;
          const examples =
            typeof def.example === 'string' && def.example.trim()
              ? [{ en: def.example.trim(), vi: null }]
              : [];
          const defSyns = Array.isArray(def.synonyms)
            ? def.synonyms.filter((s): s is string => typeof s === 'string')
            : [];
          senses.push({
            definition: def.definition.trim(),
            examples,
            synonyms: Array.from(new Set([...defSyns, ...meaningSynonyms])).slice(0, 6),
            labels: [],
          });
        }
        if (senses.length > 0) {
          entries.push({
            partOfSpeech,
            pronunciations: {
              uk: { ipa: globalUkIpa, audio: globalUkAudio },
              us: { ipa: globalUsIpa, audio: globalUsAudio },
            },
            senses,
          });
        }
      }
    }

    if (entries.length === 0) {
      return { ok: false, reason: 'not_found', suggestions: [] };
    }

    return {
      ok: true,
      data: {
        word,
        entries,
        sources: [
          {
            name: 'Free Dictionary API',
            url: 'https://dictionaryapi.dev',
            license: 'CC BY-SA 3.0 / Wiktionary',
          },
        ],
      },
    };
  } catch {
    return { ok: false, reason: isOfflineNow() ? 'offline' : 'unavailable' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function lookupEnglish(word: string): Promise<ApiResult<EnLookupResponse>> {
  // Call Free Dictionary API directly from the user's browser first so Vercel's shared
  // serverless IPs never trigger dictionaryapi.dev rate limits / Cloudflare blocks.
  const directRes = await fetchDirectDictionaryApi(word);
  if (directRes.ok) {
    return directRes;
  }

  // Fallback to server proxy (/api/en/[word] -> dictionaryapi.dev + Wiktionary EN)
  const serverRes = await fetchJson<EnLookupResponse>(`/api/en/${encodeURIComponent(word)}`);
  if (serverRes.ok) {
    return serverRes;
  }

  return directRes.reason === 'not_found' && serverRes.reason === 'not_found'
    ? directRes
    : serverRes.reason === 'offline'
      ? serverRes
      : directRes;
}

export async function lookupVietnamese(word: string): Promise<ApiResult<ViLookupResponse>> {
  return fetchJson<ViLookupResponse>(`/api/vi/${encodeURIComponent(word)}`);
}

export async function fetchHealth(): Promise<ApiResult<ServerHealth>> {
  return fetchJson<ServerHealth>('/api/health');
}

export async function callAiTask<T>(
  task: string,
  input: unknown,
  options?: { provider?: AiProvider | 'auto'; providerOrder?: AiProvider[] }
): Promise<ApiResult<T>> {
  const payload: Record<string, unknown> = {
    task,
    input,
    lang: 'vi',
  };
  if (options?.provider && options.provider !== 'auto') {
    payload.provider = options.provider;
  }
  if (options?.providerOrder) {
    payload.providerOrder = options.providerOrder;
  }

  return fetchJson<T>(
    '/api/ai',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    30000
  );
}

export async function aiExplainWord(
  word: string,
  providerOrder?: AiProvider[]
): Promise<ApiResult<AiExplainWord>> {
  return callAiTask<AiExplainWord>('explain_word', word, { providerOrder });
}

export async function aiMoreExamples(
  word: string,
  providerOrder?: AiProvider[]
): Promise<ApiResult<AiMoreExamples>> {
  return callAiTask<AiMoreExamples>('more_examples', word, { providerOrder });
}

export async function aiGrammarTopic(
  title: string,
  providerOrder?: AiProvider[]
): Promise<ApiResult<GrammarContent>> {
  return callAiTask<GrammarContent>('grammar_topic', title, { providerOrder });
}

export async function aiGenerateStory(
  category: string,
  theme?: string,
  providerOrder?: AiProvider[]
): Promise<ApiResult<{ title: string; paragraphs: StoryParagraph[]; provider?: string }>> {
  return callAiTask('story', { category, theme }, { providerOrder });
}

export async function standardTranslateText(
  text: string,
  direction: 'en-vi' | 'vi-en'
): Promise<ApiResult<{ paragraphs: TranslationParagraph[]; provider?: string }>> {
  return fetchJson('/api/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, direction }),
  });
}

export async function aiTranslateText(
  text: string,
  direction: 'en-vi' | 'vi-en',
  providerOrder?: AiProvider[]
): Promise<ApiResult<{ paragraphs: TranslationParagraph[]; provider?: string }>> {
  return callAiTask('translate', { text, direction }, { providerOrder });
}

export async function aiQuoteVocab(
  en: string,
  providerOrder?: AiProvider[]
): Promise<ApiResult<{ vocab: QuoteVocabEntry[]; provider?: string }>> {
  return callAiTask('quote_vocab', { en }, { providerOrder });
}

export async function aiGenerateQuote(
  theme?: string,
  providerOrder?: AiProvider[]
): Promise<ApiResult<Omit<QuoteItem, 'id' | 'author'> & { provider?: string }>> {
  return callAiTask('generate_quote', { theme }, { providerOrder });
}

export async function aiChat(
  messages: Array<{ role: 'user' | 'assistant'; content: string }>,
  provider: AiProvider | 'auto' = 'auto',
  providerOrder?: AiProvider[]
): Promise<ApiResult<{ text: string; provider?: string }>> {
  return callAiTask('chat', { messages }, { provider, providerOrder });
}
