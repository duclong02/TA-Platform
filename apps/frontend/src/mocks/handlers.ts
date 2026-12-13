// MSW handlers typed by the generated contract types (TC-097): a renamed field in
// contracts/openapi.yaml breaks `pnpm typecheck` here. Synthetic data only.
import { http, HttpResponse } from 'msw/http';
import type { ResponseBody } from '@tahub/contracts';
import { API_BASE_PATH } from '@/shell/api/client';

export const api = (path: string) => `*${API_BASE_PATH}${path}`;

export const fixtures = {
  health: { status: 'ok', version: '0000000-synthetic' } satisfies ResponseBody<'getHealth', 200>,
  unavailable: {
    code: 'SERVICE_UNAVAILABLE',
    message_vi: 'Dịch vụ tạm thời không khả dụng.',
    message_en: 'Service temporarily unavailable.',
    details: { retryable: true, reason: 'DATABASE_UNAVAILABLE' },
  } satisfies ResponseBody<'getCurrentSession', 503>,
  unauthenticated: {
    code: 'UNAUTHENTICATED',
    message_vi: 'Vui lòng đăng nhập.',
    message_en: 'Please sign in.',
  } satisfies ResponseBody<'getCurrentSession', 401>,
  /** Synthetic signed-in session (example.test domain, no real person). */
  session: {
    user: {
      id: '0b9e6a52-7c1d-4f3a-9e8b-5d2c4a6f8e10',
      email: 'recruiter.a@example.test',
      displayName: 'Trần Thị Mẫu',
      role: 'RECRUITER',
      status: 'active',
      language: 'vi',
      lastSignInAt: '2027-01-15T02:00:00Z',
      version: 1,
      createdAt: '2027-01-01T01:00:00Z',
    },
    expiresAt: '2027-01-15T16:59:59Z',
  } satisfies ResponseBody<'getCurrentSession', 200>,
  linkAccepted: { status: 'ACCEPTED' } satisfies ResponseBody<'requestSignInLink', 202>,
  linkInvalid: {
    code: 'LINK_INVALID',
    message_vi: 'Liên kết không hợp lệ hoặc đã hết hạn.',
    message_en: 'The link is invalid or has expired.',
  } satisfies ResponseBody<'confirmSignInLink', 401>,
  forbidden: {
    code: 'FORBIDDEN',
    message_vi: 'Bạn không có quyền.',
    message_en: 'You do not have permission.',
  } satisfies ResponseBody<'getHealth', 403>,
};

export const unavailableResponse = (retryAfter = '60') =>
  HttpResponse.json(fixtures.unavailable, { status: 503, headers: { 'Retry-After': retryAfter } });

/** Default happy-path handlers; tests override per case with `server.use(...)`. */
export const handlers = [
  http.get(api('/health'), () =>
    HttpResponse.json<ResponseBody<'getHealth', 200>>(fixtures.health),
  ),
  http.get(api('/auth/sessions/current'), () =>
    HttpResponse.json<ResponseBody<'getCurrentSession', 200>>(fixtures.session),
  ),
  http.post(api('/auth/sign-in-links'), () =>
    HttpResponse.json<ResponseBody<'requestSignInLink', 202>>(fixtures.linkAccepted, {
      status: 202,
    }),
  ),
  http.post(api('/auth/sessions'), () =>
    HttpResponse.json<ResponseBody<'confirmSignInLink', 200>>(fixtures.session),
  ),
  http.delete(api('/auth/sessions/current'), () => new HttpResponse(null, { status: 204 })),
];
