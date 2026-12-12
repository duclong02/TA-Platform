export const SAME_IN_BOTH: Set<string>;
export function checkCatalogues(
  vi: Record<string, unknown>,
  en: Record<string, unknown>,
  options?: { sameInBoth?: Set<string> },
): string[];
