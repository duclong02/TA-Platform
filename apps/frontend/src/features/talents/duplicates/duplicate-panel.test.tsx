// T-029 duplicate panel component (FE-021 AC3 component, FE-012 AC2, BE-035 AC1, Q-054; TC-135 UI
// part): one and two matches; Merge needs exactly one chosen target; field picker; 400 on the target.
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { LocaleProvider, type Locale } from '@/i18n';
import type { ApiFailure } from '@/shell/api/failure';
import { DuplicatePanel, isMergeTargetError, type DuplicateMatch } from './DuplicatePanel';

const T1: DuplicateMatch = {
  talentId: '1a2b3c4d-0001-4a00-8000-000000000001',
  fullName: 'Nguyễn Văn An',
  primaryPhone: '+84910001001',
  primaryEmail: 'an.nguyen@example.test',
  matchedOn: [{ type: 'phone', value: '+84910001001' }],
};
const T2: DuplicateMatch = {
  talentId: '1a2b3c4d-0003-4a00-8000-000000000003',
  fullName: 'Lê Thị Mẫu',
  primaryPhone: null,
  primaryEmail: 'mau.le@example.test',
  matchedOn: [{ type: 'email', value: 'mau.le@example.test' }],
};
const FIELDS = [
  { name: 'fullName', label: 'Full name' },
  { name: 'headline', label: 'Headline' },
];

function renderPanel(
  matches: DuplicateMatch[],
  { failure, locale = 'en' }: { failure?: ApiFailure; locale?: Locale } = {},
) {
  const onDecide = vi.fn();
  render(
    <LocaleProvider initialLocale={locale}>
      <DuplicatePanel
        matches={matches}
        takeFieldChoices={FIELDS}
        failure={failure}
        onDecide={onDecide}
      />
    </LocaleProvider>,
  );
  return onDecide;
}

const matchRow = (id: string) =>
  screen.getAllByTestId('duplicate-match').find((m) => m.getAttribute('data-talent-id') === id)!;

const targetError = (rule: string): ApiFailure => ({
  kind: 'http',
  status: 400,
  body: {
    code: 'VALIDATION_FAILED',
    message_vi: 'Dữ liệu không hợp lệ.',
    message_en: 'Invalid input.',
    details: { fields: [{ path: 'duplicateDecision.mergeIntoTalentId', rule }] },
  },
});

describe('duplicate panel: one match', () => {
  it('lists the match with name, contacts and what matched', () => {
    renderPanel([T1]);
    expect(screen.getByRole('heading', { name: '1 possible duplicate found' })).toBeTruthy();
    const row = matchRow(T1.talentId);
    expect(row.textContent).toContain('Nguyễn Văn An');
    expect(row.textContent).toContain('an.nguyen@example.test');
    expect(row.textContent).toContain('Matches on: phone number +84910001001');
  });

  it('Keep separate acknowledges the listed match', () => {
    const onDecide = renderPanel([T1]);
    fireEvent.click(screen.getByTestId('duplicate-keep-separate'));
    expect(onDecide).toHaveBeenCalledExactlyOnceWith({
      decision: 'KEEP_SEPARATE',
      acknowledgedMatchIds: [T1.talentId],
    });
  });

  it('Merge needs the target to be chosen, even with one match (nothing pre-selected)', () => {
    const onDecide = renderPanel([T1]);
    const merge = screen.getByTestId('duplicate-merge') as HTMLButtonElement;
    expect(merge.disabled).toBe(true);
    expect(merge.textContent).toBe('Choose a talent to merge into');
    expect(
      (within(matchRow(T1.talentId)).getByTestId('duplicate-merge-target') as HTMLInputElement)
        .checked,
    ).toBe(false);
    fireEvent.click(within(matchRow(T1.talentId)).getByTestId('duplicate-merge-target'));
    expect(merge.disabled).toBe(false);
    fireEvent.click(merge);
    expect(onDecide).toHaveBeenCalledExactlyOnceWith({
      decision: 'MERGE',
      acknowledgedMatchIds: [T1.talentId],
      mergeIntoTalentId: T1.talentId,
      takeFields: [],
    });
  });
});

describe('duplicate panel: two matches (Q-054)', () => {
  it('lists both; Merge goes into the ONE chosen talent with the picked fields', () => {
    const onDecide = renderPanel([T1, T2], { locale: 'vi' });
    expect(screen.getByRole('heading', { name: '2 hồ sơ có thể bị trùng' })).toBeTruthy();
    expect(screen.getAllByTestId('duplicate-match')).toHaveLength(2);
    // Radios: choosing one unchooses the other.
    fireEvent.click(within(matchRow(T1.talentId)).getByTestId('duplicate-merge-target'));
    fireEvent.click(within(matchRow(T2.talentId)).getByTestId('duplicate-merge-target'));
    const radios = screen.getAllByTestId('duplicate-merge-target') as HTMLInputElement[];
    expect(radios.map((r) => r.checked)).toEqual([false, true]);
    const take = screen.getAllByTestId('duplicate-take-field');
    fireEvent.click(take.find((c) => c.getAttribute('data-field') === 'headline')!);
    fireEvent.click(screen.getByTestId('duplicate-merge'));
    expect(onDecide).toHaveBeenCalledExactlyOnceWith({
      decision: 'MERGE',
      acknowledgedMatchIds: [T1.talentId, T2.talentId],
      mergeIntoTalentId: T2.talentId,
      takeFields: ['headline'],
    });
  });

  it('Keep separate acknowledges every match', () => {
    const onDecide = renderPanel([T1, T2]);
    fireEvent.click(screen.getByTestId('duplicate-keep-separate'));
    expect(onDecide.mock.calls[0]![0]).toEqual({
      decision: 'KEEP_SEPARATE',
      acknowledgedMatchIds: [T1.talentId, T2.talentId],
    });
  });
});

describe('400 on the merge target is a panel message', () => {
  it('merge_target_not_a_match', () => {
    renderPanel([T1, T2], { failure: targetError('merge_target_not_a_match') });
    const alert = within(screen.getByTestId('duplicate-panel')).getByRole('alert');
    expect(alert.textContent).toContain('Invalid input.');
    expect(alert.textContent).toContain('no longer one of the possible duplicates');
  });

  it('merge_target_missing (vi)', () => {
    renderPanel([T1], { failure: targetError('merge_target_missing'), locale: 'vi' });
    expect(screen.getByRole('alert').textContent).toContain('Hãy chọn hồ sơ để gộp vào.');
  });

  it('isMergeTargetError only for a VALIDATION_FAILED on that path', () => {
    expect(isMergeTargetError(targetError('merge_target_missing'))).toBe(true);
    expect(
      isMergeTargetError({
        kind: 'http',
        status: 400,
        body: {
          code: 'VALIDATION_FAILED',
          message_vi: 'x',
          message_en: 'x',
          details: { fields: [{ path: 'talent.fullName', rule: 'required' }] },
        },
      }),
    ).toBe(false);
    expect(isMergeTargetError({ kind: 'network' })).toBe(false);
    expect(isMergeTargetError(undefined)).toBe(false);
  });
});
