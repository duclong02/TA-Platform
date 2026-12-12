// One-origin edge Worker (ADR-0008). Static files are served by Workers static assets without
// running this script; only `/api/*` runs it (`run_worker_first`, wrangler.jsonc). It forwards to
// the Cloud Run API with the proxy secret and the real client IP, and returns the answer unchanged
// apart from `Cache-Control: no-store`. It logs method, route template, status, duration and
// request id only: never the URL, query, headers or body (TC-113).
import { API_PREFIX, INTERNAL_PREFIX, routeTemplate } from './routes';

export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  /** Origin of the `tahub-api` Cloud Run service, e.g. https://tahub-api-stg-….run.app */
  API_ORIGIN: string;
  /** Shared secret sent as `X-Proxy-Auth` (Worker secret; same value in the backend's secret file). */
  PROXY_AUTH_SECRET: string;
}

export type LogLine = {
  method: string;
  route: string;
  status: number;
  durationMs: number;
  requestId: string;
};

export type Deps = {
  fetch: (request: Request) => Promise<Response>;
  log: (line: LogLine) => void;
  now: () => number;
  newId: () => string;
};

/** Headers a browser must never be able to set for the backend (ADR-0008 §2). */
export const STRIPPED_REQUEST_HEADERS = [
  'x-client-ip',
  'x-proxy-auth',
  'x-real-ip',
  'x-forwarded-for',
] as const;

const KNOWN_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const REQUEST_ID = /^[A-Za-z0-9._-]{8,128}$/;
const RETRY_AFTER_SECONDS = '60';

function errorResponse(
  status: number,
  body: Record<string, unknown>,
  requestId: string,
  extra: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify({ ...body, requestId }), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Request-Id': requestId,
      ...extra,
    },
  });
}

export async function handleRequest(request: Request, env: Env, deps: Deps): Promise<Response> {
  const url = new URL(request.url);
  const started = deps.now();
  const incomingId = request.headers.get('x-request-id');
  const requestId = incomingId && REQUEST_ID.test(incomingId) ? incomingId : deps.newId();
  const method = KNOWN_METHODS.has(request.method) ? request.method : 'OTHER';
  const isApi = url.pathname === '/api' || url.pathname.startsWith('/api/');
  const route = isApi ? routeTemplate(url.pathname) : 'static-fallback';
  const finish = (response: Response): Response => {
    deps.log({
      method,
      route,
      status: response.status,
      durationMs: deps.now() - started,
      requestId,
    });
    return response;
  };

  if (!isApi) {
    // Not reached with the wrangler.jsonc routing (static files never run the script). Kept, and
    // logged as `static-fallback`, so a config slip still serves the app and shows in the logs.
    return finish(await env.ASSETS.fetch(request));
  }

  if (url.pathname.startsWith(`${API_PREFIX}${INTERNAL_PREFIX}`)) {
    return finish(
      errorResponse(
        404,
        { code: 'NOT_FOUND', message_vi: 'Không tìm thấy.', message_en: 'Not found.' },
        requestId,
      ),
    );
  }
  if (!env.API_ORIGIN || !env.PROXY_AUTH_SECRET) {
    // Fail closed: never forward without the proxy secret.
    return finish(
      errorResponse(
        500,
        {
          code: 'INTERNAL_ERROR',
          message_vi: 'Lỗi cấu hình máy chủ.',
          message_en: 'Server configuration error.',
        },
        requestId,
      ),
    );
  }

  const headers = new Headers(request.headers);
  for (const name of STRIPPED_REQUEST_HEADERS) headers.delete(name);
  headers.delete('host');
  const clientIp = request.headers.get('cf-connecting-ip');
  if (clientIp) headers.set('x-client-ip', clientIp);
  headers.set('x-request-id', requestId);
  headers.set('x-proxy-auth', env.PROXY_AUTH_SECRET);

  const target = new URL(url.pathname + url.search, env.API_ORIGIN);
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  const init: RequestInit & { duplex?: 'half' } = {
    method: request.method,
    headers,
    redirect: 'manual',
    body: hasBody ? request.body : null,
  };
  if (hasBody && request.body) init.duplex = 'half';

  let upstream: Response;
  try {
    upstream = await deps.fetch(new Request(target, init));
  } catch {
    return finish(
      errorResponse(
        503,
        {
          code: 'SERVICE_UNAVAILABLE',
          message_vi: 'Dịch vụ tạm thời không khả dụng, vui lòng thử lại sau một phút.',
          message_en: 'Service temporarily unavailable, please try again in a minute.',
          details: { retryable: true },
        },
        requestId,
        { 'Retry-After': RETRY_AFTER_SECONDS },
      ),
    );
  }

  // Same status, body and headers (incl. every Set-Cookie and a 3xx Location), never cached.
  const responseHeaders = new Headers(upstream.headers);
  responseHeaders.set('Cache-Control', 'no-store');
  return finish(
    new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    }),
  );
}

export function workerDeps(): Deps {
  return {
    fetch: (request) => fetch(request),
    log: (line) => console.log(JSON.stringify(line)),
    now: () => Date.now(),
    newId: () => crypto.randomUUID(),
  };
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handleRequest(request, env, workerDeps());
  },
};
