import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Send, Sparkles, Trash2, WifiOff } from 'lucide-react';
import { aiChat } from '../services/api';
import { useApp } from '../store/useApp';
import type { AiProvider } from '../types';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  provider?: string;
}

const QUICK_PROMPTS = [
  'Giải thích thì hiện tại hoàn thành',
  'Cho tôi 5 câu ví dụ',
  'Sửa lỗi câu này',
];

const PROVIDER_LABELS: Record<AiProvider | 'auto', string> = {
  auto: 'Tự động',
  gemini: 'Gemini',
  groq: 'Groq',
  openrouter: 'OpenRouter',
};

export function AiChatPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const isOnline = useApp((s) => s.isOnline);
  const aiOrder = useApp((s) => s.aiOrder);
  const pushToast = useApp((s) => s.pushToast);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [provider, setProvider] = useState<AiProvider | 'auto'>('auto');
  const [loading, setLoading] = useState(false);

  const endRef = useRef<HTMLDivElement | null>(null);
  const handledPromptRef = useRef<string | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  const sendMessage = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || loading) return;

    if (!navigator.onLine || !isOnline) {
      pushToast('Hỏi AI cần kết nối mạng', 'danger');
      return;
    }

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: text,
    };

    const nextHistory = [...messages, userMsg].slice(-30);
    setMessages(nextHistory);
    setInput('');
    setLoading(true);

    const res = await aiChat(
      nextHistory.map((m) => ({ role: m.role, content: m.content })),
      provider,
      aiOrder
    );

    if (res.ok) {
      const assistantMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: res.data.text,
        provider: res.data.provider,
      };
      setMessages((prev) => [...prev, assistantMsg].slice(-30));
    } else {
      const msg =
        res.reason === 'rate_limited'
          ? 'Bạn đang hỏi hơi nhanh, vui lòng đợi một lát rồi thử lại.'
          : res.reason === 'offline'
            ? 'Mất kết nối mạng.'
            : 'Chưa kết nối được dịch vụ AI lúc này.';
      pushToast(msg, 'danger');
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          content: `Xin lỗi, hiện không nhận được phản hồi: ${msg}`,
        },
      ]);
    }
    setLoading(false);
  };

  useEffect(() => {
    const promptParam = searchParams.get('prompt');
    if (promptParam && promptParam !== handledPromptRef.current) {
      handledPromptRef.current = promptParam;
      const next = new URLSearchParams(searchParams);
      next.delete('prompt');
      setSearchParams(next, { replace: true });
      if (navigator.onLine && isOnline) {
        void sendMessage(promptParam);
      } else {
        setInput(promptParam);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  return (
    <div className="mx-auto w-full max-w-[780px] flex flex-col gap-4 h-[calc(100vh-11rem)] lg:h-[calc(100vh-7.5rem)]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold">Hỏi AI</h1>
          <p className="text-sm text-[var(--text-muted)]">
            Gia sư tiếng Anh trực tiếp — giải thích, sửa câu và tạo ví dụ.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="ai-provider-select" className="sr-only">
            Chọn dịch vụ AI
          </label>
          <select
            id="ai-provider-select"
            value={provider}
            onChange={(e) => setProvider(e.target.value as AiProvider | 'auto')}
            className="px-3.5 py-2 rounded-[16px] bg-[var(--surface)] border border-[var(--border)] text-xs font-semibold"
          >
            {(Object.keys(PROVIDER_LABELS) as Array<AiProvider | 'auto'>).map((key) => (
              <option key={key} value={key}>
                AI: {PROVIDER_LABELS[key]}
              </option>
            ))}
          </select>

          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => setMessages([])}
              className="px-3.5 py-2 rounded-full app-surface-2 hover:bg-[var(--danger)]/35 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              Xóa cuộc trò chuyện
            </button>
          )}
        </div>
      </div>

      {!isOnline && (
        <div className="rounded-[16px] border border-[#E2C56B] shadow-[var(--shadow-card)] p-3.5 bg-[var(--butter)] text-[var(--text)] flex items-center gap-2 text-sm font-semibold">
          <WifiOff className="w-4 h-4 shrink-0" strokeWidth={1.75} />
          <span>Hỏi AI cần kết nối mạng.</span>
        </div>
      )}

      {/* Quick prompts */}
      <div className="flex flex-wrap gap-2">
        {QUICK_PROMPTS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={!isOnline || loading}
            onClick={() => {
              if (q === 'Sửa lỗi câu này') {
                setInput('Hãy sửa lỗi ngữ pháp và giải thích câu này giúp tôi: ');
              } else {
                void sendMessage(q);
              }
            }}
            className="px-3.5 py-2 rounded-full app-surface-2 hover:bg-[var(--lavender)] text-[var(--text)] text-xs font-semibold transition-colors"
          >
            {q}
          </button>
        ))}
      </div>

      {/* Messages area */}
      <div className="flex-1 overflow-y-auto app-card p-4 space-y-3">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 py-8 space-y-2">
            <Sparkles className="w-7 h-7 text-[var(--text-muted)]" strokeWidth={1.75} />
            <p className="font-display font-bold text-base">Bạn muốn hỏi gì về tiếng Anh?</p>
            <p className="text-sm text-[var(--text-muted)] max-w-md">
              Chọn gợi ý phía trên hoặc nhập câu hỏi bên dưới. Lưu tối đa 30 tin nhắn gần nhất
              trong phiên hiện tại.
            </p>
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-[85%] rounded-[16px] px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                  m.role === 'user'
                    ? 'bg-[var(--primary)] text-[var(--primary-text)] font-medium rounded-br-sm'
                    : 'app-surface-2 text-[var(--text)] rounded-bl-sm'
                }`}
              >
                <p>{m.content}</p>
                {m.provider && (
                  <p
                    className={`mt-1.5 text-[11px] font-semibold uppercase ${
                      m.role === 'user' ? 'text-[var(--text)]' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {m.provider}
                  </p>
                )}
              </div>
            </div>
          ))
        )}

        {loading && (
          <div className="flex justify-start">
            <div className="rounded-[16px] px-4 py-3 bg-[var(--accent)] text-[var(--accent-text)] text-sm font-medium animate-pulse">
              Đang suy nghĩ...
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {/* Bottom Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage(input);
        }}
        className="flex items-center gap-2"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={!isOnline || loading}
          placeholder={isOnline ? 'Nhập câu hỏi tiếng Anh hoặc câu cần sửa...' : 'Cần kết nối mạng'}
          aria-label="Nhập câu hỏi cho AI"
          className="app-input flex-1 min-h-[48px] px-4 text-sm"
        />
        <button
          type="submit"
          disabled={!isOnline || loading || !input.trim()}
          data-loading={loading ? 'true' : undefined}
          aria-label="Gửi tin nhắn"
          className={`min-h-[48px] px-5 rounded-full font-bold text-sm inline-flex items-center gap-1.5 transition-colors ${
            loading
              ? 'bg-[var(--accent)] text-[var(--accent-text)]'
              : 'bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)]'
          }`}
        >
          <Send className="w-4 h-4" strokeWidth={1.75} />
          <span className="hidden sm:inline">Gửi</span>
        </button>
      </form>
    </div>
  );
}
