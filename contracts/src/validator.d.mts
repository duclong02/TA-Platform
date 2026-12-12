import type { ValidateFunction } from 'ajv';

export const openapiPath: string;
export function loadOpenApi(path?: string): Record<string, unknown>;
export function createValidator(doc?: Record<string, unknown>): {
  schema(name: string): ValidateFunction;
  validateResponse(
    operationId: string,
    status: number | string,
    body: unknown,
  ): { valid: boolean; errors: unknown[] };
};
