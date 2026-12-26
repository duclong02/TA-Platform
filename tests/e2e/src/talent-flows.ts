// Shared INT-004 steps for the M1.2 specs (T-021). Each helper is one flow step: it drives the UI
// inside `flowStep` and returns the API response it waited for.
import type { Page, Response } from '@playwright/test';
import { searchKey } from '@tahub/synthdata';
import { PATH, isResponse } from './api.ts';
import { expect, type FlowStepFn } from './fixtures.ts';
import { pickersReady, type TalentUi } from './ui.ts';

export interface SearchBody {
  q?: string;
  reviewStatus?: string;
  page?: number;
  pageSize?: number;
}

/** INT-004.1 by the menu: the list opens (client-side) and loads its first page. */
export function openTalentList(page: Page, flowStep: FlowStepFn, t: TalentUi): Promise<Response> {
  return flowStep('INT-004.1', async () => {
    const res = page.waitForResponse(isResponse('POST', PATH.talentSearch));
    await t.navTalents.click();
    const r = await res;
    expect(r.status()).toBe(200);
    await expect(t.table.or(t.empty)).toBeVisible();
    return r;
  });
}

/** INT-004.1: one search in the one search box (Enter), one listTalents call. */
export function searchTalents(
  page: Page,
  flowStep: FlowStepFn,
  t: TalentUi,
  q: string,
): Promise<{ response: Response; body: SearchBody }> {
  return flowStep('INT-004.1', async () => {
    const res = page.waitForResponse(
      (r) =>
        isResponse('POST', PATH.talentSearch)(r) &&
        (r.request().postDataJSON() as SearchBody | null)?.q === q,
    );
    await t.search.fill(q);
    await t.search.press('Enter');
    const response = await res;
    expect(response.status()).toBe(200);
    // The table shows this answer (callers read the rows right after the step).
    const { items } = (await response.json()) as { items: { id: string }[] };
    await expect
      .poll(() => t.rows.evaluateAll((rows) => rows.map((r) => r.getAttribute('data-talent-id'))))
      .toEqual(items.map((i) => i.id));
    if (items.length === 0) await expect(t.empty).toBeVisible();
    return { response, body: response.request().postDataJSON() as SearchBody };
  });
}

/** Every visible row's name contains the query by the backend's search key (ADR-0014). */
export async function expectAllRowsMatch(t: TalentUi, q: string): Promise<void> {
  const names = await t.rows.getByTestId('talent-name').allInnerTexts();
  for (const n of names) expect(searchKey(n), `row "${n}" matches "${q}"`).toContain(searchKey(q));
}

/** INT-004.2: open a talent from the list row; the profile loads (getTalent). */
export function openTalentFromList(
  page: Page,
  flowStep: FlowStepFn,
  t: TalentUi,
  id: string,
): Promise<Response> {
  return flowStep('INT-004.2', async () => {
    const res = page.waitForResponse(isResponse('GET', `${PATH.talents}/${id}`));
    await t.row(id).getByTestId('talent-name').click();
    const r = await res;
    expect(r.status()).toBe(200);
    await expect(t.section('basics')).toBeVisible();
    await pickersReady(page);
    // ADR-0003: the record page takes only its id in the URL.
    const url = new URL(page.url());
    expect(url.pathname).toBe('/talents/view');
    expect([...url.searchParams.keys()]).toEqual(['id']);
    expect(url.searchParams.get('id')).toBe(id);
    return r;
  });
}
