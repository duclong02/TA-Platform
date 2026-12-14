import { RESEND_TEST_KEY } from '../testing/boot.js';
// T-016: Resend adapter with a mocked HTTP client (no network). Synthetic addresses only.
import { EmailSendError, type OutgoingEmail } from './email-sender.js';
import { ResendEmailSender } from './resend-email-sender.js';

const KEY = RESEND_TEST_KEY;
const msg: OutgoingEmail = {
  kind: 'sign_in',
  to: ['anna.test@example.test'],
  subject: 'Đường dẫn đăng nhập / Sign-in link',
  text: 'text',
  html: '<p>html</p>',
};

function fakeFetch(respond: () => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return respond();
  }) as typeof fetch;
  return { fn, calls };
}

const sender = (f: typeof fetch, timeoutMs?: number) =>
  new ResendEmailSender({
    baseUrl: 'http://resend.stub',
    apiKey: KEY,
    from: 'TA Talent Hub <no-reply@example.test>',
    fetch: f,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });

async function failure(p: Promise<unknown>): Promise<EmailSendError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(EmailSendError);
    return e as EmailSendError;
  }
  throw new Error('expected a failure');
}

describe('ResendEmailSender', () => {
  it('POSTs {base}/emails with the Bearer key and the documented body', async () => {
    const f = fakeFetch(() => Response.json({ id: 'abc' }));
    await sender(f.fn).send(msg);
    expect(f.calls).toHaveLength(1);
    const [{ url, init }] = f.calls as [{ url: string; init: RequestInit }];
    expect(url).toBe('http://resend.stub/emails');
    expect(init.method).toBe('POST');
    const h = init.headers as Record<string, string>;
    expect(h.Authorization).toBe(`Bearer ${KEY}`);
    expect(h['Content-Type']).toBe('application/json');
    expect(JSON.parse(String(init.body))).toEqual({
      from: 'TA Talent Hub <no-reply@example.test>',
      to: ['anna.test@example.test'],
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
      tags: [{ name: 'kind', value: 'sign_in' }],
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    [429, 'RATE_LIMITED', true],
    [500, 'PROVIDER_ERROR', true],
    [503, 'PROVIDER_ERROR', true],
    [401, 'REJECTED', false],
    [422, 'REJECTED', false],
  ] as const)(
    'HTTP %i -> %s (retryable %s), no body text in the error',
    async (status, reason, retryable) => {
      const f = fakeFetch(
        () =>
          new Response(JSON.stringify({ message: 'bad to: anna.test@example.test' }), { status }),
      );
      const e = await failure(sender(f.fn).send(msg));
      expect([e.reason, e.retryable, e.status]).toEqual([reason, retryable, status]);
      expect(e.message).not.toContain('example.test');
    },
  );

  it('a network error is NETWORK, retryable', async () => {
    const f = fakeFetch(() => Promise.reject(new TypeError('fetch failed')));
    const e = await failure(sender(f.fn).send(msg));
    expect([e.reason, e.retryable]).toEqual(['NETWORK', true]);
  });

  it('a slow provider is cut off at the timeout (TIMEOUT)', async () => {
    const slow = (async (_u: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      })) as typeof fetch;
    const e = await failure(sender(slow, 50).send(msg));
    expect(e.reason).toBe('TIMEOUT');
  });

  it('refuses a malformed message before any call (no header injection, 1..50 recipients)', async () => {
    const f = fakeFetch(() => Response.json({ id: 'x' }));
    for (const bad of [
      { ...msg, to: [] },
      { ...msg, to: Array.from({ length: 51 }, (_, i) => `u${i}@example.test`) },
      { ...msg, to: ['not-an-address'] },
      { ...msg, to: ['a@example.test, b@example.test'] },
      { ...msg, subject: 'x\r\nBcc: c@example.test' },
    ]) {
      expect((await failure(sender(f.fn).send(bad))).reason).toBe('INVALID_MESSAGE');
    }
    expect(f.calls).toHaveLength(0);
  });
});
