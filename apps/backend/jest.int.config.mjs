// Backend integration tests (T-006): real Postgres, migrations applied to a fresh database per run.
// Run: pnpm --filter @tahub/backend test:int [-- <pattern>]   (needs `pnpm db:up` or another Postgres)
import base from './jest.config.mjs';

export default {
  ...base,
  testRegex: '.*\\.int-spec\\.ts$',
  globalSetup: '<rootDir>/../test-int/global-setup.mjs',
  globalTeardown: '<rootDir>/../test-int/global-teardown.mjs',
  testTimeout: 30_000,
};
