import React from 'react';
import { useApp } from '../store/useApp';

interface ClickableEnglishTextProps {
  text: string;
  className?: string;
  boldWords?: string[];
  onWordClick?: (word: string, anchorEl: HTMLButtonElement) => void;
}

/**
 * Splits English text into clickable words that open the dictionary lookup panel
 * (or call an inline contextual handler when provided).
 * Keeps immediately trailing punctuation attached to its word so commas/periods
 * never orphan onto a new wrapped line.
 */
export function ClickableEnglishText({
  text,
  className = '',
  boldWords,
  onWordClick,
}: ClickableEnglishTextProps) {
  const openLookupModal = useApp((s) => s.openLookupModal);
  const boldSet = React.useMemo(() => {
    if (!boldWords || boldWords.length === 0) return null;
    const set = new Set<string>();
    for (const bw of boldWords) {
      for (const part of bw.toLowerCase().split(/\s+/)) {
        const clean = part.replace(/[^a-z'-]/gi, '');
        if (clean) set.add(clean);
      }
    }
    return set;
  }, [boldWords]);

  // Match an English word together with any immediately attached punctuation (no whitespace)
  const segments = text.split(/([A-Za-z]+(?:['’-][A-Za-z]+)*[^\sA-Za-z]*)/g);

  return (
    <span className={className}>
      {segments.map((seg, idx) => {
        const match = seg.match(/^([A-Za-z]+(?:['’-][A-Za-z]+)*)([^\sA-Za-z]*)$/);
        if (match) {
          const wordPart = match[1];
          const punctPart = match[2];
          const normalized = wordPart.replace(/’/g, "'").toLowerCase();
          const isBold = boldSet?.has(normalized) ?? false;
          return (
            <span key={idx} className="whitespace-nowrap">
              <button
                type="button"
                data-story-word-btn={onWordClick ? 'true' : undefined}
                onClick={(e) => {
                  if (onWordClick) {
                    onWordClick(normalized, e.currentTarget);
                  } else {
                    openLookupModal(normalized);
                  }
                }}
                className={`inline p-0 m-0 bg-transparent border-0 text-inherit cursor-pointer rounded hover:bg-[var(--primary)]/35 focus-visible:outline-2 focus-visible:outline-[var(--primary-hover)] transition-colors ${
                  isBold
                    ? 'font-bold underline decoration-[var(--primary-hover)]/60 decoration-2 underline-offset-2'
                    : 'font-normal'
                }`}
                title={`Tra từ "${normalized}"`}
              >
                {wordPart}
              </button>
              {punctPart}
            </span>
          );
        }
        return <React.Fragment key={idx}>{seg}</React.Fragment>;
      })}
    </span>
  );
}
