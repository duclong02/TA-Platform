// INT-007 / INT-008 steps for the M1.4 specs (T-043). Each helper is one or more flow steps.
import type { APIRequestContext, Page, Response } from '@playwright/test';
import { simpleCvPdf, uniquePhone, type SimpleCv } from '@tahub/synthdata';
import { write } from './api.ts';
import { expect, type FlowStepFn } from './fixtures.ts';
import { attemptId } from './attempt.ts';
import {
  CV_LINK_RE,
  LIST_ITEMS_RE,
  PARSE_ITEM_RE,
  holdAnswer,
  isCall,
  type reviewUi,
} from './review.ts';
import { pickersReady } from './ui.ts';
import type { UploadFile } from './uploads.ts';

type Ui = ReturnType<typeof reviewUi>;

const resp =
  (method: string, re: RegExp) =>
  (r: Response): boolean =>
    isCall(method, re)(r.request());

/** A unique synthetic CV with labelled name, phone and e-mail (for drafts that must not collide). */
export function uniqueCv(
  key: string,
  project: string,
  extra: Partial<SimpleCv> = {},
): { cv: SimpleCv; file: UploadFile } {
  const tag = `${key}-${project}-${attemptId()}`;
  const slug = tag.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const cv: SimpleCv = {
    fullName: 'Trần Thị Duyệt',
    phone: uniquePhone(`phone-${tag}`),
    email: `${slug}@example.test`,
    ...extra,
  };
  return {
    cv,
    file: { name: `${key}.pdf`, mimeType: 'application/pdf', buffer: simpleCvPdf(cv, tag) },
  };
}

/** INT-007.1 (by the menu): the queue lists PARSED drafts. */
export function openQueue(page: Page, flowStep: FlowStepFn, u: Ui): Promise<Response> {
  return flowStep('INT-007.1', async () => {
    await expect(u.navReview, 'review menu item (T-046)').toBeVisible({ timeout: 10_000 });
    const res = page.waitForResponse(resp('GET', LIST_ITEMS_RE));
    await u.navReview.click();
    const r = await res;
    expect(r.status()).toBe(200);
    expect(new URL(r.url()).searchParams.get('status')).toBe('PARSED');
    await expect(u.reviewTable).toBeVisible();
    return r;
  });
}

/** INT-008.1 (by the menu): the failed list. */
export function openFailedList(page: Page, flowStep: FlowStepFn, u: Ui): Promise<Response> {
  return flowStep('INT-008.1', async () => {
    await expect(u.navFailed, 'failed-list menu item (T-047)').toBeVisible({ timeout: 10_000 });
    const res = page.waitForResponse(resp('GET', LIST_ITEMS_RE));
    await u.navFailed.click();
    const r = await res;
    expect(r.status()).toBe(200);
    expect(new URL(r.url()).searchParams.get('status')).toBe('FAILED');
    await expect(u.failedTable).toBeVisible();
    return r;
  });
}

/**
 * INT-007.2 (getParseItem) then INT-007.3 (getCvFileLink, preview). The parse item's answer is held
 * until the INT-007.3 window is open, so the link call lands there.
 */
export async function openDraft(
  page: Page,
  flowStep: FlowStepFn,
  u: Ui,
  id: string,
): Promise<void> {
  const held = await holdAnswer(page, isCall('GET', PARSE_ITEM_RE));
  try {
    await flowStep('INT-007.2', async () => {
      await u.reviewRow(id).getByRole('link').first().click();
      await held.arrived;
      expect(new URL(page.url()).searchParams.get('id')).toBe(id);
    });
    await flowStep('INT-007.3', async () => {
      const link = page.waitForResponse(resp('GET', CV_LINK_RE));
      held.release();
      expect((await link).status()).toBe(200);
      await expect(u.preview.or(u.previewUnavailable)).toBeVisible();
      await expect(u.fullName).toBeVisible();
      await pickersReady(page);
    });
  } finally {
    await held.dispose();
  }
}

/** INT-008.2: open a FAILED item: the item (getParseItem) and its file link (getCvFileLink). */
export function openFailedItem(page: Page, flowStep: FlowStepFn, u: Ui, id: string): Promise<void> {
  return flowStep('INT-008.2', async () => {
    const item = page.waitForResponse(resp('GET', PARSE_ITEM_RE));
    const link = page.waitForResponse(resp('GET', CV_LINK_RE));
    await u.failedRow(id).getByRole('link').first().click();
    expect((await item).status()).toBe(200);
    expect((await link).status()).toBe(200);
    await expect(u.preview.or(u.previewUnavailable)).toBeVisible();
    await expect(u.fullName).toBeVisible();
    await pickersReady(page);
  });
}

/** Fills the talent form: name and one contact of each kind given. */
export async function fillTalent(
  page: Page,
  u: Ui,
  t: { fullName: string; phone?: string | null; email?: string | null },
): Promise<void> {
  await u.fullName.fill(t.fullName);
  const add = async (type: 'phone' | 'email', value: string): Promise<void> => {
    await page.getByTestId('section-contacts').getByTestId('group-add').click();
    const item = page.getByTestId('section-contacts').getByTestId('group-item').last();
    await item.locator('[data-field="type"]').selectOption(type);
    await item.locator('[data-field="value"]').fill(value);
  };
  if (t.phone) await add('phone', t.phone);
  if (t.email) await add('email', t.email);
}

/** Set-up: a talent with exactly these contacts (KEEP_SEPARATE when they already exist). */
export async function talentWith(
  req: APIRequestContext,
  fullName: string,
  contacts: { type: 'phone' | 'email'; value: string }[],
): Promise<{ id: string; version: number }> {
  const body: Record<string, unknown> = {
    talent: { fullName, contacts: contacts.map((c) => ({ ...c, isPrimary: true })) },
    consent: { source: 'job_portal' },
  };
  let r = await write(req, 'post', '/talents', body);
  if (r.status() === 409) {
    const e = (await r.json()) as { details?: { matches?: { talentId: string }[] } };
    r = await write(req, 'post', '/talents', {
      ...body,
      duplicateDecision: {
        decision: 'KEEP_SEPARATE',
        acknowledgedMatchIds: (e.details?.matches ?? []).map((m) => m.talentId),
      },
    });
  }
  if (r.status() !== 201) throw new Error(`set-up createTalent: ${r.status()}`);
  return (await r.json()) as { id: string; version: number };
}
