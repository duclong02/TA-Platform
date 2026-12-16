// POST /internal/parse-jobs (runParseJob, INT-006.5). Worker role only (RolesGuard: INTERNAL is
// authenticated by Cloud Run IAM in front of the worker, ADR-0009). 200 = done or nothing to do;
// 500 = transient failure, Cloud Tasks retries (at most 3 attempts in total).
import { Body, Controller, Headers, HttpCode, Inject, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Operation } from '../common/auth/operation.decorator.js';
import { Checker, objectBody, uuidParam } from '../common/validation.js';
import { ParseJobService } from './parse-job.service.js';

@Controller()
export class ParseJobController {
  constructor(@Inject(ParseJobService) private readonly jobs: ParseJobService) {}

  @Operation('runParseJob')
  @HttpCode(200)
  async run(
    @Body() body: unknown,
    @Headers('x-cloudtasks-taskretrycount') retryHeader: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const c = new Checker();
    const b = objectBody(c, body, ['parseItemId']);
    c.done();
    const id = uuidParam('parseItemId', b.parseItemId);
    // Informational only (the header is not authenticated); the database counts attempts.
    const retryCount = /^\d{1,3}$/.test(retryHeader ?? '') ? Number(retryHeader) : 0;
    const outcome = await this.jobs.run(id, retryCount);
    if (outcome === 'retry') res.status(500);
  }
}
