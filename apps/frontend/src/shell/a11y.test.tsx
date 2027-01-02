// T-075 / TC-117 component part (NFR-008, P-07): where the focus goes, what is announced, and
// what a keyboard can reach. The layout part (touch targets, 360 px, axe) is E2E.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw/http';
import { server } from '@/mocks/server';
import { PARSE_ITEM_ID, api, fixtures } from '@/mocks/handlers';
import { PositionsAdminView } from '@/features/admin/PositionsAdminView';
import { CreateTalentView } from '@/features/talents/create/CreateTalentView';
import { resetCatalogues } from '@/features/pickers/catalogues';
import { TalentListView, resetTalentSearchMemory } from '@/features/talents/TalentListView';
import { TalentProfileView } from '@/features/talents/profile/TalentProfileView';
import { ValueListsAdminView } from '@/features/admin/ValueListsAdminView';
import { ReviewItemView } from '@/features/parse-items/ParseItemViews';
import { UploadView } from '@/features/upload/UploadView';
import { UsersView } from '@/features/users/UsersView';
import { CvPreview } from '@/features/parse-items/ParseItemViews';
import { ActionButton } from './ActionButton';
import { AppShell } from './AppShell';

const route = vi.hoisted(() => ({ path: '/' }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => route.path,
  useSearchParams: () => new URLSearchParams(),
}));

beforeEach(() => {
  resetCatalogues();
  resetTalentSearchMemory();
});
afterEach(() => {
  localStorage.clear();
  route.path = '/';
});

const asAdmin = { status: 'signedIn', session: fixtures.adminSession } as const;

function renderPage(page: React.ReactNode) {
  return render(
    <AppShell session={asAdmin} initialLocale="en">
      {page}
    </AppShell>,
  );
}

/** A click as a keyboard user does it: the control has the focus first. */
function press(control: HTMLElement) {
  control.focus();
  fireEvent.click(control);
}
const focused = () => document.activeElement;
const button = (name: string, root: HTMLElement = document.body) =>
  within(root).getByRole('button', { name });

describe('shell', () => {
  it('the main landmark takes the focus of the skip link', () => {
    renderPage(<p>x</p>);
    const skip = screen.getByRole('link', { name: 'Skip to main content' });
    expect(skip.getAttribute('href')).toBe('#main');
    expect(screen.getByRole('main').getAttribute('tabindex')).toBe('-1');
  });
});

describe('nothing moves under the reader (CLS, P-06)', () => {
  it.each(['unchecked', 'checking'] as const)(
    'no menu item while the session is %s: the menu would grow and push the page down',
    (status) => {
      render(
        <AppShell session={{ status }} initialLocale="en">
          <p>x</p>
        </AppShell>,
      );
      const menu = screen.getByRole('navigation', { name: 'Main navigation' });
      expect(within(menu).queryAllByRole('link')).toEqual([]);
    },
  );

  it('the CV preview holds its height while the link is fetched', async () => {
    let release: () => void = () => {};
    server.use(
      http.get(api('/cv-files/:cvFileId/link'), async () => {
        await new Promise<void>((r) => (release = r));
        return HttpResponse.json({ previewable: true, url: 'https://storage.example.test/cv' });
      }),
    );
    renderPage(<CvPreview cvFileId={fixtures.talent.id} />);
    const holder = screen.getByRole('status').parentElement!;
    expect(holder.classList.contains('cv-preview')).toBe(true);
    await waitFor(() => expect(release).not.toBe(undefined));
    await new Promise((r) => setTimeout(r, 0));
    release();
    expect((await screen.findByTestId('cv-preview')).classList.contains('cv-preview')).toBe(true);
  });
});

describe('focus comes back', () => {
  it('invite dialog: Escape returns to "Invite user"', async () => {
    renderPage(<UsersView />);
    await screen.findByTestId('users-table');
    const invite = screen.getByTestId('invite-user');
    press(invite);
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    await waitFor(() => expect(focused()).toBe(invite));
  });

  async function openProfile() {
    renderPage(<TalentProfileView talentId={fixtures.talent.id} />);
    await screen.findByTestId('talent-form');
  }

  it('delete dialog: Cancel returns to "Delete permanently"', async () => {
    await openProfile();
    const remove = screen.getByTestId('talent-delete');
    press(remove);
    press(screen.getByTestId('talent-delete-cancel'));
    await waitFor(() => expect(focused()).toBe(remove));
  });

  it('owner picker: Escape and a choice return to its button', async () => {
    await openProfile();
    const picker = screen.getByTestId('owner-picker');
    press(picker);
    const [first] = await screen.findAllByTestId('owner-option');
    first!.focus();
    fireEvent.keyDown(first!, { key: 'Escape' });
    expect(focused()).toBe(picker);
    press(picker);
    press((await screen.findAllByTestId('owner-option'))[0]!);
    expect(focused()).toBe(picker);
  });

  it('consent withdrawal: the date gets the focus, Cancel gives it back', async () => {
    await openProfile();
    press(screen.getByTestId('consent-withdraw'));
    expect(focused()).toBe(screen.getByTestId('consent-withdrawn-date'));
    press(button('Cancel', screen.getByTestId('consent-withdrawal-form')));
    expect(focused()).toBe(screen.getByTestId('consent-withdraw'));
  });

  it('consent withdrawal saved: the focus moves to the consent heading', async () => {
    await openProfile();
    press(screen.getByTestId('consent-withdraw'));
    press(screen.getByTestId('consent-withdraw-submit'));
    await screen.findByTestId('consent-withdrawn-banner');
    const consent = screen.getByTestId('section-consent');
    await waitFor(() => expect(focused()).toBe(consent.querySelector('h2')));
  });

  it('removing a repeating entry puts the focus on that group\'s "Add"', async () => {
    await openProfile();
    const contacts = screen.getByTestId('section-contacts');
    press(within(contacts).getAllByTestId('group-remove')[0]!);
    expect(focused()).toBe(within(contacts).getByTestId('group-add'));
  });

  it('position form: the first field gets the focus, Cancel returns to the trigger', async () => {
    renderPage(<PositionsAdminView />);
    await screen.findByTestId('positions-table');
    const add = screen.getByTestId('position-add');
    press(add);
    expect(focused()).toBe(screen.getByTestId('position-level'));
    press(button('Cancel', screen.getByTestId('position-form')));
    expect(focused()).toBe(add);
    const edit = screen.getAllByTestId('position-edit')[0]!;
    press(edit);
    press(button('Cancel', screen.getByTestId('position-form')));
    expect(focused()).toBe(edit);
  });

  it('photo capture: to "add a page" on start, back to "Take photos" on cancel', async () => {
    renderPage(<UploadView />);
    press(screen.getByTestId('take-photos'));
    expect(focused()).toBe(screen.getByTestId('photo-input'));
    press(screen.getByTestId('photos-cancel'));
    expect(focused()).toBe(screen.getByTestId('take-photos'));
  });
});

describe('announced changes', () => {
  it('upload: the status appears inside a live region that was already there', async () => {
    renderPage(<UploadView pollIntervalMs={20} />);
    const region = document.querySelector('.upload-result');
    expect(region?.getAttribute('aria-live')).toBe('polite');
    fireEvent.change(screen.getByTestId('upload-file-input'), {
      target: { files: [new File(['synthetic'], 'cv.pdf', { type: 'application/pdf' })] },
    });
    press(screen.getByTestId('upload-submit'));
    const status = await screen.findByTestId('upload-status');
    expect(region!.contains(status)).toBe(true);
    // One announcement: no second live region inside the first.
    expect(status.getAttribute('aria-live')).toBeNull();
    expect(status.getAttribute('role')).toBeNull();
    await waitFor(() => expect(status.getAttribute('data-status')).toBe('PARSED'));
  });

  it('talent search: the number found is written into a live region that stays', async () => {
    renderPage(<TalentListView />);
    const region = document.querySelector('.talents .result-count') as HTMLElement;
    expect(region.getAttribute('aria-live')).toBe('polite');
    await screen.findByTestId('talents-table');
    expect(region.textContent).toMatch(/3/);
    server.use(
      http.post(api('/talents/search'), () =>
        HttpResponse.json({ items: [], total: 0, page: 1, pageSize: 25 }),
      ),
    );
    fireEvent.change(screen.getByTestId('talent-search'), { target: { value: 'nobody' } });
    press(screen.getByTestId('talent-search-submit'));
    await screen.findByTestId('talents-empty');
    expect(region.isConnected).toBe(true);
    await waitFor(() => expect(region.textContent).toMatch(/0/));
  });
});

describe('a table that scrolls sideways can be scrolled by keyboard', () => {
  it.each([
    ['talent list', <TalentListView key="t" />, 'talents-table'],
    ['users', <UsersView key="u" />, 'users-table'],
    ['positions', <PositionsAdminView key="p" />, 'positions-table'],
  ])('%s', async (_name, page, table) => {
    renderPage(page);
    const region = (await screen.findByTestId(table)).parentElement!;
    expect(region.getAttribute('role')).toBe('region');
    expect(region.getAttribute('tabindex')).toBe('0');
    expect(region.getAttribute('aria-label')).toBeTruthy();
  });
});

/** Holds the answer of one request back until `release()`. */
function hold(method: 'patch' | 'post' | 'put', path: string, answer: () => Response) {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  server.use(
    http[method](api(path), async () => {
      await gate;
      return answer();
    }),
  );
  return () => release();
}
const failed = () => new HttpResponse(null, { status: 500 });

/** A browser drops the focus of a natively disabled control; jsdom does not, so both are checked. */
function expectHeld(control: HTMLElement) {
  expect(control.hasAttribute('disabled'), 'not natively disabled').toBe(false);
  expect(focused()).toBe(control);
}

describe('a button that disables itself keeps the focus', () => {
  it('ActionButton: focused it is only aria-disabled and ignores clicks; else disabled', () => {
    const onClick = vi.fn();
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    const ui = (unavailable: boolean) => (
      <form onSubmit={onSubmit}>
        <ActionButton type="submit" unavailable={unavailable} onClick={onClick}>
          Save
        </ActionButton>
      </form>
    );
    const view = render(ui(false));
    const save = button('Save');
    save.focus();
    view.rerender(ui(true));
    expectHeld(save);
    expect(save.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(save);
    expect(onClick).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.blur(save);
    expect(save.hasAttribute('disabled')).toBe(true);
  });

  it('talent save: during the save and after it', async () => {
    const release = hold('patch', '/talents/:talentId', () =>
      HttpResponse.json({
        ...fixtures.talent,
        headline: 'x',
        version: fixtures.talent.version + 1,
      }),
    );
    renderPage(<TalentProfileView talentId={fixtures.talent.id} />);
    fireEvent.change(await screen.findByTestId('field-headline'), { target: { value: 'x' } });
    const save = screen.getByTestId('talent-save');
    press(save);
    await waitFor(() => expect(save.getAttribute('aria-disabled')).toBe('true'));
    expectHeld(save);
    release();
    await screen.findByTestId('save-notice');
    expectHeld(save);
  });

  it('deactivating a user: during the change and after it, on the same button', async () => {
    const release = hold('patch', '/users/:userId', () =>
      HttpResponse.json({ ...fixtures.users.recruiter, status: 'deactivated' }),
    );
    renderPage(<UsersView />);
    await screen.findByTestId('users-table');
    const row = screen
      .getAllByTestId('user-row')
      .find((r) => r.textContent!.includes(fixtures.users.recruiter.email))!;
    const control = within(row).getByTestId('user-deactivate');
    press(control);
    await waitFor(() => expect(control.getAttribute('aria-disabled')).toBe('true'));
    expectHeld(control);
    release();
    await waitFor(() => expect(control.getAttribute('data-testid')).toBe('user-reactivate'));
    expectHeld(control);
  });

  it('a position that could not be saved', async () => {
    const release = hold('put', '/positions/:positionId', failed);
    renderPage(<PositionsAdminView />);
    await screen.findByTestId('positions-table');
    press(screen.getAllByTestId('position-edit')[0]!);
    const save = screen.getByTestId('position-save');
    press(save);
    await waitFor(() => expect(save.getAttribute('aria-disabled')).toBe('true'));
    expectHeld(save);
    release();
    await screen.findByRole('alert');
    expectHeld(save);
  });

  it('a saved value list: the editor is redrawn, the focus goes to "Saved"', async () => {
    renderPage(<ValueListsAdminView />);
    const list = await screen.findByTestId('value-list-status');
    server.use(
      http.put(api('/value-lists/:kind'), async ({ request }) => {
        const body = (await request.json()) as { version: number; values: object[] };
        return HttpResponse.json({
          version: body.version + 1,
          values: body.values.map((v) => ({ ...v, inUse: true })),
        });
      }),
    );
    press(within(list).getByTestId('value-list-save'));
    const saved = await screen.findByTestId('list-saved');
    await waitFor(() => expect(focused()).toBe(saved));
  });

  it('an approved draft: the button goes away, the focus goes to the result', async () => {
    renderPage(<ReviewItemView id={PARSE_ITEM_ID} />);
    const approve = await screen.findByTestId('review-approve');
    press(approve);
    const done = await screen.findByTestId('review-approved');
    await waitFor(() => expect(focused()).toBe(done));
  });

  it('a duplicate decision: the panel locks, the focus goes to its heading', async () => {
    renderPage(<CreateTalentView />);
    const match = {
      talentId: fixtures.talent.id,
      fullName: fixtures.talent.fullName,
      primaryPhone: null,
      primaryEmail: null,
      matchedOn: [{ type: 'phone', value: '0910001001' }],
      updatedAt: fixtures.talent.updatedAt,
    };
    server.use(
      http.post(api('/talents'), () =>
        HttpResponse.json(
          {
            code: 'DUPLICATE_DECISION_REQUIRED',
            message_vi: 'x',
            message_en: 'x',
            details: { matches: [match] },
          },
          { status: 409 },
        ),
      ),
    );
    fireEvent.change(screen.getByTestId('field-fullName'), { target: { value: 'Lê Thị Mẫu' } });
    press(screen.getByTestId('talent-save'));
    const panel = await screen.findByTestId('duplicate-panel');
    hold('post', '/talents', failed);
    press(within(panel).getByTestId('duplicate-keep-separate'));
    expect(focused()).toBe(within(panel).getByRole('heading'));
  });

  it('a withdrawal that fails: the focus stays in the consent group', async () => {
    const release = hold('patch', '/talents/:talentId', failed);
    renderPage(<TalentProfileView talentId={fixtures.talent.id} />);
    await screen.findByTestId('talent-form');
    press(screen.getByTestId('consent-withdraw'));
    press(screen.getByTestId('consent-withdraw-submit'));
    const heading = screen.getByTestId('section-consent').querySelector('h2');
    expect(focused()).toBe(heading);
    release();
    await screen.findByRole('alert');
    expect(focused()).toBe(heading);
  });
});

describe('health page: the menu filling in moves nothing (CLS, P-06)', () => {
  const shell = (status: 'unchecked' | 'checking' | 'signedOut') => (
    <AppShell session={{ status }} initialLocale="en">
      <p>x</p>
    </AppShell>
  );
  const links = () =>
    within(screen.getByRole('navigation', { name: 'Main navigation' })).queryAllByRole('link');

  it.each(['unchecked', 'checking'] as const)(
    'while the session is %s: no menu item yet, and the content is not painted',
    (status) => {
      route.path = '/health';
      render(shell(status));
      expect(links()).toEqual([]);
      expect(screen.getByRole('main').hasAttribute('data-settling')).toBe(true);
      // Mounted all the same: the health check does not wait for the session.
      expect(screen.getByText('x')).toBeTruthy();
    },
  );

  it('signed out: the menu and the content are shown', () => {
    route.path = '/health';
    render(shell('signedOut'));
    expect(links().length).toBeGreaterThan(0);
    expect(screen.getByRole('main').hasAttribute('data-settling')).toBe(false);
  });
});
