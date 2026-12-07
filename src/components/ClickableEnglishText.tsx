import React from 'react';
import { tokenizeClickableEnglishText } from '../services/clickableWordTokenizer';
import { findLocalExpressionSpanAtOffset } from '../services/smartDictionary';
import { lookupLocalWordTranslation } from '../services/storyPopoverUtils';
import type { VocabSourceRefInput } from '../services/vocabFlow';
import { useApp } from '../store/useApp';
import type { DetectedExpressionMatch, LocalWordTranslation } from '../types';

interface ClickableEnglishTextProps {
  text: string;
  className?: string;
  boldWords?: string[];
  localTranslations?: Record<string, LocalWordTranslation>;
  sourceLabel?: string;
  sourceRef?: VocabSourceRefInput;
  stopPropagation?: boolean;
  onWordClick?: (
    word: string,
    anchorEl: HTMLButtonElement,
    detectedLocal?: LocalWordTranslation | null
  ) => void;
}

function expressionKindLabel(kind: DetectedExpressionMatch['kind']): string {
  if (kind === 'phrasalVerb') return 'Cụm động từ';
  if (kind === 'collocation') return 'Collocation';
  if (kind === 'expression') return 'Cách diễn đạt';
  return 'Thành ngữ';
}

/**
 * Splits English text into clickable words that open the compact floating word popover
 * anchored beside the clicked word (or call an inline contextual handler when provided).
 * Also recognizes when a clicked word belongs to a curated phrasal verb, collocation,
 * useful expression, or idiom so learners get the full phrase meaning offline-first.
 */
export function ClickableEnglishText({
  text,
  className = '',
  boldWords,
  localTranslations,
  sourceLabel,
  sourceRef,
  stopPropagation = false,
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

  const segments = React.useMemo(() => tokenizeClickableEnglishText(text), [text]);

  return (
    <span className={className}>
      {segments.map((seg, idx) => {
        if (seg.type === 'word') {
          const isBold = boldSet?.has(seg.normalized) ?? false;
          return (
            <span key={idx} className="whitespace-nowrap">
              <button
                type="button"
                data-story-word-btn={onWordClick ? 'true' : undefined}
                data-word-popover-btn="true"
                onClick={(e) => {
                  if (stopPropagation) {
                    e.stopPropagation();
                  }
                  const activeSel =
                    typeof window !== 'undefined' ? window.getSelection()?.toString().trim() : '';
                  if (activeSel && activeSel.length > 0) {
                    return;
                  }

                  const spanHit = findLocalExpressionSpanAtOffset(text, seg.startOffset);
                  const singleWordLocal = lookupLocalWordTranslation(
                    localTranslations,
                    seg.normalized
                  );
                  let targetTerm = seg.normalized;
                  let resolvedLocal: LocalWordTranslation | null = singleWordLocal;

                  if (spanHit) {
                    const exprTerm = spanHit.match.term.toLowerCase();
                    const exprLocal = lookupLocalWordTranslation(localTranslations, exprTerm);
                    targetTerm = exprTerm;
                    resolvedLocal = exprLocal
                      ? { ...exprLocal, fallbackWord: seg.normalized }
                      : {
                          word: spanHit.match.term,
                          meaningVi: spanHit.match.meaningVi,
                          ipa: spanHit.match.ipa,
                          pos: expressionKindLabel(spanHit.match.kind),
                          note: `Cụm từ trong câu: "${spanHit.match.matchedText}"`,
                          fallbackWord: seg.normalized,
                        };
                  }

                  if (onWordClick) {
                    onWordClick(targetTerm, e.currentTarget, resolvedLocal);
                  } else {
                    const contextSnippet = text.trim().slice(0, 180);
                    const enrichedRef: VocabSourceRefInput | null = sourceRef
                      ? {
                          ...sourceRef,
                          contextSnippet: sourceRef.contextSnippet || contextSnippet,
                        }
                      : sourceLabel
                        ? {
                            kind: 'dictionary',
                            label: sourceLabel,
                            contextSnippet,
                          }
                        : null;
                    openLookupModal(targetTerm, e.currentTarget, {
                      localTranslation: resolvedLocal,
                      sourceLabel: sourceLabel ?? sourceRef?.label ?? null,
                      sourceRef: enrichedRef,
                    });
                  }
                }}
                className={`inline p-0 m-0 bg-transparent border-0 text-inherit [font-style:inherit] cursor-pointer rounded hover:bg-[var(--primary)]/35 focus-visible:outline-2 focus-visible:outline-[var(--primary-hover)] transition-colors ${
                  isBold
                    ? 'font-bold underline decoration-[var(--primary-hover)]/60 decoration-2 underline-offset-2'
                    : '[font-weight:inherit]'
                }`}
                title={`Tra từ "${seg.normalized}"`}
              >
                {seg.value}
              </button>
              {seg.trailingPunct}
            </span>
          );
        }
        return <React.Fragment key={idx}>{seg.value}</React.Fragment>;
      })}
    </span>
  );
}
