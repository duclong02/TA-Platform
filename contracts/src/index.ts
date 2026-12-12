export type * from '../generated/index.js';
import type { operations } from '../generated/index.js';

/** JSON request body of an operation, by operationId (for API clients and MSW handlers). */
export type RequestBody<Op extends keyof operations> = operations[Op] extends {
  requestBody: { content: { 'application/json': infer B } };
}
  ? B
  : never;

/** JSON response body of an operation for a status code, by operationId (typed MSW handlers: `HttpResponse.json<ResponseBody<'listTalents', 200>>(...)`). */
export type ResponseBody<
  Op extends keyof operations,
  Status extends number,
> = operations[Op] extends {
  responses: infer R;
}
  ? Status extends keyof R
    ? R[Status] extends { content: { 'application/json': infer B } }
      ? B
      : never
    : never
  : never;

/** Query parameters of an operation, by operationId. */
export type QueryParams<Op extends keyof operations> = operations[Op] extends {
  parameters: { query?: infer Q };
}
  ? NonNullable<Q>
  : never;
