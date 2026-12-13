// Log redaction (T-005, NFR-005, BE-043, TC-074, TC-113). Applied to every log line by JsonLogger.
// Rules: emails are masked as `a***@x.com` (P-14); phone numbers, bearer and other long tokens are
// replaced; fields that carry personal data, search text (`q`), secrets or file contents are
// dropped whatever their value. UUIDs stay, so a log line can still name what it is about.

const REDACTED = '[REDACTED]';

/** Field names whose value is never logged (compared lower-case, `-`/`_` removed). */
const DROP_EXACT = new Set([
  'q',
  'query',
  'search',
  'body',
  'content',
  'text',
  'draft',
  'name',
  'fullname',
  'displayname',
  'notes',
  'note',
  'cookie',
  'setcookie',
  'authorization',
  'xproxyauth',
  'value',
  'address',
  'url',
]);
/** Field names that contain one of these are never logged. */
const DROP_PARTS = [
  'token',
  'secret',
  'password',
  'phone',
  'apikey',
  'pepper',
  'databaseurl',
  'filecontent',
  'bytes64',
  'cvtext',
];

const EMAIL = /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Every UUID inside a string (FU-001): set aside before the token and phone passes, then put back. */
const UUID_IN_TEXT =
  /(?<![0-9A-Za-z])[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![0-9A-Za-z])/gi;
/** Placeholder delimiter: a private-use character, not a token, digit or phone-separator character. */
const HOLD = '\uE000';
const HELD = /\uE000(\d+)\uE000/g;
/** 32+ token characters with at least one digit and one letter (plain kebab-case words stay). */
const LONG_TOKEN = /[A-Za-z0-9_~+-]{32,}={0,2}/g;
const TOKEN_LIKE = (m: string): boolean => /\d/.test(m) && /[A-Za-z]/.test(m) && !UUID.test(m);
/** A run of digits with optional separators, at least 9 digits: a phone number in any common form. */
const PHONE_LIKE = /\+?\(?\d[\d\s().-]{7,}\d/g;

const normKey = (k: string): string => k.toLowerCase().replace(/[-_]/g, '');

export function maskEmail(email: string): string {
  return email.replace(EMAIL, (_m, first: string, domain: string) => `${first}***@${domain}`);
}

export function redactString(s: string): string {
  // FU-001: digit runs that cross a UUID's hyphens (`…ab4-1234-5678-9…`) looked like a phone
  // number, so request ids and entity ids were mangled. UUIDs carry no personal data: hold them out.
  const held: string[] = [];
  const masked = s
    .replaceAll(HOLD, '\uFFFD') // input cannot forge a placeholder
    .replace(BEARER, (_m, scheme: string) => `${scheme} ${REDACTED}`)
    .replace(UUID_IN_TEXT, (m) => `${HOLD}${held.push(m) - 1}${HOLD}`)
    .replace(LONG_TOKEN, (m) => (TOKEN_LIKE(m) ? '[TOKEN]' : m))
    .replace(PHONE_LIKE, (m) => (m.replace(/\D/g, '').length >= 9 ? '[PHONE]' : m));
  return maskEmail(
    held.length === 0 ? masked : masked.replace(HELD, (_m, i: string) => held[Number(i)] ?? ''),
  );
}

function dropKey(key: string): boolean {
  const k = normKey(key);
  return DROP_EXACT.has(k) || DROP_PARTS.some((p) => k.includes(p));
}

const isEmailKey = (key: string): boolean => normKey(key).includes('email');

/** Deep copy of `v` that is safe to log. */
export function redactValue(v: unknown, depth = 0): unknown {
  if (v === null || v === undefined) return v;
  if (typeof v === 'string') return redactString(v);
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'bigint') return v.toString();
  if (v instanceof Date) return v.toISOString();
  if (v instanceof Uint8Array || v instanceof ArrayBuffer) return `[BINARY ${v.byteLength} bytes]`;
  if (depth > 6) return '[DEPTH]';
  if (v instanceof Error) {
    // The message is never logged: library and parser messages can quote the data they choked on
    // (a CV sentence, a column value), which no pattern can recognise. Name, code and frames only.
    const code: unknown = (v as unknown as { code?: unknown }).code;
    const frames = (v.stack ?? '')
      .split('\n')
      .filter((l) => /^\s+at /.test(l))
      .slice(0, 15)
      .map((l) => redactString(l.trim()));
    return {
      name: v.name,
      ...(typeof code === 'string' ? { code } : {}),
      ...(frames.length > 0 ? { frames } : {}),
    };
  }
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => redactValue(x, depth + 1));
  if (typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (isEmailKey(k) && typeof x === 'string') out[k] = maskEmail(x);
      else if (dropKey(k)) out[k] = REDACTED;
      else out[k] = redactValue(x, depth + 1);
    }
    return out;
  }
  return `[${typeof v}]`;
}
