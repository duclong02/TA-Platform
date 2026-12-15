// TC-020 (frontend catalogues) / ADR-0016: messages/vi.json and en.json must have the same keys,
// no empty values, the same ICU placeholders, NFC Vietnamese with diacritics, and no value left
// untranslated unless listed in SAME_IN_BOTH. Usage: node scripts/i18n-check.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';

/**
 * Keys whose value is legitimately the same in both languages: brand, language names, and messages
 * that are only the product term for "talent" (`terms.*`, kept in one place so it can change).
 */
export const SAME_IN_BOTH = new Set([
  'app.name',
  'header.languageVi',
  'header.languageEn',
  'nav.talents',
  'talentList.title',
  'talentList.total',
]);

function flatten(obj, prefix = '', out = new Map()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
    else out.set(key, v);
  }
  return out;
}

const placeholders = (s) =>
  [...s.matchAll(/\{\s*([A-Za-z0-9_]+)/g)]
    .map((m) => m[1])
    .sort()
    .join(',');

/**
 * @param {Record<string, unknown>} vi
 * @param {Record<string, unknown>} en
 * @param {{ sameInBoth?: Set<string> }} [options]
 * @returns {string[]} problems; empty when the catalogues are consistent
 */
export function checkCatalogues(vi, en, { sameInBoth = SAME_IN_BOTH } = {}) {
  const problems = [];
  const fv = flatten(vi);
  const fe = flatten(en);
  for (const k of fv.keys()) if (!fe.has(k)) problems.push(`missing in en: ${k}`);
  for (const k of fe.keys()) if (!fv.has(k)) problems.push(`missing in vi: ${k}`);
  for (const [lang, map] of [
    ['vi', fv],
    ['en', fe],
  ]) {
    for (const [k, v] of map) {
      if (typeof v !== 'string') problems.push(`${lang}.${k}: not a string`);
      else if (v.trim() === '') problems.push(`${lang}.${k}: empty`);
    }
  }
  for (const [k, v] of fv) {
    const e = fe.get(k);
    if (typeof v !== 'string' || typeof e !== 'string' || !v.trim() || !e.trim()) continue;
    if (v !== v.normalize('NFC')) problems.push(`vi.${k}: not NFC`);
    if (placeholders(v) !== placeholders(e)) problems.push(`${k}: placeholders differ`);
    if (sameInBoth.has(k)) continue;
    if (v === e) problems.push(`${k}: same text in vi and en (untranslated?)`);
    // eslint-disable-next-line no-control-regex
    if (/^[\x00-\x7F]*$/.test(v)) problems.push(`vi.${k}: no Vietnamese diacritics`);
  }
  return problems;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const read = (l) =>
    JSON.parse(
      readFileSync(fileURLToPath(new URL(`../messages/${l}.json`, import.meta.url)), 'utf8'),
    );
  const problems = checkCatalogues(read('vi'), read('en'));
  if (problems.length) {
    console.error(`i18n:check failed (${problems.length}):\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`i18n:check ok: ${flatten(read('vi')).size} keys in vi and en`);
}
