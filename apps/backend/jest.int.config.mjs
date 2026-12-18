// Backend integration tests (T-006): real Postgres, migrations applied to a fresh database per run.
// Run: pnpm --filter @tahub/backend test:int [-- <pattern>]   (needs `pnpm db:up` or another Postgres)
// Evidence: besides the console, a JUnit XML report at <repo>/test-results/junit/backend-int.xml,
// read by `pnpm workflow-graph` (TC ids in describe/it titles; the only evidence for server-only
// flow steps such as INT-006.5 and its PARSED / FAILED branches).
import { URL, fileURLToPath } from 'node:url';
import base from './jest.config.mjs';

const junitDir = fileURLToPath(new URL('../../test-results/junit', import.meta.url));

export default {
  ...base,
  testRegex: '.*\\.int-spec\\.ts$',
  globalSetup: '<rootDir>/../test-int/global-setup.mjs',
  globalTeardown: '<rootDir>/../test-int/global-teardown.mjs',
  testTimeout: 30_000,
  reporters: [
    'default',
    [
      'jest-junit',
      {
        outputDirectory: junitDir,
        outputName: 'backend-int.xml',
        suiteName: 'backend integration',
        classNameTemplate: '{classname}',
        titleTemplate: '{title}',
        ancestorSeparator: ' › ',
        addFileAttribute: 'true',
        reportTestSuiteErrors: 'true',
      },
    ],
  ],
};
