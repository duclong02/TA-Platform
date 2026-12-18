// Reads a CV file into text (T-037): PDF directly; DOC/DOCX converted to PDF first (isolated
// LibreOffice), then the same extraction, so the page cap applies to converted files too
// (ADR-0011). Photos never reach the worker as images: the api combines them into one PDF (Q-050).
// The converted PDF is returned as `rendition` (decision #28: stored for preview by the parse job).
import { FileUnreadableError, type ParseContext } from './cv-parser.js';
import { convertToPdf } from './convert/convert.js';
import { extractText, type ExtractDeps, type ExtractedDocument } from './extract/extract.js';

export const DOC_MIME = 'application/msword';
export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export interface ReadDocument extends ExtractedDocument {
  /** The PDF a DOC/DOCX was converted to; absent for a PDF input. */
  rendition?: Buffer;
}

export async function readDocument(
  bytes: Buffer,
  mimeType: string,
  ctx: ParseContext,
  deps: ExtractDeps = {},
): Promise<ReadDocument> {
  if (mimeType === 'application/pdf') return extractText(bytes, ctx, deps);
  const kind = mimeType === DOCX_MIME ? 'docx' : mimeType === DOC_MIME ? 'doc' : null;
  if (kind === null) throw new FileUnreadableError('unsupported');
  const pdf = await convertToPdf(bytes, kind);
  return { ...(await extractText(pdf, ctx, deps)), rendition: pdf };
}
