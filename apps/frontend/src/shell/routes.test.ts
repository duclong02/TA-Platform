// ADR-0003 routing convention: ids as query parameters; no search text or personal data in URLs.
import { describe, expect, it } from 'vitest';
import { buildHref } from './routes';

const ID = '3f0c1d2e-4b5a-4c6d-8e7f-001122334455';

describe('shell routes: buildHref', () => {
  it('puts a record id in the query string of a static path', () => {
    expect(buildHref('/talents/view', { id: ID })).toBe(`/talents/view?id=${ID}`);
    expect(buildHref('/talents', { page: 2 })).toBe('/talents?page=2');
    expect(buildHref('/health')).toBe('/health');
  });
  it('refuses any other parameter, e.g. search text', () => {
    expect(() => buildHref('/talents', { q: 'Nguyễn' } as never)).toThrow(/not allowed/);
  });
  it('refuses values of the wrong shape (an email as id)', () => {
    expect(() => buildHref('/talents/view', { id: 'someone@example.test' })).toThrow(/invalid/);
    expect(() => buildHref('/talents', { page: '0' })).toThrow(/invalid/);
  });
  it('refuses a path with its own query or fragment', () => {
    expect(() => buildHref('/talents?q=x')).toThrow();
    expect(() => buildHref('talents')).toThrow();
  });
});
