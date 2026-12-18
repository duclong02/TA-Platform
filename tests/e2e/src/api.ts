// API helpers for test set-up (T-013): sign a browser context or a request context in through the
// real magic-link flow (request link -> captured mail -> confirm), and create users as the Admin.
// These calls go through Playwright's APIRequestContext, not the page, so they never appear in a
// flowStep trace: they are set-up, not evidence. Every flow that a TC proves is driven through the
// UI inside `flowStep`.
//
// Failures name the operation and the task that builds it, so a red run before T-014...T-020 says
// "endpoint missing" rather than failing somewhere later.
import type { APIRequestContext, APIResponse, Page, Request, Response } from '@playwright/test';
import { APP_ORIGIN } from './env.ts';
import { withLock } from './lock.ts';
import { linksIn, type MailReader } from './mail.ts';

export const API = '/api/v1';
/** ADR-0015: the session cookie. */
export const SESSION_COOKIE = '__Host-tahub_session';
/** ADR-0015: the link is `<frontend origin>/sign-in/confirm#t=<token>`. */
export const SIGN_IN_LINK = /\/sign-in\/confirm#t=/;

export type Role = 'ADMIN' | 'RECRUITER';
export type Language = 'vi' | 'en';
export interface User {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  status: 'invited' | 'active' | 'deactivated';
  language: Language;
  version: number;
}
export interface Session {
  user: User;
  expiresAt: string;
}
export interface ApiErrorBody {
  code: string;
  message_vi: string;
  message_en: string;
}

/** Which task builds each operation (IMPLEMENTATION_PLAN §4), for "missing" messages. */
const BUILT_BY: Record<string, string> = {
  createCvUpload: 'T-034',
  completeCvUpload: 'T-034/T-069',
  getParseItem: 'T-039',
  listParseItems: 'T-039',
  runMaintenance: 'T-041',
  listTalents: 'T-024',
  getTalent: 'T-024',
  listTalentHistory: 'T-024',
  createTalent: 'T-025',
  updateTalent: 'T-025',
  listPositions: 'T-026',
  upsertPosition: 'T-026',
  listValueLists: 'T-026',
  updateValueList: 'T-026',
  listProvinces: 'T-026',
  requestSignInLink: 'T-015',
  confirmSignInLink: 'T-015',
  getCurrentSession: 'T-015',
  signOut: 'T-015',
  listUsers: 'T-014',
  inviteUser: 'T-014',
  updateUser: 'T-014',
  updateMyPreferences: 'T-020',
};

export class ApiSetupError extends Error {
  override name = 'ApiSetupError';
}

/** Non-GET requests carry the frontend Origin (CSRF check, ADR-0015), as the browser does. */
const writeHeaders = { Origin: APP_ORIGIN };

async function describe(res: APIResponse): Promise<string> {
  try {
    const body = (await res.json()) as Partial<ApiErrorBody>;
    return body.code ? ` ${body.code}` : '';
  } catch {
    return '';
  }
}

export async function expectStatus(
  res: APIResponse,
  expected: number | number[],
  operationId: string,
): Promise<APIResponse> {
  const ok = Array.isArray(expected) ? expected : [expected];
  if (ok.includes(res.status())) return res;
  const where = `${operationId} (${new URL(res.url()).pathname})`;
  if (res.status() === 404 || res.status() === 405) {
    throw new ApiSetupError(
      `endpoint missing: ${where} answered ${res.status()}; built by ${BUILT_BY[operationId] ?? '?'}`,
    );
  }
  throw new ApiSetupError(
    `${where}: HTTP ${res.status()}${await describe(res)}, expected ${ok.join(' or ')}`,
  );
}

/** The token of a sign-in link (fragment `#t=`), after checking that the link is on the app origin. */
export function tokenFromLink(link: string): string {
  const u = new URL(link);
  if (u.origin !== APP_ORIGIN) {
    throw new ApiSetupError(`sign-in link is on ${u.origin}, not the app origin ${APP_ORIGIN}`);
  }
  const t = new URLSearchParams(u.hash.slice(1)).get('t');
  if (u.pathname !== '/sign-in/confirm' || !t) {
    throw new ApiSetupError('sign-in link is not /sign-in/confirm#t=<token> (ADR-0015)');
  }
  return t;
}

/** Waits for the sign-in link sent to `email` after `since`. */
export async function waitForSignInLink(
  mail: MailReader,
  email: string,
  since: Date,
): Promise<string> {
  const msg = await mail.waitForMessage({ to: email, since });
  const link = linksIn(msg, SIGN_IN_LINK)[0];
  if (!link) throw new ApiSetupError(`mail to ${email} has no /sign-in/confirm#t= link`);
  return link;
}

export async function requestSignInLink(req: APIRequestContext, email: string): Promise<void> {
  const res = await req.post(`${API}/auth/sign-in-links`, {
    data: { email },
    headers: writeHeaders,
  });
  await expectStatus(res, 202, 'requestSignInLink');
}

export async function confirmSignInLink(req: APIRequestContext, token: string): Promise<Session> {
  const res = await req.post(`${API}/auth/sessions`, { data: { token }, headers: writeHeaders });
  await expectStatus(res, 200, 'confirmSignInLink');
  return (await res.json()) as Session;
}

/** GET /auth/sessions/current: the session, or null on 401. */
export async function currentSession(req: APIRequestContext): Promise<Session | null> {
  const res = await req.get(`${API}/auth/sessions/current`);
  if (res.status() === 401) return null;
  await expectStatus(res, 200, 'getCurrentSession');
  return (await res.json()) as Session;
}

/**
 * Signs `req` (a page's `page.request`, which shares the browser context's cookies, or a
 * standalone request context) in as `email` through the real link flow. Serialised per address
 * across workers (src/lock.ts), so two workers never take each other's link.
 */
export async function signInWithLink(
  req: APIRequestContext,
  mail: MailReader,
  email: string,
): Promise<Session> {
  return withLock(email, async () => {
    const since = new Date();
    await requestSignInLink(req, email);
    const token = tokenFromLink(await waitForSignInLink(mail, email, since));
    const session = await confirmSignInLink(req, token);
    if ((await currentSession(req)) === null) {
      throw new ApiSetupError(
        `signed in as ${email}, but the next getCurrentSession was 401: the ${SESSION_COOKIE} cookie was not kept by this context`,
      );
    }
    return session;
  });
}

export async function listUsers(req: APIRequestContext): Promise<User[]> {
  const all: User[] = [];
  for (let page = 1; ; page++) {
    const res = await req.get(`${API}/users?page=${page}&pageSize=100`);
    await expectStatus(res, 200, 'listUsers');
    const body = (await res.json()) as { items: User[]; total: number };
    all.push(...body.items);
    if (body.items.length === 0 || all.length >= body.total) return all;
  }
}

export interface NewUser {
  email: string;
  displayName: string;
  role: Role;
}

/** inviteUser as an Admin; an address that already exists (an earlier test) is returned as is. */
export async function ensureUser(admin: APIRequestContext, user: NewUser): Promise<User> {
  const res = await admin.post(`${API}/users`, { data: user, headers: writeHeaders });
  if (res.status() === 409) {
    const found = (await listUsers(admin)).find(
      (u) => u.email.toLowerCase() === user.email.toLowerCase(),
    );
    if (found) return found;
  }
  await expectStatus(res, 201, 'inviteUser');
  return (await res.json()) as User;
}

/** A POST/PUT/PATCH/DELETE with the frontend Origin, for negative checks (403s) in specs. */
export function write(
  req: APIRequestContext,
  method: 'post' | 'put' | 'patch' | 'delete',
  path: string,
  data?: unknown,
): Promise<APIResponse> {
  return req[method](`${API}${path}`, { data, headers: writeHeaders });
}

/** Predicate for `page.waitForResponse`: one API call by method and path (no query). */
export function isResponse(method: string, path: string): (r: Response) => boolean {
  return (r) => r.request().method() === method && new URL(r.url()).pathname === path;
}

/** Counts the page's requests to one API call from now on (e.g. getCurrentSession once per load). */
export function countCalls(page: Page, method: string, path: string): { count: () => number } {
  // A path ending in "/" is a prefix (e.g. `${PATH.parseItems}/` = getParseItem for any id);
  // otherwise the pathname must be equal.
  const matches = path.endsWith('/')
    ? (p: string): boolean => p.startsWith(path) && p.length > path.length
    : (p: string): boolean => p === path;
  let n = 0;
  page.on('request', (r: Request) => {
    if (r.method() === method && matches(new URL(r.url()).pathname)) n++;
  });
  return { count: () => n };
}

export const PATH = {
  cvUploads: `${API}/cv-uploads`,
  parseItems: `${API}/parse-items`,
  talentSearch: `${API}/talents/search`,
  talents: `${API}/talents`,
  positions: `${API}/positions`,
  valueLists: `${API}/value-lists`,
  provinces: `${API}/provinces`,
  signInLinks: `${API}/auth/sign-in-links`,
  sessions: `${API}/auth/sessions`,
  currentSession: `${API}/auth/sessions/current`,
  users: `${API}/users`,
  preferences: `${API}/me/preferences`,
} as const;
