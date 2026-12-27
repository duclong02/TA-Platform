// Minimal PDF writer for tests (synthetic content only): pages with an optional line of text in a
// standard font, an optional image XObject of any declared size (its data need not match: only the
// header matters for the bomb checks), lines at given places, and any MediaBox. Not part of the build.
export interface TestPage {
  width?: number;
  height?: number;
  text?: string;
  /** Lines at (x, y from the top) in points. */
  lines?: [x: number, y: number, text: string][];
  image?: { width: number; height: number };
}

export function buildPdf(pages: TestPage[], opts: { userPassword?: never } = {}): Buffer {
  void opts;
  const objects: string[] = [];
  const add = (body: string): number => {
    objects.push(body);
    return objects.length;
  };
  const catalog = add('');
  const pagesObj = add('');
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const kids: number[] = [];
  for (const p of pages) {
    const w = p.width ?? 595;
    const h = p.height ?? 842;
    let resources = `/Font << /F1 ${font} 0 R >>`;
    let content = '';
    if (p.image) {
      const img = add(
        `<< /Type /XObject /Subtype /Image /Width ${p.image.width} /Height ${p.image.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 1 >>\nstream\n\0\nendstream`,
      );
      resources += ` /XObject << /Im1 ${img} 0 R >>`;
      content += `q ${w} 0 0 ${h} 0 0 cm /Im1 Do Q\n`;
    }
    if (p.text)
      content += `BT /F1 12 Tf 72 ${h - 72} Td (${p.text.replace(/[()\\]/g, '')}) Tj ET\n`;
    for (const [x, y, text] of p.lines ?? [])
      content += `BT /F1 10 Tf ${x} ${h - y} Td (${text.replace(/[()\\]/g, '')}) Tj ET\n`;
    const stream = add(`<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}endstream`);
    kids.push(
      add(
        `<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${w} ${h}] /Resources << ${resources} >> /Contents ${stream} 0 R >>`,
      ),
    );
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objects[pagesObj - 1] =
    `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n% SYNTHETIC TEST DATA\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** n pages without any text layer (what a scan looks like to pdftotext). */
export function blankScan(n: number): Buffer {
  return buildPdf(Array.from({ length: n }, () => ({})));
}
