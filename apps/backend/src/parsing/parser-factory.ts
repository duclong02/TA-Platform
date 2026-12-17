// PARSER_IMPL → CvParser (BE-031 AC3, TC-061): the implementation is chosen by configuration only.
// `rules` is the RulesParser (T-038). `hang`, `crash` and `fixed` are the test parsers of T-062
// (config.ts allows them only with ENABLE_TEST_HOOKS, never in staging/production).
import type { AppConfig } from '../config/config.js';
import { CvParser, type ParseResult } from './cv-parser.js';
import { RulesParser, type ProvinceDirectory } from './rules-parser.js';

/** Until T-062 lands, a test parser value fails every job as a parser error (retried, then PARSER_ERROR). */
class NotYetAvailableParser extends CvParser {
  constructor(readonly name: string) {
    super();
  }
  parse(): Promise<ParseResult> {
    return Promise.reject(new Error(`parser ${this.name} is not available yet (T-062)`));
  }
}

export function createParser(
  config: Pick<AppConfig, 'parserImpl'>,
  provinces: ProvinceDirectory,
): CvParser {
  if (config.parserImpl === 'rules') return new RulesParser(provinces);
  return new NotYetAvailableParser(config.parserImpl);
}
