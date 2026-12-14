// T-031 pickers (FE-030 AC1 picking, BR-015, INT-010.0 / INT-010.1; TC-134 UI part, TC-026 UI part,
// TC-025 hidden values). Mocks follow contracts/openapi.yaml. Synthetic data only.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { http, HttpResponse } from 'msw/http';
import { server } from '@/mocks/server';
import { api, fixtures, unavailableResponse } from '@/mocks/handlers';
import { LocaleProvider, type Locale } from '@/i18n';
import { resetCatalogues, useFormCatalogues } from './catalogues';
import {
  ChannelPicker,
  PositionPicker,
  ProvincePicker,
  StatusPicker,
  type PickerProps,
} from './Pickers';

let calls: string[] = [];

beforeEach(() => {
  resetCatalogues();
  calls = [];
  server.events.on('request:start', ({ request }) => {
    const url = new URL(request.url);
    calls.push(`${request.method} ${url.pathname}${url.search}`);
  });
});

afterEach(() => {
  server.events.removeAllListeners();
});

type AnyPicker = (props: PickerProps) => React.ReactNode;

function Controlled({
  Picker,
  initial = null,
  onChange,
  required,
}: {
  Picker: AnyPicker;
  initial?: string | null;
  onChange?: (v: string | null) => void;
  required?: boolean;
}) {
  const [value, setValue] = useState<string | null>(initial);
  return (
    <Picker
      id="p"
      value={value}
      required={required}
      onChange={(v) => {
        setValue(v);
        onChange?.(v);
      }}
    />
  );
}

function renderIn(locale: Locale, ui: React.ReactNode) {
  return render(<LocaleProvider initialLocale={locale}>{ui}</LocaleProvider>);
}

const optionTexts = (select: HTMLElement) =>
  within(select)
    .getAllByRole('option')
    .map((o) => o.textContent);

async function ready(label: string) {
  const select = screen.getByLabelText(label) as HTMLSelectElement;
  await waitFor(() => expect(select.disabled).toBe(false));
  return select;
}

describe('status and channel pickers (BR-015, Q-043)', () => {
  it('shows the status labels in Vietnamese, in list order', async () => {
    renderIn('vi', <Controlled Picker={StatusPicker} />);
    const select = await ready('Trạng thái ứng tuyển');
    expect(optionTexts(select)).toEqual([
      '— Không chọn —',
      'Mới',
      'Chưa quyết định',
      'Không phù hợp',
      'Phỏng vấn',
      'Mời nhận việc',
      'Đã tuyển',
      'Rút hồ sơ',
    ]);
    expect(calls).toEqual(['GET /api/v1/value-lists']);
  });

  it('shows English labels and returns the code', async () => {
    const onChange = vi.fn();
    renderIn('en', <Controlled Picker={StatusPicker} onChange={onChange} />);
    const select = await ready('Application status');
    expect(optionTexts(select)).toContain('Not decided');
    fireEvent.change(select, { target: { value: 'INTERVIEW' } });
    expect(onChange).toHaveBeenLastCalledWith('INTERVIEW');
    fireEvent.change(select, { target: { value: '' } });
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('a hidden value is not offered for a new choice (TC-025)', async () => {
    renderIn('en', <Controlled Picker={ChannelPicker} />);
    const select = await ready('Channel');
    expect(optionTexts(select)).not.toContain('TikTok');
    expect(optionTexts(select)).not.toContain('TikTok (hidden)');
    expect(optionTexts(select)).toContain('Job portal');
  });

  it('a hidden value already chosen still shows, marked hidden (TC-025)', async () => {
    renderIn('vi', <Controlled Picker={ChannelPicker} initial="TIKTOK" />);
    const select = await ready('Kênh tuyển dụng');
    expect(select.value).toBe('TIKTOK');
    expect(optionTexts(select)).toContain('TikTok (đã ẩn)');
    // Once something else is chosen, the hidden value is no longer offered.
    fireEvent.change(select, { target: { value: 'FACEBOOK' } });
    expect(optionTexts(select)).not.toContain('TikTok (đã ẩn)');
  });

  it('keeps an unknown current code visible instead of dropping it', async () => {
    renderIn('en', <Controlled Picker={StatusPicker} initial="LEGACY_CODE" />);
    const select = await ready('Application status');
    expect(select.value).toBe('LEGACY_CODE');
  });

  it('required: a disabled placeholder and no "none" choice', async () => {
    renderIn('en', <Controlled Picker={StatusPicker} required />);
    const select = await ready('Application status');
    expect(select.required).toBe(true);
    const first = within(select).getAllByRole('option')[0] as HTMLOptionElement;
    expect(first.textContent).toBe('Choose…');
    expect(first.disabled).toBe(true);
    expect(optionTexts(select)).not.toContain('— None —');
  });
});

describe('province picker (BR-015, TC-026 UI part)', () => {
  it('lists the provinces by name and returns the code', async () => {
    const onChange = vi.fn();
    renderIn('vi', <Controlled Picker={ProvincePicker} onChange={onChange} />);
    const select = await ready('Tỉnh/thành phố');
    expect(optionTexts(select).slice(1)).toEqual(fixtures.provinces.items.map((p) => p.name));
    fireEvent.change(select, { target: { value: 'P79' } });
    expect(onChange).toHaveBeenLastCalledWith('P79');
    expect(calls).toEqual(['GET /api/v1/provinces']);
  });
});

describe('position picker (FE-030 AC1, INT-010.1)', () => {
  it('lists positions with their codes, including a free title without a department', async () => {
    const onChange = vi.fn();
    renderIn('en', <Controlled Picker={PositionPicker} onChange={onChange} />);
    const select = await ready('Position');
    expect(optionTexts(select).slice(1)).toEqual([
      'Chuyên viên cao cấp Kế toán quản trị (CVCC · KTQT)',
      'Nhân viên Kinh doanh thị trường (NV · KDTT)',
      'Quản lý kho vận (QL)',
    ]);
    fireEvent.change(select, { target: { value: fixtures.positions.items[2]!.id } });
    expect(onChange).toHaveBeenLastCalledWith(fixtures.positions.items[2]!.id);
    expect(calls).toEqual(['GET /api/v1/positions?page=1&pageSize=500']);
  });

  it('loads further pages only when the catalogue outgrows one page', async () => {
    const [a, b, c] = fixtures.positions.items;
    server.use(
      http.get(api('/positions'), ({ request }) => {
        const page = Number(new URL(request.url).searchParams.get('page'));
        return HttpResponse.json({
          ...fixtures.positions,
          items: page === 1 ? [a, b] : [c],
          page,
          pageSize: 2,
          total: 3,
        });
      }),
    );
    renderIn('en', <Controlled Picker={PositionPicker} />);
    const select = await ready('Position');
    expect(optionTexts(select)).toHaveLength(4);
    expect(calls).toEqual([
      'GET /api/v1/positions?page=1&pageSize=500',
      'GET /api/v1/positions?page=2&pageSize=500',
    ]);
  });
});

describe('loaded once per app session (INT-010.0 / INT-010.1 ambient, TC-134)', () => {
  function Form() {
    useFormCatalogues();
    return (
      <>
        <StatusPicker id="s" value={null} onChange={() => {}} />
        <ChannelPicker id="c" value={null} onChange={() => {}} />
        <ProvincePicker id="pr" value={null} onChange={() => {}} />
        <PositionPicker id="po" value={null} onChange={() => {}} />
      </>
    );
  }

  it('a form loads value lists, provinces and positions once; reopening makes no call', async () => {
    const first = renderIn('en', <Form />);
    await ready('Position');
    await ready('Channel');
    await ready('Province');
    expect([...calls].sort()).toEqual([
      'GET /api/v1/positions?page=1&pageSize=500',
      'GET /api/v1/provinces',
      'GET /api/v1/value-lists',
    ]);
    first.unmount();
    renderIn('en', <Form />);
    // Ready at once from the cache.
    expect((screen.getByLabelText('Channel') as HTMLSelectElement).disabled).toBe(false);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(calls).toHaveLength(3);
  });

  it('never calls listUsers (the owner picker stays lazy, TC-133 / TC-134 f)', async () => {
    renderIn('en', <Form />);
    await ready('Position');
    expect(calls.some((c) => c.includes('/users'))).toBe(false);
  });

  it('a form that opens loads both INT-010.0 operations even before a picker needs them', async () => {
    function Bare() {
      useFormCatalogues();
      return null;
    }
    renderIn('en', <Bare />);
    await waitFor(() => expect(calls).toHaveLength(2));
    expect([...calls].sort()).toEqual(['GET /api/v1/provinces', 'GET /api/v1/value-lists']);
  });
});

describe('picker states', () => {
  it('error: message and "Try again", which loads again (a failure is not cached)', async () => {
    let n = 0;
    server.use(
      http.get(api('/value-lists'), () =>
        ++n === 1
          ? HttpResponse.json(
              { code: 'INTERNAL', message_vi: 'Lỗi hệ thống.', message_en: 'Server error.' },
              { status: 500 },
            )
          : HttpResponse.json(fixtures.valueLists),
      ),
    );
    renderIn('en', <Controlled Picker={StatusPicker} />);
    const select = screen.getByLabelText('Application status') as HTMLSelectElement;
    expect(select.disabled).toBe(true);
    expect(optionTexts(select)).toEqual(['Loading…']);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Server error.');
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await ready('Application status');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(n).toBe(2);
  });

  it('503: banner, one retry after Retry-After, then the values', async () => {
    let n = 0;
    server.use(
      http.get(api('/provinces'), () =>
        ++n === 1 ? unavailableResponse('4') : HttpResponse.json(fixtures.provinces),
      ),
    );
    const sleep = vi.fn(async () => {});
    resetCatalogues({ sleep });
    renderIn('en', <Controlled Picker={ProvincePicker} />);
    await ready('Province');
    expect(sleep).toHaveBeenCalledExactlyOnceWith(4);
    expect(n).toBe(2);
  });

  it('disabled stays disabled when loaded', async () => {
    renderIn('en', <StatusPicker id="s" value={null} onChange={() => {}} disabled />);
    await waitFor(() => expect(calls).toHaveLength(1));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect((screen.getByLabelText('Application status') as HTMLSelectElement).disabled).toBe(true);
  });
});
