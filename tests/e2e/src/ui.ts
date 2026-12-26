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
import { expect, type Locator, type Page } from '@playwright/test';
import { msg, type Lang } from './catalogue.ts';

export const PATHS = {
  home: '/',
  health: '/health',
  signIn: '/sign-in',
  users: '/admin/users',
  talents: '/talents',
  talentView: '/talents/view',
  talentNew: '/talents/new',
  positions: '/admin/positions',
  lists: '/admin/lists',
  upload: '/upload',
} as const;

const both = (key: string): RegExp =>
  new RegExp(`^\\s*(${escape(msg('vi', key))}|${escape(msg('en', key))})\\s*$`);
function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The app's own role=alert elements (errors, banners). Next.js adds a route announcer
 * (`#__next-route-announcer__`, role=alert, aria-live) that reads out the page title on every
 * client-side navigation; it is not an error and is left out.
 */
export function appAlerts(page: Page): Locator {
  return page.locator('[role="alert"]:not(#__next-route-announcer__)');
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
    alert: appAlerts(page),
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

// ---------------------------------------------------------------------------------------------
// M1.2 selector contract (T-021 -> T-027, T-028, T-029, T-030, T-031). New ids, all `data-testid`.
//
//   nav                      a[href="/talents"] for everyone; a[href="/admin/positions"] and
//                            a[href="/admin/lists"] for Admins only
//   /talents (T-027, merged) talent-search-form, talent-search, talent-search-submit (the search
//                            runs on submit only: ONE listTalents per search; text never in the
//                            URL; Back restores the last search), talent-review-filter
//                            (select: "" | checked | unchecked), talents-table, talent-row (the
//                            talent-name cell links to /talents/view?id=<uuid>), cells
//                            talent-headline, talent-phone, talent-email, talent-province,
//                            talent-owner, talent-review-status [data-review-status],
//                            talent-updated. REQUESTED: talents-empty on the empty state (the
//                            specs fall back to .state-empty), create-talent (link to
//                            /talents/new, T-029)
//   /talents/view?id= (T-028) sections section-basics, section-contacts, section-experience,
//                            section-education, section-skills, section-items,
//                            section-self-introduction, section-consent, section-applications;
//                            talent-edit (enters edit mode; may be absent if always editable),
//                            talent-save; field-fullName, field-headline (inputs in edit mode);
//                            tab-details / tab-history (role=tab).
//                            Repeating groups (contacts, experience, education, skills, items,
//                            applications): one group-item per entry inside the section, inputs
//                            [data-field=<contract field>] (contacts: type, value; experience:
//                            company, title; education: school, major; skills: rawText; items:
//                            kind, name; applications: appliedDate + the pickers below),
//                            group-add (adds an empty entry at the end), group-remove (in an
//                            entry). Owner: owner-picker (button; opening it calls listUsers,
//                            never on page load) -> owner-option [data-user-id] (role=option).
//                            History: tab-history (role=tab; each opening calls
//                            listTalentHistory once) -> history-entry with history-actor,
//                            history-field. Conflict (409 VERSION_CONFLICT): talent-conflict
//                            (role=alert, FE-011 AC5 text with the other user's name) with
//                            talent-reload. Consent: consent-withdraw -> consent-withdrawn-date
//                            (input type=date), consent-withdrawn-note, consent-withdraw-submit;
//                            banner consent-withdrawn-banner
//   /talents/new (T-029)     the same form, empty; consent-source (select, default job_portal);
//                            talent-save. Duplicate panel: duplicate-panel with duplicate-match
//                            [data-talent-id] per match, duplicate-keep-separate (re-submits
//                            with KEEP_SEPARATE), duplicate-merge-target (radio per match) +
//                            duplicate-merge
//   pickers (T-031, merged)  picker-position, picker-status, picker-channel, picker-province:
//                            labelled <select>s; option value = code (position: id); hidden
//                            values are offered only when already the current value
//   /admin/positions (T-030) positions-table, position-row [data-position-id], position-add,
//                            position-edit (in a row); dialog: position-level (select),
//                            position-department (select, "" = no department), position-title,
//                            position-save
//   /admin/lists (T-030)     value-list-status, value-list-channel (one section each, own
//                            value-list-save); value-row [data-code] with value-label-vi,
//                            value-label-en, value-hidden (checkbox), value-delete (absent or
//                            disabled when the value is in use); value-add adds a row with
//                            value-code
export function talentUi(page: Page) {
  const section = (name: string): Locator => page.getByTestId(`section-${name}`);
  return {
    navTalents: page.locator('nav a[href="/talents"]'),
    navPositions: page.locator('nav a[href="/admin/positions"]'),
    navLists: page.locator('nav a[href="/admin/lists"]'),
    search: page.getByTestId('talent-search'),
    reviewFilter: page.getByTestId('talent-review-filter'),
    table: page.getByTestId('talents-table'),
    rows: page.getByTestId('talent-row'),
    row: (id: string): Locator =>
      page.locator(`[data-testid="talent-row"][data-talent-id="${id}"]`),
    empty: page.getByTestId('talents-empty'),
    createTalent: page.getByTestId('create-talent'),
    section,
    edit: page.getByTestId('talent-edit'),
    save: page.getByTestId('talent-save'),
    fullName: page.getByTestId('field-fullName'),
    headline: page.getByTestId('field-headline'),
    items: (group: string): Locator => section(group).getByTestId('group-item'),
    add: (group: string): Locator => section(group).getByTestId('group-add'),
    ownerPicker: page.getByTestId('owner-picker'),
    ownerOption: (userId: string): Locator =>
      page.locator(`[data-testid="owner-option"][data-user-id="${userId}"]`),
    ownerOptions: page.getByTestId('owner-option'),
    historyTab: page.getByTestId('tab-history'),
    historyEntries: page.getByTestId('history-entry'),
    conflict: page.getByTestId('talent-conflict'),
    reload: page.getByTestId('talent-reload'),
    consentWithdraw: page.getByTestId('consent-withdraw'),
    withdrawnDate: page.getByTestId('consent-withdrawn-date'),
    withdrawnNote: page.getByTestId('consent-withdrawn-note'),
    withdrawSubmit: page.getByTestId('consent-withdraw-submit'),
    withdrawnBanner: page.getByTestId('consent-withdrawn-banner'),
    consentSource: page.getByTestId('consent-source'),
    duplicatePanel: page.getByTestId('duplicate-panel'),
    duplicateMatch: (id: string): Locator =>
      page.locator(`[data-testid="duplicate-match"][data-talent-id="${id}"]`),
    keepSeparate: page.getByTestId('duplicate-keep-separate'),
    positionPicker: page.getByTestId('picker-position'),
    statusPicker: page.getByTestId('picker-status'),
    channelPicker: page.getByTestId('picker-channel'),
    provincePicker: page.getByTestId('picker-province'),
    positionsTable: page.getByTestId('positions-table'),
    positionRow: (id: string): Locator =>
      page.locator(`[data-testid="position-row"][data-position-id="${id}"]`),
    positionAdd: page.getByTestId('position-add'),
    positionLevel: page.getByTestId('position-level'),
    positionDepartment: page.getByTestId('position-department'),
    positionTitle: page.getByTestId('position-title'),
    positionSave: page.getByTestId('position-save'),
    valueList: (kind: 'status' | 'channel'): Locator => page.getByTestId(`value-list-${kind}`),
    valueRow: (kind: 'status' | 'channel', code: string): Locator =>
      page.locator(
        `[data-testid="value-list-${kind}"] [data-testid="value-row"][data-code="${code}"]`,
      ),
  };
}

export type TalentUi = ReturnType<typeof talentUi>;

/** Enters edit mode when the profile has an explicit edit button (T-028 decides). */
export async function enterEditMode(t: TalentUi): Promise<void> {
  if ((await t.edit.count()) > 0 && (await t.edit.isVisible())) await t.edit.click();
}

/** The option values of a <select> picker. */
export async function optionValues(select: Locator): Promise<string[]> {
  return select
    .locator('option')
    .evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
}

/** The option labels of a <select> picker. */
export async function optionLabels(select: Locator): Promise<string[]> {
  return select.locator('option').evaluateAll((os) => os.map((o) => (o.textContent ?? '').trim()));
}

/**
 * Every catalogue picker on the page has its data (a picker is `aria-busy` until then), so the
 * calls it needs (INT-010.0, INT-010.1) have been made and answered, inside the current flow step.
 * Call it once the form is visible.
 */
export async function pickersReady(page: Page): Promise<void> {
  await expect(page.locator('[data-testid^="picker-"][aria-busy="true"]')).toHaveCount(0);
}
