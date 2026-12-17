// A deterministic PDF from JPEG pages (ADR-0011, TC-128): one page per JPEG in the given order,
// the JPEG embedded as-is (DCTDecode), page size = pixels at 300 dpi, no /Info, no dates, no /ID,
// so the same JPEG bytes always give the same PDF bytes (and SHA-256). The JPEGs are the combine
// child's own output, not user bytes; only their SOF header is read here.

export interface JpegInfo {
  width: number;
  height: number;
  components: 1 | 3 | 4;
}

export function jpegInfo(buf: Buffer): JpegInfo {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error('not a JPEG');
  let p = 2;
  while (p + 9 < buf.length) {
    if (buf[p] !== 0xff) throw new Error('bad JPEG marker');
    const marker = buf[p + 1] as number;
    const len = buf.readUInt16BE(p + 2);
    // SOF0..SOF15 except DHT (C4), JPG (C8), DAC (CC)
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      const components = buf[p + 9] as number;
      if (components !== 1 && components !== 3 && components !== 4)
        throw new Error('bad JPEG components');
      return { height: buf.readUInt16BE(p + 5), width: buf.readUInt16BE(p + 7), components };
    }
    p += 2 + len;
  }
  throw new Error('no JPEG frame header');
}

export function pdfFromJpegs(jpegs: readonly Buffer[]): Buffer {
  const parts: Buffer[] = [];
  const offsets: number[] = [];
  let size = 0;
  const push = (b: Buffer | string): void => {
    const buf = typeof b === 'string' ? Buffer.from(b, 'latin1') : b;
    parts.push(buf);
    size += buf.length;
  };
  const obj = (n: number, body: (string | Buffer)[]): void => {
    offsets[n] = size;
    push(`${n} 0 obj\n`);
    for (const b of body) push(b);
    push('\nendobj\n');
  };
  push('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  const n = jpegs.length;
  // 1 catalog, 2 pages, then per page: page, content, image.
  const pageIds = jpegs.map((_, i) => 3 + i * 3);
  obj(1, ['<< /Type /Catalog /Pages 2 0 R >>']);
  obj(2, [`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${n} >>`]);
  jpegs.forEach((jpg, i) => {
    const info = jpegInfo(jpg);
    const w = Math.round(((info.width * 72) / 300) * 100) / 100;
    const h = Math.round(((info.height * 72) / 300) * 100) / 100;
    const id = 3 + i * 3;
    const cs =
      info.components === 1 ? '/DeviceGray' : info.components === 4 ? '/DeviceCMYK' : '/DeviceRGB';
    const content = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`;
    obj(id, [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`,
    ]);
    obj(id + 1, [`<< /Length ${content.length} >>\nstream\n${content}\nendstream`]);
    obj(id + 2, [
      `<< /Type /XObject /Subtype /Image /Width ${info.width} /Height ${info.height} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode${info.components === 4 ? ' /Decode [1 0 1 0 1 0 1 0]' : ''} /Length ${jpg.length} >>\nstream\n`,
      jpg,
      '\nendstream',
    ]);
  });
  const total = 3 + n * 3;
  const xref = size;
  push(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let i = 1; i < total; i++) push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(parts);
}
