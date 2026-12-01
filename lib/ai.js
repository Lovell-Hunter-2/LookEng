import { fetchWithTimeout } from './http.js';

const DEFAULT_CHAIN = ['gemini', 'groq', 'openrouter'];

export function getConfiguredAiProviders() {
  const configured = [];
  if (process.env.GEMINI_API_KEY?.trim()) configured.push('gemini');
  if (process.env.GROQ_API_KEY?.trim()) configured.push('groq');
  if (process.env.OPENROUTER_API_KEY?.trim()) configured.push('openrouter');
  return configured;
}

export function buildPrompts(task, input) {
  switch (task) {
    case 'explain_word': {
      const word = typeof input === 'string' ? input.trim() : String(input?.word || '').trim();
      return {
        isJson: true,
        systemPrompt:
          'You are an expert English tutor for Vietnamese learners. Return valid JSON ONLY with no markdown fences or extra text. Schema: {"simple": string (short A2-level English definition), "vi": string (Vietnamese explanation of usage and nuance, 2 to 4 sentences), "examples": [{"en": string, "vi": string}] (exactly 3 items)}.',
        userPrompt: `Explain the English word or phrase: "${word}"`,
        messages: [{ role: 'user', content: `Explain the English word or phrase: "${word}"` }],
      };
    }

    case 'more_examples': {
      const word = typeof input === 'string' ? input.trim() : String(input?.word || '').trim();
      return {
        isJson: true,
        systemPrompt:
          'You are an expert English tutor for Vietnamese learners. Return valid JSON ONLY with no markdown fences or extra text. Schema: {"examples": [{"en": string, "vi": string}] (exactly 5 natural, practical sentence pairs)}.',
        userPrompt: `Provide 5 practical bilingual example sentences using: "${word}"`,
        messages: [{ role: 'user', content: `Provide 5 practical bilingual example sentences using: "${word}"` }],
      };
    }

    case 'grammar_topic': {
      const title = typeof input === 'string' ? input.trim() : String(input?.title || '').trim();
      return {
        isJson: true,
        systemPrompt:
          'You are a Vietnamese English-grammar author. Return valid JSON ONLY with no markdown fences or extra text. Schema: {"summary": string, "sections": [{"heading": string, "body": string, "formulas": [string], "examples": [{"en": string, "vi": string}], "commonMistakes": [string]}]} with 3 to 6 sections. Write explanations and common mistakes clearly in Vietnamese for Vietnamese learners.',
        userPrompt: `Write a complete, clear grammar lesson in Vietnamese for the topic: "${title}"`,
        messages: [
          {
            role: 'user',
            content: `Write a complete, clear grammar lesson in Vietnamese for the topic: "${title}"`,
          },
        ],
      };
    }

    case 'story': {
      const category = String(input?.category || 'Truyện ngắn').trim();
      const theme = String(input?.theme || '').trim();
      const themeNote = theme ? ` Theme: "${theme}".` : '';
      return {
        isJson: true,
        systemPrompt:
          'You are a creative bilingual writer for Vietnamese English learners. Return valid JSON ONLY with no markdown fences or extra text. Write an original piece (never copy any existing copyrighted text). Schema: {"title": string, "paragraphs": [{"en": string, "vi": string}]} with 6 to 12 paragraphs.',
        userPrompt: `Write an original bilingual English-Vietnamese text in category "${category}".${themeNote}`,
        messages: [
          {
            role: 'user',
            content: `Write an original bilingual English-Vietnamese text in category "${category}".${themeNote}`,
          },
        ],
      };
    }

    case 'translate': {
      const text = String(input?.text || '').trim();
      const direction = String(input?.direction || 'en-vi');
      const dirDesc =
        direction === 'vi-en'
          ? 'Vietnamese to natural, accurate English'
          : 'English to natural, accurate Vietnamese';
      return {
        isJson: true,
        systemPrompt:
          'You are a professional bilingual translator (English <-> Vietnamese). Return valid JSON ONLY with no markdown fences or extra text. Split by paragraphs and translate each paragraph accurately. Schema: {"paragraphs": [{"source": string, "target": string}]}. Keep one pair per input paragraph.',
        userPrompt: `Translate the following text from ${dirDesc}:\n\n${text}`,
        messages: [
          {
            role: 'user',
            content: `Translate the following text from ${dirDesc}:\n\n${text}`,
          },
        ],
      };
    }

    case 'quote_vocab': {
      const en = String(input?.en || '').trim();
      return {
        isJson: true,
        systemPrompt:
          'You are an English vocabulary teacher for Vietnamese learners. Return valid JSON ONLY with no markdown fences or extra text. Pick 5 to 8 key English words from the quote and explain them. Schema: {"vocab": [{"word": string, "ipa": string, "pos": string, "vi": string}]}.',
        userPrompt: `Extract 5 to 8 key vocabulary words with IPA, part of speech, and Vietnamese meaning from this quote: "${en}"`,
        messages: [
          {
            role: 'user',
            content: `Extract 5 to 8 key vocabulary words with IPA, part of speech, and Vietnamese meaning from this quote: "${en}"`,
          },
        ],
      };
    }

    case 'generate_quote': {
      const theme = String(input?.theme || 'learning and perseverance').trim();
      return {
        isJson: true,
        systemPrompt:
          'You are an educational writer creating original motivational English sentences for learners. NEVER attribute the sentence to any real person or historical figure. Return valid JSON ONLY with no markdown fences or extra text. Schema: {"en": string, "vi": string, "vocab": [{"word": string, "ipa": string, "pos": string, "vi": string}] (5 to 7 key words from the sentence)}.',
        userPrompt: `Write one original, memorable English learning quote about "${theme}" with its Vietnamese translation and 5-7 vocabulary entries.`,
        messages: [
          {
            role: 'user',
            content: `Write one original, memorable English learning quote about "${theme}" with its Vietnamese translation and 5-7 vocabulary entries.`,
          },
        ],
      };
    }

    case 'chat': {
      const rawMessages = Array.isArray(input?.messages) ? input.messages : [];
      const sanitized = rawMessages
        .slice(-20)
        .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
        .map((m) => ({
          role: m.role,
          content: m.content.slice(0, 2000),
        }));
      return {
        isJson: false,
        systemPrompt:
          'Bạn là một gia sư tiếng Anh thân thiện cho người Việt. Hãy trả lời bằng tiếng Việt là chính, giải thích dễ hiểu và luôn kèm theo ví dụ tiếng Anh thực tế kèm nghĩa tiếng Việt.',
        userPrompt: sanitized[sanitized.length - 1]?.content || 'Xin chào',
        messages: sanitized.length > 0 ? sanitized : [{ role: 'user', content: 'Xin chào' }],
      };
    }

    default:
      return null;
  }
}

export function extractJsonFromAiText(rawText) {
  if (typeof rawText !== 'string') return null;
  const cleaned = rawText
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    return null;
  }
  const slice = cleaned.slice(firstBrace, lastBrace + 1);
  try {
    return JSON.parse(slice);
  } catch {
    return null;
  }
}

async function callGemini({ systemPrompt, messages }) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new Error('missing_key');
  const model = 'gemini-2.0-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent`;

  const contents = messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  const res = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents,
        systemInstruction: { parts: [{ text: systemPrompt }] },
        generationConfig: {
          temperature: 0.7,
          maxOutputTokens: 1500,
        },
      }),
    },
    18000
  );

  if (!res.ok) {
    throw new Error(`gemini_http_${res.status}`);
  }
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('gemini_empty');
  }
  return text;
}

async function callGroq({ systemPrompt, messages }) {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) throw new Error('missing_key');
  const model = 'llama-3.3-70b-versatile';

  const res = await fetchWithTimeout(
    'https://api.groq.com/openai/v1/chat/completions',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: systemPrompt }, ...messages],
        temperature: 0.7,
        max_tokens: 1500,
      }),
    },
    18000
  );

  if (!res.ok) {
    throw new Error(`groq_http_${res.status}`);
  }
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('groq_empty');
  }
  return text;
}

async function callOpenRouter({ systemPrompt, messages }) {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) throw new Error('missing_key');
  const model = 'openrouter/auto';

  const res = await fetchWithTimeout(
    'https://openrouter.ai/api/v1/chat/completions',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'HTTP-Referer': process.env.APP_URL || 'https://lookeng.local',
        'X-Title': 'LookEng',
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: systemPrompt }, ...messages],
        temperature: 0.7,
        max_tokens: 1500,
      }),
    },
    18000
  );

  if (!res.ok) {
    throw new Error(`openrouter_http_${res.status}`);
  }
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('openrouter_empty');
  }
  return text;
}

const PROVIDER_CALLERS = {
  gemini: callGemini,
  groq: callGroq,
  openrouter: callOpenRouter,
};

export async function runAiTask({ task, input, preferredProvider, providerOrder }) {
  const prompts = buildPrompts(task, input);
  if (!prompts) {
    return { status: 400, body: { error: 'invalid_task' } };
  }

  const configured = getConfiguredAiProviders();
  if (configured.length === 0) {
    return { status: 503, body: { error: 'ai_unavailable' } };
  }

  const baseOrder = Array.isArray(providerOrder) && providerOrder.length > 0
    ? providerOrder.filter((p) => DEFAULT_CHAIN.includes(p))
    : DEFAULT_CHAIN;

  const order = [];
  if (preferredProvider && configured.includes(preferredProvider)) {
    order.push(preferredProvider);
  }
  for (const p of baseOrder) {
    if (configured.includes(p) && !order.includes(p)) {
      order.push(p);
    }
  }
  for (const p of configured) {
    if (!order.includes(p)) order.push(p);
  }

  let sawBadOutput = false;

  for (const provider of order) {
    const caller = PROVIDER_CALLERS[provider];
    if (!caller) continue;
    try {
      const rawText = await caller(prompts);
      if (prompts.isJson) {
        const parsed = extractJsonFromAiText(rawText);
        if (!parsed) {
          sawBadOutput = true;
          continue;
        }
        return {
          status: 200,
          body: {
            ...parsed,
            provider,
          },
        };
      } else {
        return {
          status: 200,
          body: {
            text: rawText.trim(),
            provider,
          },
        };
      }
    } catch {
      continue;
    }
  }

  if (sawBadOutput) {
    return { status: 502, body: { error: 'bad_ai_output' } };
  }

  return { status: 503, body: { error: 'ai_unavailable' } };
}
