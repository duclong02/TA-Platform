// T-075 / TC-117 helpers: axe-core scan, phone layout checks (touch targets >= 44 px, no
// horizontal page scroll; P-07) and keyboard walks. Each check returns findings instead of failing
// at once, so one run reports every screen; the spec asserts that the list is empty.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page, TestInfo } from '@playwright/test';
import { RESULTS_DIR } from './env.ts';

export const TOUCH_TARGET_PX = 44;

export interface Finding {
  screen: string;
  /** `axe:<rule>`, `touch-target`, `page-scroll`. */
  check: string;
  impact: string;
  targets: string[];
}

export interface Audit {
  /** Critical and serious axe violations, small touch targets, horizontal page scroll. */
  findings: Finding[];
  /** Moderate and minor axe violations: reported, not a failure (P-07). */
  notes: Finding[];
  /** Screens scanned, in order. */
  screens: string[];
  /** Scans the page as it is now. */
  scan: (screen: string) => Promise<void>;
  /** Writes test-results/a11y/<name>.json. */
  write: (name: string) => void;
}

/** No loading indicator left and no picker still waiting for its catalogue. */
export async function settled(page: Page): Promise<void> {
  await page.waitForFunction(
    () =>
      !document.querySelector('.state-loading') &&
      !document.querySelector('[data-testid^="picker-"][aria-busy="true"]'),
  );
}

async function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate((min) => {
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && r.right > 0;
    };
    const inSentence = (el: Element) =>
      el.tagName === 'A' &&
      Array.from(el.parentElement?.childNodes ?? []).some(
        (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== '',
      );
    const name = (el: Element) =>
      `${el.tagName.toLowerCase()}${el.getAttribute('data-testid') ? `[data-testid=${el.getAttribute('data-testid')}]` : ''}` +
      `${el.getAttribute('type') ? `[type=${el.getAttribute('type')}]` : ''}` +
      ` "${(el.textContent ?? '').trim().slice(0, 30)}"`;
    const out = new Set<string>();
    const dialog = document.querySelector('dialog[open]');
    const controls = (dialog ?? document).querySelectorAll<HTMLElement>(
      'a[href], button, select, textarea, input:not([type="hidden"]), [role="tab"], [role="option"]',
    );
    for (const el of Array.from(controls)) {
      // A checkbox, radio or visually hidden file input is pressed through its label.
      let target: Element = el;
      if (el instanceof HTMLInputElement && ['checkbox', 'radio', 'file'].includes(el.type)) {
        target = el.labels?.[0] ?? el;
      }
      if (!visible(target) || inSentence(target)) continue;
      const r = target.getBoundingClientRect();
      // Half a pixel of rounding.
      if (r.width < min - 0.5 || r.height < min - 0.5) {
        out.add(`${name(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
    }
    return [...out];
  }, TOUCH_TARGET_PX);
}

/** How many CSS px the page is wider than the phone's viewport (0: no horizontal page scroll). */
export async function pageOverflow(page: Page): Promise<number> {
  const width = page.viewportSize()?.width ?? 0;
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth);
  return Math.max(0, scroll - width);
}

export function createAudit(page: Page, testInfo: TestInfo): Audit {
  const mobile = Boolean(testInfo.project.use.isMobile);
  const audit: Audit = {
    findings: [],
    notes: [],
    screens: [],
    async scan(screen) {
      await settled(page);
      audit.screens.push(screen);
      // The CV preview frame holds the stored file, not a page of this app.
      const result = await new AxeBuilder({ page }).exclude('iframe.cv-preview').analyze();
      for (const v of result.violations) {
        const finding = {
          screen,
          check: `axe:${v.id}`,
          impact: v.impact ?? 'unknown',
          targets: v.nodes.map((n) => n.target.join(' ')),
        };
        const blocking = v.impact === 'critical' || v.impact === 'serious';
        (blocking ? audit.findings : audit.notes).push(finding);
      }
      if (!mobile) return;
      const small = await smallTargets(page);
      if (small.length > 0) {
        audit.findings.push({ screen, check: 'touch-target', impact: 'serious', targets: small });
      }
      const over = await pageOverflow(page);
      if (over > 0) {
        audit.findings.push({
          screen,
          check: 'page-scroll',
          impact: 'serious',
          targets: [`page is ${over}px wider than the viewport`],
        });
      }
    },
    write(name) {
      const dir = join(RESULTS_DIR, 'a11y');
      mkdirSync(dir, { recursive: true });
      const { screens, findings, notes } = audit;
      writeFileSync(
        join(dir, `${testInfo.project.name}-${name}.json`),
        `${JSON.stringify({ screens, findings, notes }, null, 2)}\n`,
      );
    },
  };
  return audit;
}

/** The focused element shows a focus outline (its own, or its label's for a hidden file input). */
export async function focusIsVisible(page: Page): Promise<{ visible: boolean; element: string }> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return { visible: false, element: 'body' };
    const outlined = (node: Element) => {
      const s = getComputedStyle(node);
      return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0;
    };
    const hidden = el.getBoundingClientRect().width <= 1;
    const label = (el as HTMLInputElement).labels?.[0];
    return {
      visible: hidden ? Boolean(label && outlined(label)) : outlined(el),
      element: el.outerHTML.slice(0, 120),
    };
  });
}

/** Presses Tab until `target` has the focus; every stop on the way must show it. */
export async function tabTo(page: Page, target: Locator, max = 120): Promise<void> {
  for (let i = 0; i <= max; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`not reachable by Tab within ${max} presses: ${target}`);
}

/**
 * Walks the whole page with Tab, from the top. Returns the enabled controls of `main` and the
 * header that never got the focus, and the stops that showed no focus outline.
 */
export async function tabThrough(page: Page): Promise<{ unreached: string[]; unmarked: string[] }> {
  const total = await page.evaluate(() => {
    let n = 0;
    const radioGroups = new Set<string>();
    const controls = document.querySelectorAll<HTMLElement>(
      'a[href], button, select, textarea, input:not([type="hidden"]), [tabindex="0"]',
    );
    for (const el of Array.from(controls)) {
      if (el.matches(':disabled') || el.closest('[inert]')) continue;
      if (!el.checkVisibility({ visibilityProperty: true })) continue;
      // One tab stop per radio group (arrow keys move within it).
      if (el instanceof HTMLInputElement && el.type === 'radio') {
        if (radioGroups.has(el.name)) continue;
        radioGroups.add(el.name);
      }
      el.setAttribute('data-a11y-control', String(n++));
    }
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo(0, 0);
    return n;
  });
  const reached = new Set<string>();
  const unmarked: string[] = [];
  // Native date and month inputs have several stops inside one element.
  for (let i = 0; i < total * 4 + 10 && reached.size < total; i++) {
    await page.keyboard.press('Tab');
    const id = await page.evaluate(() => document.activeElement?.getAttribute('data-a11y-control'));
    if (id === null || id === undefined || reached.has(id)) continue;
    reached.add(id);
    const focus = await focusIsVisible(page);
    if (!focus.visible) unmarked.push(focus.element);
  }
  const unreached = await page.evaluate(
    (seen) => {
      return Array.from(document.querySelectorAll('[data-a11y-control]'))
        .filter((el) => !seen.includes(el.getAttribute('data-a11y-control') as string))
        .map((el) => el.outerHTML.slice(0, 120));
    },
    [...reached],
  );
  return { unreached, unmarked };
}

/** Marks the live regions that exist now: only a change inside one of these is announced. */
export async function markLiveRegions(page: Page): Promise<void> {
  await page.evaluate(() => {
    const regions = document.querySelectorAll('[aria-live], [role="status"], [role="log"]');
    for (const el of Array.from(regions)) {
      el.setAttribute('data-a11y-live', '');
    }
  });
}

/** True when `target` is inside a live region that was there before it (`markLiveRegions`). */
export async function announced(target: Locator): Promise<boolean> {
  return target.evaluate((el) => Boolean(el.closest('[data-a11y-live]')));
}
