// Page description shared by the PDF writer and the raster renderer.
export const PAGE_W = 595;
export const PAGE_H = 842;

export type DrawItem =
  | { t: 'text'; x: number; y: number; size: number; text: string; gray?: number }
  | { t: 'rule'; x1: number; y1: number; x2: number; y2: number; w: number }
  | { t: 'rect'; x: number; y: number; w: number; h: number; gray: number };

export interface Page {
  items: DrawItem[];
}
export interface Doc {
  title: string;
  pages: Page[];
}
