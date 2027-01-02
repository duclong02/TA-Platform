// TC-113 (T-056): search captured logs for personal data and secrets. Pure functions (unit-tested
// in test/security.test.ts); reading files and the database is the callers' job.
// A "canary" is any value that must never appear: planted by the security specs, or every personal
// value found in the database after a run. Emails may appear only masked (`a***@x.com`, P-14).

export type CanaryKind = 'name' | 'phone' | 'email' | 'text' | 'file' | 'secret';

export interface Canary {
  kind: CanaryKind;
  value: string;
  /**
   * Sent in a URL on purpose by a hostile-input probe. `wrangler dev` prints its own request line
   * with the path (a local development console; deployed Workers have invocation logs off,
   * wrangler.jsonc), so those lines alone are ignored for this value.
   */
  sentInUrl?: true;
}

/** `wrangler dev`'s own console lines, not written by the Worker script. */
const DEV_SERVER_LINE = /\[wrangler:[a-z]+\]/;

/** Shorter values would match ordinary log words. */
export const MIN_CANARY_LENGTH = 6;

const strip = (s: string): string =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');

const unicodeEscaped = (s: string): string =>
  s.replace(/[\u0080-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

function phoneForms(value: string): string[] {
  const digits = value.replace(/\D/g, '');
  const subscriber = digits.startsWith('84')
    ? digits.slice(2)
    : digits.startsWith('0')
      ? digits.slice(1)
      : digits;
  if (subscriber.length < 8) return [value, digits];
  const national = `0${subscriber}`;
  const grouped = (sep: string): string =>
    `${national.slice(0, 4)}${sep}${national.slice(4, 7)}${sep}${national.slice(7)}`;
  return [value, national, `84${subscriber}`, grouped(' '), grouped('.'), grouped('-')];
}

/** Every form in which the value could reach a log line. */
export function variants(c: Canary): string[] {
  if (c.kind === 'secret') return [c.value];
  const base = c.kind === 'phone' ? phoneForms(c.value) : [c.value];
  const out = new Set<string>();
  for (const v of base) {
    for (const form of [v.normalize('NFC'), v.normalize('NFD'), strip(v)]) {
      out.add(form);
      out.add(JSON.stringify(form).slice(1, -1));
      out.add(unicodeEscaped(form));
      const encoded = encodeURIComponent(form);
      out.add(encoded);
      out.add(encoded.replace(/%20/g, '+'));
    }
  }
  return [...out].filter((v) => v.length >= MIN_CANARY_LENGTH);
}

export interface Hit {
  source: string;
  line: number;
  kind: CanaryKind;
  value: string;
}

export function scanLog(source: string, text: string, canaries: readonly Canary[]): Hit[] {
  const lines = text.split('\n');
  const lower = lines.map((l) => l.toLowerCase());
  const whole = lower.join('\n');
  const hits: Hit[] = [];
  const seen = new Set<string>();
  for (const c of canaries) {
    const key = `${c.kind}:${c.value}`;
    if (seen.has(key) || c.value.trim().length < MIN_CANARY_LENGTH) continue;
    seen.add(key);
    const exact = c.kind === 'secret';
    for (const v of variants(c)) {
      const needle = exact ? v : v.toLowerCase();
      if (!exact && !whole.includes(needle)) continue;
      const at = (exact ? lines : lower).findIndex(
        (l, i) => l.includes(needle) && !(c.sentInUrl && DEV_SERVER_LINE.test(lines[i] ?? '')),
      );
      if (at < 0) continue;
      hits.push({ source, line: at + 1, kind: c.kind, value: c.value });
      break;
    }
  }
  return hits;
}

/** Cloud Logging filters are limited in length, so the values are split over several filters. */
export function cloudLoggingFilters(
  project: string,
  envSuffix: string,
  canaries: readonly Canary[],
  since: Date,
  maxLength = 18_000,
): string[] {
  const head =
    `resource.type="cloud_run_revision" ` +
    `resource.labels.service_name=("tahub-api-${envSuffix}" OR "tahub-worker-${envSuffix}") ` +
    `logName=("projects/${project}/logs/run.googleapis.com%2Frequests" ` +
    `OR "projects/${project}/logs/run.googleapis.com%2Fstdout" ` +
    `OR "projects/${project}/logs/run.googleapis.com%2Fstderr") ` +
    `timestamp>="${since.toISOString()}" `;
  const terms = [
    ...new Set(
      canaries
        .filter((c) => c.value.trim().length >= MIN_CANARY_LENGTH)
        .flatMap((c) => {
          if (c.kind === 'secret') return [c.value];
          const forms = [c.value.normalize('NFC'), c.value.normalize('NFD')];
          return [...forms, ...forms.map(encodeURIComponent)];
        }),
    ),
  ].map((v) => JSON.stringify(v));
  const filters: string[] = [];
  let batch: string[] = [];
  const render = (b: string[]): string =>
    `${head}SEARCH_ANY`.replace('SEARCH_ANY', `(${b.join(' OR ')})`);
  for (const term of terms) {
    if (batch.length > 0 && render([...batch, term]).length > maxLength) {
      filters.push(render(batch));
      batch = [];
    }
    batch.push(term);
  }
  if (batch.length > 0) filters.push(render(batch));
  return filters;
}
