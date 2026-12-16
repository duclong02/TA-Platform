// Child limits (ADR-0011). soffice: `--as=1.2G --cpu=60` + 60 s wall clock (ADR-0011 "Conversion
// isolation"). The poppler tools and Tesseract run "the same way" inside the page-aware budget of
// ADR-0009; their per-call values below are T-037 defaults (the ADR fixes only soffice's), sized
// from peaks measured on synthetic files (T-037 report): pdftoppm ≈ 51 MB VSZ, tesseract
// vie+eng ≈ 190 MB VSZ, soffice ≈ 365-493 MB VSZ. `--fsize` bounds what a child can write.
import type { ChildLimits } from './spawn-isolated.js';

const MIB = 1024 * 1024;

export interface ToolLimits {
  limits: ChildLimits;
  timeoutMs: number;
}

export const SOFFICE: ToolLimits = {
  limits: { asBytes: Math.round(1.2 * 1024 * MIB), cpuSeconds: 60, fsizeBytes: 256 * MIB },
  timeoutMs: 60_000,
};

/** pdfinfo, pdftotext, pdfimages: header/text work, no rasterising. */
export const POPPLER_READ: ToolLimits = {
  limits: { asBytes: 512 * MIB, cpuSeconds: 20, nofile: 64, fsizeBytes: 64 * MIB },
  timeoutMs: 20_000,
};

/** pdftoppm of one page (≤ 40 MP checked before, ADR-0011). */
export const PDFTOPPM: ToolLimits = {
  limits: { asBytes: 1024 * MIB, cpuSeconds: 30, nofile: 64, fsizeBytes: 256 * MIB },
  timeoutMs: 30_000,
};

/** tesseract of one page; the wall clock is also capped by the remaining job budget. */
export const TESSERACT: ToolLimits = {
  limits: { asBytes: 1024 * MIB, cpuSeconds: 60, nofile: 64, fsizeBytes: 64 * MIB },
  timeoutMs: 60_000,
};

/** ADR-0011: DOCX zip limits (configuration defaults; 50 MiB like the 10 MiB upload limit). */
export const DOCX_MAX_UNCOMPRESSED_BYTES = 50 * MIB;
export const DOCX_MAX_RATIO = 100;
export const DOCX_MAX_ENTRIES = 2000;
