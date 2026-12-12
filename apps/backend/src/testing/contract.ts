import { loadOpenApi } from '@tahub/contracts/validator';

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
