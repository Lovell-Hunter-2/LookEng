import React from 'react';
import { AlertTriangle, Home, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let readable = 'Đã xảy ra sự cố không mong muốn trong giao diện.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string };
      if (parsed && parsed.error) {
        readable = `Lỗi thao tác dữ liệu (${parsed.operationType || 'firebase'}): ${parsed.error}`;
      }
    } catch {
      if (error.message && error.message.length < 220) {
        readable = error.message;
      }
    }
    return { hasError: true, message: readable };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('LookEng ErrorBoundary caught error:', error, info.componentStack);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-[var(--bg)] text-[var(--text)] flex items-center justify-center p-4">
        <div className="app-card max-w-md w-full p-6 space-y-4 text-center">
          <div className="w-12 h-12 rounded-full bg-[var(--danger)] text-[var(--danger-text)] flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6" strokeWidth={1.75} />
          </div>
          <h1 className="font-display text-xl font-extrabold">Ứng dụng gặp sự cố tạm thời</h1>
          <p className="text-sm text-[var(--text-muted)] break-words">{this.state.message}</p>
          <div className="flex items-center justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)] text-xs font-bold inline-flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Tải lại ứng dụng
            </button>
            <button
              type="button"
              onClick={() => {
                window.location.hash = '#/';
                this.setState({ hasError: false, message: '' });
              }}
              className="px-4 py-2 rounded-full app-surface-2 text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Home className="w-3.5 h-3.5" />
              Về trang chủ
            </button>
          </div>
        </div>
      </div>
    );
  }
}
