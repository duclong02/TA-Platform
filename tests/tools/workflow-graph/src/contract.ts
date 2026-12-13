import { parse } from 'yaml';
import type { Contract, Operation, Problem, RecordedCall } from './model.ts';

const METHODS = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options', 'trace'] as const;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Reads the operations of an OpenAPI document (the frozen `contracts/openapi.yaml`). */
export function parseContract(text: string, problems: Problem[] = []): Contract {
  let doc: unknown;
  try {
    doc = parse(text);
  } catch (err) {
    problems.push({
      rule: 'contract',
      detail: `openapi.yaml: YAML error: ${(err as Error).message}`,
    });
    return { basePath: '', operations: [] };
  }
  if (!isRecord(doc) || !isRecord(doc.paths)) {
    problems.push({ rule: 'contract', detail: 'openapi.yaml has no `paths` object' });
    return { basePath: '', operations: [] };
  }
  const servers = Array.isArray(doc.servers) ? doc.servers : [];
  const first: unknown = servers[0];
  const rawBase = isRecord(first) && typeof first.url === 'string' ? first.url : '';
  const basePath = rawBase.replace(/^[a-z]+:\/\/[^/]+/i, '').replace(/\/+$/, '');
  const operations: Operation[] = [];
  for (const path of Object.keys(doc.paths).sort()) {
    const item = doc.paths[path];
    if (!isRecord(item)) continue;
    for (const method of METHODS) {
      const op = item[method];
      if (!isRecord(op)) continue;
      if (typeof op.operationId !== 'string' || op.operationId === '') {
        problems.push({
          rule: 'contract',
          detail: `${method.toUpperCase()} ${path} has no operationId`,
        });
        continue;
      }
      const steps = op['x-flow-steps'];
      const roles = op['x-roles'];
      operations.push({
        operationId: op.operationId,
        method: method.toUpperCase(),
        path,
        internal: op['x-internal'] === true,
        flowSteps: Array.isArray(steps)
          ? steps.filter((s): s is string => typeof s === 'string')
          : [],
        roles: Array.isArray(roles) ? roles.map(String) : undefined,
      });
    }
  }
  operations.sort((a, b) =>
    a.operationId < b.operationId ? -1 : a.operationId > b.operationId ? 1 : 0,
  );
  return { basePath, operations };
}

interface CompiledRoute {
  op: Operation;
  regex: RegExp;
  params: number;
  literalLength: number;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface OperationMatch {
  operationId: string | null;
  internal: boolean;
}

/**
 * Maps method + URL to a contract `operationId`. A literal path segment wins over a
 * template parameter (`POST /talents/search` before `/talents/{talentId}`).
 */
export class OperationMatcher {
  readonly basePath: string;
  private readonly routes: CompiledRoute[];
  private readonly byId: Map<string, Operation>;

  constructor(contract: Contract) {
    this.basePath = contract.basePath;
    this.byId = new Map(contract.operations.map((o) => [o.operationId, o]));
    this.routes = contract.operations
      .map((op) => {
        const parts = op.path.split(/(\{[^}]+\})/).filter((p) => p !== '');
        let params = 0;
        let literalLength = 0;
        const source = parts
          .map((p) => {
            if (p.startsWith('{')) {
              params++;
              return '[^/]+';
            }
            literalLength += p.length;
            return escapeRegex(p);
          })
          .join('');
        return { op, regex: new RegExp(`^${source}/?$`), params, literalLength };
      })
      .sort((a, b) => a.params - b.params || b.literalLength - a.literalLength);
  }

  operation(operationId: string): Operation | undefined {
    return this.byId.get(operationId);
  }

  /** `null` when the URL is not an API call (static asset, signed storage URL, other origin path). */
  match(method: string, url: string): OperationMatch | null {
    let pathname: string;
    try {
      pathname = new URL(url, 'http://flow-step.invalid').pathname;
    } catch {
      return null;
    }
    const base = this.basePath;
    if (base !== '' && pathname !== base && !pathname.startsWith(`${base}/`)) return null;
    const rest = base === '' ? pathname : pathname.slice(base.length) || '/';
    const m = method.toUpperCase();
    for (const r of this.routes) {
      if (r.op.method === m && r.regex.test(rest)) {
        return { operationId: r.op.operationId, internal: r.op.internal };
      }
    }
    return { operationId: null, internal: false };
  }

  /** The call as it is written to a trace file (path without origin or query). */
  toCall(method: string, url: string): RecordedCall | null {
    const hit = this.match(method, url);
    if (hit === null) return null;
    const pathname = new URL(url, 'http://flow-step.invalid').pathname;
    return { method: method.toUpperCase(), path: pathname, operationId: hit.operationId };
  }
}
