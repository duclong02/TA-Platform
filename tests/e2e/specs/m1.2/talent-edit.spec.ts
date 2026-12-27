// T-021 (written before T-024/T-025/T-028/T-031): INT-004.2..5 and 3x on the talent profile.
// TC-037 (edit part): FE-011 AC2 (edit a field, add an experience, remove a skill, reassign the
// owner), AC3 (History tab), AC5 (a concurrent save -> "changed by <user>. Reload..." -> reload).
// TC-133: History tab and owner picker as a Recruiter: listTalentHistory once per opening;
// listUsers only when the picker opens (never on page load, TC-134 f) and lists every active user.
// TC-038: every group shown; add/edit/remove in each repeating group; consent withdrawal banner,
// still shown on a fresh load.
// Each test edits its own seeded talent (filler 0, 1, 2), so the tests do not share state.
import { PATH, countCalls, isResponse, listUsers, signInWithLink } from '../../src/api.ts';
import { APP_ORIGIN } from '../../src/env.ts';
import { expect, test } from '../../src/fixtures.ts';
import { openTalentFromList, openTalentList, searchTalents } from '../../src/talent-flows.ts';
import { getTalent, historyOf, patchTalent } from '../../src/talents.ts';
import { PATHS, enterEditMode, talentUi } from '../../src/ui.ts';
import { BOOTSTRAP_ADMIN } from '../../src/users.ts';

const isTalentPatch =
  (id: string) =>
  (r: import('@playwright/test').Response): boolean =>
    isResponse('PATCH', `${PATH.talents}/${id}`)(r);

/** Today in Asia/Ho_Chi_Minh as YYYY-MM-DD (the withdrawal date). */
function todayIct(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
}

test.describe('INT-004 talent profile', { tag: ['@M1.2', '@INT-004'] }, () => {
  test.describe.configure({ timeout: 150_000 });

  test('TC-037 edit, add an experience, remove a skill, reassign the owner; a concurrent save shows the conflict; history', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
    seededTalents,
    adminApi,
  }) => {
    const seeded = await seededTalents();
    const fixture = seeded.set.filler[0];
    if (!fixture) throw new Error('seed has no filler talent');
    const target = seeded.created(fixture);
    const editor = await newUser('talent-editor');
    await signIn(editor.email);
    const t = talentUi(page);
    const userCalls = countCalls(page, 'GET', PATH.users);

    await openApp(PATHS.home);
    await openTalentList(page, flowStep, t);
    await searchTalents(page, flowStep, t, fixture.email);
    await openTalentFromList(page, flowStep, t, target.id);
    expect(userCalls.count(), 'TC-134 f: no listUsers on page load').toBe(0);
    await enterEditMode(t);

    // INT-004.5: the owner picker loads the users when opened; pick the editor.
    await flowStep('INT-004.5', async () => {
      const res = page.waitForResponse(isResponse('GET', PATH.users));
      await t.ownerPicker.click();
      expect((await res).status()).toBe(200);
      await t.ownerOption(editor.id).click();
    });

    const headline = `Trưởng nhóm tuyển dụng (mẫu ${seeded.set.tag})`;
    const skillsBefore = await t.items('skills').count();
    await flowStep('INT-004.3', async () => {
      await t.headline.fill(headline);
      await t.add('experience').click();
      const exp = t.items('experience').last();
      await exp.locator('[data-field="company"]').fill('Công ty Mẫu Thêm Mới (mẫu)');
      await exp.locator('[data-field="title"]').fill('Chuyên viên (mẫu)');
      await t.items('skills').first().getByTestId('group-remove').click();
      await expect(t.items('skills')).toHaveCount(skillsBefore - 1);
      const res = page.waitForResponse(isTalentPatch(target.id));
      await t.save.click();
      const r = await res;
      expect(r.status()).toBe(200);
      expect(r.request().postDataJSON()).toMatchObject({
        version: target.version,
        headline,
        ownerId: editor.id,
      });
    });
    const admin = await adminApi();
    const saved = await getTalent(admin, target.id);
    expect(saved.headline).toBe(headline);
    expect(saved.owner.id, 'FE-011 AC2: owner reassigned').toBe(editor.id);
    expect(saved.experiences).toHaveLength(fixture.input.experiences.length + 1);
    expect(saved.skills).toHaveLength(fixture.input.skills.length - 1);

    // BE-012 AC3 / FE-011 AC5: the Admin saves first (another user, another session).
    await patchTalent(admin, target.id, { headline: 'Đổi bởi Admin (mẫu)' });
    await enterEditMode(t);
    await flowStep('INT-004.3x', async () => {
      await t.headline.fill('Lần sửa thứ hai (mẫu)');
      const res = page.waitForResponse(isTalentPatch(target.id));
      await t.save.click();
      const r = await res;
      expect(r.status()).toBe(409);
      const body = (await r.json()) as {
        code: string;
        details: { current: { updatedBy?: { displayName: string } } };
      };
      expect(body.code).toBe('VERSION_CONFLICT');
      await expect(t.conflict).toBeVisible();
      await expect(t.conflict).toContainText(BOOTSTRAP_ADMIN.displayName);
      await expect(t.reload).toBeVisible();
    });
    await flowStep('INT-004.2', async () => {
      const res = page.waitForResponse(isResponse('GET', `${PATH.talents}/${target.id}`));
      await t.reload.click();
      expect((await res).status()).toBe(200);
      await expect(t.conflict).toHaveCount(0);
      await expect(t.section('basics')).toContainText('Đổi bởi Admin (mẫu)');
    });

    // FE-011 AC3: History tab (who, when, field, old -> new).
    await flowStep('INT-004.4', async () => {
      const res = page.waitForResponse(isResponse('GET', `${PATH.talents}/${target.id}/history`));
      await t.historyTab.click();
      expect((await res).status()).toBe(200);
      await expect(t.historyEntries.filter({ hasText: editor.displayName }).first()).toBeVisible();
      await expect(
        t.historyEntries.filter({ hasText: BOOTSTRAP_ADMIN.displayName }).first(),
      ).toBeVisible();
    });
  });

  test('TC-133 as a Recruiter: one listTalentHistory per opening of History; the owner picker loads every active user', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
    seededTalents,
    adminApi,
  }) => {
    const seeded = await seededTalents();
    const fixture = seeded.set.filler[2];
    if (!fixture) throw new Error('seed has no filler talent');
    const target = seeded.created(fixture);
    const recruiter = await newUser('talent-history');
    await signIn(recruiter.email);
    // Three edits by two users: two by the Admin, one by this Recruiter (set-up through the API).
    const admin = await adminApi();
    await patchTalent(admin, target.id, { headline: 'Sửa 1 bởi Admin (mẫu)' });
    await patchTalent(admin, target.id, { summary: 'Sửa 2 bởi Admin (mẫu)' });
    await patchTalent(page.request, target.id, { selfIntroduction: 'Sửa 3 bởi Recruiter (mẫu)' });
    expect(
      new Set((await historyOf(admin, target.id)).map((h) => h.actor.id)).size,
    ).toBeGreaterThanOrEqual(2);

    const t = talentUi(page);
    const historyCalls = countCalls(page, 'GET', `${PATH.talents}/${target.id}/history`);
    const userCalls = countCalls(page, 'GET', PATH.users);
    await openApp(PATHS.home);
    await openTalentList(page, flowStep, t);
    await searchTalents(page, flowStep, t, fixture.email);
    await openTalentFromList(page, flowStep, t, target.id);
    expect(historyCalls.count(), 'no history call before the tab opens').toBe(0);
    expect(userCalls.count(), 'TC-134 f: no listUsers on page load').toBe(0);

    await flowStep('INT-004.4', async () => {
      await t.historyTab.click();
      await expect(t.historyEntries.nth(2)).toBeVisible();
      await expect(
        t.historyEntries.filter({ hasText: recruiter.displayName }).first(),
      ).toBeVisible();
      await expect(
        t.historyEntries.filter({ hasText: BOOTSTRAP_ADMIN.displayName }).first(),
      ).toBeVisible();
    });
    expect(historyCalls.count(), 'once per opening').toBe(1);
    // Leave the tab (back to the details tab) and open it again: one more call.
    await page.getByTestId('tab-details').click();
    await flowStep('INT-004.4', async () => {
      await t.historyTab.click();
      await expect(t.historyEntries.first()).toBeVisible();
    });
    expect(historyCalls.count(), 'once per opening').toBe(2);

    await page.getByTestId('tab-details').click();
    await enterEditMode(t);
    const all = await listUsers(admin);
    const active = all.filter((u) => u.status === 'active');
    let pageSize = 0;
    await flowStep('INT-004.5', async () => {
      const res = page.waitForResponse(isResponse('GET', PATH.users));
      await t.ownerPicker.click();
      expect((await res).status(), 'Q-051: a Recruiter can read the user list').toBe(200);
      pageSize = Number(new URL((await res).url()).searchParams.get('pageSize'));
      for (const u of active) await expect(t.ownerOption(u.id)).toBeVisible();
    });
    // The list is paginated: once per page, when the picker opens (more than one page as soon as
    // other specs have created over a page of users).
    expect(userCalls.count(), 'listUsers once per page, when the picker opens').toBe(
      Math.ceil(all.length / pageSize),
    );
  });

  test('TC-038 every group shown; add, edit and remove in each repeating group; consent withdrawal banner persists', async ({
    page,
    browser,
    openApp,
    flowStep,
    signIn,
    newUser,
    seededTalents,
    adminApi,
    mail,
  }) => {
    const seeded = await seededTalents();
    const fixture = seeded.set.filler[1];
    if (!fixture) throw new Error('seed has no filler talent');
    const target = seeded.created(fixture);
    const position = seeded.catalogues.positions[0];
    const status = seeded.catalogues.lists.status.values.find((v) => v.code === 'NEW');
    const user = await newUser('talent-groups');
    await signIn(user.email);
    const t = talentUi(page);

    await openApp(PATHS.home);
    await openTalentList(page, flowStep, t);
    await searchTalents(page, flowStep, t, fixture.email);
    await openTalentFromList(page, flowStep, t, target.id);

    // FE-011 AC1: the groups, and the application with position, date, channel, status.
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
      await expect(t.section(g), `section ${g}`).toBeVisible();
    }
    const app = t.items('applications').first();
    if (position) await expect(app).toContainText(position.title);
    if (status) await expect(app).toContainText(status.label_vi);

    // FE-011 AC2: in each group add two entries, edit the first, remove the last added one.
    const groups: { group: string; field: string; added: [string, string]; edited: string }[] = [
      {
        group: 'contacts',
        field: 'value',
        added: [`them-1-${seeded.set.tag}@example.test`, `them-2-${seeded.set.tag}@example.test`],
        edited: `sua-${seeded.set.tag}@example.test`,
      },
      {
        group: 'experience',
        field: 'company',
        added: ['Công ty Mẫu Một', 'Công ty Mẫu Hai'],
        edited: 'Công ty Mẫu Đã Sửa',
      },
      {
        group: 'education',
        field: 'school',
        added: ['Trường Mẫu Một', 'Trường Mẫu Hai'],
        edited: 'Trường Mẫu Đã Sửa',
      },
      {
        group: 'skills',
        field: 'rawText',
        added: ['Kỹ năng mẫu một', 'Kỹ năng mẫu hai'],
        edited: 'Kỹ năng đã sửa',
      },
      {
        group: 'items',
        field: 'name',
        added: ['Chứng chỉ mẫu một', 'Chứng chỉ mẫu hai'],
        edited: 'Chứng chỉ đã sửa',
      },
    ];
    await enterEditMode(t);
    const before = await getTalent(await adminApi(), target.id);
    await flowStep('INT-004.3', async () => {
      for (const g of groups) {
        for (const value of g.added) {
          await t.add(g.group).click();
          const item = t.items(g.group).last();
          if (g.group === 'contacts')
            await item.locator('[data-field="type"]').selectOption('email');
          await item.locator(`[data-field="${g.field}"]`).fill(value);
        }
        await t.items(g.group).last().getByTestId('group-remove').click();
        // Edit an entry that came with the talent (contacts: the e-mail, seeded second).
        const first = t.items(g.group).nth(g.group === 'contacts' ? 1 : 0);
        await first.locator(`[data-field="${g.field}"]`).fill(g.edited);
      }
      // Applications: add two with the pickers, remove the last one.
      for (let i = 0; i < 2; i++) {
        await t.add('applications').click();
        const item = t.items('applications').last();
        if (position) await item.getByTestId('picker-position').selectOption(position.id);
        await item.getByTestId('picker-status').selectOption('NEW');
      }
      await t.items('applications').last().getByTestId('group-remove').click();
      const res = page.waitForResponse(isTalentPatch(target.id));
      await t.save.click();
      expect((await res).status()).toBe(200);
    });
    const after = await getTalent(await adminApi(), target.id);
    expect(after.contacts).toHaveLength(before.contacts.length + 1);
    expect(after.contacts.map((c) => c.value)).toContain(groups[0]?.edited);
    expect(after.contacts.map((c) => c.value)).not.toContain(fixture.email);
    expect(after.experiences).toHaveLength(before.experiences.length + 1);
    expect(after.experiences[0]?.company).toBe('Công ty Mẫu Đã Sửa');
    expect(after.educations).toHaveLength(before.educations.length + 1);
    expect(after.educations[0]?.school).toBe('Trường Mẫu Đã Sửa');
    expect(after.skills).toHaveLength(before.skills.length + 1);
    expect(after.skills[0]?.rawText).toBe('Kỹ năng đã sửa');
    expect(after.items).toHaveLength(before.items.length + 1);
    expect(after.items[0]?.name).toBe('Chứng chỉ đã sửa');
    expect(after.applications).toHaveLength(before.applications.length + 1);

    // FE-011 AC6 / BE-010 AC4: record a withdrawal; the banner appears.
    await flowStep('INT-004.3', async () => {
      await t.consentWithdraw.click();
      await t.withdrawnDate.fill(todayIct());
      await t.withdrawnNote.fill('Ứng viên rút đồng ý qua điện thoại (mẫu).');
      const res = page.waitForResponse(isTalentPatch(target.id));
      await t.withdrawSubmit.click();
      const r = await res;
      expect(r.status()).toBe(200);
      expect(r.request().postDataJSON()).toMatchObject({
        consentWithdrawal: { withdrawnDate: todayIct() },
      });
      await expect(t.withdrawnBanner).toBeVisible();
    });
    expect((await getTalent(await adminApi(), target.id)).consentStatus).toBe('withdrawn');

    // Persists: a fresh browser (new session, nothing cached) shows the banner.
    const other = await browser.newContext({ baseURL: APP_ORIGIN });
    try {
      await signInWithLink(other.request, mail, user.email);
      const p2 = await other.newPage();
      await p2.goto(`${PATHS.talentView}?id=${target.id}`);
      await expect(talentUi(p2).withdrawnBanner).toBeVisible();
    } finally {
      await other.close();
    }
  });
});
