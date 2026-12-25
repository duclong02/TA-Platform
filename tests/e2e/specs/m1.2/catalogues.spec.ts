// T-021 (written before T-026/T-030/T-031): INT-010 positions and value lists, incl. 0.
// TC-045: FE-030 AC1 (everyone picks a position; Admins add/edit, incl. a free title without a
// department), FE-040 AC1 (status and channel lists: VI/EN label, hide; in-use values cannot be
// deleted); the pickers show the changes; a Recruiter has no edit controls (403 at the API).
// TC-134: value lists and provinces load once per app session for the pickers in INT-010.0's own
// window, a second open of the form is served from the cache, and the profile loads no users.
// Value-list edits by several projects at once would race on `version`: they hold one lock, and
// each run adds its own values (codes with the run tag) and deletes them again at the end.
import type { Page } from '@playwright/test';
import { PATH, countCalls, isResponse, write } from '../../src/api.ts';
import { msg } from '../../src/catalogue.ts';
import { attemptId } from '../../src/attempt.ts';
import { expect, test, type FlowStepFn } from '../../src/fixtures.ts';
import { withLock } from '../../src/lock.ts';
import { openTalentFromList, openTalentList, searchTalents } from '../../src/talent-flows.ts';
import { PATHS, optionLabels, optionValues, talentUi, type TalentUi } from '../../src/ui.ts';
import { BOOTSTRAP_ADMIN } from '../../src/users.ts';

const isListPut = (kind: string) => isResponse('PUT', `${PATH.valueLists}/${kind}`);

function codeTag(project: string): string {
  const p = project
    .split('-')
    .map((w) => w[0] ?? '')
    .join('');
  return `${p}${attemptId()}`.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** INT-010.3: one save of a value list section. */
function saveList(
  page: Page,
  flowStep: FlowStepFn,
  t: TalentUi,
  kind: 'status' | 'channel',
  edit: () => Promise<void>,
) {
  return flowStep('INT-010.3', async () => {
    await edit();
    const res = page.waitForResponse(isListPut(kind));
    await t.valueList(kind).getByTestId('value-list-save').click();
    const r = await res;
    expect(r.status()).toBe(200);
    return r;
  });
}

test.describe('INT-010 positions and value lists', { tag: ['@M1.2', '@INT-010'] }, () => {
  test.describe.configure({ timeout: 150_000 });

  test('TC-045 Admin adds and edits a free-title position, renames and hides list values; the pickers follow', async ({
    page,
    openApp,
    flowStep,
    signIn,
  }, testInfo) => {
    const tag = codeTag(testInfo.project.name);
    const statusCode = `E2E_S_${tag}`.slice(0, 40);
    const channelCode = `E2E_C_${tag}`.slice(0, 40);
    const title = `Vị trí tự do E2E ${tag}`;
    await signIn(BOOTSTRAP_ADMIN.email);
    const t = talentUi(page);

    await openApp(PATHS.home);
    await flowStep('INT-010.1', async () => {
      await expect(t.navPositions, 'FE-030: Admin menu item (T-030)').toBeVisible({
        timeout: 10_000,
      });
      const res = page.waitForResponse(isResponse('GET', PATH.positions));
      await t.navPositions.click();
      expect((await res).status()).toBe(200);
      await expect(t.positionsTable).toBeVisible();
    });

    // FE-030 AC1: a free-title position without a department code (BE-020 AC2).
    const created = await flowStep('INT-010.2', async () => {
      await t.positionAdd.click();
      const levels = await optionValues(t.positionLevel);
      await t.positionLevel.selectOption(levels.find((v) => v !== '') ?? '');
      await t.positionDepartment.selectOption('');
      await t.positionTitle.fill(title);
      const res = page.waitForResponse(
        (r) =>
          r.request().method() === 'PUT' &&
          new URL(r.url()).pathname.startsWith(`${PATH.positions}/`),
      );
      await t.positionSave.click();
      const r = await res;
      expect(r.status()).toBe(201);
      const p = (await r.json()) as { id: string; departmentCode: string | null };
      expect(p.departmentCode).toBeNull();
      await expect(t.positionRow(p.id)).toContainText(title);
      return p;
    });
    await flowStep('INT-010.2', async () => {
      await t.positionRow(created.id).getByTestId('position-edit').click();
      await t.positionTitle.fill(`${title} (sửa)`);
      const res = page.waitForResponse(isResponse('PUT', `${PATH.positions}/${created.id}`));
      await t.positionSave.click();
      expect((await res).status()).toBe(200);
      await expect(t.positionRow(created.id)).toContainText(`${title} (sửa)`);
    });

    // FE-040 AC1, under one cross-worker lock (value-list versions).
    await withLock('value-lists', async () => {
      await saveList(page, flowStep, t, 'status', async () => {
        await t.navLists.click();
        await expect(t.valueList('status')).toBeVisible();
        // NEW can never be removed (CTO decision #25: the default status, whether or not an
        // application uses it yet); values in use cannot be deleted either (FE-040 AC1).
        const del = t.valueRow('status', 'NEW').getByTestId('value-delete');
        if ((await del.count()) > 0) await expect(del).toBeDisabled();
        await t.valueList('status').getByTestId('value-add').click();
        const row = t.valueList('status').getByTestId('value-row').last();
        await row.getByTestId('value-code').fill(statusCode);
        await row.getByTestId('value-label-vi').fill('Trạng thái mẫu');
        await row.getByTestId('value-label-en').fill('Sample status');
      });
      await saveList(page, flowStep, t, 'status', async () => {
        const row = t.valueRow('status', statusCode);
        await row.getByTestId('value-label-vi').fill('Trạng thái mẫu (đổi tên)');
        await row.getByTestId('value-label-en').fill('Sample status (renamed)');
        await row.getByTestId('value-hidden').check();
      });
      await saveList(page, flowStep, t, 'channel', async () => {
        await t.valueList('channel').getByTestId('value-add').click();
        const row = t.valueList('channel').getByTestId('value-row').last();
        await row.getByTestId('value-code').fill(channelCode);
        await row.getByTestId('value-label-vi').fill('Kênh mẫu');
        await row.getByTestId('value-label-en').fill('Sample channel');
      });
      await saveList(page, flowStep, t, 'channel', async () => {
        const row = t.valueRow('channel', channelCode);
        await row.getByTestId('value-label-vi').fill('Kênh mẫu (đổi tên)');
        await row.getByTestId('value-label-en').fill('Sample channel (renamed)');
      });

      // A fresh app load: the pickers show the changes (INT-010.0 in its own window).
      await flowStep('INT-010.0', async () => {
        const lists = page.waitForResponse(isResponse('GET', PATH.valueLists));
        const provinces = page.waitForResponse(isResponse('GET', PATH.provinces));
        await page.goto(PATHS.talentNew);
        expect((await lists).status()).toBe(200);
        expect((await provinces).status()).toBe(200);
        await page.waitForLoadState('networkidle');
      });
      // The position picker loads listPositions lazily (INT-010.1), so the row is added in that window.
      await flowStep('INT-010.1', async () => {
        const res = page.waitForResponse(isResponse('GET', PATH.positions));
        await t.add('applications').click();
        expect((await res).status()).toBe(200);
      });
      const app = t.items('applications').last();
      expect(
        await optionValues(app.getByTestId('picker-status')),
        'hidden: not offered',
      ).not.toContain(statusCode);
      expect(await optionValues(app.getByTestId('picker-channel'))).toContain(channelCode);
      expect(await optionLabels(app.getByTestId('picker-channel'))).toContain('Kênh mẫu (đổi tên)');
      expect(await optionValues(app.getByTestId('picker-position'))).toContain(created.id);

      // Clean up: the run's own values are not in use, so they can be deleted.
      await openApp(PATHS.home);
      for (const [kind, code] of [
        ['status', statusCode],
        ['channel', channelCode],
      ] as const) {
        const r = await saveList(page, flowStep, t, kind, async () => {
          if (!(await t.valueList(kind).isVisible())) await t.navLists.click();
          await t.valueRow(kind, code).getByTestId('value-delete').click();
        });
        const saved = (await r.json()) as { values: { code: string }[] };
        expect(saved.values.map((v) => v.code)).not.toContain(code);
      }
    });
  });

  test('TC-045 a Recruiter picks positions but has no edit controls', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
  }) => {
    const user = await newUser('catalogue-reader');
    await signIn(user.email);
    const t = talentUi(page);

    await openApp(PATHS.home);
    await expect(t.navPositions).toHaveCount(0);
    await expect(t.navLists).toHaveCount(0);
    await openTalentList(page, flowStep, t);
    // INT-010.1 in its own window: the form with a position picker opens.
    // The create form loads positions only when a position picker appears (T-031: the
    // applications group starts empty and the picker loads lazily), so the window opens on the form
    // and the listPositions answer is awaited after adding an application.
    await flowStep('INT-010.1', async () => {
      await t.createTalent.click();
      await expect(t.fullName).toBeVisible();
      const res = page.waitForResponse(isResponse('GET', PATH.positions));
      await t.add('applications').click();
      expect((await res).status()).toBe(200);
      const picker = t.items('applications').last().getByTestId('picker-position');
      await expect(picker).toBeEnabled();
      expect((await optionValues(picker)).filter((v) => v !== '').length).toBeGreaterThan(0);
    });

    await openApp(PATHS.positions);
    await expect(
      page.getByRole('heading', { name: msg('vi', 'states.permissionDeniedTitle') }),
    ).toBeVisible();
    await expect(t.positionAdd).toHaveCount(0);
    const put = await write(
      page.request,
      'put',
      '/positions/00000000-0000-4000-8000-0000000000aa',
      {
        levelCode: 'CV',
        title: 'Không được phép (mẫu)',
      },
    );
    expect(put.status(), 'BE-003 AC1').toBe(403);
    const lists = await write(page.request, 'put', '/value-lists/status', {
      version: 1,
      values: [{ code: 'NEW', label_vi: 'Mới', label_en: 'New' }],
    });
    expect(lists.status(), 'BE-003 AC1').toBe(403);
  });

  test('TC-134 the pickers load value lists and provinces once per session, in INT-010.0; the profile loads no users', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
    seededTalents,
  }) => {
    const seeded = await seededTalents();
    const target = seeded.created(seeded.set.duc);
    const user = await newUser('catalogue-cache');
    await signIn(user.email);
    const t = talentUi(page);
    const listCalls = countCalls(page, 'GET', PATH.valueLists);
    const provinceCalls = countCalls(page, 'GET', PATH.provinces);

    await openApp(PATHS.home);
    await openTalentList(page, flowStep, t);
    // (a) the first form of the session: listValueLists in INT-010.0's window. listProvinces may
    // already be loaded: the list shows province names from the same app-session cache (T-027,
    // FE-010 AC1); then it is not asked again here.
    await page.waitForLoadState('networkidle');
    const provincesBefore = provinceCalls.count();
    expect(listCalls.count(), 'no value lists before a form opens').toBe(0);
    await flowStep('INT-010.0', async () => {
      const lists = page.waitForResponse(isResponse('GET', PATH.valueLists));
      const provinces =
        provincesBefore === 0 ? page.waitForResponse(isResponse('GET', PATH.provinces)) : undefined;
      await t.createTalent.click();
      expect((await lists).status()).toBe(200);
      if (provinces) expect((await provinces).status()).toBe(200);
      await page.waitForLoadState('networkidle');
    });
    const NEW = seeded.catalogues.lists.status.values.find((v) => v.code === 'NEW');
    await flowStep('INT-010.1', async () => {
      const res = page.waitForResponse(isResponse('GET', PATH.positions));
      await t.add('applications').click();
      expect((await res).status()).toBe(200);
    });
    const app = t.items('applications').last();
    if (NEW) expect(await optionLabels(app.getByTestId('picker-status'))).toContain(NEW.label_vi);
    const provinces = (await optionValues(t.provincePicker)).filter((v) => v !== '');
    expect(provinces.sort()).toEqual(seeded.catalogues.provinces.map((p) => p.code).sort());

    // A second open in the same session is served from the cache.
    await openTalentList(page, flowStep, t);
    await t.createTalent.click();
    await expect(t.fullName).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(listCalls.count(), 'listValueLists once per app session').toBe(1);
    expect(provinceCalls.count(), 'listProvinces once per app session').toBe(1);

    // (b)/(f) a new app session opening a profile: the lists load inside INT-004.2 (ambient),
    // and the owner picker's listUsers is NOT called on page load.
    const userCalls = countCalls(page, 'GET', PATH.users);
    await openApp(PATHS.home);
    await openTalentList(page, flowStep, t);
    await searchTalents(page, flowStep, t, seeded.set.duc.email);
    await openTalentFromList(page, flowStep, t, target.id);
    expect(userCalls.count(), 'TC-134 f').toBe(0);
  });
});
