import { URL } from 'node:url';
// ajv 2020-12 validator helper for the OpenAPI document (T-003, TC-096).
// Used by the contract self-test and, later, by backend integration tests to check responses.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { parse } from 'yaml';

export const openapiPath = fileURLToPath(new URL('../openapi.yaml', import.meta.url));

export function loadOpenApi(path = openapiPath) {
  return parse(readFileSync(path, 'utf8'));
}

/**
 * Build a validator over the document's component schemas.
 * @param {object} [doc] parsed OpenAPI document (default: contracts/openapi.yaml)
 * @returns {{ schema(name: string): import('ajv').ValidateFunction, validateResponse(operationId: string, status: number|string, body: unknown): { valid: boolean, errors: unknown[] } }}
 */
export function createValidator(doc = loadOpenApi()) {
  // strict:false because OpenAPI schemas carry annotation keywords (`example`, `x-*`).
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  const add = addFormats.default ?? addFormats;
  add(ajv);
  const root = 'urn:tahub:openapi';
  ajv.addSchema({ $id: root, components: doc.components });
  const cache = new Map();

  const compile = (ref) => {
    if (!cache.has(ref)) cache.set(ref, ajv.compile({ $ref: `${root}${ref}` }));
    return cache.get(ref);
  };
  const resolve = (node) => {
    let cur = node;
    while (cur && cur.$ref) {
      const name = cur.$ref.split('/').pop();
      const section = cur.$ref.split('/')[2];
      cur = doc.components[section][name];
    }
    return cur;
  };

  return {
    schema: (name) => compile(`#/components/schemas/${name}`),
    validateResponse(operationId, status, body) {
      for (const methods of Object.values(doc.paths)) {
        for (const op of Object.values(methods)) {
          if (op?.operationId !== operationId) continue;
          const response = resolve(op.responses?.[String(status)]);
          const schema = response?.content?.['application/json']?.schema;
          if (!schema)
            return {
              valid: false,
              errors: [{ message: `no JSON schema for ${operationId} ${status}` }],
            };
          const validate = ajv.compile(
            schema.$ref
              ? { $ref: `${root}${schema.$ref}` }
              : { $id: `urn:tahub:op:${operationId}:${status}`, ...schema, components: undefined },
          );
          const valid = validate(body);
          return { valid, errors: validate.errors ?? [] };
        }
      }
      return { valid: false, errors: [{ message: `unknown operationId ${operationId}` }] };
    },
  };
}
