// Unit tests of the T-056 generator and scanner: they must fail when they should.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { parseContract } from '@tahub/workflow-graph';
import { CONTRACT_PATH } from '../src/env.ts';
import { buildMatrix, countByAccess, fillPath } from '../src/security/matrix.ts';
import { cloudLoggingFilters, scanLog, variants, type Canary } from '../src/security/log-scan.ts';

const PUBLIC = ['requestSignInLink', 'confirmSignInLink', 'getHealth'];
const INTERNAL = ['runParseJob', 'runMaintenance'];

/** A minimal contract: the agreed PUBLIC and INTERNAL operations plus `extra`. */
function contract(extra: Record<string, string> = {}, overrides: Record<string, string> = {}) {
  const ops: Record<string, string> = {
    ...Object.fromEntries(PUBLIC.map((id) => [id, '[PUBLIC]'])),
    ...Object.fromEntries(INTERNAL.map((id) => [id, '[INTERNAL]'])),
    ...extra,
    ...overrides,
  };
  const paths = Object.entries(ops)
    .map(
      ([id, roles]) =>
        `  /x/${id}:\n    get:\n      operationId: ${id}\n${roles ? `      x-roles: ${roles}\n` : ''}`,
    )
    .join('');
  return parseContract(`servers: [{ url: /api/v1 }]\npaths:\n${paths}`);
}

describe('TC-106 matrix generator', () => {
  it('classifies the four allowed tag sets, in either order', () => {
    const rows = buildMatrix(
      contract({ a: '[ADMIN]', b: '[RECRUITER, ADMIN]', c: '[ADMIN, RECRUITER]' }),
    );
    assert.deepEqual(countByAccess(rows), {
      PUBLIC: 3,
      INTERNAL: 2,
      ADMIN_ONLY: 1,
      ANY_SESSION: 2,
    });
  });

  it('fails for an operation without x-roles', () => {
    assert.throws(() => buildMatrix(contract({ untagged: '' })), /untagged: no x-roles/);
  });

  it('fails for a tag outside the allowed sets', () => {
    for (const roles of ['[MANAGER]', '[RECRUITER]', '[PUBLIC, ADMIN]', '[]'])
      assert.throws(() => buildMatrix(contract({ odd: roles })), /odd/, roles);
  });

  it('fails when the PUBLIC or INTERNAL set is not the agreed one', () => {
    assert.throws(() => buildMatrix(contract({ open: '[PUBLIC]' })), /PUBLIC operations/);
    assert.throws(
      () => buildMatrix(contract({}, { getHealth: '[ADMIN, RECRUITER]' })),
      /PUBLIC operations/,
    );
    assert.throws(() => buildMatrix(contract({ job: '[INTERNAL]' })), /INTERNAL operations/);
  });

  it('accepts the frozen contract and keeps listUsers open to Recruiters', () => {
    const rows = buildMatrix(parseContract(readFileSync(CONTRACT_PATH, 'utf8')));
    assert.equal(rows.find((r) => r.operationId === 'listUsers')?.access, 'ANY_SESSION');
    assert.equal(rows.find((r) => r.operationId === 'deleteTalent')?.access, 'ADMIN_ONLY');
  });

  it('fills path parameters', () => {
    assert.equal(
      fillPath('/value-lists/{kind}', {}, () => 'z'),
      '/value-lists/channel',
    );
    assert.equal(
      fillPath('/talents/{talentId}/history', { talentId: 'a b' }, () => 'z'),
      '/talents/a%20b/history',
    );
  });
});

describe('TC-113 log scanner', () => {
  const canaries: Canary[] = [
    { kind: 'name', value: 'Đặng Thị Hồng' },
    { kind: 'phone', value: '+84910000123' },
    { kind: 'email', value: 'hong.canary@example.test' },
    { kind: 'secret', value: 'AbCdEf0123456789' },
  ];
  const found = (line: string): string[] =>
    scanLog('x', `first\n${line}\n`, canaries).map((h) => `${h.kind}:${h.line}`);

  it('finds a name as written, decomposed, encoded, escaped and without diacritics', () => {
    const name = 'Đặng Thị Hồng';
    for (const form of [
      name,
      name.normalize('NFD'),
      name.toUpperCase(),
      encodeURIComponent(name),
      JSON.stringify({ q: name }),
      'q=dang%20thi%20hong',
      'dang thi hong',
      '\\u0110\\u1eb7ng Th\\u1ecb H\\u1ed3ng',
    ])
      assert.deepEqual(found(`log ${form} end`), ['name:2'], form);
  });

  it('finds a phone in national, international and grouped forms', () => {
    for (const form of [
      '0910000123',
      '84910000123',
      '+84910000123',
      '0910 000 123',
      '0910.000.123',
    ])
      assert.deepEqual(found(`tel ${form}`), ['phone:2'], form);
  });

  it('accepts a masked email and reports a full one', () => {
    assert.deepEqual(found('to h***@example.test'), []);
    assert.deepEqual(found('to HONG.canary@example.test'), ['email:2']);
    assert.deepEqual(found('to hong.canary%40example.test'), ['email:2']);
  });

  it('matches secrets case-sensitively and ignores ordinary lines', () => {
    assert.deepEqual(found('abcdef0123456789'), []);
    assert.deepEqual(found('AbCdEf0123456789'), ['secret:2']);
    assert.deepEqual(found('{"route":"/api/v1/talents","status":201,"durationMs":912}'), []);
  });

  it('ignores the dev server request line only for a value put in a URL on purpose', () => {
    const inUrl: Canary[] = [{ kind: 'email', value: 'url.probe@example.test', sentInUrl: true }];
    const dev = '\u001b[32m[wrangler:info]\u001b[39m GET /api/v1/talents/url.probe%40example.test';
    assert.equal(scanLog('w', dev, inUrl).length, 0);
    assert.equal(scanLog('w', '{"msg":"url.probe@example.test"}', inUrl).length, 1);
    assert.equal(scanLog('w', dev, [{ kind: 'email', value: 'url.probe@example.test' }]).length, 1);
  });

  it('skips values too short to search for', () => {
    assert.deepEqual(scanLog('x', 'An An An', [{ kind: 'name', value: 'An' }]), []);
    assert.ok(variants({ kind: 'name', value: 'Nguyễn Văn A' }).includes('Nguyen Van A'));
  });

  it('builds Cloud Logging filters for the staging query, split by length', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      kind: 'email' as const,
      value: `canary-${i}@example.test`,
    }));
    const filters = cloudLoggingFilters('p', 'stg', many, new Date('2026-01-01T00:00:00Z'), 900);
    assert.ok(filters.length > 1);
    for (const f of filters) {
      assert.ok(f.length <= 900, `${f.length}`);
      assert.match(f, /run\.googleapis\.com%2Frequests/);
      assert.match(f, /tahub-api-stg/);
      assert.match(f, /timestamp>="2026-01-01/);
    }
    const all = filters.join(' ');
    assert.ok(all.includes('"canary-39%40example.test"'));
    assert.ok(all.includes('"canary-0@example.test"'));
  });
});
