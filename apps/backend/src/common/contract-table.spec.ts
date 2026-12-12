// The generated table must equal the frozen contract (regenerate: pnpm --filter @tahub/backend gen:contract).
import { contractDoc, contractEnum } from '../testing/contract.js';
import { ERROR_CODES, FAILED_REASON_CODES, OPERATIONS } from './contract.generated.js';

describe('contract.generated.ts matches contracts/openapi.yaml', () => {
  const doc = contractDoc();

  it('has the same operations with the same method, path and x-roles', () => {
    const fromContract: Record<string, unknown> = {};
    for (const [path, methods] of Object.entries(doc.paths)) {
      for (const [method, op] of Object.entries(methods)) {
        if (!op?.operationId) continue;
        fromContract[op.operationId] = { method: method.toUpperCase(), path, roles: op['x-roles'] };
      }
    }
    expect(OPERATIONS).toEqual(fromContract);
  });

  it('has the same ErrorCode and FailedReasonCode values', () => {
    expect([...ERROR_CODES]).toEqual(contractEnum('ErrorCode'));
    expect([...FAILED_REASON_CODES]).toEqual(contractEnum('FailedReasonCode'));
  });
});
