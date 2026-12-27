// TC-113 (T-056): unmistakable personal values go through sign-in, users, talents, search, upload,
// parsing, review, errors and deletion, with the backend at its most verbose log level; then the
// captured backend and Worker output is searched for them. The values stay recorded for
// `pnpm security:log-scan` (run after the whole suite) and for the staging platform-log query.
// Local only for the log part: Cloud Run and Cloudflare logs are a staging step.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { simpleCvPdf, uniquePhone } from '@tahub/synthdata';
import {
  API,
  SESSION_COOKIE,
  confirmSignInLink,
  tokenFromLink,
  waitForSignInLink,
  write,
} from '../../src/api.ts';
import { attemptId } from '../../src/attempt.ts';
import {
  APP_ORIGIN,
  BACKEND_ORIGIN,
  IGNORE_TLS_ERRORS,
  LOCAL_STACK,
  SERVER_LOG_DIR,
  proxySecret,
} from '../../src/env.ts';
import { expect, test } from '../../src/fixtures.ts';
import { plant } from '../../src/security/canaries.ts';
import { scanLog, type Canary } from '../../src/security/log-scan.ts';
import { apiUpload } from '../../src/uploads.ts';

test.describe('TC-113 logs carry no personal data', { tag: ['@security', '@M1.6'] }, () => {
  test.describe.configure({ timeout: 180_000 });

  test('TC-113 canaries through every flow, including its errors, appear in no log', async ({
    adminApi,
    playwright,
    mail,
  }, testInfo) => {
    const admin = await adminApi();
    // Letters only (the name parser does not accept digits in a name), unique per project and try.
    const token = `${testInfo.project.name.charAt(0)}${attemptId()}`
      .replace(/[^a-z0-9]/gi, '')
      .replace(/\d/g, (d) => 'abcdefghij'.charAt(Number(d)));
    const list: Canary[] = [];
    const name = plant('name', `Phạm Đình Zq${token} Kiểm`, list);
    const cvName = plant('name', `Vũ Thị Kw${token} Đường`, list);
    const email = plant('email', `canary.talent.${token}@example.test`, list);
    const cvEmail = plant('email', `canary.cv.${token}@example.test`, list);
    const userEmail = plant('email', `canary.user.${token}@example.test`, list);
    const unknown = plant('email', `canary.nobody.${token}@example.test`, list);
    const userName = plant('name', `Đỗ Người Dùng Xv${token}`, list);
    const phone = plant('phone', uniquePhone(`talent-${token}`), list);
    const cvPhone = plant('phone', uniquePhone(`cv-${token}`), list);
    const address = plant('text', `Ngõ Canary ${token} phường Mẫu`, list);
    const sentence = plant('text', `Canary summary ${token} không được ghi log`, list);
    const probe = plant('text', `CanaryProbe${token}`, list);
    const cvSentence = plant('text', `CanaryCvLine${token} không được ghi log`, list);
    const fileName = plant('file', `CV ${cvName}.pdf`, list);
    // Put into URLs on purpose (no real screen does: TC-126).
    const urlEmail = plant('email', `canary.url.${token}@example.test`, list, { sentInUrl: true });
    plant('secret', proxySecret(), list);

    // Sign-in: unknown address, invited address, the link token and the session id.
    const user = await playwright.request.newContext({
      baseURL: APP_ORIGIN,
      ignoreHTTPSErrors: IGNORE_TLS_ERRORS,
    });
    const invite = { email: userEmail, displayName: userName, role: 'RECRUITER' };
    expect((await write(admin, 'post', '/users', invite)).status()).toBe(201);
    expect((await write(admin, 'post', '/users', invite)).status(), 'duplicate').toBe(409);
    await write(user, 'post', '/auth/sign-in-links', { email: unknown });
    const since = new Date();
    await write(user, 'post', '/auth/sign-in-links', { email: userEmail });
    const linkToken = plant(
      'secret',
      tokenFromLink(await waitForSignInLink(mail, userEmail, since)),
      list,
    );
    await confirmSignInLink(user, linkToken);
    const cookie = (await user.storageState()).cookies.find((c) => c.name === SESSION_COOKIE);
    plant('secret', cookie?.value ?? '', list);
    expect((await write(user, 'post', '/auth/sessions', { token: linkToken })).status()).toBe(401);

    // Talents: create, duplicate, search, edit, conflict.
    const talent = {
      talent: {
        fullName: name,
        summary: sentence,
        locationText: address,
        contacts: [
          { type: 'phone', value: phone },
          { type: 'email', value: email },
        ],
      },
      consent: { source: 'other' },
    };
    const created = await write(user, 'post', '/talents', talent);
    expect(created.status()).toBe(201);
    const { id, version } = (await created.json()) as { id: string; version: number };
    expect((await write(user, 'post', '/talents', talent)).status(), 'duplicate').toBe(409);
    for (const q of [name, phone, email, probe])
      expect((await write(user, 'post', '/talents/search', { q })).status()).toBe(200);
    await write(user, 'patch', `/talents/${id}`, { version, summary: `${sentence} 2` });
    await write(user, 'patch', `/talents/${id}`, { version, summary: probe }); // 409

    // Errors: the input must not come back through an error log.
    const json = { 'Content-Type': 'application/json', Origin: APP_ORIGIN };
    const bad = [
      await write(user, 'post', '/talents', {
        ...talent,
        talent: { ...talent.talent, birthDate: probe, [probe]: name },
      }),
      await write(user, 'post', '/talents', {
        talent: { fullName: `${name}\u0000` },
        consent: { source: 'other' },
      }),
      await user.post(`${API}/talents`, {
        headers: json,
        data: Buffer.from(`{"talent":{"fullName":"${name}","x":`),
      }),
      await user.post(`${API}/talents`, {
        headers: json,
        data: Buffer.from(JSON.stringify({ x: `${name} ${phone} `.repeat(12_000) })),
      }),
      await user.get(`${API}/users?email=${encodeURIComponent(urlEmail)}`),
      await user.get(`${API}/talents/${encodeURIComponent(urlEmail)}`),
      await user.post(`${API}/talents/search`, {
        headers: { ...json, Origin: 'https://attacker.example.test' },
        data: { q: name },
      }),
    ];
    for (const res of bad) expect(res.status(), res.url()).toBeGreaterThanOrEqual(400);
    if (LOCAL_STACK) {
      const direct = await user.post(`${BACKEND_ORIGIN}${API}/talents/search`, {
        headers: { ...json, 'X-Proxy-Auth': probe },
        data: { q: name },
      });
      expect(direct.status()).toBe(403);
    }

    // Upload and parse: the CV content and the file name; then a CV that fails.
    const cv = simpleCvPdf(
      { fullName: cvName, phone: cvPhone, email: cvEmail, extraLines: [cvSentence] },
      `canary-${token}`,
    );
    const file = { name: fileName, mimeType: 'application/pdf', buffer: cv };
    const { parseItemId } = await apiUpload(user, file);
    const item = async (itemId: string) => {
      const res = await user.get(`${API}/parse-items/${itemId}`);
      return (await res.json()) as { status: string; version: number; cvFile: { id: string } };
    };
    await expect.poll(async () => (await item(parseItemId)).status).toBe('PARSED');
    await user.get(`${API}/cv-files/${(await item(parseItemId)).cvFile.id}/link`);
    await user.get(`${API}/parse-items?status=PARSED`);
    await apiUpload(user, file); // duplicate
    const approved = await write(user, 'post', `/parse-items/${parseItemId}/approve`, {
      version: (await item(parseItemId)).version,
      talent: {
        fullName: cvName,
        summary: cvSentence,
        contacts: [{ type: 'phone', value: cvPhone }],
      },
      consent: { source: 'job_portal' },
    });
    expect([200, 201], await approved.text()).toContain(approved.status());
    const failed = await apiUpload(user, {
      name: fileName,
      mimeType: 'application/pdf',
      buffer: simpleCvPdf({ fullName: cvName, phone: null, email: null }, `canary-failed-${token}`),
    });
    await expect.poll(async () => (await item(failed.parseItemId)).status).toBe('FAILED');

    // Delete, then look the person up again.
    expect((await write(admin, 'delete', `/talents/${id}`)).status()).toBe(204);
    await write(user, 'post', '/talents/search', { q: name });
    await write(user, 'delete', '/auth/sessions/current');
    await user.dispose();

    test.skip(!LOCAL_STACK, 'the captured logs exist on the local stack only');
    await new Promise((r) => setTimeout(r, 2_000)); // the servers' output reaches the files
    for (const which of ['backend', 'worker'] as const) {
      const text = readFileSync(join(SERVER_LOG_DIR, `${which}.log`), 'utf8');
      // Positive control: this is the log that saw these requests.
      expect(text, `${which}.log has request lines`).toContain('/talents/search');
      expect(
        scanLog(which, text, list).map((h) => `${h.kind} at ${which}.log:${h.line}`),
        `${which}.log`,
      ).toEqual([]);
    }
    const backend = readFileSync(join(SERVER_LOG_DIR, 'backend.log'), 'utf8');
    expect(backend, 'the upload and parse were logged').toContain('upload_completed');
    expect(backend, 'sign-in addresses are masked').not.toContain(unknown);
  });
});
