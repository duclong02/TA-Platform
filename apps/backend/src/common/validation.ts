// Small request validators (contract shapes are simple; the contract package is a dev dependency
// only, so the runtime checks are written out). Every failure is 400 VALIDATION_FAILED with
// `details.fields` (contract ErrorDetailsValidation). Rules are codes, never echoes of the input.
import { AppError } from './errors/app-error.js';

export interface FieldError {
  path: string;
  rule: string;
}

export class Checker {
  readonly errors: FieldError[] = [];

  fail(path: string, rule: string): void {
    this.errors.push({ path, rule });
  }

  /** Throws VALIDATION_FAILED if any check failed. */
  done(): void {
    if (this.errors.length > 0) throw new AppError('VALIDATION_FAILED', { fields: this.errors });
  }
}

export function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Body must be a JSON object with only the listed keys (contract `additionalProperties: false`). */
export function objectBody(
  c: Checker,
  body: unknown,
  allowed: readonly string[],
): Record<string, unknown> {
  if (!isObject(body)) {
    c.fail('body', 'object');
    c.done();
    return {};
  }
  for (const k of Object.keys(body)) if (!allowed.includes(k)) c.fail(k, 'unknown_field');
  return body;
}

const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Trimmed, lower-cased email (BE-001, BE-011), or undefined after recording the error. */
export function email(c: Checker, path: string, v: unknown): string | undefined {
  if (v === undefined) return void c.fail(path, 'required');
  if (typeof v !== 'string') return void c.fail(path, 'string');
  const e = v.trim().toLowerCase();
  if (e.length > 254 || !EMAIL.test(e)) return void c.fail(path, 'email');
  return e;
}

/** NFC, trimmed text of min..max characters without control characters. */
export function text(
  c: Checker,
  path: string,
  v: unknown,
  min: number,
  max: number,
  required = true,
): string | undefined {
  if (v === undefined) return void (required ? c.fail(path, 'required') : undefined);
  if (typeof v !== 'string') return void c.fail(path, 'string');
  const t = v.normalize('NFC').trim();
  if (CONTROL.test(t)) return void c.fail(path, 'control_characters');
  if ([...t].length < min) return void c.fail(path, min === 1 ? 'required' : 'too_short');
  if ([...t].length > max) return void c.fail(path, 'too_long');
  return t;
}

export function oneOf<T extends string>(
  c: Checker,
  path: string,
  v: unknown,
  allowed: readonly T[],
  required = true,
): T | undefined {
  if (v === undefined) return void (required ? c.fail(path, 'required') : undefined);
  if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v))
    return void c.fail(path, 'enum');
  return v as T;
}

/** Integer in min..max. Query strings arrive as text; pass `fromQuery` to accept digits only. */
export function integer(
  c: Checker,
  path: string,
  v: unknown,
  opts: { min: number; max?: number; fallback?: number; fromQuery?: boolean },
): number | undefined {
  if (v === undefined) {
    if (opts.fallback !== undefined) return opts.fallback;
    return void c.fail(path, 'required');
  }
  let n: number;
  if (opts.fromQuery) {
    if (typeof v !== 'string' || !/^\d{1,9}$/.test(v)) return void c.fail(path, 'integer');
    n = Number(v);
  } else {
    if (typeof v !== 'number' || !Number.isSafeInteger(v)) return void c.fail(path, 'integer');
    n = v;
  }
  if (n < opts.min) return void c.fail(path, 'minimum');
  if (opts.max !== undefined && n > opts.max) return void c.fail(path, 'maximum');
  return n;
}

export function uuidParam(path: string, v: unknown): string {
  if (typeof v !== 'string' || !UUID.test(v)) {
    throw new AppError('VALIDATION_FAILED', { fields: [{ path, rule: 'uuid' }] });
  }
  return v.toLowerCase();
}
