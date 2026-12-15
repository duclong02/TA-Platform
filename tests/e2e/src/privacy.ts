// TC-126 (E2E part): search text (names, phones, e-mails) never appears in a URL: not in any
// request the page makes and not in the address bar. Collects every request URL and every main
// frame URL from now on; `leaks()` returns the canaries found (raw or URL-encoded, any case).
import type { Frame, Page, Request } from '@playwright/test';

export interface UrlWatch {
  urls: () => string[];
  leaks: (canaries: readonly string[]) => { canary: string; url: string }[];
}

function forms(canary: string): string[] {
  const c = canary.toLowerCase();
  return [
    ...new Set([
      c,
      encodeURIComponent(c),
      encodeURIComponent(c).replace(/%20/g, '+'),
      c.normalize('NFD'),
    ]),
  ];
}

export function watchUrls(page: Page): UrlWatch {
  const seen: string[] = [];
  page.on('request', (r: Request) => seen.push(r.url()));
  page.on('framenavigated', (f: Frame) => {
    if (f === page.mainFrame()) seen.push(f.url());
  });
  return {
    urls: () => [...seen, page.url()],
    leaks: (canaries) => {
      const out: { canary: string; url: string }[] = [];
      for (const url of [...seen, page.url()]) {
        let decoded = url.toLowerCase();
        try {
          decoded = decodeURIComponent(url).toLowerCase();
        } catch {
          // keep the raw form
        }
        for (const canary of canaries) {
          if (forms(canary).some((f) => url.toLowerCase().includes(f) || decoded.includes(f))) {
            // Only the origin + path shape is reported, never the canary-bearing query itself.
            out.push({ canary, url: new URL(url).pathname });
          }
        }
      }
      return out;
    },
  };
}
