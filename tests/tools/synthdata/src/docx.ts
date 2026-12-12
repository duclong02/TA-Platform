import { makeZip } from './zip.ts';
import type { Block, CvContent, CvSpec } from './cv.ts';
import { MARKER } from './constants.ts';

const xml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const para = (b: Block): string => {
  const text = b.kind === 'bullet' ? `- ${b.text}` : b.text;
  const rpr =
    b.kind === 'name'
      ? '<w:rPr><w:b/><w:sz w:val="44"/></w:rPr>'
      : b.kind === 'heading'
        ? '<w:rPr><w:b/><w:sz w:val="26"/></w:rPr>'
        : '';
  return `<w:p><w:r>${rpr}<w:t xml:space="preserve">${xml(text)}</w:t></w:r></w:p>`;
};

const CT = (extra = '') =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>${extra}</Types>`;
const RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`;
const core = (title: string): string =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xml(title)}</dc:title><dc:subject>${MARKER}</dc:subject><cp:keywords>${MARKER}</cp:keywords></cp:coreProperties>`;

export interface DocxOptions {
  /** Inert macro canary: a vbaProject.bin part holding a text payload, never executable code. */
  macroCanary?: string;
}

export function buildDocx(spec: CvSpec, content: CvContent, opts: DocxOptions = {}): Buffer {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const footer = `<w:p><w:r><w:t>${MARKER}</w:t></w:r></w:p>`;
  let body: string;
  if (spec.layout === 'two-column' || spec.layout === 'ats') {
    const cell = (blocks: Block[], w: number): string =>
      `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/></w:tcPr>${blocks.map(para).join('') || '<w:p/>'}</w:tc>`;
    const head = content.blocks.filter((b) => b.col === 'head');
    const side = content.blocks.filter((b) => b.col === 'side');
    const main = content.blocks.filter((b) => b.col === 'main');
    body = `${head.map(para).join('')}<w:tbl><w:tr>${cell(side, 3000)}${cell(main, 7000)}</w:tr></w:tbl>`;
  } else body = content.blocks.map(para).join('');
  const files: Record<string, string | Uint8Array> = {
    '[Content_Types].xml': CT(
      opts.macroCanary
        ? '<Override PartName="/word/vbaProject.bin" ContentType="application/vnd.ms-office.vbaProject"/>'
        : '',
    ),
    '_rels/.rels': RELS,
    'docProps/core.xml': core(`${spec.id} (${MARKER})`),
    'word/document.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}${footer}<w:sectPr/></w:body></w:document>`,
  };
  if (opts.macroCanary)
    files['word/vbaProject.bin'] = Buffer.from(
      `SYNTHETIC TEST DATA inert macro canary: ${opts.macroCanary}\nAutoOpen -> would create the marker file. This part contains no executable code.\n`,
    );
  return makeZip(files);
}
