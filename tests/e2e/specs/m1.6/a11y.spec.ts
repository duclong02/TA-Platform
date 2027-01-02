// T-075 / TC-117 (NFR-008, P-07): accessibility of every screen in Vietnamese and English, and by
// keyboard. No critical or serious axe violation; on the phone projects also touch targets >= 44 px
// and no horizontal page scroll. No flowStep here: these tests prove no INT- flow.
import { makeE2eTalents, simpleCvPdf, uniquePhone, type E2eTalent } from '@tahub/synthdata';
import type { APIRequestContext, Page } from '@playwright/test';
import {
  announced,
  createAudit,
  focusIsVisible,
  markLiveRegions,
  pageOverflow,
  settled,
  tabThrough,
  tabTo,
} from '../../src/a11y.ts';
import { API } from '../../src/api.ts';
import { attemptId } from '../../src/attempt.ts';
import { msg, type Lang } from '../../src/catalogue.ts';
import { SYNTH_SEED } from '../../src/env.ts';
import { expect, test } from '../../src/fixtures.ts';
import { createTalent, getCatalogues, type Talent } from '../../src/talents.ts';
import { PATHS, talentUi, ui } from '../../src/ui.ts';
import { apiUpload, type UploadFile } from '../../src/uploads.ts';
import { BOOTSTRAP_ADMIN } from '../../src/users.ts';

const LANGS: readonly Lang[] = ['vi', 'en'];

/** Data of one test attempt in one project (the projects share the run and the database). */
const unique = (key: string): string => `a11y-${key}-${test.info().project.name}-${attemptId()}`;

/** The UI language of a signed-in page, without changing the account (the Admin is shared). */
async function useLanguage(page: Page, lang: Lang): Promise<void> {
  await page.addInitScript((l) => localStorage.setItem('tahub.locale', l), lang);
  await page.route(`**${API}/auth/sessions/current`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    if (response.status() !== 200) return route.fulfill({ response });
    const session = (await response.json()) as { user: { language: string } };
    session.user.language = lang;
    await route.fulfill({ response, json: session });
  });
}

async function open(page: Page, path: string, lang: Lang): Promise<void> {
  await page.goto(path);
  await expect(page.locator('main h1')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
  await settled(page);
}

interface Seed {
  talent: Talent;
  fixture: E2eTalent;
}

async function seedTalent(admin: APIRequestContext, key: string): Promise<Seed> {
  const tag = unique(key);
  const fixture = makeE2eTalents(SYNTH_SEED, tag, 0).nguyenVanA;
  const catalogues = await getCatalogues(admin);
  const talent = await createTalent(admin, fixture, {
    provinceCode: catalogues.provinces[0]?.code ?? null,
    application: {
      positionId: catalogues.positions[0]?.id ?? null,
      statusCode: 'NEW',
      channelCode: null,
    },
  });
  return { talent, fixture };
}

function cvFile(key: string, contact: { phone: string | null; email: string | null }): UploadFile {
  const tag = unique(key);
  return {
    name: `${key}.pdf`,
    mimeType: 'application/pdf',
    buffer: simpleCvPdf({ fullName: 'Trần Thị Duyệt', ...contact }, tag),
  };
}

function newContact(key: string): { phone: string; email: string } {
  const tag = unique(key);
  return { phone: uniquePhone(tag), email: `${tag.toLowerCase()}@example.test` };
}

/** Uploads through the API and waits until the parser has finished. */
async function parsed(req: APIRequestContext, file: UploadFile): Promise<string> {
  const { parseItemId } = await apiUpload(req, file);
  await expect
    .poll(
      async () => {
        const res = await req.get(`${API}/parse-items/${parseItemId}`);
        return ((await res.json()) as { status: string }).status;
      },
      { timeout: 60_000 },
    )
    .toMatch(/PARSED|FAILED/);
  return parseItemId;
}

test.describe('accessibility', { tag: ['@M1.6', '@a11y'] }, () => {
  test.describe.configure({ timeout: 240_000 });

  for (const lang of LANGS) {
    test(`TC-117 ${lang}: sign-in pages and health`, async ({ page }, testInfo) => {
      const audit = createAudit(page, testInfo);
      await page.addInitScript((l) => localStorage.setItem('tahub.locale', l), lang);

      await open(page, PATHS.signIn, lang);
      await audit.scan('sign-in');
      const u = ui(page);
      await u.signInEmail.fill(`a11y-${lang}-${attemptId()}@example.test`);
      await markLiveRegions(page);
      await u.signInSubmit.click();
      await expect(u.signInSent).toBeVisible();
      expect.soft(await announced(u.signInSent), 'the answer is announced').toBe(true);
      await audit.scan('sign-in sent');

      await open(page, '/sign-in/confirm#t=not-a-real-token-0123456789abcdef', lang);
      await audit.scan('confirm sign-in');
      await u.confirmSignIn.click();
      await expect(u.linkInvalid).toBeVisible();
      await audit.scan('confirm sign-in, invalid link');

      await open(page, PATHS.health, lang);
      await audit.scan('health');

      audit.write(`signed-out-${lang}`);
      expect(audit.findings).toEqual([]);
    });

    test(`TC-117 ${lang}: talent list, create and profile`, async ({
      page,
      signIn,
      adminApi,
    }, testInfo) => {
      const audit = createAudit(page, testInfo);
      const { talent, fixture } = await seedTalent(await adminApi(), `talent-${lang}`);
      await signIn(BOOTSTRAP_ADMIN.email);
      await useLanguage(page, lang);
      const t = talentUi(page);

      await open(page, PATHS.home, lang);
      await audit.scan('home');

      await open(page, PATHS.talents, lang);
      await expect(t.rows.first()).toBeVisible();
      await audit.scan('talent list');
      await t.search.fill(`no-such-talent-${attemptId()}`);
      await markLiveRegions(page);
      await t.search.press('Enter');
      await expect(t.empty).toBeVisible();
      // A region that was on the page before now says how many were found.
      await expect
        .soft(page.locator('main [data-a11y-live]'), 'an empty result is announced')
        .toHaveText(/^0\D/);
      await audit.scan('talent list, no result');

      await open(page, PATHS.talentNew, lang);
      for (const group of ['contacts', 'experience', 'education', 'skills', 'items']) {
        await t.add(group).click();
      }
      await audit.scan('new talent');
      // A second talent with the same phone and email: the duplicate panel.
      await t.fullName.fill(fixture.fullName);
      for (const group of ['experience', 'education', 'skills', 'items', 'contacts']) {
        await t.section(group).getByTestId('group-remove').first().click();
      }
      await t.add('contacts').click();
      const contact = t.items('contacts').first();
      await contact.locator('[data-field="type"]').selectOption('email');
      await contact.locator('[data-field="value"]').fill(fixture.email);
      await t.save.click();
      await expect(t.duplicatePanel).toBeVisible();
      await audit.scan('new talent, duplicate panel');

      await open(page, `${PATHS.talentView}?id=${talent.id}`, lang);
      await expect(t.section('applications')).toBeVisible();
      await audit.scan('talent profile');
      await t.ownerPicker.click();
      await expect(t.ownerOptions.first()).toBeVisible();
      await audit.scan('talent profile, owner picker');
      await t.ownerPicker.click();
      await t.consentWithdraw.click();
      await audit.scan('talent profile, consent withdrawal');
      await t.historyTab.click();
      await expect(t.historyEntries.first()).toBeVisible();
      await audit.scan('talent history');
      await page.getByTestId('talent-delete').click();
      await expect(page.getByTestId('talent-delete-dialog')).toBeVisible();
      await audit.scan('delete dialog');

      await open(page, PATHS.talentView, lang);
      await audit.scan('talent not found');

      audit.write(`talents-${lang}`);
      expect(audit.findings).toEqual([]);
    });

    test(`TC-117 ${lang}: upload, review and failed`, async ({
      page,
      signIn,
      adminApi,
    }, testInfo) => {
      const audit = createAudit(page, testInfo);
      const admin = await adminApi();
      const { fixture } = await seedTalent(admin, `queue-${lang}`);
      const reviewId = await parsed(
        admin,
        cvFile(`review-${lang}`, { phone: null, email: fixture.email }),
      );
      const failedId = await parsed(admin, cvFile(`failed-${lang}`, { phone: null, email: null }));
      await signIn(BOOTSTRAP_ADMIN.email);
      await useLanguage(page, lang);

      await open(page, PATHS.upload, lang);
      await audit.scan('upload');
      await page.getByTestId('upload-file-input').setInputFiles({
        name: 'too-large.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.alloc(10 * 1024 * 1024 + 1),
      });
      await expect(page.getByTestId('upload-error')).toBeVisible();
      await audit.scan('upload, too large');
      await page.getByTestId('take-photos').click();
      await page.getByTestId('photo-input').setInputFiles({
        name: 'page.jpg',
        mimeType: 'image/jpeg',
        buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
      });
      await expect(page.getByTestId('photo-thumb')).toBeVisible();
      await audit.scan('upload, photos');
      await page.getByTestId('photos-cancel').click();
      await page
        .getByTestId('upload-file-input')
        .setInputFiles(cvFile(`upload-${lang}`, newContact(`upload-${lang}`)));
      await markLiveRegions(page);
      await page.getByTestId('upload-submit').click();
      const status = page.getByTestId('upload-status');
      await expect(status).toHaveAttribute('data-status', 'PARSED', { timeout: 60_000 });
      expect.soft(await announced(status), 'Processing -> Parsed is announced').toBe(true);
      await audit.scan('upload, parsed');

      await open(page, '/review', lang);
      await expect(page.getByTestId('review-table')).toBeVisible();
      await audit.scan('review queue');
      await open(page, `/review/item?id=${reviewId}`, lang);
      await expect(page.getByTestId('duplicate-panel')).toBeVisible();
      await expect(
        page.getByTestId('cv-preview').or(page.getByTestId('cv-preview-unavailable')),
      ).toBeVisible();
      await audit.scan('review item');

      await open(page, '/failed', lang);
      await expect(page.getByTestId('failed-table')).toBeVisible();
      await audit.scan('failed list');
      await open(page, `/failed/item?id=${failedId}`, lang);
      await expect(page.getByTestId('resolve-save')).toBeVisible();
      await audit.scan('failed item');

      audit.write(`upload-review-${lang}`);
      expect(audit.findings).toEqual([]);
    });

    test(`TC-117 ${lang}: admin pages, permission denied, loading and error states`, async ({
      page,
      signIn,
      newUser,
    }, testInfo) => {
      const audit = createAudit(page, testInfo);
      await signIn(BOOTSTRAP_ADMIN.email);
      await useLanguage(page, lang);

      await open(page, PATHS.users, lang);
      await expect(page.getByTestId('users-table')).toBeVisible();
      await audit.scan('users');
      await page.getByTestId('invite-user').click();
      await audit.scan('users, invite dialog');

      await open(page, PATHS.positions, lang);
      await expect(page.getByTestId('positions-table')).toBeVisible();
      await audit.scan('positions');
      await page.getByTestId('position-add').click();
      await audit.scan('positions, form');

      await open(page, PATHS.lists, lang);
      await expect(page.getByTestId('value-list-status')).toBeVisible();
      await page.getByTestId('value-list-status').getByTestId('value-add').click();
      await audit.scan('value lists');

      await open(page, '/admin/usage', lang);
      await expect(page.getByTestId('usage-panel')).toBeVisible();
      await audit.scan('usage');

      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => (release = resolve));
      await page.route(`**${API}/talents/search`, async (route) => {
        await held;
        await route.fulfill({ status: 500, json: {} });
      });
      await page.goto(PATHS.talents);
      await expect(page.locator('.state-loading')).toBeVisible();
      audit.screens.push('(loading)');
      release();
      await expect(ui(page).alert).toBeVisible();
      await audit.scan('talent list, error');

      await page.context().clearCookies();
      const recruiter = await newUser(`a11y-${lang}`);
      await signIn(recruiter.email);
      await open(page, '/admin/usage', lang);
      await expect(ui(page).permissionDenied(lang)).toBeVisible();
      await audit.scan('permission denied');

      audit.write(`admin-states-${lang}`);
      expect(audit.findings).toEqual([]);
    });

    test(`TC-117 ${lang}: at 360 px every Admin menu item is on screen, no sideways scroll`, async ({
      page,
      signIn,
    }) => {
      await page.setViewportSize({ width: 360, height: 740 });
      await signIn(BOOTSTRAP_ADMIN.email);
      await useLanguage(page, lang);
      await open(page, PATHS.home, lang);
      const nav = page.getByRole('navigation', { name: msg(lang, 'nav.label') });
      const links = nav.locator('a');
      await expect(links).toHaveCount(10);
      for (const link of await links.all()) {
        const name = await link.innerText();
        const box = await link.boundingBox();
        expect(box, name).not.toBeNull();
        expect(box!.x, `${name} starts on screen`).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width, `${name} ends on screen`).toBeLessThanOrEqual(360);
        expect(box!.height, `${name} touch target`).toBeGreaterThanOrEqual(44);
      }
      const clipped = await nav.locator('ul').evaluate((ul) => ul.scrollWidth - ul.clientWidth);
      expect(clipped, 'the menu does not scroll sideways').toBeLessThanOrEqual(0);
      expect(await pageOverflow(page), 'no horizontal page scroll').toBe(0);
      await page.locator('nav a[href="/admin/usage"]').click();
      await expect(page.getByTestId('usage-panel')).toBeVisible();
    });
  }

  test('TC-116 health page: the menu filling in moves nothing', async ({ page, signIn }) => {
    await signIn(BOOTSTRAP_ADMIN.email);
    await page.addInitScript(() => {
      const w = window as unknown as { shift: number };
      w.shift = 0;
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as unknown as { value: number }[]) w.shift += e.value;
      }).observe({ type: 'layout-shift', buffered: true });
    });
    // The session answers after the first paint, as on a phone network.
    await page.route(`**${API}/auth/sessions/current`, async (route) => {
      await new Promise((r) => setTimeout(r, 600));
      await route.fallback();
    });
    await page.goto(PATHS.health);
    await expect(page.locator('nav a[href="/admin/usage"]')).toBeVisible();
    await expect(page.getByTestId('health-version')).toBeVisible();
    await settled(page);
    const shift = await page.evaluate(() => (window as unknown as { shift: number }).shift);
    expect(shift, 'cumulative layout shift').toBeLessThan(0.01);
  });

  test.describe('keyboard only', () => {
    test.skip(({ isMobile }) => isMobile, 'keyboard walks run on the desktop project');

    test('TC-117 sign-in by keyboard', async ({ page }) => {
      await page.goto(PATHS.signIn);
      const u = ui(page);
      await expect(u.signInEmail).toBeVisible();
      const walk = await tabThrough(page);
      expect(walk).toEqual({ unreached: [], unmarked: [] });
      await page.goto(PATHS.signIn);
      await page.keyboard.press('Tab');
      await tabTo(page, u.signInEmail);
      await page.keyboard.type(`a11y-kb-${attemptId()}@example.test`);
      await page.keyboard.press('Enter');
      await expect(u.signInSent).toBeVisible();
    });

    test('TC-117 the skip link moves the focus to the content', async ({ page }) => {
      await page.goto(PATHS.signIn);
      await expect(ui(page).signInEmail).toBeVisible();
      await page.keyboard.press('Tab');
      expect((await focusIsVisible(page)).visible).toBe(true);
      await page.keyboard.press('Enter');
      await expect(page.locator('main')).toBeFocused();
    });

    test('TC-117 talent edit by keyboard, with the delete dialog', async ({
      page,
      signIn,
      adminApi,
    }) => {
      const { talent } = await seedTalent(await adminApi(), 'kb-edit');
      await signIn(BOOTSTRAP_ADMIN.email);
      await useLanguage(page, 'vi');
      const t = talentUi(page);
      await open(page, `${PATHS.talentView}?id=${talent.id}`, 'vi');
      await expect(t.section('applications')).toBeVisible();
      expect(await tabThrough(page)).toEqual({ unreached: [], unmarked: [] });

      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await tabTo(page, t.headline);
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.type('Kiểm thử bàn phím');
      await markLiveRegions(page);
      await tabTo(page, t.save);
      await page.keyboard.press('Enter');
      const saved = page.getByTestId('save-notice');
      await expect(saved).toBeVisible();
      await expect(t.save, 'the focus stays on "Save"').toBeFocused();
      expect.soft(await announced(saved), '"Saved" is announced').toBe(true);

      // Owner picker: Escape and a choice both give the focus back to its button.
      await tabTo(page, t.ownerPicker);
      await page.keyboard.press('Enter');
      await expect(t.ownerOptions.first()).toBeVisible();
      await page.keyboard.press('Tab');
      await expect(t.ownerOptions.first()).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(t.ownerPicker).toBeFocused();
      await page.keyboard.press('Enter');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      await expect(t.ownerPicker).toBeFocused();

      // Consent withdrawal: the focus follows the form and comes back.
      await tabTo(page, t.consentWithdraw);
      await page.keyboard.press('Enter');
      await expect(t.withdrawnDate).toBeFocused();
      const cancel = page
        .getByTestId('consent-withdrawal-form')
        .getByRole('button', { name: msg('vi', 'talentProfile.cancel') });
      await tabTo(page, cancel);
      await page.keyboard.press('Enter');
      await expect(t.consentWithdraw).toBeFocused();

      // Modal dialog: focus inside, stays inside, Escape returns it to the button that opened it.
      const remove = page.getByTestId('talent-delete');
      await tabTo(page, remove);
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('talent-delete-input')).toBeFocused();
      for (let i = 0; i < 5; i++) {
        await page.keyboard.press('Tab');
        expect(
          await page.evaluate(
            () => !document.activeElement?.closest('header, nav, main > *:not(article)'),
          ),
        ).toBe(true);
      }
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('talent-delete-dialog')).toHaveCount(0);
      await expect(remove).toBeFocused();
    });

    test('TC-117 invite dialog and position form return the focus', async ({ page, signIn }) => {
      await signIn(BOOTSTRAP_ADMIN.email);
      await useLanguage(page, 'vi');
      await open(page, PATHS.users, 'vi');
      const invite = page.getByTestId('invite-user');
      await tabTo(page, invite);
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('invite-email')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(invite).toBeFocused();

      await open(page, PATHS.positions, 'vi');
      const add = page.getByTestId('position-add');
      await tabTo(page, add);
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('position-level')).toBeFocused();
      const cancel = page
        .getByTestId('position-form')
        .getByRole('button', { name: msg('vi', 'adminPositions.cancel') });
      await tabTo(page, cancel);
      await page.keyboard.press('Enter');
      await expect(add).toBeFocused();
    });

    // The answers are made up here, so that no data the other tests share is changed.
    test('TC-117 a busy button keeps the focus', async ({ page, signIn, newUser }) => {
      const user = await newUser('a11y-busy');
      await signIn(BOOTSTRAP_ADMIN.email);
      await useLanguage(page, 'vi');
      const later = () => new Promise((r) => setTimeout(r, 300));

      await page.route(`**${API}/users/*`, async (route) => {
        await later();
        await route.fulfill({ json: { ...user, status: 'deactivated' } });
      });
      // Only this user in the list, so that it is on the first page whatever else was invited.
      await page.route(new RegExp(`${API}/users(\\?.*)?$`), (route) =>
        route.fulfill({ json: { items: [user], page: 1, pageSize: 25, total: 1 } }),
      );
      await open(page, PATHS.users, 'vi');
      const row = page.getByTestId('user-row').filter({ hasText: user.email });
      await tabTo(page, row.getByTestId('user-deactivate'));
      await page.keyboard.press('Enter');
      await expect(row.getByTestId('user-reactivate')).toBeFocused();

      await page.route(`**${API}/positions/*`, async (route) => {
        await later();
        await route.fulfill({ status: 500, body: '' });
      });
      await open(page, PATHS.positions, 'vi');
      await tabTo(page, page.getByTestId('position-add'));
      await page.keyboard.press('Enter');
      await page.getByTestId('position-level').selectOption({ index: 1 });
      await page.getByTestId('position-title').fill('Vị trí thử (không lưu)');
      const save = page.getByTestId('position-save');
      await tabTo(page, save);
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('position-form').getByRole('alert')).toBeVisible();
      await expect(save).toBeFocused();

      await page.route(`**${API}/value-lists/status`, async (route) => {
        const res = await page.request.get(`${API}/value-lists`);
        const lists = (await res.json()) as { status: { version: number } };
        await later();
        await route.fulfill({ json: { ...lists.status, version: lists.status.version + 1 } });
      });
      await open(page, PATHS.lists, 'vi');
      const list = page.getByTestId('value-list-status');
      await tabTo(page, list.getByTestId('value-list-save'));
      await page.keyboard.press('Enter');
      await expect(list.getByTestId('list-saved')).toBeFocused();
    });

    test('TC-117 upload and review by keyboard', async ({ page, signIn, adminApi }) => {
      const reviewId = await parsed(await adminApi(), cvFile('kb-review', newContact('kb-review')));
      await signIn(BOOTSTRAP_ADMIN.email);
      await useLanguage(page, 'vi');

      await open(page, PATHS.upload, 'vi');
      expect(await tabThrough(page)).toEqual({ unreached: [], unmarked: [] });
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      const input = page.getByTestId('upload-file-input');
      await tabTo(page, input);
      expect((await focusIsVisible(page)).visible, 'focus shows on "Choose a file"').toBe(true);
      const chooser = page.waitForEvent('filechooser');
      await page.keyboard.press('Enter');
      await (await chooser).setFiles(cvFile('kb-upload', newContact('kb-upload')));
      const submit = page.getByTestId('upload-submit');
      await expect(submit).toBeEnabled();
      await tabTo(page, submit);
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('upload-status')).toHaveAttribute('data-status', 'PARSED', {
        timeout: 60_000,
      });

      await open(page, `/review/item?id=${reviewId}`, 'vi');
      const approve = page.getByTestId('review-approve');
      await expect(approve).toBeVisible();
      expect(await tabThrough(page)).toEqual({ unreached: [], unmarked: [] });
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await markLiveRegions(page);
      await tabTo(page, approve);
      await page.keyboard.press('Enter');
      const done = page.getByTestId('review-approved');
      await expect(done).toBeVisible();
      expect.soft(await announced(done), '"Approved" is announced').toBe(true);
      await expect(done, 'the button is gone: the focus is on the result').toBeFocused();
    });
  });
});
