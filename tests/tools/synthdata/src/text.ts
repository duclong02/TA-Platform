export const nfc = (s: string): string => s.normalize('NFC');
export const nfd = (s: string): string => s.normalize('NFD');

/** Remove diacritics; Đ/đ have no decomposition so they are mapped explicitly. */
export function stripDiacritics(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/Đ/g, 'D').replace(/đ/g, 'd');
}

/** Alternate NFC/NFD per word, so one string holds both forms. */
export function mixedForm(s: string): string {
  return s
    .split(' ')
    .map((w, i) => (i % 2 === 0 ? w.normalize('NFD') : w.normalize('NFC')))
    .join(' ');
}

export function asciiSlug(s: string): string {
  return stripDiacritics(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.|\.$/g, '');
}
