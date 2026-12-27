// The word-box layout of a page (pdftotext -bbox-layout): finding a two-column sidebar so it is read
// column by column, and keeping the hyphens pdftotext drops at a line end (TC-057). Synthetic only.
import { parseLayout, restoreHyphens, sidebarRegions, type LayoutPage } from './layout.js';

type Spec = [x: number, y: number, width: number, text: string];
const line = ([x, y, width, text]: Spec) => ({
  xMin: x,
  xMax: x + width,
  yMin: y,
  yMax: y + 12,
  words: text.split(' '),
});
const pageOf = (...lines: Spec[]): LayoutPage => ({
  width: 612,
  height: 792,
  blocks: lines.map((l) => [line(l)]),
});

const NAME: Spec = [72, 72, 210, 'Nguyen Thi Thu'];
const SIDE: Spec[] = [
  [77, 100, 54, 'Lien he'],
  [77, 114, 110, 'Phone: 0900000001'],
  [77, 128, 60, 'Ky nang'],
  [77, 142, 40, 'Excel'],
];
const MAIN: Spec[] = [
  [218, 100, 140, 'Kinh nghiem lam viec'],
  [218, 114, 300, 'Nhan vien - Cong ty Mau'],
  [218, 128, 80, 'Hoc van'],
  [218, 142, 200, 'Dai hoc Mau - Ke toan'],
];

describe('sidebarRegions', () => {
  it('reads the header, then the left column, the right column and the footer', () => {
    const footer: Spec = [72, 400, 300, 'SYNTHETIC TEST DATA'];
    expect(sidebarRegions(pageOf(NAME, ...SIDE, ...MAIN, footer))).toEqual([
      { x: 0, y: 0, width: 612, height: 100 },
      { x: 0, y: 100, width: 202, height: 300 },
      { x: 202, y: 100, width: 410, height: 300 },
      { x: 0, y: 400, width: 612, height: 392 },
    ]);
  });

  it('leaves a single column alone, also with dates aligned to the right', () => {
    const single: Spec[] = [
      NAME,
      [72, 100, 140, 'Kinh nghiem lam viec'],
      [72, 114, 200, 'Nhan vien - Cong ty Mau'],
      [450, 114, 90, '2019 - 2021'],
      [72, 128, 80, 'Hoc van'],
      [72, 142, 200, 'Dai hoc Mau - Ke toan'],
      [450, 142, 90, '2010 - 2014'],
      [450, 156, 90, '2008 - 2010'],
    ];
    expect(sidebarRegions(pageOf(...single))).toBeNull();
  });

  it('leaves a page alone when a line crosses the gap between the columns', () => {
    const across: Spec = [72, 121, 460, 'A full-width line in the middle of the page'];
    expect(sidebarRegions(pageOf(...SIDE, ...MAIN, across))).toBeNull();
  });

  it('leaves a page alone when one side has no section heading', () => {
    expect(sidebarRegions(pageOf(...SIDE.slice(1, 2), ...SIDE.slice(3), ...MAIN))).toBeNull();
  });
});

describe('restoreHyphens', () => {
  const block = (...texts: string[]): LayoutPage => ({
    width: 612,
    height: 792,
    blocks: [texts.map((t, i) => line([72, 72 + i * 14, 200, t]))],
  });

  it('puts back a hyphen dropped at the end of a line of a date, number or address', () => {
    expect(
      restoreHyphens('Date of birth: 17-121976\n', block('Date of birth: 17-12-', '1976')),
    ).toBe('Date of birth: 17-12-1976\n');
    expect(restoreHyphens('thu@mauthu.example.test', block('thu@mau-', 'thu.example.test'))).toBe(
      'thu@mau-thu.example.test',
    );
  });

  it('leaves hyphenated prose to pdftotext', () => {
    expect(restoreHyphens('development', block('devel-', 'opment'))).toBe('development');
  });
});

describe('parseLayout', () => {
  it('reads pages, blocks, lines and words and decodes the entities', () => {
    const xml = `<doc>
  <page width="612.000000" height="792.000000">
    <flow>
      <block xMin="1" yMin="2" xMax="3" yMax="4">
        <line xMin="72.1" yMin="72.0" xMax="153.6" yMax="97.8">
          <word xMin="72.1" yMin="72.0" xMax="100" yMax="97.8">R&amp;D</word>
          <word xMin="101" yMin="72.0" xMax="153.6" yMax="97.8">&lt;a&gt;</word>
        </line>
      </block>
    </flow>
  </page>
  <page width="100" height="200">
  </page>
</doc>`;
    expect(parseLayout(xml)).toEqual([
      {
        width: 612,
        height: 792,
        blocks: [[{ xMin: 72.1, yMin: 72, xMax: 153.6, yMax: 97.8, words: ['R&D', '<a>'] }]],
      },
      { width: 100, height: 200, blocks: [] },
    ]);
  });
});
