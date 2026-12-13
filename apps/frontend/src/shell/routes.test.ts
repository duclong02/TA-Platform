// ADR-0003 routing convention: ids as query parameters; no search text or personal data in URLs.
import { describe, expect, it } from 'vitest';
import {
  RETURN_TO_STORAGE_KEY,
  buildHref,
  rememberReturnTo,
  routeAccess,
  safeReturnTo,
  takeReturnTo,
} from './routes';

const ID = '3f0c1d2e-4b5a-4c6d-8e7f-a1b2c3d4e5f6';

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

describe('shell routes: session access and the kept page (INT-012, TC-129)', () => {
  it('classifies the sign-in pages, the public health page and the rest', () => {
    expect(routeAccess('/sign-in')).toBe('signIn');
    expect(routeAccess('/sign-in/confirm/')).toBe('signIn');
    expect(routeAccess('/health')).toBe('public');
    expect(routeAccess('/')).toBe('protected');
    expect(routeAccess('/talents/view')).toBe('protected');
  });

  it('keeps only same-origin paths with allowed parameters, never a sign-in page', () => {
    expect(safeReturnTo(`/talents/view?id=${ID}`)).toBe(`/talents/view?id=${ID}`);
    expect(safeReturnTo('//evil.example/x')).toBeUndefined();
    expect(safeReturnTo('https://evil.example/')).toBeUndefined();
    expect(safeReturnTo('/talents?q=Nguyễn')).toBeUndefined();
    expect(safeReturnTo('/sign-in/confirm')).toBeUndefined();
    expect(safeReturnTo('/x#t=abc')).toBeUndefined();
    expect(safeReturnTo(null)).toBeUndefined();
  });

  it('remembers the page once, and falls back to home', () => {
    rememberReturnTo(`/talents/view?id=${ID}`);
    expect(takeReturnTo()).toBe(`/talents/view?id=${ID}`);
    expect(takeReturnTo()).toBe('/');
    rememberReturnTo('/talents?q=secret');
    expect(localStorage.getItem(RETURN_TO_STORAGE_KEY)).toBeNull();
    expect(takeReturnTo()).toBe('/');
  });
});
