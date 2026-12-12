/** Base path of the public API (contract `servers[0].url`). Everything under it is behind the proxy secret. */
export const API_PREFIX = '/api/v1';

/** True for every path the edge Worker forwards (`/api/*`, ADR-0008), whether or not a route exists. */
export function isApiPath(path: string): boolean {
  return path === '/api' || path.startsWith('/api/');
}
