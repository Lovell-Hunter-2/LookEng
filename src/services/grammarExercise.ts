import type { GrammarExercise } from '../types';

const CONTRACTION_PAIRS: Array<[RegExp, string]> = [
  [/\bdoes not\b/g, "doesn't"],
  [/\bdo not\b/g, "don't"],
  [/\bdid not\b/g, "didn't"],
  [/\bhave not\b/g, "haven't"],
  [/\bhas not\b/g, "hasn't"],
  [/\bhad not\b/g, "hadn't"],
  [/\bwill not\b/g, "won't"],
  [/\bis not\b/g, "isn't"],
  [/\bare not\b/g, "aren't"],
  [/\bwas not\b/g, "wasn't"],
  [/\bwere not\b/g, "weren't"],
];

export function normalizeExerciseAnswer(input: string): string {
  let normalized = input.trim().replace(/\s+/g, ' ').toLowerCase();
  for (const [pattern, shortForm] of CONTRACTION_PAIRS) {
    normalized = normalized.replace(pattern, shortForm);
  }
  return normalized;
}

export function checkGrammarExerciseAnswer(exercise: GrammarExercise, userAnswer: string): boolean {
  const cleanUser = normalizeExerciseAnswer(userAnswer);
  if (!cleanUser) return false;
  const cleanTarget = normalizeExerciseAnswer(exercise.answer);
  return cleanUser === cleanTarget;
}
