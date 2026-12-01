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

async function fetchJson<T>(url: string, init?: RequestInit): Promise<ApiResult<T>> {
  if (isOfflineNow()) {
    return { ok: false, reason: 'offline' };
  }

  try {
    const res = await fetch(url, init);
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
  }
}

export async function lookupEnglish(word: string): Promise<ApiResult<EnLookupResponse>> {
  return fetchJson<EnLookupResponse>(`/api/en/${encodeURIComponent(word)}`);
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

  return fetchJson<T>('/api/ai', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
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
