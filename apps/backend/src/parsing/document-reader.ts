// Reads a CV file into text (T-037): PDF directly; DOC/DOCX converted to PDF first (isolated
// LibreOffice), then the same extraction, so the page cap applies to converted files too
// (ADR-0011). Photos never reach the worker as images: the api combines them into one PDF (Q-050).
import { FileUnreadableError, type ParseContext } from './cv-parser.js';
import { convertToPdf } from './convert/convert.js';
import { extractText, type ExtractDeps, type ExtractedDocument } from './extract/extract.js';

export const DOC_MIME = 'application/msword';
export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export async function readDocument(
  bytes: Buffer,
  mimeType: string,
  ctx: ParseContext,
  deps: ExtractDeps = {},
): Promise<ExtractedDocument> {
  if (mimeType === 'application/pdf') return extractText(bytes, ctx, deps);
  if (mimeType === DOCX_MIME) return extractText(await convertToPdf(bytes, 'docx'), ctx, deps);
  if (mimeType === DOC_MIME) return extractText(await convertToPdf(bytes, 'doc'), ctx, deps);
  throw new FileUnreadableError('unsupported');
}
