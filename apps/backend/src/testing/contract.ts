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

type ContractComponents = { schemas: Record<string, Record<string, unknown>> } & Record<
  string,
  unknown
>;

/**
 * Contract gap (change request T-024-CR1): `Talent` is `allOf: [TalentInput, {...}]` and
 * TalentInput has `additionalProperties: false`, so under JSON Schema every Talent (it has `id`,
 * `version`, ...) is invalid. For response checks, a schema used as an allOf base is inlined
 * without its `additionalProperties`; every other rule of it still applies.
 */
function openAllOfBases(components: ContractComponents): ContractComponents {
  const schemas = { ...components.schemas };
  for (const [name, s] of Object.entries(schemas)) {
    if (!Array.isArray(s.allOf)) continue;
    schemas[name] = {
      ...s,
      allOf: (s.allOf as Record<string, unknown>[]).map((part) => {
        const ref = typeof part.$ref === 'string' ? part.$ref : undefined;
        const base = ref?.startsWith('#/components/schemas/')
          ? components.schemas[ref.slice('#/components/schemas/'.length)]
          : undefined;
        if (base?.additionalProperties !== false) return part;
        const open = { ...base };
        delete open.additionalProperties;
        return open;
      }),
    };
  }
  return { ...components, schemas };
}

/**
 * The contract validator, with the $refs inside inline response schemas (e.g. the `allOf` of
 * PageMeta + items of listUsers / listPositions) made absolute, so that they resolve: the shared
 * validator compiles inline schemas under their own $id, where `#/components/...` points nowhere.
 * Component schemas are untouched; the validator resolves their refs against its root. Both are
 * gaps of contracts/src/validator.mjs (Agent 3's area), worked around here for backend tests.
 */
export function createResponseValidator(): ReturnType<typeof createValidator> {
  const doc = loadOpenApi() as Record<string, unknown>;
  // A response's own `schema: { $ref }` stays relative (the validator prefixes that one itself);
  // every $ref below it is made absolute.
  type Mode = 'outside' | 'schemaRoot' | 'inside';
  const absolute = (node: unknown, mode: Mode): unknown => {
    if (Array.isArray(node))
      return node.map((n) => absolute(n, mode === 'outside' ? mode : 'inside'));
    if (node === null || typeof node !== 'object') return node;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (k === '$ref' && mode === 'inside' && typeof v === 'string' && v.startsWith('#/'))
        out[k] = `urn:tahub:openapi${v}`;
      else
        out[k] = absolute(
          v,
          mode === 'outside' ? (k === 'schema' ? 'schemaRoot' : 'outside') : 'inside',
        );
    }
    return out;
  };
  const fixed = {
    ...doc,
    paths: absolute(doc.paths, 'outside'),
    components: openAllOfBases(doc.components as ContractComponents),
  };
  const shared = createValidator(fixed);
  return {
    schema: shared.schema,
    // The shared validator compiles an inline schema under a fixed $id and refuses to compile it
    // twice, so each inline check gets its own (cheap) validator instance.
    validateResponse: (operationId, status, body) =>
      createValidator(fixed).validateResponse(operationId, status, body),
  };
}
