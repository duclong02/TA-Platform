// The frontend's message catalogues (apps/frontend/messages/{vi,en}.json, read only), for
// language checks (TC-021: "scan visible text against the VI catalogue") and for texts whose
// wording belongs to the frontend (e.g. the permission-denied title).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FRONTEND_DIR } from './env.ts';

export type Lang = 'vi' | 'en';
type Tree = { [k: string]: string | Tree };

const cache = new Map<Lang, Map<string, string>>();

function flatten(tree: Tree, prefix: string, out: Map<string, string>): void {
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') out.set(key, v);
    else flatten(v, key, out);
  }
}

export function catalogue(lang: Lang): Map<string, string> {
  let flat = cache.get(lang);
  if (!flat) {
    const tree = JSON.parse(
      readFileSync(join(FRONTEND_DIR, 'messages', `${lang}.json`), 'utf8'),
    ) as Tree;
    flat = new Map();
    flatten(tree, '', flat);
    cache.set(lang, flat);
  }
  return flat;
}

/** One message by key (`states.permissionDeniedTitle`); throws when the key is not there. */
export function msg(lang: Lang, key: string): string {
  const v = catalogue(lang).get(key);
  if (v === undefined) throw new Error(`frontend catalogue ${lang} has no key ${key}`);
  return v;
}

/**
 * Strings of `lang` that must not be visible when the UI is in the other language: values that
 * differ between the catalogues, have no ICU placeholder, and are at least 4 characters long
 * (brand names and language names are the same in both and so drop out).
 */
export function languageMarkers(lang: Lang): string[] {
  const mine = catalogue(lang);
  const other = catalogue(lang === 'vi' ? 'en' : 'vi');
  const otherValues = new Set(other.values());
  const out = new Set<string>();
  for (const [key, value] of mine) {
    const v = value.trim();
    if (v.length < 4 || v.includes('{') || otherValues.has(v)) continue;
    if (other.get(key) === value) continue;
    out.add(v);
  }
  return [...out];
}

/** The `lang` strings found in `text` (visible page text). Empty = the page shows none of them. */
export function stringsOf(lang: Lang, text: string): string[] {
  const t = text.normalize('NFC');
  return languageMarkers(lang).filter((s) => t.includes(s.normalize('NFC')));
}
