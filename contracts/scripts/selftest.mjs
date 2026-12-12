// pnpm contract:selftest (T-003, TC-096): the Error schema accepts every example, one per ErrorCode,
// and rejects the negative cases; plus the round-3 structural assertions.
import { createValidator, loadOpenApi } from '../src/validator.mjs';

const doc = loadOpenApi();
const v = createValidator(doc);
const failures = [];
let checks = 0;
const check = (name, ok, detail) => {
  checks += 1;
  if (!ok) failures.push(`${name}${detail ? `: ${detail}` : ''}`);
};

const error = v.schema('Error');
const examples = doc.components.schemas.Error.examples ?? [];
const codes = doc.components.schemas.ErrorCode.enum;

// 1. every example is valid, and every code has one
examples.forEach((ex, i) => {
  check(
    `Error.examples[${i}] (${ex.code}) is valid`,
    error(ex) === true,
    JSON.stringify(error.errors),
  );
});
for (const code of codes) {
  check(
    `ErrorCode ${code} has an example`,
    examples.some((e) => e.code === code),
  );
}
check(
  'exactly the declared codes are exemplified',
  examples.every((e) => codes.includes(e.code)),
);

// 2. negative cases are rejected
const base = { message_vi: 'x', message_en: 'x' };
const negatives = {
  'VALIDATION_FAILED without details': { code: 'VALIDATION_FAILED', ...base },
  'VALIDATION_FAILED with empty fields': {
    code: 'VALIDATION_FAILED',
    ...base,
    details: { fields: [] },
  },
  'VERSION_CONFLICT with validation details': {
    code: 'VERSION_CONFLICT',
    ...base,
    details: { fields: [{ path: 'a', rule: 'b' }] },
  },
  'VERSION_CONFLICT without details': { code: 'VERSION_CONFLICT', ...base },
  'DUPLICATE_DECISION_REQUIRED without details': { code: 'DUPLICATE_DECISION_REQUIRED', ...base },
  'DUPLICATE_DECISION_REQUIRED with empty matches': {
    code: 'DUPLICATE_DECISION_REQUIRED',
    ...base,
    details: { matches: [] },
  },
  'SERVICE_UNAVAILABLE without details': { code: 'SERVICE_UNAVAILABLE', ...base },
  'IMAGE_TOO_LARGE without megapixels': {
    code: 'IMAGE_TOO_LARGE',
    ...base,
    details: { photoIndex: 1 },
  },
  'IMAGE_TOO_LARGE without details': { code: 'IMAGE_TOO_LARGE', ...base },
  'unknown code': { code: 'NOPE', ...base },
  'missing message_vi': { code: 'NOT_FOUND', message_en: 'x' },
};
for (const [name, body] of Object.entries(negatives)) {
  check(`rejected: ${name}`, error(body) === false);
}
check(
  'ErrorDetailsDuplicates rejects empty matches',
  v.schema('ErrorDetailsDuplicates')({ matches: [] }) === false,
);

// 3. round-3 structural assertions from TC-096
const ops = Object.values(doc.paths).flatMap((m) => Object.values(m).filter((o) => o?.operationId));
for (const [name, resp] of Object.entries(doc.components.responses ?? {})) {
  if (/ServiceUnavailable/.test(name)) {
    check(
      `components.responses.${name} requires Retry-After`,
      resp.headers?.['Retry-After']?.required === true,
    );
  }
}
for (const op of ops) {
  const r503 = op.responses?.['503'];
  if (r503 && !r503.$ref)
    check(
      `${op.operationId} inline 503 requires Retry-After`,
      r503.headers?.['Retry-After']?.required === true,
    );
}
for (const name of ['ParseItem', 'ParseItemSummary']) {
  const s = doc.components.schemas[name];
  for (const f of ['pagesRead', 'totalPages']) {
    check(`${name}.${f} is required`, s.required?.includes(f));
  }
}
const maint = ops.find((o) => o.operationId === 'runMaintenance');
const maintProps =
  maint?.responses?.['200']?.content?.['application/json']?.schema?.properties ?? {};
check('runMaintenance 200 has no alertsSent', maint && !('alertsSent' in maintProps));

// 4. every operation has x-roles (TC-106 / TC-119 from the contract side)
for (const op of ops)
  check(`${op.operationId} has x-roles`, Array.isArray(op['x-roles']) && op['x-roles'].length > 0);

if (failures.length) {
  console.error(`contract:selftest FAILED (${failures.length} of ${checks} checks)`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(
  `contract:selftest ok: ${checks} checks, ${examples.length} Error examples valid, ${Object.keys(negatives).length} negatives rejected`,
);
