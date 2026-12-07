import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, FileText, Globe, Mail, ShieldCheck } from 'lucide-react';
import {
  PRIVACY_POLICY_CONTENT,
  type LegalLanguage,
} from '../data/legalContent';

export function PrivacyPolicyPage() {
  const [searchParams] = useSearchParams();
  const initialLang: LegalLanguage = searchParams.get('lang') === 'en' ? 'en' : 'vi';
  const [lang, setLang] = useState<LegalLanguage>(initialLang);

  const doc = PRIVACY_POLICY_CONTENT[lang];

  return (
    <div className="mx-auto w-full max-w-[820px] space-y-5">
      {/* Header Card */}
      <header className="app-card p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-[14px] bg-[var(--mint)] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-6 h-6 text-[var(--primary-text)]" strokeWidth={1.75} />
            </div>
            <div>
              <p className="text-xs font-bold uppercase tracking-wide text-[var(--text-muted)]">
                {doc.appName}
              </p>
              <h1 className="font-display text-2xl sm:text-3xl font-extrabold">{doc.title}</h1>
              <p className="text-xs sm:text-sm text-[var(--text-muted)] mt-0.5">{doc.subtitle}</p>
            </div>
          </div>

          <div
            className="inline-flex rounded-full p-1 app-surface-2 shrink-0"
            role="group"
            aria-label="Ngôn ngữ tài liệu"
          >
            <button
              type="button"
              onClick={() => setLang('vi')}
              className={`px-3 py-1 rounded-full text-xs font-bold transition-colors ${
                lang === 'vi'
                  ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              Tiếng Việt
            </button>
            <button
              type="button"
              onClick={() => setLang('en')}
              className={`px-3 py-1 rounded-full text-xs font-bold transition-colors ${
                lang === 'en'
                  ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              English
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-muted)] pt-1 border-t border-[var(--border)]">
          <span>
            {lang === 'vi' ? 'Ngày hiệu lực:' : 'Effective Date:'}{' '}
            <strong className="text-[var(--text)]">{doc.effectiveDate}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {lang === 'vi' ? 'Cập nhật lần cuối:' : 'Last Updated:'}{' '}
            <strong className="text-[var(--text)]">{doc.lastUpdated}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <a
            href={`mailto:${doc.contactEmail}`}
            className="inline-flex items-center gap-1 font-semibold text-[var(--text)] underline"
          >
            <Mail className="w-3.5 h-3.5" />
            {doc.contactEmail}
          </a>
        </div>

        {/* Highlights */}
        <div className="p-4 rounded-[16px] app-surface-2 space-y-2">
          <p className="text-xs font-bold text-[var(--text)]">
            {lang === 'vi' ? 'Tóm tắt cam kết bảo mật' : 'Privacy Highlights'}
          </p>
          <ul className="space-y-1.5">
            {doc.summaryPoints.map((point) => (
              <li key={point} className="flex items-start gap-2 text-xs text-[var(--text-muted)]">
                <CheckCircle2
                  className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0 mt-0.5"
                  strokeWidth={2}
                />
                <span>{point}</span>
              </li>
            ))}
          </ul>
        </div>
      </header>

      {/* Sections */}
      <article className="app-card p-6 space-y-6">
        {doc.sections.map((section) => (
          <section key={section.id} className="space-y-2.5">
            <h2 className="font-display font-bold text-base sm:text-lg text-[var(--text)]">
              {section.heading}
            </h2>
            {section.paragraphs.map((p) => (
              <p key={p} className="text-sm leading-relaxed text-[var(--text-muted)]">
                {p}
              </p>
            ))}
            {section.bullets && section.bullets.length > 0 && (
              <ul className="list-disc pl-5 space-y-1.5 text-sm leading-relaxed text-[var(--text-muted)]">
                {section.bullets.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </article>

      {/* Cross Navigation Footer */}
      <footer className="app-card p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/terms"
            className="px-3.5 py-2 rounded-full app-surface-2 font-bold inline-flex items-center gap-1.5 hover:bg-[var(--mint)]/45 transition-colors"
          >
            <FileText className="w-3.5 h-3.5" />
            {lang === 'vi' ? 'Xem Điều khoản sử dụng' : 'Read Terms of Service'}
          </Link>
          <Link
            to="/settings"
            className="px-3.5 py-2 rounded-full app-surface-2 font-semibold inline-flex items-center gap-1.5 hover:bg-[var(--mint)]/45 transition-colors"
          >
            {lang === 'vi' ? 'Quay về Cài đặt' : 'Back to Settings'}
          </Link>
        </div>

        <a
          href="/privacy.html"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-[var(--text-muted)] hover:text-[var(--text)] underline"
        >
          <Globe className="w-3.5 h-3.5" />
          {lang === 'vi' ? 'Bản HTML tĩnh (/privacy.html)' : 'Static URL (/privacy.html)'}
        </a>
      </footer>
    </div>
  );
}
