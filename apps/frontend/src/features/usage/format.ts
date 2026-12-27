const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

/** 1024-based, as the configured free limits are (1 GB = 1024^3 bytes, Q-053). */
export function formatBytes(bytes: number, number: (n: number) => string): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${number(value)} ${UNITS[unit]}`;
}

/** Cut, not rounded, to 0.1%: 79.99% must not read "80%" while there is no warning yet. */
export const shownRatio = (ratio: number): number => Math.floor(ratio * 1000 + 1e-9) / 1000;
