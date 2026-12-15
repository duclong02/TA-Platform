// T-026 routes (contract operations listPositions, upsertPosition, listValueLists,
// updateValueList, listProvinces). Roles come from x-roles (Recruiter -> 403 on the Admin
// operations, BE-003 AC1); request shapes are checked here against the contract schemas.
import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { RequestWithSession } from '../common/auth/roles.guard.js';
import { Operation } from '../common/auth/operation.decorator.js';
import {
  Checker,
  integer,
  isObject,
  objectBody,
  oneOf,
  text,
  uuidParam,
} from '../common/validation.js';
import { AppError } from '../common/errors/app-error.js';
import {
  CatalogueService,
  type PositionDto,
  type ValueListDto,
  type ValueListItemInput,
  type ValueListKind,
} from './catalogue.service.js';

const actor = (req: RequestWithSession): string => (req.principal as { userId: string }).userId;
const KINDS: readonly ValueListKind[] = ['status', 'channel'];
const VALUE_CODE = /^[A-Z][A-Z0-9_]{0,39}$/;

@Controller()
export class CatalogueController {
  constructor(@Inject(CatalogueService) private readonly catalogue: CatalogueService) {}

  /** INT-010.1. [ADMIN, RECRUITER]. `q` is catalogue text only, so it may be in the URL. */
  @Operation('listPositions')
  listPositions(@Query() query: Record<string, unknown>) {
    const c = new Checker();
    for (const k of Object.keys(query))
      if (!['q', 'page', 'pageSize'].includes(k)) c.fail(k, 'unknown_parameter');
    const q = text(c, 'q', query.q, 0, 100, false);
    const page = integer(c, 'page', query.page, { min: 1, fallback: 1, fromQuery: true });
    const pageSize = integer(c, 'pageSize', query.pageSize, {
      min: 1,
      max: 500,
      fallback: 200,
      fromQuery: true,
    });
    c.done();
    return this.catalogue.listPositions({
      ...(q === undefined ? {} : { q }),
      page: page as number,
      pageSize: pageSize as number,
    });
  }

  /** INT-010.2. [ADMIN]. 201 when created, 200 when edited. */
  @Operation('upsertPosition')
  async upsertPosition(
    @Req() req: RequestWithSession,
    @Param('positionId') positionId: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PositionDto> {
    const id = uuidParam('positionId', positionId);
    const c = new Checker();
    const b = objectBody(c, body, ['levelCode', 'departmentCode', 'title', 'version']);
    const levelCode = text(c, 'levelCode', b.levelCode, 1, 20);
    let departmentCode: string | null | undefined = null;
    if (b.departmentCode !== undefined && b.departmentCode !== null)
      departmentCode = text(c, 'departmentCode', b.departmentCode, 1, 20);
    const title = text(c, 'title', b.title, 1, 200);
    const version =
      b.version === undefined ? undefined : integer(c, 'version', b.version, { min: 1 });
    c.done();
    const { created, position } = await this.catalogue.upsertPosition(actor(req), id, {
      levelCode: levelCode as string,
      departmentCode: departmentCode as string | null,
      title: title as string,
      ...(version === undefined ? {} : { version }),
    });
    res.status(created ? 201 : 200);
    return position;
  }

  /** INT-010.0. [ADMIN, RECRUITER]. */
  @Operation('listValueLists')
  listValueLists() {
    return this.catalogue.listValueLists();
  }

  /** INT-010.3. [ADMIN]. */
  @Operation('updateValueList')
  updateValueList(
    @Req() req: RequestWithSession,
    @Param('kind') kindParam: string,
    @Body() body: unknown,
  ): Promise<ValueListDto> {
    const c = new Checker();
    const kind = oneOf(c, 'kind', kindParam, KINDS);
    c.done();
    const b = objectBody(c, body, ['version', 'values']);
    const version = integer(c, 'version', b.version, { min: 1 });
    const values: ValueListItemInput[] = [];
    if (!Array.isArray(b.values)) c.fail('values', b.values === undefined ? 'required' : 'array');
    else if (b.values.length < 1) c.fail('values', 'min_items');
    else if (b.values.length > 50) c.fail('values', 'max_items');
    else {
      const seen = new Set<string>();
      b.values.forEach((raw: unknown, i: number) => {
        const p = `values[${i}]`;
        if (!isObject(raw)) return c.fail(p, 'object');
        for (const k of Object.keys(raw))
          if (!['code', 'label_vi', 'label_en', 'hidden'].includes(k))
            c.fail(`${p}.${k}`, 'unknown_field');
        let code: string | undefined;
        if (raw.code === undefined) c.fail(`${p}.code`, 'required');
        else if (typeof raw.code !== 'string' || !VALUE_CODE.test(raw.code))
          c.fail(`${p}.code`, 'pattern');
        else if (seen.has(raw.code)) c.fail(`${p}.code`, 'duplicate');
        else {
          code = raw.code;
          seen.add(code);
        }
        const labelVi = text(c, `${p}.label_vi`, raw.label_vi, 1, 100);
        const labelEn = text(c, `${p}.label_en`, raw.label_en, 1, 100);
        if (raw.hidden !== undefined && typeof raw.hidden !== 'boolean')
          c.fail(`${p}.hidden`, 'boolean');
        if (code !== undefined && labelVi !== undefined && labelEn !== undefined)
          values.push({
            code,
            label_vi: labelVi,
            label_en: labelEn,
            hidden: raw.hidden === true,
          });
      });
    }
    c.done();
    if (kind === undefined || version === undefined) throw new AppError('INTERNAL_ERROR');
    return this.catalogue.updateValueList(actor(req), kind, version, values);
  }

  /** INT-010.0 (extra operation of that step). [ADMIN, RECRUITER]. */
  @Operation('listProvinces')
  listProvinces() {
    return this.catalogue.listProvinces();
  }
}
