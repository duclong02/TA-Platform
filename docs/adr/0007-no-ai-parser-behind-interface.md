# ADR-0007 No-AI CV parser (rules + Tesseract OCR + LibreOffice) behind a swappable interface

Status: **Accepted** (2026-12-11). Source: Q-029, Q-030 ("No AI now, AI option later"), BR-009, BE-031.

## Decision
- `CvParser` interface: `parse(file: CvFileRef) → ParseResult` (`{ status: PARSED|FAILED, reasons[], draft, fieldProvenance, stats }`). Implementation `RulesParser` selected by config `PARSER_IMPL=rules`; a second implementation is selectable by config only (BE-031 AC3).
- Pipeline: PDF text layer (pdf.js / poppler `pdftotext -layout`) → if a page has no text layer, rasterise (poppler `pdftoppm`) and OCR with Tesseract `vie+eng` → rules (name, phones, emails, birth date, address, section headings) → normalise (BE-011) → duplicate check (BE-035).
- DOC/DOCX → PDF with LibreOffice headless; HEIC → JPEG with libheif (`heif-convert`); photo sets → one PDF (BE-030 AC4).
- FAILED reason thresholds from BE-032 (OCR < 30 words or mean confidence < 50 → `FILE_UNREADABLE`).

## Consequences
- Native packages (tesseract-ocr, tesseract-ocr-vie, libreoffice-writer-nogui/core, poppler-utils, libheif-examples) live in the backend image (ADR-0011).
- Accuracy is proven by the local real-CV benchmark (BE-031 AC1, aggregate numbers only) and the synthetic photo benchmark (AC2).
