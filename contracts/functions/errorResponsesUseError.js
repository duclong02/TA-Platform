// Spectral custom function: every 4xx/5xx response of an operation is the shared `Error` schema,
// and every 503 declares a required Retry-After header (TC-096, round 3).
const ERROR_REF = '#/components/schemas/Error';

function jsonSchemaRef(response) {
  const json = response?.content?.['application/json'];
  return json?.schema?.$ref;
}

export default function errorResponsesUseError(operation, _opts, context) {
  if (operation?.['x-internal'] === true) return [];
  const responses = operation?.responses;
  const results = [];
  const doc = context.document.data;
  for (const [status, raw] of Object.entries(responses ?? {})) {
    if (!/^[45]\d\d$/.test(status)) continue;
    let response = raw;
    if (raw?.$ref) {
      const m = /^#\/components\/responses\/(.+)$/.exec(raw.$ref);
      response = m ? doc?.components?.responses?.[m[1]] : undefined;
      if (!response) {
        results.push({
          message: `${status}: unresolvable response $ref ${raw.$ref}`,
          path: [...context.path, 'responses', status],
        });
        continue;
      }
    }
    if (jsonSchemaRef(response) !== ERROR_REF) {
      results.push({
        message: `${status}: error response must use ${ERROR_REF}`,
        path: [...context.path, 'responses', status],
      });
    }
    if (status === '503') {
      const h = response?.headers?.['Retry-After'];
      if (!h || h.required !== true) {
        results.push({
          message: '503: Retry-After header must be declared and required',
          path: [...context.path, 'responses', status],
        });
      }
    }
  }
  return results;
}
