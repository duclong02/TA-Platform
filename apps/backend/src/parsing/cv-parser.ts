// The parser interface (BE-031: `parse(file) → ParseResult`, AC3: a second implementation is
// selected by configuration only, PARSER_IMPL). The worker calls it inside the page-aware time
// budget of ADR-0009; nothing here knows about the database or the queue.
import type { components } from '@tahub/contracts';
import type { Clock } from '../clock/clock.js';
import type { FailedReasonCode } from '../common/contract.generated.js';

export type TalentDraft = components['schemas']['TalentDraft'];

export interface CvFileInput {
  bytes: Buffer;
  /** Stored type of the CV file (PDF, DOC, DOCX; photos arrive combined into one PDF, Q-050). */
  mimeType: string;
}

/** ADR-0009 round 2: budget = min(base + perPage × pages, max). */
export interface ParseBudget {
  baseMs: number;
  perPageMs: number;
  maxMs: number;
}

export function budgetMs(b: ParseBudget, pages: number): number {
  return Math.min(b.baseMs + b.perPageMs * pages, b.maxMs);
}

export interface ParseContext {
  clock: Clock;
  /** When the job claimed the item; the budget runs from here. */
  startedAt: Date;
  budget: ParseBudget;
  /** Q-052: more pages than this → FILE_TOO_LONG before any extraction. */
  maxPages: number;
  /** ADR-0011: rasterised pages above this many megapixels are a bomb → FILE_UNREADABLE. */
  pageMaxMegapixels: number;
}

/** Field → where it came from (no CV text), e.g. `{ fullName: 'page1:heading' }`. */
export type Provenance = Record<string, string>;

export type ParseResult =
  | {
      status: 'PARSED';
      draft: TalentDraft;
      provenance: Provenance;
      totalPages: number;
      pagesRead: number;
      hasTextLayer: boolean | null;
      /** Decision #28: the PDF a DOC/DOCX was converted to, stored as its preview rendition. */
      rendition?: Buffer;
    }
  | {
      status: 'FAILED';
      /** Every applicable reason (TC-065 c: both NAME_MISSING and CONTACT_MISSING). */
      reasons: FailedReasonCode[];
      /** Null when the file failed before its pages could be counted. */
      totalPages: number | null;
      pagesRead: number | null;
      hasTextLayer?: boolean | null;
      /** Decision #28: as above; a FAILED (content) item can still be previewed. */
      rendition?: Buffer;
    };

/**
 * A file that cannot be read, deterministically: corrupt, password-protected, a bomb, OCR below
 * the BE-032 thresholds, or a child killed by its time or memory limit (Q-056). Ends
 * FAILED/FILE_UNREADABLE on the first attempt, never retried (ADR-0009, TC-142).
 */
export class FileUnreadableError extends Error {
  constructor(
    readonly reason:
      | 'corrupt'
      | 'encrypted'
      | 'empty'
      | 'bomb'
      | 'limit_time'
      | 'limit_memory'
      | 'ocr_quality'
      | 'unsupported',
    readonly totalPages: number | null = null,
  ) {
    super(`file unreadable: ${reason}`);
    this.name = 'FileUnreadableError';
  }
}

/** Q-052, BE-032 AC4: more than 20 pages, found before any extraction or OCR. */
export class FileTooLongError extends Error {
  constructor(readonly totalPages: number) {
    super('file too long');
    this.name = 'FileTooLongError';
  }
}

export abstract class CvParser {
  abstract readonly name: string;
  abstract parse(file: CvFileInput, ctx: ParseContext): Promise<ParseResult>;
}
