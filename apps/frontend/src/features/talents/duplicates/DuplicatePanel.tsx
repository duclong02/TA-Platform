'use client';
// T-029 / FE-021 AC3 component, FE-012 AC2, BE-035, Q-054: the possible-duplicate panel, shared by
// manual create (INT-005.1d) and later the review and manual-resolve screens (INT-007.4d,
// INT-008.3d). It lists ALL current matches and requires a decision before anything is saved:
// - Keep separate: re-submit with KEEP_SEPARATE and every listed match acknowledged;
// - Merge: TA picks exactly ONE target among the matches (radio, nothing pre-selected) and the
//   fields to take from the submitted data; the other matches stay separate (Q-054).
// A 400 VALIDATION_FAILED on `duplicateDecision.mergeIntoTalentId` (merge_target_missing /
// merge_target_not_a_match) is shown here, as a panel message.
import { useId, useRef, useState } from 'react';
import type { components } from '@tahub/contracts';
import { useTranslations } from '@/i18n';
import type { ApiFailure } from '@/shell/api/failure';
import { useFailureMessage } from '@/states';

export type DuplicateMatch = components['schemas']['DuplicateMatch'];
export type DuplicateDecision = components['schemas']['DuplicateDecision'];

export type TakeFieldChoice = { name: string; label: string };

export const MERGE_TARGET_PATH = 'duplicateDecision.mergeIntoTalentId';

/** The panel's own error: a 400 on the merge target. Other failures belong to the screen. */
export function isMergeTargetError(failure: ApiFailure | undefined): boolean {
  if (!failure || failure.kind !== 'http' || failure.body?.code !== 'VALIDATION_FAILED') {
    return false;
  }
  const details = failure.body.details as { fields?: { path: string }[] } | undefined;
  return (details?.fields ?? []).some((f) => f.path === MERGE_TARGET_PATH);
}

function PanelError({ failure }: { failure: ApiFailure }) {
  const t = useTranslations('duplicates');
  const message = useFailureMessage(failure);
  const details =
    failure.kind === 'http'
      ? (failure.body?.details as { fields?: { path: string; rule: string }[] } | undefined)
      : undefined;
  const rule = details?.fields?.find((f) => f.path === MERGE_TARGET_PATH)?.rule;
  return (
    <div role="alert" className="state state-error" data-testid="duplicate-error">
      <p>{message}</p>
      {rule === 'merge_target_missing' && <p>{t('targetMissing')}</p>}
      {rule === 'merge_target_not_a_match' && <p>{t('targetNotAMatch')}</p>}
    </div>
  );
}

export function DuplicatePanel({
  matches,
  takeFieldChoices,
  busy,
  failure,
  onDecide,
}: {
  matches: readonly DuplicateMatch[];
  /** Fields of the submitted data that a merge can take (top-level TalentInput names). */
  takeFieldChoices: readonly TakeFieldChoice[];
  busy?: boolean;
  /** A 400 on the merge target from the last attempt (see `isMergeTargetError`). */
  failure?: ApiFailure;
  onDecide: (decision: DuplicateDecision) => void;
}) {
  const t = useTranslations('duplicates');
  const name = useId();
  const [target, setTarget] = useState<string | null>(null);
  const [take, setTake] = useState<string[]>([]);
  const acknowledgedMatchIds = matches.map((m) => m.talentId);
  // The chosen target must still be one of the listed matches.
  const chosen = target && acknowledgedMatchIds.includes(target) ? target : null;
  // The panel is locked while the decision is sent, which would drop the focus.
  const heading = useRef<HTMLHeadingElement>(null);
  function decide(decision: DuplicateDecision) {
    heading.current?.focus();
    onDecide(decision);
  }

  return (
    <section
      aria-labelledby={`${name}-title`}
      className="duplicate-panel"
      data-testid="duplicate-panel"
      role="region"
    >
      <h2 ref={heading} tabIndex={-1} id={`${name}-title`}>
        {t('title', { count: matches.length })}
      </h2>
      <p>{t('intro')}</p>
      <fieldset disabled={busy}>
        <legend className="visually-hidden">{t('matches')}</legend>
        <ul className="duplicate-matches">
          {matches.map((m) => (
            <li key={m.talentId} data-testid="duplicate-match" data-talent-id={m.talentId}>
              <label className="duplicate-match">
                <input
                  type="radio"
                  name={name}
                  value={m.talentId}
                  data-testid="duplicate-merge-target"
                  checked={chosen === m.talentId}
                  onChange={() => setTarget(m.talentId)}
                />
                <span>
                  <strong>{m.fullName}</strong>
                  {m.primaryPhone && <> · {m.primaryPhone}</>}
                  {m.primaryEmail && <> · {m.primaryEmail}</>}
                  <br />
                  <span className="hint">
                    {t('matchedOn', {
                      values: m.matchedOn
                        .map((x) => `${t(`types.${x.type}`)} ${x.value}`)
                        .join(', '),
                    })}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
        {takeFieldChoices.length > 0 && (
          <fieldset className="duplicate-take">
            <legend>{t('takeFields')}</legend>
            {takeFieldChoices.map((f) => (
              <label key={f.name} className="field-check">
                <input
                  type="checkbox"
                  data-testid="duplicate-take-field"
                  data-field={f.name}
                  checked={take.includes(f.name)}
                  onChange={(e) =>
                    setTake((list) =>
                      e.target.checked ? [...list, f.name] : list.filter((x) => x !== f.name),
                    )
                  }
                />
                {f.label}
              </label>
            ))}
          </fieldset>
        )}
        {failure && <PanelError failure={failure} />}
        <div className="form-actions">
          <button
            type="button"
            data-testid="duplicate-keep-separate"
            onClick={() => decide({ decision: 'KEEP_SEPARATE', acknowledgedMatchIds })}
          >
            {t('keepSeparate')}
          </button>
          <button
            type="button"
            className="button-primary"
            data-testid="duplicate-merge"
            disabled={!chosen}
            onClick={() =>
              chosen &&
              decide({
                decision: 'MERGE',
                acknowledgedMatchIds,
                mergeIntoTalentId: chosen,
                takeFields: take,
              })
            }
          >
            {chosen ? t('merge') : t('chooseTarget')}
          </button>
        </div>
      </fieldset>
    </section>
  );
}
