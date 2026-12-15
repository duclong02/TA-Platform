// T-029 create talent (FE-012 AC1/AC2, INT-005.1/.1d/.2, BR-012; TC-039 UI part, TC-027 UI part,
// TC-034 UI part, TC-135 UI part). Mocks follow contracts/openapi.yaml; synthetic data only.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw/http';
import { server } from '@/mocks/server';
import { api, fixtures } from '@/mocks/handlers';
import { AppShell } from '@/shell/AppShell';
import type { RequestBody } from '@tahub/contracts';
import type { Locale } from '@/i18n';
import { resetCatalogues } from '@/features/pickers/catalogues';
import { CreateTalentView } from './CreateTalentView';

const nav = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: nav.replace, push: vi.fn() }),
  usePathname: () => '/talents/new',
}));

type CreateRequest = RequestBody<'createTalent'>;
type Call = { method: string; path: string; body?: unknown; status?: number };
let calls: Call[] = [];
const [an, , mau] = fixtures.talents;
const NEW_ID = '1a2b3c4d-0009-4a00-8000-000000000009';

beforeEach(() => {
  resetCatalogues();
  nav.replace.mockReset();
  calls = [];
  server.events.on('request:start', async ({ request }) => {
    const body = request.method === 'POST' ? await request.clone().json() : undefined;
    calls.push({ method: request.method, path: new URL(request.url).pathname, body });
  });
});
afterEach(() => server.events.removeAllListeners());

const signedIn = { status: 'signedIn', session: fixtures.session } as const;

function renderCreate(locale: Locale = 'en') {
  return render(
    <AppShell session={signedIn} initialLocale={locale}>
      <CreateTalentView />
    </AppShell>,
  );
}

const section = (name: string) => screen.getByTestId(`section-${name}`);
const creates = () => calls.filter((c) => c.method === 'POST' && c.path === '/api/v1/talents');

async function opened() {
  await screen.findByTestId('talent-form');
  await waitFor(() =>
    expect((screen.getByTestId('picker-province') as HTMLSelectElement).disabled).toBe(false),
  );
}

function fillName(name: string) {
  fireEvent.change(screen.getByTestId('field-fullName'), { target: { value: name } });
}

function addContact(type: 'phone' | 'email', value: string) {
  fireEvent.click(within(section('contacts')).getByTestId('group-add'));
  const item = within(section('contacts')).getAllByTestId('group-item').at(-1)!;
  fireEvent.change(item.querySelector('[data-field="type"]')!, { target: { value: type } });
  fireEvent.change(item.querySelector('[data-field="value"]')!, { target: { value } });
}

const save = () => fireEvent.click(screen.getByTestId('talent-save'));

describe('the empty form (FE-012 AC1)', () => {
  it('has the profile groups, empty, with consent source "Job portal"', async () => {
    renderCreate();
    await opened();
    expect(screen.getByRole('heading', { level: 1, name: 'Add a talent' })).toBeTruthy();
    expect((screen.getByTestId('field-fullName') as HTMLInputElement).value).toBe('');
    expect((screen.getByTestId('consent-source') as HTMLSelectElement).value).toBe('job_portal');
    for (const g of [
      'basics',
      'contacts',
      'experience',
      'education',
      'skills',
      'items',
      'self-introduction',
      'consent',
      'applications',
    ]) {
      expect(screen.getByTestId(`section-${g}`)).toBeTruthy();
    }
    expect(within(section('contacts')).queryAllByTestId('group-item')).toHaveLength(0);
    // No owner picker: the owner is the creator (Q-034); no listUsers (TC-134).
    expect(screen.queryByTestId('owner-picker')).toBeNull();
    expect(calls.map((c) => c.path).sort()).toEqual(['/api/v1/provinces', '/api/v1/value-lists']);
  });
});

describe('create without matches (INT-005.1 → 201)', () => {
  it('sends createTalent once with the talent and the consent, then opens the new talent', async () => {
    renderCreate();
    await opened();
    fillName('  Phạm Văn Mới ');
    addContact('email', 'moi.pham@example.test');
    save();
    await waitFor(() =>
      expect(nav.replace).toHaveBeenCalledExactlyOnceWith(`/talents/view?id=${NEW_ID}`),
    );
    expect(creates()).toHaveLength(1);
    const body = creates()[0]!.body as CreateRequest;
    expect(body.consent).toEqual({ source: 'job_portal' });
    expect(body.talent.fullName).toBe('Phạm Văn Mới');
    expect(body.talent.contacts).toEqual([
      { type: 'email', value: 'moi.pham@example.test', isPrimary: true },
    ]);
    expect(body.talent).not.toHaveProperty('ownerId');
    expect(body.talent).not.toHaveProperty('applications');
    expect(body).not.toHaveProperty('applications');
    expect(body).not.toHaveProperty('duplicateDecision');
  });

  it('sends the chosen consent source and note, and new applications', async () => {
    renderCreate();
    await opened();
    fillName('Phạm Văn Mới');
    fireEvent.change(screen.getByTestId('consent-source'), { target: { value: 'email' } });
    fireEvent.change(screen.getByTestId('consent-evidence-note'), {
      target: { value: 'Gửi CV qua email (mẫu)' },
    });
    fireEvent.click(within(section('applications')).getByTestId('group-add'));
    const app = within(within(section('applications')).getByTestId('group-item'));
    await waitFor(() =>
      expect((app.getByTestId('picker-position') as HTMLSelectElement).disabled).toBe(false),
    );
    fireEvent.change(app.getByTestId('picker-position'), {
      target: { value: fixtures.positions.items[0]!.id },
    });
    save();
    await waitFor(() => expect(nav.replace).toHaveBeenCalled());
    const body = creates()[0]!.body as CreateRequest;
    expect(body.consent).toEqual({ source: 'email', evidenceNote: 'Gửi CV qua email (mẫu)' });
    expect(body.applications).toHaveLength(1);
    expect(body.applications![0]).toMatchObject({
      positionId: fixtures.positions.items[0]!.id,
      statusCode: 'NEW',
    });
  });
});

describe('duplicates (FE-012 AC2, INT-005.1d → INT-005.2)', () => {
  it('a phone in another format: the panel lists the match before anything is saved; keep separate creates', async () => {
    renderCreate();
    await opened();
    fillName('Nguyễn An Khác');
    addContact('phone', '091 000 1001');
    save();
    const panel = await screen.findByTestId('duplicate-panel');
    const match = within(panel).getByTestId('duplicate-match');
    expect(match.getAttribute('data-talent-id')).toBe(an!.id);
    expect(match.textContent).toContain(an!.fullName);
    expect(nav.replace).not.toHaveBeenCalled();
    expect((screen.getByTestId('talent-save') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('duplicate-keep-separate'));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith(`/talents/view?id=${NEW_ID}`));
    expect(creates()).toHaveLength(2);
    const [first, second] = creates().map((c) => c.body as CreateRequest);
    expect(second!.talent).toEqual(first!.talent);
    expect(second!.consent).toEqual(first!.consent);
    expect(second!.duplicateDecision).toEqual({
      decision: 'KEEP_SEPARATE',
      acknowledgedMatchIds: [an!.id],
    });
  });

  it('two matches: merge into the ONE chosen talent; the merged talent opens', async () => {
    renderCreate();
    await opened();
    fillName('Hồ sơ trùng hai');
    fireEvent.change(screen.getByTestId('field-headline'), { target: { value: 'Kế toán (mẫu)' } });
    addContact('phone', '+84 910 001 001');
    addContact('email', 'MAU.LE@example.test');
    save();
    const panel = await screen.findByTestId('duplicate-panel');
    expect(within(panel).getAllByTestId('duplicate-match')).toHaveLength(2);
    // The field picker offers the filled top-level fields.
    expect(
      within(panel)
        .getAllByTestId('duplicate-take-field')
        .map((c) => c.getAttribute('data-field')),
    ).toEqual(['fullName', 'headline']);
    const target = within(panel)
      .getAllByTestId('duplicate-match')
      .find((m) => m.getAttribute('data-talent-id') === mau!.id)!;
    fireEvent.click(within(target).getByTestId('duplicate-merge-target'));
    fireEvent.click(
      within(panel)
        .getAllByTestId('duplicate-take-field')
        .find((c) => c.getAttribute('data-field') === 'headline')!,
    );
    fireEvent.click(screen.getByTestId('duplicate-merge'));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith(`/talents/view?id=${mau!.id}`));
    expect((creates()[1]!.body as CreateRequest).duplicateDecision).toEqual({
      decision: 'MERGE',
      acknowledgedMatchIds: [an!.id, mau!.id],
      mergeIntoTalentId: mau!.id,
      takeFields: ['headline'],
    });
  });

  it('a 400 on the merge target is shown in the panel; nothing opens', async () => {
    server.use(
      http.post(api('/talents'), async ({ request }) => {
        const body = (await request.json()) as { duplicateDecision?: unknown };
        if (!body.duplicateDecision) {
          return HttpResponse.json(
            {
              code: 'DUPLICATE_DECISION_REQUIRED',
              message_vi: 'Có hồ sơ có thể trùng.',
              message_en: 'Possible duplicates found.',
              details: {
                matches: [
                  {
                    talentId: an!.id,
                    fullName: an!.fullName,
                    matchedOn: [{ type: 'phone', value: '+84910001001' }],
                  },
                ],
              },
            },
            { status: 409 },
          );
        }
        return HttpResponse.json(
          {
            code: 'VALIDATION_FAILED',
            message_vi: 'Dữ liệu không hợp lệ.',
            message_en: 'Invalid input.',
            details: {
              fields: [
                { path: 'duplicateDecision.mergeIntoTalentId', rule: 'merge_target_not_a_match' },
              ],
            },
          },
          { status: 400 },
        );
      }),
    );
    renderCreate();
    await opened();
    fillName('X');
    addContact('phone', '0910001001');
    save();
    const panel = await screen.findByTestId('duplicate-panel');
    fireEvent.click(within(panel).getByTestId('duplicate-merge-target'));
    fireEvent.click(within(panel).getByTestId('duplicate-merge'));
    expect((await within(panel).findByRole('alert')).textContent).toContain(
      'no longer one of the possible duplicates',
    );
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('editing the form after the panel appears asks for a new check', async () => {
    renderCreate();
    await opened();
    fillName('Nguyễn An Khác');
    addContact('phone', '0910001001');
    save();
    await screen.findByTestId('duplicate-panel');
    fillName('Nguyễn An Khác 2');
    expect(screen.queryByTestId('duplicate-panel')).toBeNull();
    expect((screen.getByTestId('talent-save') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('errors', () => {
  it('a validation error that is not about the merge target shows under the form', async () => {
    server.use(
      http.post(api('/talents'), () =>
        HttpResponse.json(
          {
            code: 'VALIDATION_FAILED',
            message_vi: 'Dữ liệu không hợp lệ.',
            message_en: 'Invalid input.',
            details: { fields: [{ path: 'talent.contacts[0].value', rule: 'phone_invalid' }] },
          },
          { status: 400 },
        ),
      ),
    );
    renderCreate('vi');
    await opened();
    fillName('Y');
    addContact('phone', '12');
    save();
    expect((await screen.findByRole('alert')).textContent).toContain('Dữ liệu không hợp lệ.');
    expect(screen.queryByTestId('duplicate-panel')).toBeNull();
  });
});
