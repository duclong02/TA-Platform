// Route templates of contracts/openapi.yaml (servers: /api/v1). The Worker logs only the template,
// never the concrete path (ADR-0008 round 2). edge/worker.test.ts checks this list against the
// contract, so a new path in the contract fails `test:edge` until it is added here.
export const API_PREFIX = '/api/v1';

export const ROUTE_TEMPLATES = [
  '/auth/sign-in-links',
  '/auth/sessions',
  '/auth/sessions/current',
  '/users',
  '/users/{userId}',
  '/me/preferences',
  '/talents/search',
  '/talents',
  '/talents/{talentId}',
  '/talents/{talentId}/history',
  '/positions',
  '/positions/{positionId}',
  '/value-lists',
  '/value-lists/{kind}',
  '/provinces',
  '/cv-uploads',
  '/cv-uploads/{uploadId}/complete',
  '/parse-items',
  '/parse-items/{parseItemId}',
  '/parse-items/{parseItemId}/approve',
  '/parse-items/{parseItemId}/resolve-manually',
  '/cv-files/{cvFileId}/link',
  '/admin/usage',
  '/health',
  '/internal/parse-jobs',
  '/internal/maintenance',
] as const;

/** Internal operations live on the IAM-only worker service and are never served here (TC-106). */
export const INTERNAL_PREFIX = '/internal/';

const matchers = ROUTE_TEMPLATES.map((t) => ({
  template: `${API_PREFIX}${t}`,
  re: new RegExp(`^${API_PREFIX}${t.replace(/\{[^}]+\}/g, '[^/]+')}/?$`),
}));

/** The contract template for a path, or `unmatched` (the path itself is never returned). */
export function routeTemplate(pathname: string): string {
  return matchers.find((m) => m.re.test(pathname))?.template ?? 'unmatched';
}
