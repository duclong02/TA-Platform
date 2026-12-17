// PARSER_IMPL → CvParser (BE-031 AC3, TC-061): the implementation is chosen by configuration only.
// `rules` is the RulesParser (T-038). `hang`, `crash` and `fixed` are the test parsers of T-062
// (config.ts allows them only with ENABLE_TEST_HOOKS, never in staging/production).
import type { AppConfig } from '../config/config.js';
import type { CvParser } from './cv-parser.js';
import { RulesParser, type ProvinceDirectory } from './rules-parser.js';
import { CrashParser, FixedParser, HangParser } from './test-parsers.js';

export function createParser(
  config: Pick<AppConfig, 'parserImpl'> & Partial<Pick<AppConfig, 'parserCrashTimes'>>,
  provinces: ProvinceDirectory,
): CvParser {
  switch (config.parserImpl) {
    case 'rules':
      return new RulesParser(provinces);
    case 'fixed':
      return new FixedParser();
    case 'hang':
      return new HangParser();
    case 'crash':
      return new CrashParser(config.parserCrashTimes ?? 0);
  }
}
