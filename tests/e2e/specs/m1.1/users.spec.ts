// T-013 (written before T-014/T-016/T-019): INT-003 Admin manages users, incl. 4x.
// TC-017: FE-003 AC1 (email, name, role, status; invite, change role, deactivate), AC2 (no menu
// item for a Recruiter; direct URL -> permission-denied), AC3 (last Admin -> the BE-001 AC4 error),
// BR-001, BR-002; Recruiter API writes are 403 (BE-003 AC1, TC-002 at the API level).
//
// Parallel safety: the bootstrap Admin is the only ACTIVE Admin of the run (src/users.ts). The
// invitee made an Admin here stays `invited` and is then deactivated, so the active-Admin count
// never changes and LAST_ADMIN is the right answer in every project at the same time. The steps
// from "make the invitee an Admin" to the LAST_ADMIN attempt also hold one cross-worker lock, so no
// project tries the last-Admin case while another has an invited Admin (should the backend count
// invited Admins, which BE-001 AC4 does not allow, the demotion would otherwise succeed).
import { PATH, isResponse, listUsers, write, type ApiErrorBody } from '../../src/api.ts';
import { msg } from '../../src/catalogue.ts';
import { expect, test } from '../../src/fixtures.ts';
import { withLock } from '../../src/lock.ts';
import { PATHS, acceptConfirmIfShown, ui } from '../../src/ui.ts';
import { BOOTSTRAP_ADMIN, uniqueUser } from '../../src/users.ts';

const isUserPatch = (r: import('@playwright/test').Response): boolean =>
  r.request().method() === 'PATCH' && new URL(r.url()).pathname.startsWith(`${PATH.users}/`);

test.describe('INT-003 Admin manages users', { tag: ['@M1.1', '@INT-003'] }, () => {
  test.describe.configure({ timeout: 90_000 });

  test('TC-017 Admin lists, invites, changes a role, deactivates; the last Admin cannot be demoted', async ({
    page,
    openApp,
    flowStep,
    signIn,
    mail,
    adminApi,
  }, testInfo) => {
    const u = ui(page);
    const invitee = uniqueUser('invitee', testInfo.project.name);
    await signIn(BOOTSTRAP_ADMIN.email);
    await openApp(PATHS.home);

    // FE-003 AC1: the table shows email, name, role and status.
    await flowStep('INT-003.1', async () => {
      await u.navUsers.click();
      await expect(u.usersTable).toBeVisible();
      const admin = u.userRow(BOOTSTRAP_ADMIN.email);
      await expect(admin.getByTestId('user-email')).toHaveText(BOOTSTRAP_ADMIN.email);
      await expect(admin.getByTestId('user-name')).not.toBeEmpty();
      await expect(admin.getByTestId('user-role')).toHaveAttribute('data-role', 'ADMIN');
      await expect(admin.getByTestId('user-status')).toHaveAttribute('data-status', 'active');
    });

    const since = new Date();
    await flowStep('INT-003.2', async () => {
      await u.inviteUser.click();
      await u.inviteEmail.fill(invitee.email);
      await u.inviteName.fill(invitee.displayName);
      await u.inviteRole.selectOption('RECRUITER');
      const res = page.waitForResponse(isResponse('POST', PATH.users));
      await u.inviteSubmit.click();
      expect((await res).status()).toBe(201);
      const row = u.userRow(invitee.email);
      await expect(row.getByTestId('user-name')).toHaveText(invitee.displayName);
      await expect(row.getByTestId('user-role')).toHaveAttribute('data-role', 'RECRUITER');
      await expect(row.getByTestId('user-status')).toHaveAttribute('data-status', 'invited');
    });
    // BE-001 AC1 / INT-003.3: the first sign-in link is sent automatically.
    await flowStep('INT-003.3', async () => {
      const m = await mail.waitForMessage({ to: invitee.email, since });
      expect(m.Text + m.HTML).toMatch(/\/sign-in\/confirm#t=/);
    });

    const row = u.userRow(invitee.email);
    const admin = u.userRow(BOOTSTRAP_ADMIN.email);
    await withLock('admin-set', async () => {
      await flowStep('INT-003.4', async () => {
        const res = page.waitForResponse(isUserPatch);
        await row.getByTestId('user-role-select').selectOption('ADMIN');
        await acceptConfirmIfShown(u);
        expect((await res).status()).toBe(200);
        await expect(row.getByTestId('user-role')).toHaveAttribute('data-role', 'ADMIN');
      });
      await flowStep('INT-003.4', async () => {
        const res = page.waitForResponse(isUserPatch);
        await row.getByTestId('user-deactivate').click();
        await acceptConfirmIfShown(u);
        expect((await res).status()).toBe(200);
        await expect(row.getByTestId('user-status')).toHaveAttribute('data-status', 'deactivated');
      });

      // FE-003 AC3 / BE-001 AC4 / INT-003.4x: demoting the only active Admin is refused.
      await flowStep('INT-003.4x', async () => {
        const res = page.waitForResponse(isUserPatch);
        await admin.getByTestId('user-role-select').selectOption('RECRUITER');
        await acceptConfirmIfShown(u);
        const r = await res;
        expect(r.status()).toBe(409);
        const body = (await r.json()) as ApiErrorBody;
        expect(body.code).toBe('LAST_ADMIN');
        await expect(u.alert.filter({ hasText: body.message_vi })).toBeVisible();
        await expect(admin.getByTestId('user-role')).toHaveAttribute('data-role', 'ADMIN');
      });
    });
    const after = await listUsers(await adminApi());
    expect(after.find((x) => x.email === BOOTSTRAP_ADMIN.email)).toMatchObject({
      role: 'ADMIN',
      status: 'active',
    });
    expect(after.find((x) => x.email === invitee.email)).toMatchObject({
      role: 'ADMIN',
      status: 'deactivated',
    });
  });

  test('TC-017 a Recruiter has no Users menu, sees permission-denied, and cannot change users', async ({
    page,
    openApp,
    signIn,
    newUser,
    adminApi,
  }) => {
    const u = ui(page);
    const recruiter = await newUser('rec-denied');
    await signIn(recruiter.email);
    await openApp(PATHS.home);
    await expect(u.signOut).toBeVisible();
    await expect(u.navUsers, 'FE-003 AC2: no menu item').toHaveCount(0);

    // Direct URL: permission-denied (the Recruiter's account language is the default, vi).
    await openApp(PATHS.users);
    await expect(u.permissionDenied('vi')).toBeVisible();
    await expect(page.getByText(msg('vi', 'states.permissionDenied'))).toBeVisible();
    await expect(u.usersTable).toHaveCount(0);

    // BE-001 AC2 / BE-003 AC1 at the API, with the Recruiter's own session cookie.
    const admin = (await listUsers(await adminApi())).find(
      (x) => x.email === BOOTSTRAP_ADMIN.email,
    );
    expect(admin).toBeDefined();
    const invite = await write(page.request, 'post', '/users', {
      ...uniqueUser('by-recruiter', 'api'),
    });
    expect(invite.status()).toBe(403);
    expect(((await invite.json()) as ApiErrorBody).code).toBe('FORBIDDEN');
    const demote = await write(page.request, 'patch', `/users/${admin?.id ?? ''}`, {
      version: admin?.version ?? 1,
      role: 'RECRUITER',
    });
    expect(demote.status()).toBe(403);
    // BE-001 AC5 (Q-051): Recruiters may read the full list.
    expect((await page.request.get(`${PATH.users}?page=1&pageSize=25`)).status()).toBe(200);
  });
});
