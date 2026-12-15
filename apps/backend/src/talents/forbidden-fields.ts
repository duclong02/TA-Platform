// NFR-005, BE-010 AC2, Q-009, TC-023: names that must never appear as a table, column or contract
// property, because the data they suggest is not stored (hobbies, bank accounts, social-insurance
// numbers, health or eyesight answers). One list, so it can grow.
export const FORBIDDEN_FIELD_PATTERNS: readonly RegExp[] = [
  /hobb/i,
  /bank/i,
  /account_?no/i,
  /insurance/i,
  /social/i,
  /health/i,
  /eyesight/i,
  /myopia/i,
  /so_?thich/i, // "sở thích" (hobbies)
  /bao_?hiem/i, // "bảo hiểm" (insurance)
  /suc_?khoe/i, // "sức khỏe" (health)
];

/** The names in `names` that match a forbidden pattern. */
export function forbiddenNames(names: Iterable<string>): string[] {
  return [...names].filter((n) => FORBIDDEN_FIELD_PATTERNS.some((p) => p.test(n)));
}
