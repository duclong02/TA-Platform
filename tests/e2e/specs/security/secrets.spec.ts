// TC-111 (frontend-bundle part, T-056): the static export holds no key, token or connection
// string. The repository and its history are scanned by gitleaks (.husky/pre-commit, ci.yml) and
// images by `pnpm scan:image`; "refuses to start without a secret" is apps/backend
// secrets.spec.ts / config.spec.ts (TC-143).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { FRONTEND_DIR, LOCAL_STACK, proxySecret } from '../../src/env.ts';
import { expect, test } from '../../src/fixtures.ts';

const PATTERNS: [string, RegExp][] = [
  ['database URL with a password', /postgres(ql)?:\/\/[^/\s"']+:[^@\s"']+@/],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['AWS-style access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Resend API key', /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}\b/],
  ['Neon API key', /\bnapi_[a-z0-9]{20,}\b/],
  [
    'backend secret names',
    /proxyAuthKeys|PROXY_AUTH_SECRET|R2_SECRET_ACCESS_KEY|RESEND_API_KEY|NEON_API_KEY|databaseUrl":/,
  ],
];

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name));
}

test('TC-111 the built frontend contains no secret', { tag: ['@security', '@M1.6'] }, () => {
  test.skip(!LOCAL_STACK, 'reads the local build output');
  const out = files(join(FRONTEND_DIR, 'out'));
  const text = out.filter((f) => /\.(js|html|css|json|txt|map)$/.test(f));
  expect(text.length, 'the build is there').toBeGreaterThan(10);
  const found: string[] = [];
  for (const f of text) {
    const body = readFileSync(f, 'utf8');
    if (body.includes(proxySecret())) found.push(`proxy secret of this run in ${f}`);
    for (const [what, re] of PATTERNS) if (re.test(body)) found.push(`${what} in ${f}`);
  }
  expect(found).toEqual([]);
});
