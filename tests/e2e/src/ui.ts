// The selector contract between the M1.1 E2E specs and the frontend (T-013 -> T-018, T-019, T-020).
// Elements that exist since M1.0 are found by role and their catalogue text; new M1.1 elements by
// `data-testid`. The frontend keeps these names; a rename is a change to this file in the same PR.
//
//   /sign-in                 (T-018) label signIn.email on input[type=email], button signIn.submit;
//                            after submit [data-testid=sign-in-sent] with the FE-002 AC1 text. No
//                            session call on the sign-in pages.
//   /sign-in/confirm#t=...   (T-018) button confirmSignIn.submit; no API call until it is pressed;
//                            invalid/used link: [data-testid=link-invalid] (role=alert) and the link
//                            confirmSignIn.sendNewLink (back to the email step, FE-002 AC3)
//   header (signed in)       sign-out button (role button, catalogue header.signOut); not shown
//                            on the sign-in pages. Language select (role combobox, label
//                            header.language), option values `vi` / `en`
//   nav                      a[href="/admin/users"] for Admins only (FE-003 AC2)
//   /admin/users             [data-testid=users-table]; one [data-testid=user-row] per user with
//                            cells [data-testid=user-email], [data-testid=user-name],
//                            [data-testid=user-role][data-role=ADMIN|RECRUITER],
//                            [data-testid=user-status][data-status=invited|active|deactivated];
//                            row controls [data-testid=user-role-select] (select, values ADMIN /
//                            RECRUITER, saves on change) and [data-testid=user-deactivate];
//                            [data-testid=invite-user] opens a dialog with
//                            [data-testid=invite-email], [data-testid=invite-name],
//                            [data-testid=invite-role] (select, ADMIN / RECRUITER),
//                            [data-testid=invite-submit]. An optional confirmation dialog is
//                            accepted with [data-testid=confirm-ok]. Server errors (LAST_ADMIN)
//                            are shown in a role=alert element with the server's message text.
//                            For a Recruiter: the permission-denied state (heading
//                            states.permissionDeniedTitle) and no users table.
import type { Locator, Page } from '@playwright/test';
import { msg, type Lang } from './catalogue.ts';

export const PATHS = {
  home: '/',
  health: '/health',
  signIn: '/sign-in',
  users: '/admin/users',
} as const;

const both = (key: string): RegExp =>
  new RegExp(`^\\s*(${escape(msg('vi', key))}|${escape(msg('en', key))})\\s*$`);
function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function ui(page: Page) {
  const signInEmail = page.getByLabel(both('signIn.email'));
  return {
    signInForm: page.locator('form').filter({ has: signInEmail }),
    signInEmail,
    signInSubmit: page.getByRole('button', { name: both('signIn.submit') }),
    signInSent: page.getByTestId('sign-in-sent'),
    confirmSignIn: page.getByRole('button', { name: both('confirmSignIn.submit') }),
    linkInvalid: page.getByTestId('link-invalid'),
    requestNewLink: page.getByRole('link', { name: both('confirmSignIn.sendNewLink') }),
    signOut: page.getByRole('button', { name: both('header.signOut') }),
    language: page.getByRole('combobox', {
      name: new RegExp(
        `${escape(msg('vi', 'header.language'))}|${escape(msg('en', 'header.language'))}`,
      ),
    }),
    navUsers: page.locator('nav a[href="/admin/users"]'),
    navHealth: page.locator('nav a[href="/health"]'),
    usersTable: page.getByTestId('users-table'),
    userRow: (email: string): Locator =>
      page.getByTestId('user-row').filter({
        has: page.getByTestId('user-email').filter({ hasText: email }),
      }),
    inviteUser: page.getByTestId('invite-user'),
    inviteEmail: page.getByTestId('invite-email'),
    inviteName: page.getByTestId('invite-name'),
    inviteRole: page.getByTestId('invite-role'),
    inviteSubmit: page.getByTestId('invite-submit'),
    confirmOk: page.getByTestId('confirm-ok'),
    alert: page.getByRole('alert'),
    permissionDenied: (lang: Lang): Locator =>
      page.getByRole('heading', { name: msg(lang, 'states.permissionDeniedTitle') }),
  };
}

export type Ui = ReturnType<typeof ui>;

/** Accepts the optional confirmation dialog of a row action, if the frontend shows one. */
export async function acceptConfirmIfShown(u: Ui): Promise<void> {
  try {
    await u.confirmOk.click({ timeout: 1_500 });
  } catch {
    // no confirmation dialog: the action applied directly
  }
}

/** Visible text of the page (what a user can read), for the language scans of TC-021. */
export async function visibleText(page: Page): Promise<string> {
  return page.locator('body').innerText();
}
