// T-018 sign-in page (INT-001.1/.2, FE-002 AC1; TC-015 frontend part): one `requestSignInLink`
// call with the typed email, always the same message, the email never leaves the form.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw/http';
import { server } from '@/mocks/server';
import { api, fixtures, unavailableResponse } from '@/mocks/handlers';
import { LocaleProvider } from '@/i18n';
import { SignInView } from './SignInView';

const SENT_EN = 'If this email is registered, a sign-in link has been sent (valid 1 hour)';
const SENT_VI =
  'Nếu email này đã được đăng ký, một liên kết đăng nhập đã được gửi (có hiệu lực 1 giờ)';

afterEach(() => {
  server.events.removeAllListeners();
  localStorage.clear();
  sessionStorage.clear();
});

function renderView(locale: 'vi' | 'en' = 'en', sleep?: (s: number) => Promise<void>) {
  return render(
    <LocaleProvider initialLocale={locale}>
      <SignInView sleep={sleep} />
    </LocaleProvider>,
  );
}

function submit(email: string, locale: 'vi' | 'en' = 'en') {
  fireEvent.change(screen.getByLabelText(locale === 'en' ? 'Email address' : 'Địa chỉ email'), {
    target: { value: email },
  });
  fireEvent.click(
    screen.getByRole('button', {
      name: locale === 'en' ? 'Send sign-in link' : 'Gửi liên kết đăng nhập',
    }),
  );
}

describe('sign-in page (FE-002 AC1)', () => {
  it('has one heading, a labelled email field with mobile-friendly attributes', () => {
    renderView();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    const input = screen.getByLabelText('Email address') as HTMLInputElement;
    // E2E selector contract (tests/e2e/src/ui.ts): the form's test id holds the email field.
    expect(screen.getByTestId('sign-in-form').contains(input)).toBe(true);
    expect(input.type).toBe('email');
    expect(input.required).toBe(true);
    expect(input.autocomplete).toBe('email');
    expect(input.getAttribute('autocapitalize')).toBe('none');
  });

  it('sends requestSignInLink once with the trimmed email and shows the message', async () => {
    const bodies: unknown[] = [];
    server.use(
      http.post(api('/auth/sign-in-links'), async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(fixtures.linkAccepted, { status: 202 });
      }),
    );
    renderView();
    submit('  recruiter.a@example.test ');
    expect((await screen.findByTestId('sign-in-sent')).textContent).toBe(SENT_EN);
    expect(bodies).toEqual([{ email: 'recruiter.a@example.test' }]);
  });

  it('shows the same message for an email that is not invited (same 202)', async () => {
    renderView('vi');
    submit('not.invited@example.test', 'vi');
    expect((await screen.findByTestId('sign-in-sent')).textContent).toBe(SENT_VI);
  });

  it('keeps the email out of the URL and of browser storage', async () => {
    const before = window.location.href;
    renderView();
    submit('recruiter.a@example.test');
    await screen.findByTestId('sign-in-sent');
    expect(window.location.href).toBe(before);
    expect(window.location.href).not.toContain('example.test');
    const stored = [
      ...Object.values({ ...localStorage }),
      ...Object.values({ ...sessionStorage }),
    ].join(' ');
    expect(stored).not.toContain('example.test');
  });

  it('503: banner, one retry after Retry-After, then the message', async () => {
    let n = 0;
    server.use(
      http.post(api('/auth/sign-in-links'), () =>
        ++n === 1
          ? unavailableResponse('3')
          : HttpResponse.json(fixtures.linkAccepted, { status: 202 }),
      ),
    );
    const sleep = vi.fn(async () => {});
    renderView('en', sleep);
    submit('recruiter.a@example.test');
    expect((await screen.findByTestId('sign-in-sent')).textContent).toBe(SENT_EN);
    expect(sleep).toHaveBeenCalledExactlyOnceWith(3);
    expect(n).toBe(2);
  });

  it('a validation error shows the API message in the user language', async () => {
    server.use(
      http.post(api('/auth/sign-in-links'), () =>
        HttpResponse.json(
          {
            code: 'VALIDATION_FAILED',
            message_vi: 'Dữ liệu không hợp lệ.',
            message_en: 'Invalid input.',
            details: { fields: [{ path: 'email', code: 'format' }] },
          },
          { status: 400 },
        ),
      ),
    );
    renderView();
    submit('recruiter.a@example.test');
    expect((await screen.findByRole('alert')).textContent).toContain('Invalid input.');
    expect(screen.queryByTestId('sign-in-sent')).toBeNull();
  });

  it('does not send twice while a request is in flight', async () => {
    let n = 0;
    let release: () => void = () => {};
    server.use(
      http.post(api('/auth/sign-in-links'), async () => {
        n++;
        await new Promise<void>((r) => (release = r));
        return HttpResponse.json(fixtures.linkAccepted, { status: 202 });
      }),
    );
    renderView();
    submit('recruiter.a@example.test');
    await waitFor(() => expect(n).toBe(1));
    const button = screen.getByRole('button', { name: 'Sending…' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.submit(button.closest('form')!);
    release();
    await screen.findByTestId('sign-in-sent');
    expect(n).toBe(1);
  });
});
