import { zlibSync } from 'fflate';
import { loadFont } from './font.ts';
import { PAGE_H, PAGE_W, type Doc, type DrawItem } from './doc.ts';
import { MARKER } from './constants.ts';

const enc = new TextEncoder();
const z = (data: Uint8Array): Uint8Array => zlibSync(data, { level: 6, mem: 8 });

class PdfBuilder {
  private chunks: Uint8Array[] = [];
  private offsets: number[] = [];
  private len = 0;
  private objCount = 0;
  constructor() {
    this.raw('%PDF-1.5\n%\xE2\xE3\xCF\xD3\n');
  }
  private raw(s: string | Uint8Array): void {
    const b = typeof s === 'string' ? Buffer.from(s, 'latin1') : s;
    this.chunks.push(b);
    this.len += b.length;
  }
  /** Reserve an object number. */
  reserve(): number {
    return ++this.objCount;
  }
  put(num: number, dict: string, stream?: Uint8Array): void {
    this.offsets[num] = this.len;
    if (stream) {
      this.raw(`${num} 0 obj\n<< ${dict} /Length ${stream.length} >>\nstream\n`);
      this.raw(stream);
      this.raw('\nendstream\nendobj\n');
    } else this.raw(`${num} 0 obj\n${dict.startsWith('<<') ? dict : `<< ${dict} >>`}\nendobj\n`);
  }
  add(dict: string, stream?: Uint8Array): number {
    const n = this.reserve();
    this.put(n, dict, stream);
    return n;
  }
  finish(rootRef: number, extraTrailer = ''): Buffer {
    const xref = this.len;
    let s = `xref\n0 ${this.objCount + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= this.objCount; i++)
      s += `${String(this.offsets[i] ?? 0).padStart(10, '0')} 00000 n \n`;
    s += `trailer\n<< /Size ${this.objCount + 1} /Root ${rootRef} 0 R ${extraTrailer}>>\nstartxref\n${xref}\n%%EOF\n`;
    this.raw(s);
    return Buffer.concat(this.chunks);
  }
}

const hex4 = (n: number): string => n.toString(16).padStart(4, '0');
const pdfString = (s: string): string => '(' + s.replace(/[\\()]/g, '\\$&') + ')';
const f = (n: number): string => (Math.round(n * 100) / 100).toString();

export interface PdfImagePage {
  jpeg: Uint8Array;
  widthPx: number;
  heightPx: number;
}
export interface PdfOptions {
  /** If given for a page index, that page is a full-page JPEG with no text layer. */
  imagePages?: Map<number, PdfImagePage>;
  keywords?: string[];
  /** Extra Info entries, e.g. a canary. */
  subject?: string;
  /** Add an /Encrypt entry that makes readers ask for a password (inert; content is not usable). */
  encryptStub?: boolean;
  /** Add an unused object whose stream is this many zero bytes (exact-size files). */
  padBytes?: number;
}

/** Build a PDF with an embedded (subsetted) Vietnamese-capable font and a real text layer. */
export function buildPdf(doc: Doc, opts: PdfOptions = {}): Buffer {
  const { font, bytes } = loadFont();
  const upm = font.unitsPerEm;
  const used = new Map<number, string>(); // CID -> unicode string (ToUnicode)
  const widths = new Map<number, number>(); // CID -> width
  // CIDs equal glyph ids, except for decomposed (NFD) clusters such as "e" + U+0302 + U+0303: the
  // subset font has no combining-mark glyphs, so the cluster is drawn with its precomposed glyph
  // under an extra CID from EXTRA_CID on, whose ToUnicode entry is the decomposed sequence. A PDF
  // reader then extracts exactly the NFD text that was written (fixture defect fixed in T-032 wave 2;
  // before, every mark became the .notdef glyph with one shared, wrong ToUnicode entry).
  const EXTRA_CID = 0xe000;
  const extraCid = new Map<string, number>(); // NFD cluster -> CID
  const cidToGid = new Map<number, number>();
  const put = (cid: number, gid: number, unicode: string): string => {
    used.set(cid, unicode);
    widths.set(cid, Math.round(((font.glyphs.get(gid).advanceWidth ?? 0) * 1000) / upm));
    return hex4(cid);
  };

  const encodeText = (text: string): string => {
    let out = '';
    for (const cluster of text.match(/\P{M}\p{M}*|\p{M}/gu) ?? []) {
      const composed = cluster.normalize('NFC');
      if ([...cluster].length > 1 && [...composed].length === 1) {
        const gid = font.charToGlyphIndex(composed);
        let cid = extraCid.get(cluster);
        if (cid === undefined) {
          cid = EXTRA_CID + extraCid.size;
          extraCid.set(cluster, cid);
          cidToGid.set(cid, gid);
        }
        out += put(cid, gid, cluster);
        continue;
      }
      for (const ch of cluster) {
        const gid = font.charToGlyphIndex(ch);
        out += put(gid, gid, ch);
      }
    }
    return out;
  };

  const b = new PdfBuilder();
  const pagesRef = b.reserve();
  const fontRef = b.reserve();
  const catalogRef = b.reserve();
  const infoRef = b.reserve();

  // Pages first (we need the glyph set before writing the font objects, so write font afterwards via reserved numbers).
  const pageRefs: number[] = [];
  const imageCache = new Map<PdfImagePage, number>();
  doc.pages.forEach((page, idx) => {
    const img = opts.imagePages?.get(idx);
    if (img) {
      let imgRef = imageCache.get(img);
      if (imgRef === undefined) {
        imgRef = b.add(
          `/Type /XObject /Subtype /Image /Width ${img.widthPx} /Height ${img.heightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`,
          img.jpeg,
        );
        imageCache.set(img, imgRef);
      }
      const content = b.add(
        '/Filter /FlateDecode',
        z(enc.encode(`q ${PAGE_W} 0 0 ${PAGE_H} 0 0 cm /Im0 Do Q`)),
      );
      pageRefs.push(
        b.add(
          `/Type /Page /Parent ${pagesRef} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /XObject << /Im0 ${imgRef} 0 R >> >> /Contents ${content} 0 R`,
        ),
      );
      return;
    }
    const ops: string[] = [];
    for (const it of page.items) ops.push(drawOps(it, encodeText));
    const content = b.add('/Filter /FlateDecode', z(enc.encode(ops.join('\n'))));
    pageRefs.push(
      b.add(
        `/Type /Page /Parent ${pagesRef} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 ${fontRef} 0 R >> >> /Contents ${content} 0 R`,
      ),
    );
  });
  b.put(
    pagesRef,
    `<< /Type /Pages /Kids [${pageRefs.map((r) => `${r} 0 R`).join(' ')}] /Count ${pageRefs.length} >>`,
  );

  // Font objects.
  const gids = [...used.keys()].sort((a, c) => a - c); // CIDs
  // Identity unless extra CIDs exist; then a CIDToGIDMap stream (2 bytes per CID, big-endian).
  let cidToGidMap = '/Identity';
  if (cidToGid.size > 0) {
    const maxCid = Math.max(...cidToGid.keys());
    const map = new Uint8Array((maxCid + 1) * 2);
    for (let cid = 0; cid <= maxCid; cid++) {
      const gid = cid < EXTRA_CID ? cid : (cidToGid.get(cid) ?? 0);
      map[cid * 2] = gid >> 8;
      map[cid * 2 + 1] = gid & 0xff;
    }
    cidToGidMap = `${b.add('/Filter /FlateDecode', z(map))} 0 R`;
  }
  const descRef = b.reserve();
  const cidRef = b.reserve();
  const toUniRef = b.reserve();
  const fileRef = b.add(`/Length1 ${bytes.length} /Filter /FlateDecode`, z(bytes));
  const bbox = font.tables.head;
  const sc = (v: number): number => Math.round((v * 1000) / upm);
  b.put(
    descRef,
    `<< /Type /FontDescriptor /FontName /AAAAAA+DejaVuSans /Flags 4 /FontBBox [${sc(bbox.xMin)} ${sc(bbox.yMin)} ${sc(bbox.xMax)} ${sc(bbox.yMax)}] /ItalicAngle 0 /Ascent ${sc(font.ascender)} /Descent ${sc(font.descender)} /CapHeight 729 /StemV 80 /FontFile2 ${fileRef} 0 R >>`,
  );
  const w = gids.map((g) => `${g} [${widths.get(g) ?? 0}]`).join(' ');
  b.put(
    cidRef,
    `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /AAAAAA+DejaVuSans /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descRef} 0 R /CIDToGIDMap ${cidToGidMap} /DW 600 /W [${w}] >>`,
  );
  const bf = gids.map(
    (g) =>
      `<${hex4(g)}> <${[...(used.get(g) as string)].map((c) => hex4(c.codePointAt(0) as number)).join('')}>`,
  );
  const cmapChunks: string[] = [];
  for (let i = 0; i < bf.length; i += 100)
    cmapChunks.push(
      `${bf.slice(i, i + 100).length} beginbfchar\n${bf.slice(i, i + 100).join('\n')}\nendbfchar`,
    );
  const cmap = `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${cmapChunks.join('\n')}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;
  b.put(toUniRef, '/Filter /FlateDecode', z(enc.encode(cmap)));
  b.put(
    fontRef,
    `<< /Type /Font /Subtype /Type0 /BaseFont /AAAAAA+DejaVuSans /Encoding /Identity-H /DescendantFonts [${cidRef} 0 R] /ToUnicode ${toUniRef} 0 R >>`,
  );

  if (opts.padBytes && opts.padBytes > 0) b.add('/Type /Pad', new Uint8Array(opts.padBytes));
  b.put(catalogRef, `<< /Type /Catalog /Pages ${pagesRef} 0 R >>`);
  const kw = [MARKER, ...(opts.keywords ?? [])].join(', ');
  b.put(
    infoRef,
    `<< /Title ${pdfString(doc.title)} /Subject ${pdfString(opts.subject ?? MARKER)} /Keywords ${pdfString(kw)} /Producer (@tahub/synthdata) /Creator (@tahub/synthdata) /CreationDate (D:20261211000000Z) >>`,
  );
  let trailer = `/Info ${infoRef} 0 R `;
  if (opts.encryptStub) {
    const o = '<' + '0f'.repeat(32) + '>';
    const u = '<' + 'a5'.repeat(32) + '>';
    trailer += `/Encrypt << /Filter /Standard /V 1 /R 2 /O ${o} /U ${u} /P -4 >> /ID [<${'11'.repeat(16)}> <${'11'.repeat(16)}>] `;
  }
  return b.finish(catalogRef, trailer);
}

function drawOps(it: DrawItem, enc4: (t: string) => string): string {
  const y = (v: number): number => PAGE_H - v;
  if (it.t === 'text') {
    const g = it.gray ?? 0;
    return `BT ${f(g)} g /F1 ${f(it.size)} Tf ${f(it.x)} ${f(y(it.y))} Td <${enc4(it.text)}> Tj ET`;
  }
  if (it.t === 'rule')
    return `${f(it.w)} w ${f(it.x1)} ${f(y(it.y1))} m ${f(it.x2)} ${f(y(it.y2))} l S`;
  return `${f(it.gray)} g ${f(it.x)} ${f(y(it.y + it.h))} ${f(it.w)} ${f(it.h)} re f 0 g`;
}
