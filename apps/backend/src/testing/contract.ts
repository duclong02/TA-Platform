import { createValidator, loadOpenApi } from '@tahub/contracts/validator';

export interface ContractOperation {
  operationId?: string;
  'x-roles'?: string[];
}

export interface ContractDoc {
  paths: Record<string, Record<string, ContractOperation>>;
  components: { schemas: Record<string, { enum?: string[] }> };
}

/** contracts/openapi.yaml with the few fields the backend tests read, typed. */
export function contractDoc(): ContractDoc {
  return loadOpenApi() as unknown as ContractDoc;
}

export function contractEnum(schema: string): string[] {
  const values = contractDoc().components.schemas[schema]?.enum;
  if (!values) throw new Error(`contract schema ${schema} has no enum`);
  return values;
}

/**
 * The contract response validator. Contract 1.0.1 (CR1) made Talent valid under JSON Schema and
 * the shared validator now compiles inline response schemas with nested component $refs, and the
 * same response twice, so the backend no longer patches the document.
 */
export function createResponseValidator(): ReturnType<typeof createValidator> {
  return createValidator();
}
