// Test parser implementations (T-062; BE-031 AC3, BE-032 AC3, BE-042; TC-061, TC-067, TC-069).
// Selected by PARSER_IMPL only; config.ts allows them only with ENABLE_TEST_HOOKS=true and never
// in staging/production (TC-143). Their drafts are synthetic constants.
import { createHash } from 'node:crypto';
import { CvParser, type CvFileInput, type ParseResult } from './cv-parser.js';

/** The fixed synthetic draft of `fixed` (and of `crash` once its crashes are used up). */
export const FIXED_RESULT: ParseResult = {
  status: 'PARSED',
  draft: {
    fullName: 'Ứng Viên Cố Định',
    contacts: [{ type: 'email', value: 'fixed.parser@example.test', isPrimary: true }],
    experiences: [],
    educations: [],
    skills: [],
    items: [],
  },
  provenance: { fullName: 'fixed parser' },
  totalPages: 1,
  pagesRead: 1,
  hasTextLayer: null,
};

/** `fixed`: every file parses to the same synthetic draft at once. */
export class FixedParser extends CvParser {
  readonly name = 'fixed';
  parse(): Promise<ParseResult> {
    return Promise.resolve(structuredClone(FIXED_RESULT));
  }
}

/** `hang`: never finishes, so the 5-minute stuck rule ends the item (TC-067). */
export class HangParser extends CvParser {
  readonly name = 'hang';
  parse(): Promise<ParseResult> {
    return new Promise<ParseResult>(() => undefined);
  }
}

/** Thrown by `crash`: an unexpected error (retried, then PARSER_ERROR), never a file verdict. */
export class InjectedCrash extends Error {
  constructor() {
    super('injected parser crash');
    this.name = 'InjectedCrash';
  }
}

/**
 * `crash`: throws an unexpected error. With PARSER_CRASH_TIMES = n > 0 only the first n parses of
 * each file crash and later ones return the fixed draft (TC-069: two crashes, then success);
 * 0 = always crash (TC-069: three crashes → PARSER_ERROR).
 */
export class CrashParser extends CvParser {
  readonly name = 'crash';
  private readonly seen = new Map<string, number>();

  constructor(private readonly times: number) {
    super();
  }

  parse(file: CvFileInput): Promise<ParseResult> {
    const key = createHash('sha256').update(file.bytes).digest('hex');
    const n = (this.seen.get(key) ?? 0) + 1;
    this.seen.set(key, n);
    if (this.times === 0 || n <= this.times) return Promise.reject(new InjectedCrash());
    return Promise.resolve(structuredClone(FIXED_RESULT));
  }
}
