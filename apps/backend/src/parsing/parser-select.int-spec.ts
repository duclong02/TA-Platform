// TC-061 (BE-031 AC3): the parser implementation is chosen by configuration only. PARSER_IMPL=rules
// (default) gives the RulesParser in both roles; an unknown value stops start-up naming the
// setting; the test parsers (hang/crash/fixed, T-062) need ENABLE_TEST_HOOKS and are refused in
// staging/production (config, TC-143).
import { loadConfig } from '../config/config.js';
import { boot } from '../testing/boot.js';
import { CvParser } from './cv-parser.js';
import { createParser } from './parser-factory.js';
import { RulesParser } from './rules-parser.js';

const url = process.env.INT_DATABASE_URL as string;
const provinces = { list: async () => [] };

describe('parser selection (TC-061)', () => {
  it.each(['api', 'worker'])('PARSER_IMPL unset or rules → RulesParser (%s role)', async (role) => {
    for (const env of [{ ROLE: role }, { ROLE: role, PARSER_IMPL: 'rules' }]) {
      const b = await boot({ env, secrets: { databaseUrl: url } });
      try {
        expect(b.app.get(CvParser)).toBeInstanceOf(RulesParser);
      } finally {
        await b.close();
      }
    }
  });

  it('the implementation follows the configuration value, with no code change', () => {
    expect(createParser({ parserImpl: 'rules' }, provinces)).toBeInstanceOf(RulesParser);
    const test = createParser(
      loadConfig({ APP_ENV: 'ci', ENABLE_TEST_HOOKS: 'true', PARSER_IMPL: 'crash' }),
      provinces,
    );
    expect(test).not.toBeInstanceOf(RulesParser);
    expect(test.name).toBe('crash');
  });

  it('an unknown value fails start-up with a message naming PARSER_IMPL', () => {
    expect(() => loadConfig({ APP_ENV: 'ci', PARSER_IMPL: 'ai-magic' })).toThrow(/PARSER_IMPL/);
    expect(() => loadConfig({ APP_ENV: 'ci', PARSER_IMPL: 'hang' })).toThrow(/ENABLE_TEST_HOOKS/);
  });
});
