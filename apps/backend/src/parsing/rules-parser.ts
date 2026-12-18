// RulesParser (T-038, BE-031, ADR-0007): the M1 CvParser. Reads the file (T-037: conversion,
// text layer, OCR within the budget), applies the rules (rules/cv-rules.ts) and decides the outcome
// (BE-032, Q-017/Q-018/Q-021): PARSED with a draft, or FAILED with every applicable reason
// (NAME_MISSING, CONTACT_MISSING); unreadable files and the page cap are thrown by the reader
// (FILE_UNREADABLE / FILE_TOO_LONG). A draft is never talent data (BE-033 AC1).
import type { FailedReasonCode } from '../common/contract.generated.js';
import {
  CvParser,
  type CvFileInput,
  type ParseContext,
  type ParseResult,
  type TalentDraft,
} from './cv-parser.js';
import { readDocument } from './document-reader.js';
import type { PageOcr } from './extract/ocr.js';
import { applyRules, type Province } from './rules/cv-rules.js';

/** Where the parser gets the province list for the address hint (the provinces table). */
export interface ProvinceDirectory {
  list(): Promise<readonly Province[]>;
}

/** BE-032 AC2, Q-018/Q-021: every applicable content reason (TC-065 c: both). */
export function contentReasons(draft: TalentDraft): FailedReasonCode[] {
  const reasons: FailedReasonCode[] = [];
  if (!draft.fullName) reasons.push('NAME_MISSING');
  if (!draft.contacts?.length) reasons.push('CONTACT_MISSING');
  return reasons;
}

export class RulesParser extends CvParser {
  readonly name = 'rules';

  constructor(
    private readonly provinces: ProvinceDirectory,
    private readonly ocr?: PageOcr,
  ) {
    super();
  }

  async parse(file: CvFileInput, ctx: ParseContext): Promise<ParseResult> {
    const doc = await readDocument(
      file.bytes,
      file.mimeType,
      ctx,
      this.ocr ? { ocr: this.ocr } : {},
    );
    const { draft, provenance } = applyRules(
      doc.pages,
      await this.provinces.list(),
      ctx.clock.now(),
    );
    const reasons = contentReasons(draft);
    const rendition = doc.rendition ? { rendition: doc.rendition } : {};
    if (reasons.length > 0)
      return {
        status: 'FAILED',
        reasons,
        totalPages: doc.totalPages,
        pagesRead: doc.pagesRead,
        hasTextLayer: doc.hasTextLayer,
        ...rendition,
      };
    return {
      status: 'PARSED',
      draft,
      provenance: {
        ...provenance,
        ...(doc.stoppedAtBudget ? { pagesRead: `1-${doc.pagesRead}` } : {}),
      },
      totalPages: doc.totalPages,
      pagesRead: doc.pagesRead,
      hasTextLayer: doc.hasTextLayer,
      ...rendition,
    };
  }
}
