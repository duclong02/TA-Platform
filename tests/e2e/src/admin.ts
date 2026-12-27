// M1.5 selector contract and helpers (T-048 -> T-049/T-050 delete, T-051/T-052 usage). Elements are
// `data-testid` unless said otherwise. The frontend keeps these names; a rename is a change to this
// file in the same PR.
//
//   /talents/view?id= (FE-011 AC4, INT-009.1, T-050)
//     talent-delete            "Delete permanently" button; Admins only (absent for Recruiters,
//                              not merely disabled or hidden by CSS)
//     talent-delete-dialog     role=dialog, opened by the button
//     talent-delete-phrase     the exact text the Admin has to type (the plan's "typed
//                              confirmation"). Which text it is (talent name, a fixed word) is the
//                              frontend's choice: the specs read it from this element. It must be
//                              typeable and not empty
//     talent-delete-input      where it is typed
//     talent-delete-confirm    disabled until the input equals the phrase
//     talent-delete-cancel     closes the dialog; no request is sent
//     after 204                the app goes to /talents and fetches the list again (listTalents);
//                              a deleted talent's URL shows no talent: the app's error state
//                              (role=alert) or talent-not-found
//
//   /admin/usage (FE-040 AC2, INT-011.2, T-052)
//     nav a[href="/admin/usage"]  Admins only
//     usage-panel
//     usage-database, usage-storage
//                              one meter each, with data-used-bytes, data-limit-bytes and
//                              data-warning="true"|"false" taken from the getUsage answer; visible
//                              text shows the used size and the limit
//     usage-warning            inside a meter only when its warning is true; words or an icon with a
//                              text alternative, never colour alone
//     usage-last-backup        data-at=<lastBackupAt as sent by the API>, or data-at="" when null
//                              (with visible text that says there is no backup yet)
//     usage-error              role=alert when getUsage fails; then neither meter is rendered
//                              (an unknown size is not shown as 0)
//     Recruiter                the permission-denied state, no usage-panel, no getUsage call
import type { Locator, Page } from '@playwright/test';
import { API } from './api.ts';

export const USAGE_PATH = '/admin/usage';
export const USAGE_API = `${API}/admin/usage`;

export interface UsageMeter {
  usedBytes: number;
  limitBytes: number;
  ratio: number;
  warning: boolean;
}
export interface Usage {
  database: UsageMeter;
  storage: UsageMeter & {
    breakdown?: { cvFilesBytes?: number; backupsBytes?: number; incomingBytes?: number };
  };
  lastBackupAt?: string | null;
  measuredAt: string;
}

export function deleteUi(page: Page) {
  return {
    button: page.getByTestId('talent-delete'),
    dialog: page.getByTestId('talent-delete-dialog'),
    phrase: page.getByTestId('talent-delete-phrase'),
    input: page.getByTestId('talent-delete-input'),
    confirm: page.getByTestId('talent-delete-confirm'),
    cancel: page.getByTestId('talent-delete-cancel'),
    notFound: page.getByTestId('talent-not-found'),
    title: page.getByTestId('talent-title'),
  };
}

export function usageUi(page: Page) {
  const meter = (name: 'database' | 'storage'): Locator => page.getByTestId(`usage-${name}`);
  return {
    nav: page.locator(`nav a[href="${USAGE_PATH}"]`),
    panel: page.getByTestId('usage-panel'),
    database: meter('database'),
    storage: meter('storage'),
    warningOf: (name: 'database' | 'storage'): Locator => meter(name).getByTestId('usage-warning'),
    lastBackup: page.getByTestId('usage-last-backup'),
    error: page.getByTestId('usage-error'),
  };
}

/**
 * Holds the answer to the first DELETE of `path`. `status` resolves when the backend has answered,
 * `release()` hands the answer to the page. So the delete call is proven inside INT-009.1 and the
 * list the app fetches next lands in the INT-004.1 window (as holdAnswer in src/review.ts).
 */
export async function holdDelete(
  page: Page,
  path: string,
): Promise<{ status: Promise<number>; release: () => void }> {
  let answered: (status: number) => void = () => undefined;
  const status = new Promise<number>((r) => (answered = r));
  let release: () => void = () => undefined;
  const released = new Promise<void>((r) => (release = r));
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      if (route.request().method() !== 'DELETE') return route.fallback();
      const response = await route.fetch();
      answered(response.status());
      await released;
      await route.fulfill({ response });
    },
  );
  return { status, release };
}
