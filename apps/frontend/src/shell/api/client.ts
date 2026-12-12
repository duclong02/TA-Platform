// Typed API client (ADR-0003): generated from contracts/openapi.yaml, one origin (ADR-0008).
import createClient, { type Client, type Middleware } from 'openapi-fetch';
import type { paths } from '@tahub/contracts';
import { SIGN_IN_PATH } from '../routes';

export const API_BASE_PATH = '/api/v1';

/**
 * Operations whose 401 is an answer, not a lost session, so they never redirect to sign-in:
 * `confirmSignInLink` (401 `LINK_INVALID`, FE-002 AC3) and `requestSignInLink`.
 */
const NO_REDIRECT_ON_401 = new Set(['POST /auth/sessions', 'POST /auth/sign-in-links']);

export type ApiClient = Client<paths>;

export type ApiClientOptions = {
  /** Called on a 401 from a session operation (INT-012.1x). Defaults to a full-page move to sign-in. */
  onUnauthenticated?: () => void;
  /** Origin of the app; defaults to the page's own origin (same-origin API, ADR-0008). */
  origin?: string;
};

export function redirectToSignIn(): void {
  if (typeof window === 'undefined') return;
  if (window.location.pathname === SIGN_IN_PATH) return;
  window.location.assign(SIGN_IN_PATH);
}

export function createApiClient(options: ApiClientOptions = {}): ApiClient {
  const origin = options.origin ?? globalThis.location?.origin ?? '';
  const onUnauthenticated = options.onUnauthenticated ?? redirectToSignIn;
  const client = createClient<paths>({
    baseUrl: `${origin}${API_BASE_PATH}`,
    credentials: 'same-origin',
    // Resolve fetch per call, so test interceptors installed after module load still apply.
    fetch: (request: Request) => globalThis.fetch(request),
  });
  const unauthenticated: Middleware = {
    onResponse({ request, response, schemaPath }) {
      if (response.status !== 401) return undefined;
      if (NO_REDIRECT_ON_401.has(`${request.method} ${schemaPath}`)) return undefined;
      onUnauthenticated();
      return undefined;
    },
  };
  client.use(unauthenticated);
  return client;
}

let shared: ApiClient | undefined;

/** The app-wide client (created lazily in the browser). */
export function apiClient(): ApiClient {
  shared ??= createApiClient();
  return shared;
}
