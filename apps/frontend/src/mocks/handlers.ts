// MSW handlers typed by the generated contract types (TC-097): a renamed field in
// contracts/openapi.yaml breaks `pnpm typecheck` here. Synthetic data only.
import { http, HttpResponse } from 'msw/http';
import type { RequestBody, ResponseBody } from '@tahub/contracts';
import { API_BASE_PATH } from '@/shell/api/client';

export const api = (path: string) => `*${API_BASE_PATH}${path}`;

type User = ResponseBody<'updateUser', 200>;

/** Synthetic TA users (example.test domain, no real person). */
const users = {
  admin: {
    id: '5d7f3a10-2b4c-4e6f-8a9b-0c1d2e3f4a51',
    email: 'admin.a@example.test',
    displayName: 'Nguyễn Văn Quản',
    role: 'ADMIN',
    status: 'active',
    language: 'vi',
    lastSignInAt: '2027-01-15T01:00:00Z',
    version: 3,
    createdAt: '2027-01-01T00:00:00Z',
  },
  recruiter: {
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
  invited: {
    id: '9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c62',
    email: 'recruiter.b@example.test',
    displayName: 'Lê Minh Thử',
    role: 'RECRUITER',
    status: 'invited',
    language: 'vi',
    lastSignInAt: null,
    version: 1,
    createdAt: '2027-01-10T03:00:00Z',
  },
} satisfies Record<string, User>;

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
  users,
  /** Synthetic signed-in session of a Recruiter (example.test domain, no real person). */
  session: {
    user: users.recruiter,
    expiresAt: '2027-01-15T16:59:59Z',
  } satisfies ResponseBody<'getCurrentSession', 200>,
  /** Synthetic signed-in session of an Admin. */
  adminSession: {
    user: users.admin,
    expiresAt: '2027-01-15T16:59:59Z',
  } satisfies ResponseBody<'getCurrentSession', 200>,
  userList: {
    items: [users.admin, users.recruiter, users.invited],
    page: 1,
    pageSize: 25,
    total: 3,
  } satisfies ResponseBody<'listUsers', 200>,
  lastAdmin: {
    code: 'LAST_ADMIN',
    message_vi: 'Phải còn ít nhất một Admin.',
    message_en: 'At least one active Admin must remain.',
  } satisfies ResponseBody<'updateUser', 409>,
  emailExists: {
    code: 'EMAIL_ALREADY_EXISTS',
    message_vi: 'Email đã tồn tại.',
    message_en: 'This email already exists.',
  } satisfies ResponseBody<'inviteUser', 409>,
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
  http.get(api('/users'), () =>
    HttpResponse.json<ResponseBody<'listUsers', 200>>(fixtures.userList),
  ),
  http.post(api('/users'), async ({ request }) => {
    const body = (await request.json()) as RequestBody<'inviteUser'>;
    return HttpResponse.json<ResponseBody<'inviteUser', 201>>(
      {
        id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e73',
        ...body,
        status: 'invited',
        language: 'vi',
        lastSignInAt: null,
        version: 1,
        createdAt: '2027-01-15T04:00:00Z',
      },
      { status: 201 },
    );
  }),
  http.patch<{ userId: string }, RequestBody<'updateUser'>, ResponseBody<'updateUser', 200 | 404>>(
    api('/users/:userId'),
    async ({ request, params }) => {
      const body = await request.json();
      const user = fixtures.userList.items.find((u) => u.id === params.userId);
      if (!user) {
        return HttpResponse.json<ResponseBody<'updateUser', 404>>(
          { code: 'NOT_FOUND', message_vi: 'Không tìm thấy.', message_en: 'Not found.' },
          { status: 404 },
        );
      }
      const { version, ...changes } = body;
      return HttpResponse.json<ResponseBody<'updateUser', 200>>({
        ...user,
        ...changes,
        version: version + 1,
      });
    },
  ),
];
