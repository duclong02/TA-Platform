// Synthetic inputs for `measure-children` (T-036, R2-07), generated at run time: nothing is read
// from disk and nothing is real (every document carries MARKER; addresses are example.test).
// Plain Node (zlib) only, so the DOCX and PNG builders need no image tool.
import { crc32, deflateRawSync, deflateSync } from 'node:zlib';

export const MARKER = 'SYNTHETIC TEST DATA';

/** Small seeded generator (xorshift32): the same seed gives the same bytes. */
function random(seed: number): () => number {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x;
  };
}

function pngChunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
}

/** An 8-bit RGB PNG of random pixels: incompressible, so the file is about width x height x 3. */
export function noisePng(width: number, height: number, seed: number): Buffer {
  const next = random(seed);
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    const row = y * (1 + width * 3); // first byte of a row: filter type 0
    for (let x = 1; x <= width * 3; x++) raw[row + x] = next() & 0xff;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 1 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function zip(files: readonly { name: string; data: Buffer }[]): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const packed = deflateRawSync(f.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt32LE(crc32(f.data), 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    local.copy(entry, 6, 4, 28); // version needed .. name length: same layout
    entry.writeUInt32LE(offset, 42);
    locals.push(local, name, packed);
    central.push(entry, name);
    offset += local.length + name.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const LINES = [
  'Họ và tên: Ứng Viên Tổng Hợp',
  'Email: synthetic.candidate@example.test',
  'Kinh nghiệm: Chuyên viên tuyển dụng tại Công ty Giả Định, Hà Nội',
  'Học vấn: Đại học Mẫu, ngành Quản trị nhân lực',
  'Kỹ năng: phỏng vấn, đánh giá năng lực, lập kế hoạch nguồn ứng viên',
  'Experience: recruiter at an invented company, handled synthetic pipelines',
  'Mục tiêu nghề nghiệp: phát triển đội ngũ bền vững và minh bạch',
];

const paragraph = (text: string): string =>
  `<w:p><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

const PAGE_BREAK = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';

/** A square picture 9 cm wide (EMU). */
const picture = (n: number): string =>
  '<w:p><w:r><w:drawing><wp:inline><wp:extent cx="3240000" cy="3240000"/>' +
  `<wp:docPr id="${n}" name="p${n}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
  `<pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="p${n}"/><pic:cNvPicPr/></pic:nvPicPr>` +
  `<pic:blipFill><a:blip r:embed="img${n}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
  '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="3240000" cy="3240000"/></a:xfrm>' +
  '<a:prstGeom prst="rect"/></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';

/**
 * A CV-like DOCX of `pages` A4 pages of Vietnamese and English text; with `imagePixels`, one
 * noise picture of that size (square) per page (20 pages of 385 px are about 9 MB).
 */
export function cvDocx(o: { pages: number; imagePixels?: number; linesPerPage?: number }): Buffer {
  const lines = o.linesPerPage ?? 14;
  const body: string[] = [];
  const media: { name: string; data: Buffer }[] = [];
  for (let page = 1; page <= o.pages; page++) {
    if (page > 1) body.push(PAGE_BREAK);
    body.push(paragraph(`${MARKER} - trang ${page}/${o.pages}`));
    for (let i = 0; i < lines; i++)
      body.push(paragraph(`${page}.${i + 1} ${LINES[(page + i) % LINES.length]}`));
    if (o.imagePixels !== undefined) {
      body.push(picture(page));
      media.push({
        name: `word/media/p${page}.png`,
        data: noisePng(o.imagePixels, o.imagePixels, page),
      });
    }
  }
  const ns =
    'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
  const xml = (s: string): Buffer =>
    Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${s}`, 'utf8');
  return zip([
    {
      name: '[Content_Types].xml',
      data: xml(
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>' +
          '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
          '</Types>',
      ),
    },
    {
      name: '_rels/.rels',
      data: xml(
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="doc" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
          '</Relationships>',
      ),
    },
    {
      name: 'word/document.xml',
      data: xml(
        `<w:document ${ns}><w:body>${body.join('')}` +
          '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr>' +
          '</w:body></w:document>',
      ),
    },
    {
      name: 'word/_rels/document.xml.rels',
      data: xml(
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          media
            .map(
              (_, i) =>
                `<Relationship Id="img${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/p${i + 1}.png"/>`,
            )
            .join('') +
          '</Relationships>',
      ),
    },
    ...media,
  ]);
}
