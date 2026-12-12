// T-007: the four shared states and the 503 banner (frontend.md; FE-020 AC7).
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { LocaleProvider, type Locale } from '@/i18n';
import {
  Empty,
  ErrorState,
  Loading,
  PermissionDenied,
  QueryStateView,
  ServiceUnavailableBanner,
} from '@/states';
import { fixtures } from '@/mocks/handlers';
import type { ApiFailure } from '@/shell/api/failure';

const withLocale = (ui: ReactNode, locale: Locale = 'vi') =>
  render(<LocaleProvider initialLocale={locale}>{ui}</LocaleProvider>);

const validation: ApiFailure = {
  kind: 'http',
  status: 400,
  body: {
    code: 'VALIDATION_FAILED',
    message_vi: 'Dữ liệu không hợp lệ.',
    message_en: 'Invalid input.',
    details: { fields: [{ path: 'email', rule: 'email_invalid' }] },
  },
};

describe('states: loading', () => {
  it('announces loading politely, in Vietnamese by default', () => {
    withLocale(<Loading />);
    const s = screen.getByRole('status');
    expect(s.getAttribute('aria-live')).toBe('polite');
    expect(s.textContent).toContain('Đang tải…');
  });
  it('uses English when the locale is en', () => {
    withLocale(<Loading />, 'en');
    expect(screen.getByRole('status').textContent).toContain('Loading…');
  });
});

describe('states: empty', () => {
  it('shows the default text or a given message and action', () => {
    withLocale(<Empty />);
    expect(screen.getByText('Chưa có dữ liệu.')).toBeTruthy();
    withLocale(
      <Empty message="Không có kết quả" action={<button type="button">Tạo mới</button>} />,
    );
    expect(screen.getByText('Không có kết quả')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tạo mới' })).toBeTruthy();
  });
});

describe('states: error', () => {
  it('shows message_vi in Vietnamese and message_en in English', () => {
    const { unmount } = withLocale(<ErrorState failure={validation} />);
    expect(screen.getByRole('alert').textContent).toContain('Dữ liệu không hợp lệ.');
    unmount();
    withLocale(<ErrorState failure={validation} />, 'en');
    expect(screen.getByRole('alert').textContent).toContain('Invalid input.');
  });
  it('shows a generic text when the server could not be reached, and a working Try again', () => {
    const onRetry = vi.fn();
    withLocale(<ErrorState failure={{ kind: 'network' }} onRetry={onRetry} />, 'en');
    expect(screen.getByRole('alert').textContent).toContain('Could not reach the server');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('states: permission denied', () => {
  it('renders a titled permission-denied section', () => {
    withLocale(<PermissionDenied />, 'en');
    expect(screen.getByRole('heading', { name: 'Access denied' })).toBeTruthy();
    expect(screen.getByText('You do not have permission to view this page.')).toBeTruthy();
  });
  it('is what a query shows for a 403', () => {
    withLocale(
      <QueryStateView
        state={{
          status: 'error',
          failure: { kind: 'http', status: 403, body: fixtures.forbidden },
        }}
        onRetry={() => {}}
      >
        {() => null}
      </QueryStateView>,
    );
    expect(screen.getByRole('heading', { name: 'Không có quyền truy cập' })).toBeTruthy();
  });
});

describe('states: 503 banner (FE-020 AC7)', () => {
  it('shows the exact AC7 text in both languages', () => {
    const { unmount } = withLocale(<ServiceUnavailableBanner />, 'en');
    expect(screen.getByRole('alert').textContent).toBe(
      'Service temporarily unavailable, please try again in a minute.',
    );
    unmount();
    withLocale(<ServiceUnavailableBanner />);
    expect(screen.getByRole('alert').textContent).toBe(
      'Dịch vụ tạm thời không khả dụng, vui lòng thử lại sau một phút.',
    );
  });
  it('is shown while the automatic retry is pending', () => {
    withLocale(
      <QueryStateView state={{ status: 'unavailable', retryAfterSeconds: 60 }} onRetry={() => {}}>
        {() => null}
      </QueryStateView>,
      'en',
    );
    expect(screen.getByRole('alert').textContent).toContain('Service temporarily unavailable');
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('after the retry also fails, shows the error with a Try again button', () => {
    const onRetry = vi.fn();
    withLocale(
      <QueryStateView
        state={{
          status: 'error',
          failure: { kind: 'http', status: 503, body: fixtures.unavailable, retryAfterSeconds: 60 },
        }}
        onRetry={onRetry}
      >
        {() => null}
      </QueryStateView>,
      'en',
    );
    expect(screen.getByRole('alert').textContent).toContain('Service temporarily unavailable');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
  it('renders Empty for empty data and children otherwise', () => {
    withLocale(
      <QueryStateView
        state={{ status: 'success', data: [] as string[] }}
        onRetry={() => {}}
        isEmpty={(d) => d.length === 0}
      >
        {() => <p>rows</p>}
      </QueryStateView>,
    );
    expect(screen.getByText('Chưa có dữ liệu.')).toBeTruthy();
    expect(screen.queryByText('rows')).toBeNull();
  });
});
