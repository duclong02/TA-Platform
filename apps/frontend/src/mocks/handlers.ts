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

const item = (
  code: string,
  label_vi: string,
  label_en: string,
  sortOrder: number,
  hidden = false,
) => ({
  code,
  label_vi,
  label_en,
  hidden,
  inUse: hidden,
  sortOrder,
});

/** Q-043 lists; one channel is hidden (TC-025: not offered for new choices). */
const valueLists = {
  status: {
    kind: 'status',
    version: 1,
    values: [
      item('NEW', 'Mới', 'New', 1),
      item('NOT_DECIDED', 'Chưa quyết định', 'Not decided', 2),
      item('NOT_SUITABLE', 'Không phù hợp', 'Not suitable', 3),
      item('INTERVIEW', 'Phỏng vấn', 'Interview', 4),
      item('OFFER', 'Mời nhận việc', 'Offer', 5),
      item('HIRED', 'Đã tuyển', 'Hired', 6),
      item('WITHDRAWN', 'Rút hồ sơ', 'Withdrawn', 7),
    ],
  },
  channel: {
    kind: 'channel',
    version: 2,
    values: [
      item('FACEBOOK', 'Facebook', 'Facebook', 1),
      item('CHO_TOT', 'Chợ Tốt', 'Chợ Tốt', 2),
      item('TIKTOK', 'TikTok', 'TikTok', 3, true),
      item('LINKEDIN', 'LinkedIn', 'LinkedIn', 4),
      item('REFERRAL', 'Giới thiệu', 'Referral', 5),
      item('JOB_PORTAL', 'Trang tuyển dụng', 'Job portal', 6),
      item('OTHER', 'Khác', 'Other', 7),
    ],
  },
} satisfies ResponseBody<'listValueLists', 200>;

/** A few entries of the official post-2025 list (public names; codes synthetic). */
const provinces = {
  items: [
    { code: 'P01', name: 'Hà Nội' },
    { code: 'P79', name: 'TP. Hồ Chí Minh' },
    { code: 'P48', name: 'Đà Nẵng' },
    { code: 'P46', name: 'Huế' },
  ],
} satisfies ResponseBody<'listProvinces', 200>;

/** Q-011 style positions; one free-title position without a department code (BE-020 AC2). */
const positions = {
  items: [
    {
      id: '7e1f2a3b-4c5d-4e6f-8a7b-9c0d1e2f3a01',
      levelCode: 'CVCC',
      departmentCode: 'KTQT',
      title: 'Chuyên viên cao cấp Kế toán quản trị',
      version: 1,
    },
    {
      id: '7e1f2a3b-4c5d-4e6f-8a7b-9c0d1e2f3a02',
      levelCode: 'NV',
      departmentCode: 'KDTT',
      title: 'Nhân viên Kinh doanh thị trường',
      version: 1,
    },
    {
      id: '7e1f2a3b-4c5d-4e6f-8a7b-9c0d1e2f3a03',
      levelCode: 'QL',
      departmentCode: null,
      title: 'Quản lý kho vận',
      version: 1,
    },
  ],
  levels: [
    { code: 'CVCC', meaning: 'Chuyên viên cao cấp' },
    { code: 'NV', meaning: 'Nhân viên' },
    { code: 'QL', meaning: 'Quản lý' },
  ],
  departments: [
    { code: 'KTQT', meaning: 'Kế toán quản trị' },
    { code: 'KDTT', meaning: 'Kinh doanh thị trường' },
  ],
  page: 1,
  pageSize: 500,
  total: 3,
} satisfies ResponseBody<'listPositions', 200>;

type TalentSummary = ResponseBody<'listTalents', 200>['items'][number];

/** Synthetic talents (no real person; phones use subscriber digits 000xxxx, emails @example.test). */
const talents: TalentSummary[] = [
  {
    id: '1a2b3c4d-0001-4a00-8000-000000000001',
    fullName: 'Nguyễn Văn An',
    headline: 'Kế toán tổng hợp (mẫu)',
    primaryPhone: '0910001001',
    primaryEmail: 'an.nguyen@example.test',
    provinceCode: 'P01',
    owner: { id: users.recruiter.id, displayName: users.recruiter.displayName },
    reviewStatus: 'checked',
    consentStatus: 'given',
    updatedAt: '2027-01-15T03:30:00Z',
  },
  {
    id: '1a2b3c4d-0002-4a00-8000-000000000002',
    fullName: 'Trần Minh Đức',
    headline: null,
    primaryPhone: '0920002002',
    primaryEmail: null,
    provinceCode: 'P79',
    owner: { id: users.admin.id, displayName: users.admin.displayName },
    reviewStatus: 'unchecked',
    consentStatus: 'unknown',
    updatedAt: '2027-01-14T09:00:00Z',
  },
  {
    id: '1a2b3c4d-0003-4a00-8000-000000000003',
    fullName: 'Lê Thị Mẫu',
    headline: 'Nhân viên kinh doanh (mẫu)',
    primaryPhone: null,
    primaryEmail: 'mau.le@example.test',
    provinceCode: null,
    owner: { id: users.recruiter.id, displayName: users.recruiter.displayName },
    reviewStatus: 'unchecked',
    consentStatus: 'given',
    updatedAt: '2027-01-13T01:00:00Z',
  },
];

/** Accent-insensitive like BE-013 (đ -> d), for the mock only. */
const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();

type Talent = ResponseBody<'getTalent', 200>;

/** A synthetic talent with data in every group (TC-038). */
const talent: Talent = {
  id: talents[0]!.id,
  version: 4,
  fullName: 'Nguyễn Văn An',
  headline: 'Kế toán tổng hợp (mẫu)',
  summary: 'Năm năm kinh nghiệm kế toán (dữ liệu mẫu).',
  birthDate: '1995-01-01',
  birthDatePrecision: 'year',
  gender: 'male',
  provinceCode: 'P01',
  wardDistrictText: 'Phường Mẫu',
  locationText: 'Hà Nội',
  selfIntroduction: 'Tôi là ứng viên mẫu cho kiểm thử.',
  sourceChannelCode: 'JOB_PORTAL',
  owner: { id: users.recruiter.id, displayName: users.recruiter.displayName },
  reviewStatus: 'checked',
  consentStatus: 'given',
  contacts: [
    {
      id: 'c0000000-0000-4000-8000-000000000001',
      type: 'phone',
      value: '+84910001001',
      isPrimary: true,
    },
    {
      id: 'c0000000-0000-4000-8000-000000000002',
      type: 'email',
      value: 'an.nguyen@example.test',
      isPrimary: true,
    },
  ],
  experiences: [
    {
      id: 'e0000000-0000-4000-8000-000000000001',
      company: 'Công ty Mẫu',
      title: 'Kế toán viên',
      startMonth: '2020-03',
      endMonth: null,
      datePrecision: 'month',
      isCurrent: true,
      bullets: ['Lập báo cáo tháng (mẫu)'],
    },
  ],
  educations: [
    {
      id: 'd0000000-0000-4000-8000-000000000001',
      level: 'DAI_HOC',
      school: 'Trường Đại học Mẫu',
      major: 'Kế toán',
      startMonth: '2013-09',
      endMonth: '2017-06',
    },
  ],
  skills: [
    { id: 'f0000000-0000-4000-8000-000000000001', rawText: 'Excel', category: 'tool', level: null },
    {
      id: 'f0000000-0000-4000-8000-000000000002',
      rawText: 'Giao tiếp',
      category: 'soft',
      level: null,
    },
  ],
  items: [
    {
      id: 'a0000000-0000-4000-8000-000000000001',
      kind: 'certificate',
      name: 'Chứng chỉ mẫu',
      issuer: 'Tổ chức Mẫu',
      year: 2021,
    },
  ],
  consents: [
    {
      id: 'b0000000-0000-4000-8000-000000000001',
      purpose: 'recruitment',
      source: 'job_portal',
      grantedDate: '2027-01-10',
      withdrawnDate: null,
      evidenceNote: null,
    },
  ],
  applications: [
    {
      id: '90000000-0000-4000-8000-000000000001',
      position: positions.items[0]!,
      appliedDate: '2027-01-10',
      channelCode: 'JOB_PORTAL',
      statusCode: 'INTERVIEW',
      cvFileId: '80000000-0000-4000-8000-000000000001',
    },
  ],
  createdAt: '2027-01-10T02:00:00Z',
  updatedAt: '2027-01-15T03:30:00Z',
};

const history: ResponseBody<'listTalentHistory', 200> = {
  items: [
    {
      id: '70000000-0000-4000-8000-000000000002',
      at: '2027-01-15T03:30:00Z',
      actor: { id: users.admin.id, displayName: users.admin.displayName },
      action: 'update',
      field: 'headline',
      oldValue: 'Kế toán (mẫu)',
      newValue: 'Kế toán tổng hợp (mẫu)',
    },
    {
      id: '70000000-0000-4000-8000-000000000001',
      at: '2027-01-10T02:00:00Z',
      actor: { id: users.recruiter.id, displayName: users.recruiter.displayName },
      action: 'create',
      field: null,
      oldValue: null,
      newValue: null,
    },
  ],
  page: 1,
  pageSize: 25,
  total: 2,
};

const duplicateMatch = (t: TalentSummary, on: { type: 'phone' | 'email'; value: string }) => ({
  talentId: t.id,
  fullName: t.fullName,
  primaryPhone: t.primaryPhone ?? null,
  primaryEmail: t.primaryEmail ?? null,
  matchedOn: [on],
  updatedAt: t.updatedAt,
});

/** Digits of a VN phone with the leading 0 / +84 removed (mock of BE-011, enough for tests). */
const phoneKey = (v: string) => v.replace(/\D/g, '').replace(/^84/, '').replace(/^0/, '');

export const fixtures = {
  talents,
  talent,
  history,
  valueLists,
  provinces,
  positions,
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
  usage: {
    database: {
      usedBytes: 107374182,
      limitBytes: 1073741824,
      ratio: 107374182 / 1073741824,
      warning: false,
    },
    storage: { usedBytes: 2147483648, limitBytes: 10737418240, ratio: 0.2, warning: false },
    lastBackupAt: '2027-01-14T19:00:00Z',
    measuredAt: '2027-01-15T03:00:00Z',
  } satisfies ResponseBody<'getUsage', 200>,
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

/** Synthetic upload (INT-006): ids, the signed storage URL of the mock, a parse item. */
export const UPLOAD_ID = 'a1000000-0000-4000-8000-000000000001';
export const PARSE_ITEM_ID = 'a2000000-0000-4000-8000-000000000002';
export const STORAGE_ORIGIN = 'https://storage.example.test';
export const storageUrl = (index: number) =>
  `${STORAGE_ORIGIN}/incoming/${UPLOAD_ID}/${index}?X-Amz-Signature=synthetic`;

export const parseItem = (
  over: Partial<ResponseBody<'getParseItem', 200>> = {},
): ResponseBody<'getParseItem', 200> => ({
  id: PARSE_ITEM_ID,
  status: 'PARSED',
  version: 1,
  cvFile: {
    id: 'a3000000-0000-4000-8000-000000000003',
    originalFileName: 'cv-mau.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 2048,
    pages: 2,
    hasTextLayer: true,
  },
  totalPages: 2,
  pagesRead: 2,
  reasons: [],
  draft: { fullName: 'Phạm Văn Mẫu' },
  consentDefault: { source: 'job_portal' },
  possibleDuplicates: [],
  uploadedBy: { id: users.recruiter.id, displayName: users.recruiter.displayName },
  createdAt: '2027-01-15T03:00:00Z',
  finishedAt: '2027-01-15T03:00:09Z',
  ...over,
});

/** Synthetic review queue / failed list rows (INT-007.1, INT-008.1), newest first. */
export const FAILED_ITEM_ID = 'a4000000-0000-4000-8000-000000000004';
/** The signed link of the default getCvFileLink mock. */
export const CV_LINK_URL = 'https://storage.example.test/cv/synthetic.pdf?sig=synthetic';

export const parseSummary = (
  over: Partial<ResponseBody<'listParseItems', 200>['items'][number]> = {},
): ResponseBody<'listParseItems', 200>['items'][number] => ({
  id: PARSE_ITEM_ID,
  status: 'PARSED',
  draftFullName: 'Phạm Văn Mẫu',
  reasons: [],
  hasPossibleDuplicates: false,
  pagesRead: 2,
  totalPages: 2,
  uploadedBy: { id: users.recruiter.id, displayName: users.recruiter.displayName },
  createdAt: '2027-01-15T03:00:00Z',
  version: 1,
  ...over,
});

export const failedReasons = [
  {
    code: 'CONTACT_MISSING' as const,
    message_vi: 'Không tìm thấy số điện thoại hoặc email (mẫu).',
    message_en: 'No phone or email found (sample).',
  },
  {
    code: 'NAME_MISSING' as const,
    message_vi: 'Không tìm thấy họ tên (mẫu).',
    message_en: 'No name found (sample).',
  },
];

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
  http.get(api('/value-lists'), () =>
    HttpResponse.json<ResponseBody<'listValueLists', 200>>(fixtures.valueLists),
  ),
  http.get(api('/provinces'), () =>
    HttpResponse.json<ResponseBody<'listProvinces', 200>>(fixtures.provinces),
  ),
  http.get(api('/positions'), () =>
    HttpResponse.json<ResponseBody<'listPositions', 200>>(fixtures.positions),
  ),
  http.post(api('/talents/search'), async ({ request }) => {
    const body = (await request.json()) as RequestBody<'listTalents'>;
    const page = body.page ?? 1;
    const pageSize = body.pageSize ?? 25;
    const q = body.q ? fold(body.q).replace(/\s+/g, ' ').trim() : '';
    const digits = (body.q ?? '').replace(/\D/g, '');
    const matches = fixtures.talents.filter(
      (t) =>
        (!body.reviewStatus || t.reviewStatus === body.reviewStatus) &&
        (!q ||
          fold(t.fullName).includes(q) ||
          (t.primaryEmail ?? '').toLowerCase().includes(q) ||
          (digits.length >= 6 && (t.primaryPhone ?? '').includes(digits))),
    );
    return HttpResponse.json<ResponseBody<'listTalents', 200>>({
      items: matches.slice((page - 1) * pageSize, page * pageSize),
      page,
      pageSize,
      total: matches.length,
    });
  }),
  http.get(api('/talents/:talentId'), ({ params }) =>
    params.talentId === fixtures.talent.id
      ? HttpResponse.json<ResponseBody<'getTalent', 200>>(fixtures.talent)
      : HttpResponse.json(
          { code: 'NOT_FOUND', message_vi: 'Không tìm thấy.', message_en: 'Not found.' },
          { status: 404 },
        ),
  ),
  http.patch(api('/talents/:talentId'), async ({ request }) => {
    const { version, consentWithdrawal, ownerId, applications, ...changes } =
      (await request.json()) as RequestBody<'updateTalent'>;
    const base = fixtures.talent;
    if (version !== base.version) {
      return HttpResponse.json(
        {
          code: 'VERSION_CONFLICT',
          message_vi: 'Dữ liệu đã được người khác thay đổi.',
          message_en: 'Someone else changed this.',
          details: {
            current: {
              version: base.version,
              updatedAt: base.updatedAt,
              updatedBy: { id: users.admin.id, displayName: users.admin.displayName },
            },
          },
        },
        { status: 409 },
      );
    }
    const owner = ownerId
      ? [users.admin, users.recruiter, users.invited].find((u) => u.id === ownerId)
      : undefined;
    return HttpResponse.json<ResponseBody<'updateTalent', 200>>({
      ...base,
      ...changes,
      ...(owner ? { owner: { id: owner.id, displayName: owner.displayName } } : {}),
      ...(applications
        ? {
            applications: applications.map((a, i) => ({
              id: a.id ?? `90000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`,
              position: positions.items.find((p) => p.id === a.positionId) ?? null,
              appliedDate: a.appliedDate ?? '2027-01-15',
              channelCode: a.channelCode ?? null,
              statusCode: a.statusCode ?? 'NEW',
              cvFileId: base.applications.find((b) => b.id === a.id)?.cvFileId ?? null,
            })),
          }
        : {}),
      ...(consentWithdrawal
        ? {
            consentStatus: 'withdrawn' as const,
            consents: base.consents.map((c) => ({
              ...c,
              withdrawnDate: consentWithdrawal.withdrawnDate,
            })),
          }
        : {}),
      version: version + 1,
    });
  }),
  http.delete(api('/talents/:talentId'), () => new HttpResponse(null, { status: 204 })),
  http.get(api('/admin/usage'), () =>
    HttpResponse.json<ResponseBody<'getUsage', 200>>(fixtures.usage),
  ),
  http.get(api('/talents/:talentId/history'), () =>
    HttpResponse.json<ResponseBody<'listTalentHistory', 200>>(fixtures.history),
  ),
  http.get(api('/cv-files/:cvFileId/link'), () =>
    HttpResponse.json<ResponseBody<'getCvFileLink', 200>>({
      url: 'https://storage.example.test/cv/synthetic.pdf?sig=synthetic',
      expiresAt: '2027-01-15T04:00:00Z',
      rendition: 'pdf',
      mimeType: 'application/pdf',
      previewable: true,
    }),
  ),
  http.put<{ positionId: string }, RequestBody<'upsertPosition'>>(
    api('/positions/:positionId'),
    async ({ request, params }) => {
      const body = await request.json();
      const existing = fixtures.positions.items.find((p) => p.id === params.positionId);
      const { version, ...input } = body;
      if (existing && version !== existing.version) {
        return HttpResponse.json(
          {
            code: 'VERSION_CONFLICT',
            message_vi: 'Dữ liệu đã được người khác thay đổi.',
            message_en: 'Someone else changed this.',
            details: { current: { version: existing.version, updatedAt: '2027-01-15T03:00:00Z' } },
          },
          { status: 409 },
        );
      }
      return HttpResponse.json<ResponseBody<'upsertPosition', 200 | 201>>(
        {
          id: params.positionId,
          ...input,
          departmentCode: input.departmentCode ?? null,
          version: (existing?.version ?? 0) + 1,
        },
        { status: existing ? 200 : 201 },
      );
    },
  ),
  http.put<{ kind: 'status' | 'channel' }, RequestBody<'updateValueList'>>(
    api('/value-lists/:kind'),
    async ({ request, params }) => {
      const body = await request.json();
      const current = fixtures.valueLists[params.kind];
      const missingInUse = current.values.find(
        (v) => v.inUse && !body.values.some((n) => n.code === v.code),
      );
      // Decision #25: the default status NEW may be renamed, never removed or hidden.
      const sentNew = body.values.find((n) => n.code === 'NEW');
      const defaultTouched = params.kind === 'status' && (!sentNew || sentNew.hidden === true);
      if (missingInUse || defaultTouched) {
        return HttpResponse.json(
          {
            code: 'VALUE_IN_USE',
            message_vi: 'Giá trị đang được dùng.',
            message_en: 'This value is in use.',
            ...(defaultTouched ? { details: { codes: ['NEW'] } } : {}),
          },
          { status: 409 },
        );
      }
      return HttpResponse.json<ResponseBody<'updateValueList', 200>>({
        kind: params.kind,
        version: body.version + 1,
        values: body.values.map((v, i) => ({
          ...v,
          hidden: v.hidden ?? false,
          inUse: current.values.find((c) => c.code === v.code)?.inUse ?? false,
          sortOrder: i + 1,
        })),
      });
    },
  ),
  http.patch(api('/me/preferences'), async ({ request }) => {
    const { language } = (await request.json()) as RequestBody<'updateMyPreferences'>;
    return HttpResponse.json<ResponseBody<'updateMyPreferences', 200>>({
      ...fixtures.session,
      user: { ...fixtures.session.user, language, version: fixtures.session.user.version + 1 },
    });
  }),
  http.post(api('/talents'), async ({ request }) => {
    const body = (await request.json()) as RequestBody<'createTalent'>;
    const matches = fixtures.talents.flatMap((t) => {
      const hit = (body.talent.contacts ?? []).find((c) =>
        c.type === 'phone'
          ? t.primaryPhone && phoneKey(c.value) === phoneKey(t.primaryPhone)
          : t.primaryEmail && c.value.trim().toLowerCase() === t.primaryEmail,
      );
      return hit ? [duplicateMatch(t, { type: hit.type, value: hit.value })] : [];
    });
    const decision = body.duplicateDecision;
    if (matches.length > 0 && !decision) {
      return HttpResponse.json(
        {
          code: 'DUPLICATE_DECISION_REQUIRED',
          message_vi: 'Có hồ sơ có thể trùng.',
          message_en: 'Possible duplicates found.',
          details: { matches },
        },
        { status: 409 },
      );
    }
    if (decision?.decision === 'MERGE') {
      const target = matches.find((m) => m.talentId === decision.mergeIntoTalentId);
      if (!target) {
        return HttpResponse.json(
          {
            code: 'VALIDATION_FAILED',
            message_vi: 'Dữ liệu không hợp lệ.',
            message_en: 'Invalid input.',
            details: {
              fields: [
                {
                  path: 'duplicateDecision.mergeIntoTalentId',
                  rule: decision.mergeIntoTalentId
                    ? 'merge_target_not_a_match'
                    : 'merge_target_missing',
                },
              ],
            },
          },
          { status: 400 },
        );
      }
      return HttpResponse.json<ResponseBody<'createTalent', 201>>(
        { ...fixtures.talent, id: target.talentId },
        { status: 201 },
      );
    }
    return HttpResponse.json<ResponseBody<'createTalent', 201>>(
      {
        ...fixtures.talent,
        ...body.talent,
        id: '1a2b3c4d-0009-4a00-8000-000000000009',
        version: 1,
        owner: { id: users.recruiter.id, displayName: users.recruiter.displayName },
        consents: [],
        applications: [],
      },
      { status: 201 },
    );
  }),
  http.post(api('/cv-uploads'), async ({ request }) => {
    const body = (await request.json()) as RequestBody<'createCvUpload'>;
    return HttpResponse.json<ResponseBody<'createCvUpload', 201>>(
      {
        uploadId: UPLOAD_ID,
        expiresAt: '2027-01-16T03:00:00Z',
        targets: body.files.map((f, index) => ({
          index,
          method: 'PUT',
          url: storageUrl(index),
          headers: { 'Content-Type': f.mimeType, 'Content-Length': String(f.sizeBytes) },
          expiresAt: '2027-01-15T03:10:00Z',
        })),
      },
      { status: 201 },
    );
  }),
  http.put(`${STORAGE_ORIGIN}/incoming/*`, () => new HttpResponse(null, { status: 200 })),
  http.post(api('/cv-uploads/:uploadId/complete'), () =>
    HttpResponse.json<ResponseBody<'completeCvUpload', 202>>(
      { outcome: 'PROCESSING', parseItemId: PARSE_ITEM_ID },
      { status: 202 },
    ),
  ),
  http.get(api('/parse-items/:parseItemId'), () =>
    HttpResponse.json<ResponseBody<'getParseItem', 200>>(parseItem()),
  ),
  http.get(api('/parse-items'), ({ request }) => {
    const status = new URL(request.url).searchParams.get('status');
    const items =
      status === 'FAILED'
        ? [
            parseSummary({
              id: FAILED_ITEM_ID,
              status: 'FAILED',
              draftFullName: null,
              reasons: failedReasons,
            }),
          ]
        : [
            parseSummary({ hasPossibleDuplicates: true }),
            parseSummary({
              id: 'a5000000-0000-4000-8000-000000000005',
              draftFullName: 'Lê Thị Mẫu',
              createdAt: '2027-01-14T03:00:00Z',
            }),
          ];
    return HttpResponse.json<ResponseBody<'listParseItems', 200>>({
      items,
      page: 1,
      pageSize: 50,
      total: items.length,
    });
  }),
  http.post(api('/parse-items/:parseItemId/approve'), ({ params }) =>
    HttpResponse.json<ResponseBody<'approveParseItem', 200>>({
      parseItemId: String(params.parseItemId),
      status: 'APPROVED',
      talentId: '1a2b3c4d-0009-4a00-8000-000000000009',
      merged: false,
    }),
  ),
  http.post(api('/parse-items/:parseItemId/resolve-manually'), ({ params }) =>
    HttpResponse.json<ResponseBody<'resolveParseItemManually', 200>>({
      parseItemId: String(params.parseItemId),
      status: 'RESOLVED_MANUALLY',
      talentId: '1a2b3c4d-0009-4a00-8000-000000000009',
      merged: false,
    }),
  ),
];
