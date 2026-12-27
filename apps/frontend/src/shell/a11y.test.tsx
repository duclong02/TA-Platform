// T-075 / TC-117 component part (NFR-008, P-07): where the focus goes, what is announced, and
// what a keyboard can reach. The layout part (touch targets, 360 px, axe) is E2E.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw/http';
import { server } from '@/mocks/server';
import { api, fixtures } from '@/mocks/handlers';
import { PositionsAdminView } from '@/features/admin/PositionsAdminView';
import { resetCatalogues } from '@/features/pickers/catalogues';
import { TalentListView, resetTalentSearchMemory } from '@/features/talents/TalentListView';
import { TalentProfileView } from '@/features/talents/profile/TalentProfileView';
import { UploadView } from '@/features/upload/UploadView';
import { UsersView } from '@/features/users/UsersView';
import { CvPreview } from '@/features/parse-items/ParseItemViews';
import { AppShell } from './AppShell';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

beforeEach(() => {
  resetCatalogues();
  resetTalentSearchMemory();
});
afterEach(() => localStorage.clear());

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
