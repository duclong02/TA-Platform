// BE-032 FILE_UNREADABLE thresholds for OCR (Default (Agent 1), confirmed in Q-053): fewer than 30
// readable words, or a mean confidence below 50. "Readable word" = a token with at least 2 letters
// (P-13, approved in Q-053; TC-066).
export const MIN_READABLE_WORDS = 30;
export const MIN_MEAN_CONFIDENCE = 50;
/** ADR-0009 round 2: a page is retried at 300 dpi when its mean confidence is below this. */
export const RETRY_CONFIDENCE = 60;

/**
 * The visible marker every synthetic fixture carries (TEST_PLAN 6.1 "Safe by construction"). It is
 * not CV content, so it never counts as readable words: the BE-032 boundary of the synthetic
 * corpus (words-29 / words-30, `wordsExcludingMarker`) is defined without it. A real CV never
 * contains the phrase, so production counts are unchanged.
 */
const SYNTHETIC_MARKER = /\bSYNTHETIC\s+TEST\s+DATA\b/g;

/** Tokens (split on white space) with at least 2 letters of any script (P-13), marker excluded. */
export function readableWords(text: string): number {
  let n = 0;
  for (const token of text.replace(SYNTHETIC_MARKER, ' ').split(/\s+/)) {
    const letters = token.match(/\p{L}/gu);
    if (letters !== null && letters.length >= 2) n += 1;
  }
  return n;
}

export function meanConfidence(confidences: readonly number[]): number {
  if (confidences.length === 0) return 0;
  return confidences.reduce((a, b) => a + b, 0) / confidences.length;
}

/**
 * The OCR rule applies when the text the parser gets came from OCR only. A page with a text layer
 * is readable by definition; a mixed document is judged by its text layer plus whatever OCR read.
 */
export function ocrTooPoor(words: number, confidence: number): boolean {
  return words < MIN_READABLE_WORDS || confidence < MIN_MEAN_CONFIDENCE;
}
