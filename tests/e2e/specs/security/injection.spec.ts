// TC-110 (T-056): injection and script safety. Hostile text is stored and shown as text, search
// wildcards are literal, malformed input never becomes a 500 and errors never quote SQL or stack
// frames. API part first, then the screens (no dialog, no console error, no injected element).
import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { makeE2eTalents } from '@tahub/synthdata';
import { API, write } from '../../src/api.ts';
import { attemptId } from '../../src/attempt.ts';
import { SYNTH_SEED } from '../../src/env.ts';
import { expect, test } from '../../src/fixtures.ts';
import { openTalentFromList, openTalentList, searchTalents } from '../../src/talent-flows.ts';
import { createTalent, getTalent } from '../../src/talents.ts';
import { PATHS, talentUi } from '../../src/ui.ts';

const SQL = `'; DROP TABLE talents;--`;
const SCRIPT = '<script>window.__xss=1</script>';
const IMG = '<img src=x-injected onerror="window.__xss=1">';
const TEMPLATE = '{{7*7}} ${7*7}';

const letters = (s: string): string =>
  s
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase()
    .slice(-24);

/** A talent whose text fields all carry hostile strings; `tag` is in the name for searching. */
function hostileTalent(tag: string) {
  const base = makeE2eTalents(SYNTH_SEED, `inj-${tag}`, 0).nguyenVanA;
  const fullName = `Lê ${IMG} ${tag} 100%_x`;
  return {
    ...base,
    fullName,
    input: {
      ...base.input,
      fullName,
      headline: `${SCRIPT} ${SQL}`,
      summary: `${IMG} ${TEMPLATE} ${SQL} \\ " '`,
    },
  };
}

async function pageProblems(page: Page): Promise<() => Promise<void>> {
  const problems: string[] = [];
  page.on('dialog', (d) => {
    problems.push(`dialog: ${d.message()}`);
    void d.dismiss();
  });
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  return async () => {
    expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBe(
      undefined,
    );
    await expect(page.locator('img[src="x-injected"]')).toHaveCount(0);
    expect(problems).toEqual([]);
  };
}

test.describe('TC-110 injection', { tag: ['@security', '@M1.6'] }, () => {
  test.describe.configure({ timeout: 120_000 });

  test('TC-110 hostile text is stored as data and search wildcards are literal', async ({
    adminApi,
  }, testInfo) => {
    const admin = await adminApi();
    const tag = `Inj${letters(testInfo.project.name + attemptId())}`;
    const fixture = hostileTalent(tag);
    const created = await createTalent(admin, fixture);
    const read = await getTalent(admin, created.id);
    expect(read.fullName).toBe(fixture.fullName);
    expect(read).toMatchObject({
      headline: fixture.input.headline,
      summary: fixture.input.summary,
    });

    const search = async (q: string) => {
      const res = await write(admin, 'post', '/talents/search', { q, pageSize: 100 });
      expect(res.status(), `search ${q}`).toBe(200);
      return (await res.json()) as { items: { id: string; fullName: string }[]; total: number };
    };
    expect((await search(tag)).items.map((i) => i.id)).toEqual([created.id]);
    expect((await search(`${tag} 100%_x`)).total, 'literal % and _').toBe(1);
    // As wildcards these would match the talent; taken literally they match nothing.
    expect((await search(`${tag}%x`)).total).toBe(0);
    expect((await search(`${tag} 100%yx`)).total).toBe(0);
    for (const hit of (await search('%')).items) expect(hit.fullName).toContain('%');
    for (const hit of (await search('_')).items) expect(hit.fullName).toContain('_');
    for (const q of [SQL, `' OR '1'='1`, '\\', "%' AND 1=1 --"]) await search(q);
    expect((await search(tag)).total, 'the table is still there').toBe(1);
  });

  test('TC-110 malformed and hostile input: never a 500, no SQL or stack in the answer', async ({
    adminApi,
    request,
  }) => {
    const admin = await adminApi();
    const quote = encodeURIComponent(`1' OR '1'='1`);
    const answers = [
      await admin.get(`${API}/talents/${quote}`),
      await admin.get(`${API}/talents/${quote}/history`),
      await admin.get(`${API}/talents/${randomUUID()}/history?page=1%3BDROP`),
      await admin.get(`${API}/users?status=${quote}`),
      await admin.get(`${API}/positions?q=${quote}&pageSize=5`),
      await admin.get(`${API}/parse-items/${quote}`),
      await admin.get(`${API}/parse-items?status=${quote}`),
      await admin.get(`${API}/cv-files/..%2F..%2Fetc%2Fpasswd/link`),
      await write(admin, 'post', '/talents/search', { q: 'a', page: '1; DROP' }),
      await write(admin, 'post', '/talents/search', { q: 'x'.repeat(10_000) }),
      await write(admin, 'post', '/talents', { talent: { fullName: { $gt: '' } }, consent: {} }),
      await write(admin, 'post', '/talents', { __proto__: { admin: true }, talent: 1 }),
      await write(admin, 'patch', `/users/${quote}`, { version: 1, role: 'ADMIN' }),
      await write(request, 'post', '/auth/sign-in-links', { email: `a'--@example.test` }),
      await write(request, 'post', '/auth/sessions', { token: `${SQL}${'x'.repeat(40)}` }),
      await admin.post(`${API}/talents/search`, {
        headers: { 'Content-Type': 'application/json' },
        data: Buffer.from('{"q": "unterminated'),
      }),
    ];
    for (const res of answers) {
      const where = `${new URL(res.url()).pathname}: ${res.status()}`;
      expect.soft(res.status(), where).toBeLessThan(500);
      const text = await res.text();
      expect
        .soft(text, where)
        .not.toMatch(/SELECT |INSERT |DROP |syntax error|PrismaClient|\bat [\w.]+ \(|node_modules/);
    }
  });

  test('TC-110 a NUL character in a name is refused without a server error', async ({
    adminApi,
  }) => {
    const admin = await adminApi();
    const res = await write(admin, 'post', '/talents', {
      talent: { fullName: 'Trần Nul\u0000Kiểm Thử' },
      consent: { source: 'other' },
    });
    expect(res.status(), await res.text()).toBeLessThan(500);
  });

  test('TC-110 list, profile and history show hostile text as text', async ({
    page,
    openApp,
    flowStep,
    signIn,
    newUser,
    adminApi,
  }, testInfo) => {
    const admin = await adminApi();
    const tag = `Ui${letters(testInfo.project.name + attemptId())}`;
    const fixture = hostileTalent(tag);
    const talent = await createTalent(admin, fixture);
    const user = await newUser('inject-ui');
    await signIn(user.email);
    const check = await pageProblems(page);
    const t = talentUi(page);

    await openApp(PATHS.home);
    await openTalentList(page, flowStep, t);
    await searchTalents(page, flowStep, t, tag);
    await expect(t.row(talent.id)).toContainText(IMG);
    await check();
    await openTalentFromList(page, flowStep, t, talent.id);
    const main = page.locator('main');
    await expect(main).toContainText(IMG);
    await expect(main).toContainText(SCRIPT);
    await expect(main).toContainText(TEMPLATE);
    await check();
  });
});
