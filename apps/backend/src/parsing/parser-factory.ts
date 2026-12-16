// PARSER_IMPL → CvParser (BE-031 AC3). `rules` is the RulesParser (T-038); `hang`, `crash` and
// `fixed` are the test parsers of T-062 (config.ts allows them only with ENABLE_TEST_HOOKS).
import type { AppConfig } from '../config/config.js';
import { CvParser, type ParseResult } from './cv-parser.js';

/** Placeholder until T-038 lands: every job fails as a parser error (retried, then PARSER_ERROR). */
class UnavailableParser extends CvParser {
  constructor(readonly name: string) {
    super();
  }
  parse(): Promise<ParseResult> {
    return Promise.reject(new Error(`parser ${this.name} is not available`));
  }
}

export function createParser(config: Pick<AppConfig, 'parserImpl'>): CvParser {
  return new UnavailableParser(config.parserImpl);
}
