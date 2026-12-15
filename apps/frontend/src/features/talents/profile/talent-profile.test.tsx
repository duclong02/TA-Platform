// T-028 talent profile (FE-011 AC1-AC3, AC5, AC6; INT-004.2/.3/.3x/.4/.5; TC-037 profile part,
// TC-038, TC-024 banner, TC-133, TC-127 picker). Mocks follow contracts/openapi.yaml; synthetic data.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw/http';
import { server } from '@/mocks/server';
import { api, fixtures } from '@/mocks/handlers';
import { AppShell } from '@/shell/AppShell';
import type { Locale } from '@/i18n';
import { resetCatalogues } from '@/features/pickers/catalogues';
import { TalentProfileView } from './TalentProfileView';

type Call = { method: string; path: string; search: string; body?: unknown };
let calls: Call[] = [];
const talent = fixtures.talent;
const { admin, recruiter, invited } = fixtures.users;

beforeEach(() => {
  resetCatalogues();
  calls = [];
  server.events.on('request:start', async ({ request }) => {
    const url = new URL(request.url);
    const body = ['PATCH', 'POST'].includes(request.method)
      ? await request.clone().json()
      : undefined;
    calls.push({ method: request.method, path: url.pathname, search: url.search, body });
  });
});

afterEach(() => {
  server.events.removeAllListeners();
});

const signedIn = { status: 'signedIn', session: fixtures.session } as const;

function renderProfile(id: string | null = talent.id, locale: Locale = 'en') {
  return render(
    <AppShell session={signedIn} initialLocale={locale}>
      <TalentProfileView talentId={id} />
    </AppShell>,
  );
}

async function opened() {
  await screen.findByTestId('talent-form');
  // Pickers ready (catalogues loaded).
  await waitFor(() =>
    expect(screen.getAllByTestId('picker-position')[0]!.hasAttribute('disabled')).toBe(false),
  );
}

const patches = () => calls.filter((c) => c.method === 'PATCH').map((c) => c.body);
const paths = (method?: string) =>
  calls
    .filter((c) => !method || c.method === method)
    .map((c) => `${c.method} ${c.path}${c.search}`);

const group = (id: string) => screen.getByTestId(`section-${id}`);

describe('open a talent (FE-011 AC1, INT-004.2)', () => {
  it('shows every group in FE-011 order with the saved values', async () => {
    renderProfile();
    await opened();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(talent.fullName);
    const order = [...document.querySelectorAll('[data-testid^="section-"]')].map((g) =>
      g.getAttribute('data-testid'),
    );
    expect(order).toEqual([
      'section-basics',
      'section-contacts',
      'section-experience',
      'section-education',
      'section-skills',
      'section-items',
      'section-self-introduction',
      'section-consent',
      'section-applications',
    ]);
    expect((screen.getByLabelText('Full name') as HTMLInputElement).value).toBe(talent.fullName);
    expect(
      within(group('contacts'))
        .getAllByTestId('contact-value')
        .map((i) => (i as HTMLInputElement).value),
    ).toEqual(['+84910001001', 'an.nguyen@example.test']);
    expect((within(group('experience')).getByLabelText('Company') as HTMLInputElement).value).toBe(
      'Công ty Mẫu',
    );
    expect(within(group('skills')).getAllByTestId('group-item')).toHaveLength(2);
    expect((screen.getByTestId('field-selfIntroduction') as HTMLTextAreaElement).value).toBe(
      talent.selfIntroduction,
    );
    const app = within(group('applications'));
    expect((app.getByLabelText('Position') as HTMLSelectElement).value).toBe(
      talent.applications[0]!.position!.id,
    );
    expect((app.getByLabelText('Application status') as HTMLSelectElement).value).toBe('INTERVIEW');
    expect((app.getByLabelText('Channel') as HTMLSelectElement).value).toBe('JOB_PORTAL');
    expect((app.getByLabelText('Applied on') as HTMLInputElement).value).toBe('2027-01-10');
    expect(app.getByTestId('application-cv')).toBeTruthy();
    expect(screen.getByTestId('talent-owner').textContent).toBe(recruiter.displayName);
    expect(screen.getByTestId('consent-status').getAttribute('data-consent-status')).toBe('given');
    expect((screen.getByTestId('talent-save') as HTMLButtonElement).disabled).toBe(true);
  });

  it('calls getTalent once plus the ambient catalogues; never listUsers or the history', async () => {
    renderProfile();
    await opened();
    expect(paths().sort()).toEqual(
      [
        `GET /api/v1/talents/${talent.id}`,
        'GET /api/v1/positions?page=1&pageSize=500',
        'GET /api/v1/provinces',
        'GET /api/v1/value-lists',
      ].sort(),
    );
  });

  it('an id that is not a UUID shows "not found" without any call', async () => {
    renderProfile('someone@example.test');
    expect(screen.getByTestId('talent-not-found')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toEqual([]);
  });

  it('an unknown talent shows the 404 message', async () => {
    renderProfile('00000000-0000-4000-8000-0000000000ff');
    expect((await screen.findByRole('alert')).textContent).toContain('Not found.');
  });

  it('shows Vietnamese labels by default', async () => {
    renderProfile(talent.id, 'vi');
    await opened();
    expect(screen.getByLabelText('Họ và tên')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Kinh nghiệm' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Lịch sử' })).toBeTruthy();
  });
});

describe('E2E selector contract (tests/e2e/src/ui.ts, M1.2)', () => {
  it('group inputs carry data-field = contract field name; pickers inside applications', async () => {
    renderProfile();
    await opened();
    const field = (section: string, name: string) =>
      group(section).querySelectorAll(`[data-testid="group-item"] [data-field="${name}"]`).length;
    expect(field('contacts', 'type')).toBe(2);
    expect(field('contacts', 'value')).toBe(2);
    expect(field('experience', 'company')).toBe(1);
    expect(field('experience', 'title')).toBe(1);
    expect(field('education', 'school')).toBe(1);
    expect(field('education', 'major')).toBe(1);
    expect(field('skills', 'rawText')).toBe(2);
    expect(field('items', 'kind')).toBe(1);
    expect(field('items', 'name')).toBe(1);
    expect(field('applications', 'appliedDate')).toBe(1);
    const app = within(within(group('applications')).getAllByTestId('group-item')[0]!);
    expect(app.getByTestId('picker-position')).toBeTruthy();
    expect(app.getByTestId('picker-status')).toBeTruthy();
    expect(screen.getByTestId('field-fullName')).toBeTruthy();
    expect(screen.getByTestId('field-headline')).toBeTruthy();
    expect(screen.getByTestId('tab-details').getAttribute('role')).toBe('tab');
    expect(screen.getByTestId('tab-history').getAttribute('role')).toBe('tab');
    // The saved name and headline are text in the basics section.
    expect(group('basics').textContent).toContain(talent.fullName);
    expect(group('basics').textContent).toContain(talent.headline!);
  });

  it('consent withdrawal ids', async () => {
    renderProfile();
    await opened();
    fireEvent.click(screen.getByTestId('consent-withdraw'));
    expect((screen.getByTestId('consent-withdrawn-date') as HTMLInputElement).type).toBe('date');
    expect(screen.getByTestId('consent-withdrawn-note')).toBeTruthy();
    expect(screen.getByTestId('consent-withdraw-submit')).toBeTruthy();
  });
});

describe('edit and save (FE-011 AC2, INT-004.3)', () => {
  it('sends only the changed fields with the version, then shows the saved state', async () => {
    renderProfile();
    await opened();
    fireEvent.change(screen.getByLabelText('Headline'), { target: { value: 'Kế toán trưởng' } });
    expect(screen.getByText('You have unsaved changes.')).toBeTruthy();
    fireEvent.click(screen.getByTestId('talent-save'));
    expect((await screen.findByTestId('save-notice')).textContent).toBe('Changes saved.');
    expect(patches()).toEqual([{ version: 4, headline: 'Kế toán trưởng' }]);
    expect((screen.getByTestId('talent-save') as HTMLButtonElement).disabled).toBe(true);
  });

  it('repeating groups: add, edit and remove entries; changed groups are sent whole', async () => {
    renderProfile();
    await opened();
    // Add an experience.
    fireEvent.click(within(group('experience')).getByTestId('group-add'));
    const exps = within(group('experience')).getAllByTestId('group-item');
    expect(exps).toHaveLength(2);
    fireEvent.change(within(exps[1]!).getByLabelText('Company'), {
      target: { value: 'Công ty Thử' },
    });
    // Remove the second skill.
    fireEvent.click(within(group('skills')).getAllByTestId('group-remove')[1]!);
    // Edit a contact.
    fireEvent.change(within(group('contacts')).getAllByTestId('contact-value')[0]!, {
      target: { value: '0910 001 009' },
    });
    fireEvent.click(screen.getByTestId('talent-save'));
    await screen.findByTestId('save-notice');
    const body = patches()[0] as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['contacts', 'experiences', 'skills', 'version']);
    expect(body.contacts).toEqual([
      { ...talent.contacts![0], value: '0910 001 009' },
      talent.contacts![1],
    ]);
    expect(body.experiences).toEqual([
      talent.experiences![0],
      {
        company: 'Công ty Thử',
        title: null,
        isCurrent: false,
        bullets: [],
        startMonth: null,
        endMonth: null,
      },
    ]);
    expect(body.skills).toEqual([talent.skills![0]]);
  });

  it('a new application defaults to status NEW and today; the CV file is not sent', async () => {
    renderProfile();
    await opened();
    fireEvent.click(within(group('applications')).getByTestId('group-add'));
    const apps = within(group('applications')).getAllByTestId('group-item');
    fireEvent.change(within(apps[1]!).getByLabelText('Position'), {
      target: { value: fixtures.positions.items[2]!.id },
    });
    fireEvent.click(screen.getByTestId('talent-save'));
    await screen.findByTestId('save-notice');
    const body = patches()[0] as { applications: Record<string, unknown>[] };
    expect(body.applications[0]).toEqual({
      id: talent.applications[0]!.id,
      positionId: talent.applications[0]!.position!.id,
      appliedDate: '2027-01-10',
      channelCode: 'JOB_PORTAL',
      statusCode: 'INTERVIEW',
    });
    expect(body.applications[1]).toMatchObject({
      positionId: fixtures.positions.items[2]!.id,
      statusCode: 'NEW',
    });
    expect(body.applications[1]!.appliedDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(body.applications[1]).not.toHaveProperty('id');
  });

  it('Discard restores the saved values', async () => {
    renderProfile();
    await opened();
    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Tên khác' } });
    fireEvent.click(screen.getByTestId('talent-discard'));
    expect((screen.getByLabelText('Full name') as HTMLInputElement).value).toBe(talent.fullName);
    expect((screen.getByTestId('talent-save') as HTMLButtonElement).disabled).toBe(true);
  });

  it('a validation error shows the server message and keeps the edits', async () => {
    server.use(
      http.patch(api('/talents/:talentId'), () =>
        HttpResponse.json(
          {
            code: 'VALIDATION_FAILED',
            message_vi: 'Dữ liệu không hợp lệ.',
            message_en: 'Invalid input.',
            details: { fields: [{ path: 'contacts[0].value', rule: 'phone_invalid' }] },
          },
          { status: 400 },
        ),
      ),
    );
    renderProfile();
    await opened();
    fireEvent.change(screen.getByLabelText('Headline'), { target: { value: 'X' } });
    fireEvent.click(screen.getByTestId('talent-save'));
    expect((await screen.findByRole('alert')).textContent).toContain('Invalid input.');
    expect((screen.getByLabelText('Headline') as HTMLInputElement).value).toBe('X');
  });
});

describe('version conflict (FE-011 AC5, INT-004.3x)', () => {
  const stale = () =>
    server.use(
      http.get(api('/talents/:talentId'), () => HttpResponse.json({ ...talent, version: 3 })),
    );

  it('shows "changed by <user>" and Reload loads the talent again', async () => {
    stale();
    renderProfile();
    await opened();
    fireEvent.change(screen.getByLabelText('Headline'), { target: { value: 'Mới' } });
    fireEvent.click(screen.getByTestId('talent-save'));
    expect((await screen.findByTestId('talent-conflict')).textContent).toContain(
      `This talent was changed by ${admin.displayName}. Reload to see their changes.`,
    );
    server.resetHandlers();
    fireEvent.click(screen.getByTestId('talent-reload'));
    await screen.findByTestId('talent-form');
    await waitFor(() =>
      expect((screen.getByLabelText('Headline') as HTMLInputElement).value).toBe(talent.headline),
    );
    expect(paths('GET').filter((p) => p.endsWith(talent.id))).toHaveLength(2);
    expect(screen.queryByTestId('talent-conflict')).toBeNull();
  });

  it('in Vietnamese', async () => {
    stale();
    renderProfile(talent.id, 'vi');
    await opened();
    fireEvent.change(screen.getByLabelText('Tiêu đề hồ sơ'), { target: { value: 'Mới' } });
    fireEvent.click(screen.getByTestId('talent-save'));
    expect((await screen.findByTestId('talent-conflict')).textContent).toContain(
      `Thông tin ứng viên này đã được ${admin.displayName} thay đổi. Tải lại để xem thay đổi của họ.`,
    );
  });
});

describe('owner picker (FE-011 AC2, INT-004.5, TC-133)', () => {
  it('loads listUsers only when opened, offers active users, saves ownerId', async () => {
    renderProfile();
    await opened();
    expect(paths().some((p) => p.includes('/users'))).toBe(false);
    const button = screen.getByTestId('owner-picker');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    const list = await screen.findByRole('listbox', { name: 'Owner' });
    expect(paths().filter((p) => p.includes('/users'))).toEqual([
      'GET /api/v1/users?page=1&pageSize=100',
    ]);
    const options = within(list).getAllByTestId('owner-option');
    expect(options.map((o) => o.getAttribute('data-user-id'))).toEqual(
      expect.arrayContaining([admin.id, recruiter.id]),
    );
    expect(options.map((o) => o.textContent)).not.toContain(invited.displayName);
    expect(
      options
        .find((o) => o.getAttribute('data-user-id') === recruiter.id)!
        .getAttribute('aria-selected'),
    ).toBe('true');
    fireEvent.click(options.find((o) => o.getAttribute('data-user-id') === admin.id)!);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByTestId('talent-owner').textContent).toBe(admin.displayName);
    // Opening it again makes no second call (TC-133).
    fireEvent.click(button);
    await screen.findByRole('listbox');
    fireEvent.keyDown(screen.getAllByTestId('owner-option')[0]!, { key: 'Escape' });
    expect(paths().filter((p) => p.includes('/users'))).toHaveLength(1);
    fireEvent.click(screen.getByTestId('talent-save'));
    await screen.findByTestId('save-notice');
    expect(patches()).toEqual([{ version: 4, ownerId: admin.id }]);
    expect(screen.getByText(`Owner: ${admin.displayName}`)).toBeTruthy();
  });
});

describe('history tab (FE-011 AC3, INT-004.4)', () => {
  it('lists who, when, field and old → new; called once per opening', async () => {
    renderProfile();
    await opened();
    fireEvent.click(screen.getByRole('tab', { name: 'History' }));
    const table = await screen.findByTestId('history-table');
    const rows = within(table).getAllByTestId('history-entry');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByTestId('history-actor').textContent).toBe(admin.displayName);
    expect(within(rows[0]!).getByTestId('history-field').textContent).toBe('headline');
    expect(within(rows[0]!).getByTestId('history-change').textContent).toBe(
      'Kế toán (mẫu) → Kế toán tổng hợp (mẫu)',
    );
    expect(within(rows[0]!).getByRole('time').getAttribute('datetime')).toBe(
      '2027-01-15T03:30:00Z',
    );
    expect(within(rows[1]!).getByTestId('history-action').textContent).toBe('Created');
    // Back to the profile and open the tab again: a second call.
    fireEvent.click(screen.getByRole('tab', { name: 'Profile' }));
    fireEvent.click(screen.getByRole('tab', { name: 'History' }));
    await screen.findByTestId('history-table');
    await waitFor(() => expect(paths().filter((p) => p.includes('/history'))).toHaveLength(2));
    expect(paths().filter((p) => p.includes('/history'))[0]).toBe(
      `GET /api/v1/talents/${talent.id}/history?page=1&pageSize=25`,
    );
  });

  it('unsaved edits survive a visit to the History tab', async () => {
    renderProfile();
    await opened();
    fireEvent.change(screen.getByLabelText('Headline'), { target: { value: 'Chưa lưu' } });
    fireEvent.click(screen.getByRole('tab', { name: 'History' }));
    await screen.findByTestId('history-table');
    fireEvent.click(screen.getByRole('tab', { name: 'Profile' }));
    expect((screen.getByLabelText('Headline') as HTMLInputElement).value).toBe('Chưa lưu');
  });
});

describe('consent withdrawal (FE-011 AC6, BR-012, TC-024 banner)', () => {
  it('records date + note, then shows the "consent withdrawn" banner', async () => {
    renderProfile();
    await opened();
    expect(screen.queryByTestId('consent-withdrawn-banner')).toBeNull();
    fireEvent.click(screen.getByTestId('consent-withdraw'));
    fireEvent.change(screen.getByLabelText('Withdrawal date'), {
      target: { value: '2027-01-16' },
    });
    fireEvent.change(screen.getByLabelText('Note'), {
      target: { value: 'Yêu cầu qua email (mẫu)' },
    });
    fireEvent.click(screen.getByTestId('consent-withdraw-submit'));
    const banner = await screen.findByTestId('consent-withdrawn-banner');
    expect(banner.textContent).toContain('Consent withdrawn');
    expect(banner.textContent).toContain('Jan 16, 2027');
    expect(patches()).toEqual([
      {
        version: 4,
        consentWithdrawal: { withdrawnDate: '2027-01-16', note: 'Yêu cầu qua email (mẫu)' },
      },
    ]);
    expect(screen.getByTestId('consent-status').getAttribute('data-consent-status')).toBe(
      'withdrawn',
    );
    expect(screen.queryByTestId('consent-withdraw')).toBeNull();
  });

  it('a talent whose consent is withdrawn shows the banner on open', async () => {
    server.use(
      http.get(api('/talents/:talentId'), () =>
        HttpResponse.json({
          ...talent,
          consentStatus: 'withdrawn',
          consents: [{ ...talent.consents[0]!, withdrawnDate: '2027-01-12' }],
        }),
      ),
    );
    renderProfile(talent.id, 'vi');
    const banner = await screen.findByTestId('consent-withdrawn-banner');
    expect(banner.textContent).toContain('Đã rút lại sự đồng ý');
  });
});

describe('CV link (FE-011 AC1)', () => {
  it('gets the short-lived link on request and offers it', async () => {
    renderProfile();
    await opened();
    fireEvent.click(screen.getByTestId('cv-get-link'));
    const link = (await screen.findByTestId('cv-open')) as HTMLAnchorElement;
    expect(link.href).toBe('https://storage.example.test/cv/synthetic.pdf?sig=synthetic');
    expect(link.target).toBe('_blank');
    expect(link.rel).toContain('noopener');
    expect(paths().filter((p) => p.includes('/cv-files/'))).toEqual([
      `GET /api/v1/cv-files/${talent.applications[0]!.cvFileId}/link`,
    ]);
  });

  it('a file that cannot be previewed says so', async () => {
    server.use(
      http.get(api('/cv-files/:cvFileId/link'), () =>
        HttpResponse.json({ url: null, previewable: false }),
      ),
    );
    renderProfile();
    await opened();
    fireEvent.click(screen.getByTestId('cv-get-link'));
    expect(await screen.findByText('This file cannot be previewed.')).toBeTruthy();
  });
});
