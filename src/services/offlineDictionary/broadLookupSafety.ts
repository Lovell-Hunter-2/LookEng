import type { InflectionMatchItem } from './types';

export type BroadLookupSafetyReason =
  | 'accepted_unambiguous_or_abbreviation'
  | 'superseded_by_canonical_match'
  | 'punctuation_or_symbol_only'
  | 'reconstructed_or_markup_prefix'
  | 'single_ascii_letter_dotted'
  | 'excessive_fanout_ambiguity'
  | 'ambiguous_overgenerated_short_variant'
  | 'ambiguous_archaic_or_dialectal'
  | 'multiword_gloss_leak';

export interface BroadLookupEvaluation {
  decision: 'use_canonical' | 'use_safe_broad' | 'reject_unsafe_broad';
  safeMatches: InflectionMatchItem[];
  rejectedMatches: Array<{
    match: InflectionMatchItem;
    reason: BroadLookupSafetyReason;
  }>;
  primaryReason: BroadLookupSafetyReason | null;
}

const ASCII_ALNUM_RE = /[a-z0-9]/i;
const SINGLE_ASCII_DOTTED_RE = /^[a-z]\.$/i;
const ORDINAL_TOKEN_RE = /^\d+(?:st|nd|rd|th)$/i;
const PLACEHOLDER_MEANING_VI_RE = /^no exact matching(?:\s+[a-z-]+)?$/i;

function countAsciiAlnum(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (ASCII_ALNUM_RE.test(text[i])) count += 1;
  }
  return count;
}

function isMultiwordGlossLeak(normalizedQuery: string, match: InflectionMatchItem): boolean {
  if (match.variantType !== 'multiword_alias') return false;
  const normCompactVar = normalizedQuery.replace(/[^a-z0-9]/gi, '').toLowerCase();
  const normCompactLemma = match.normalizedLemma.replace(/[^a-z0-9]/gi, '').toLowerCase();
  if (normCompactVar && normCompactVar === normCompactLemma) {
    return false;
  }
  const words = normalizedQuery.trim().split(/\s+/).filter(Boolean);
  if (words.length < 3) return false;
  // Preserve multiword entries with abbreviations/numbers/fractions/ampersands (e.g. "1/2 final", "a. d.")
  if (/[0-9./&]/.test(normalizedQuery)) return false;
  return true;
}

/**
 * Evaluates raw `broad_lookup` inflection matches at runtime so noisy,
 * symbol-only, reconstructed, or high-ambiguity Wiktionary synonyms are never
 * automatically promoted as reliable dictionary definitions, while preserving
 * legitimate abbreviations and unambiguous aliases (e.g. "1st", "2nd", "10x", "A. D.").
 */
export function evaluateBroadLookupMatches(
  normalizedQuery: string,
  canonicalMatches: readonly InflectionMatchItem[],
  broadLookupMatches: readonly InflectionMatchItem[]
): BroadLookupEvaluation {
  if (canonicalMatches.length > 0) {
    return {
      decision: 'use_canonical',
      safeMatches: [],
      rejectedMatches: broadLookupMatches.map((match) => ({
        match,
        reason: 'superseded_by_canonical_match',
      })),
      primaryReason: broadLookupMatches.length > 0 ? 'superseded_by_canonical_match' : null,
    };
  }

  if (broadLookupMatches.length === 0) {
    return {
      decision: 'reject_unsafe_broad',
      safeMatches: [],
      rejectedMatches: [],
      primaryReason: null,
    };
  }

  const query = normalizedQuery.trim();
  const rejectAll = (reason: BroadLookupSafetyReason): BroadLookupEvaluation => ({
    decision: 'reject_unsafe_broad',
    safeMatches: [],
    rejectedMatches: broadLookupMatches.map((match) => ({ match, reason })),
    primaryReason: reason,
  });

  // 1. Pure punctuation / symbol / emoji variants with zero ASCII alphanumeric chars (e.g. `"`, `+`, `∵`, `🐷`)
  if (!ASCII_ALNUM_RE.test(query)) {
    return rejectAll('punctuation_or_symbol_only');
  }

  // 2. Linguistic reconstruction asterisk (`*bands`) or parenthesized catalog prefix (`(134340) pluto`)
  if (/^[*~]/.test(query) || /^\(\d+\)\s+/.test(query)) {
    return rejectAll('reconstructed_or_markup_prefix');
  }

  // 3. Single ASCII letter followed by period (e.g. `a.`, `c.`, `n.`, `r.`)
  if (SINGLE_ASCII_DOTTED_RE.test(query)) {
    return rejectAll('single_ascii_letter_dotted');
  }

  const uniqueLemmas = new Set(broadLookupMatches.map((m) => m.normalizedLemma));

  // 4. Excessive fan-out ambiguity across 4+ unrelated lemmas (e.g. `tr.` -> 13, `pvt` -> 7, `arch.` -> 7)
  if (uniqueLemmas.size >= 4) {
    return rejectAll('excessive_fanout_ambiguity');
  }

  const alnumCount = countAsciiAlnum(query);
  const safeMatches: InflectionMatchItem[] = [];
  const rejectedMatches: Array<{ match: InflectionMatchItem; reason: BroadLookupSafetyReason }> = [];

  for (const match of broadLookupMatches) {
    if (isMultiwordGlossLeak(query, match)) {
      rejectedMatches.push({ match, reason: 'multiword_gloss_leak' });
      continue;
    }

    if (match.variantType === 'rule_overgenerated' && !ORDINAL_TOKEN_RE.test(query)) {
      if (uniqueLemmas.size >= 3 || (uniqueLemmas.size >= 2 && alnumCount <= 2)) {
        rejectedMatches.push({ match, reason: 'ambiguous_overgenerated_short_variant' });
        continue;
      }
    }

    if (match.variantType === 'archaic_or_dialectal') {
      if (uniqueLemmas.size >= 3 || (uniqueLemmas.size >= 2 && alnumCount <= 1)) {
        rejectedMatches.push({ match, reason: 'ambiguous_archaic_or_dialectal' });
        continue;
      }
    }

    safeMatches.push(match);
  }

  if (safeMatches.length === 0) {
    return {
      decision: 'reject_unsafe_broad',
      safeMatches: [],
      rejectedMatches,
      primaryReason: rejectedMatches[0]?.reason ?? null,
    };
  }

  return {
    decision: 'use_safe_broad',
    safeMatches,
    rejectedMatches,
    primaryReason: 'accepted_unambiguous_or_abbreviation',
  };
}

/**
 * Detects known upstream English-only placeholder glosses stored in `meaningVi`
 * (e.g. KOReader `"no exact matching verb"`).
 */
export function isPlaceholderMeaningVi(meaningVi: string): boolean {
  const trimmed = typeof meaningVi === 'string' ? meaningVi.trim() : '';
  if (!trimmed) return false;
  return PLACEHOLDER_MEANING_VI_RE.test(trimmed);
}
