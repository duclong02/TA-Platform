// T-075 / TC-116: what the HTTP/2 front passes on to the stack.
import { describe, expect, it } from 'vitest';
import { requestHeaders, responseHeaders } from './lhci-h2-front.mjs';

const site = { front: 'https://localhost:2', app: 'https://localhost:1' };

describe('headers through the HTTP/2 front', () => {
  it('drops the HTTP/2 pseudo headers and names the stack as host', () => {
    expect(
      requestHeaders(
        { ':method': 'GET', ':path': '/x', ':authority': 'localhost:2', a: '1' },
        site,
      ),
    ).toEqual({ a: '1', host: 'localhost:1' });
  });

  it("presents the front's own origin as the app's, so writes pass the Origin check", () => {
    expect(requestHeaders({ origin: site.front }, site).origin).toBe(site.app);
  });

  it('leaves any other origin as it is', () => {
    expect(requestHeaders({ origin: 'https://evil.example.test' }, site).origin).toBe(
      'https://evil.example.test',
    );
  });

  it('does not copy the connection headers that HTTP/2 forbids', () => {
    expect(
      responseHeaders(200, {
        connection: 'keep-alive',
        'keep-alive': 'timeout=5',
        'transfer-encoding': 'chunked',
        'content-encoding': 'gzip',
      }),
    ).toEqual({ ':status': 200, 'content-encoding': 'gzip' });
  });
});
