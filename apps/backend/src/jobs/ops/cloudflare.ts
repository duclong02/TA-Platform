// Requests of the account's Workers between two instants (the Free plan allows 100,000 a day,
// reset at 00:00 UTC; plan T-070 alerts at 80,000).
// https://developers.cloudflare.com/analytics/graphql-api/tutorials/querying-workers-metrics/
// The token has Account Analytics: Read only.
import { getJson, SourceError } from './source-error.js';

const QUERY = `query WorkersRequests($accountTag: string, $from: string, $to: string) {
  viewer {
    accounts(filter: { accountTag: $accountTag }) {
      workersInvocationsAdaptive(limit: 1, filter: { datetime_geq: $from, datetime_leq: $to }) {
        sum { requests }
      }
    }
  }
}`;

export async function workersRequests(o: {
  fetch: typeof fetch;
  baseUrl: string;
  accountId: string;
  token: string;
  from: Date;
  to: Date;
}): Promise<number> {
  const body = (await getJson(o.fetch, `${o.baseUrl}/graphql`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${o.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: QUERY,
      variables: {
        accountTag: o.accountId,
        from: o.from.toISOString(),
        to: o.to.toISOString(),
      },
    }),
  })) as {
    errors?: unknown[] | null;
    data?: {
      viewer?: {
        accounts?: { workersInvocationsAdaptive?: { sum?: { requests?: number } }[] }[];
      };
    } | null;
  };
  if (body.errors?.length) throw new SourceError('graphql');
  const rows = body.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive;
  if (!rows) throw new SourceError('unusable');
  if (rows.length === 0) return 0;
  const requests = rows[0]?.sum?.requests;
  if (typeof requests !== 'number') throw new SourceError('unusable');
  return requests;
}
