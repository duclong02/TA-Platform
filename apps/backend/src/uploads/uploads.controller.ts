// createCvUpload / completeCvUpload routes (T-034, INT-006.2/.4). [ADMIN, RECRUITER].
// Structure only is VALIDATION_FAILED (missing fields, wrong JSON types, sizeBytes < 1, more than
// 50 files); the type, size and page rules answer their own codes in UploadsService (G2-19).
import { Body, Controller, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { RequestWithSession } from '../common/auth/roles.guard.js';
import { Operation } from '../common/auth/operation.decorator.js';
import { Checker, integer, isObject, objectBody, oneOf, uuidParam } from '../common/validation.js';
import { UploadsService, type CreateUploadInput } from './uploads.service.js';

const actor = (req: RequestWithSession): string => (req.principal as { userId: string }).userId;
const KINDS = ['document', 'photos'] as const;
const SOURCES = ['job_portal', 'email', 'form', 'other'] as const;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g;

@Controller()
export class UploadsController {
  constructor(@Inject(UploadsService) private readonly uploads: UploadsService) {}

  @Operation('createCvUpload')
  @HttpCode(201)
  create(@Req() req: RequestWithSession, @Body() body: unknown) {
    const c = new Checker();
    const b = objectBody(c, body, ['kind', 'files', 'consentSource']);
    const kind = oneOf(c, 'kind', b.kind, KINDS);
    const consentSource = oneOf(c, 'consentSource', b.consentSource, SOURCES);
    const files: CreateUploadInput['files'] = [];
    if (!Array.isArray(b.files)) c.fail('files', b.files === undefined ? 'required' : 'array');
    else if (b.files.length < 1) c.fail('files', 'min_items');
    else if (b.files.length > 50) c.fail('files', 'max_items');
    else
      b.files.forEach((f: unknown, i: number) => {
        const p = `files[${i}]`;
        if (!isObject(f)) return c.fail(p, 'object');
        objectBody(c, f, ['fileName', 'mimeType', 'sizeBytes']);
        for (const k of Object.keys(f))
          if (!['fileName', 'mimeType', 'sizeBytes'].includes(k)) return;
        if (typeof f.fileName !== 'string')
          return c.fail(`${p}.fileName`, f.fileName === undefined ? 'required' : 'string');
        if (f.fileName.length > 255) return c.fail(`${p}.fileName`, 'too_long');
        if (typeof f.mimeType !== 'string')
          return c.fail(`${p}.mimeType`, f.mimeType === undefined ? 'required' : 'string');
        if (f.mimeType.length > 127) return c.fail(`${p}.mimeType`, 'too_long');
        const size = integer(c, `${p}.sizeBytes`, f.sizeBytes, { min: 1 });
        if (size === undefined) return;
        // Display only, never a storage key: control and bidi-override characters dropped.
        files.push({
          fileName: f.fileName.normalize('NFC').replace(CONTROL, ''),
          mimeType: f.mimeType,
          sizeBytes: size,
        });
      });
    c.done();
    return this.uploads.create(actor(req), {
      kind: kind as CreateUploadInput['kind'],
      consentSource: consentSource as CreateUploadInput['consentSource'],
      files,
    });
  }

  /** 202 new PROCESSING item; 200 DUPLICATE_FILE (contract). */
  @Operation('completeCvUpload')
  async complete(
    @Req() req: RequestWithSession,
    @Param('uploadId') uploadId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const id = uuidParam('uploadId', uploadId);
    const r = await this.uploads.complete(actor(req), id);
    res.status(r.status);
    return r.body;
  }
}
