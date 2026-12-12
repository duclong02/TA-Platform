// INT-013.1 health page: shows the backend version; loading, 503 banner and error states.
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw/http';
import { server } from '@/mocks/server';
import { api, fixtures, unavailableResponse } from '@/mocks/handlers';
import { LocaleProvider } from '@/i18n';
import { HealthView } from './HealthView';

const renderHealth = (sleep?: (s: number) => Promise<void>) =>
  render(
    <LocaleProvider initialLocale="en">
      <HealthView sleep={sleep} />
    </LocaleProvider>,
  );

describe('health page states', () => {
  it('shows loading, then the backend status and version', async () => {
    renderHealth();
    expect(screen.getByRole('status').textContent).toContain('Loading');
    expect((await screen.findByTestId('health-version')).textContent).toBe(fixtures.health.version);
    expect(screen.getByTestId('health-status').textContent).toBe('Running normally');
  });

  it('shows the 503 banner, retries once, then shows the error with Try again', async () => {
    let calls = 0;
    let release: () => void = () => {};
    server.use(
      http.get(api('/health'), () => {
        calls++;
        return calls < 3 ? unavailableResponse() : HttpResponse.json(fixtures.health);
      }),
    );
    renderHealth(() => new Promise<void>((r) => (release = r)));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Service temporarily unavailable, please try again in a minute.',
    );
    release();
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(calls).toBe(2);
    fireEvent.click(retry);
    expect((await screen.findByTestId('health-version')).textContent).toBe(fixtures.health.version);
    expect(calls).toBe(3);
  });
});
