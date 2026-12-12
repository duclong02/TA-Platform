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
  http.delete(api('/auth/sessions/current'), () => new HttpResponse(null, { status: 204 })),
];
