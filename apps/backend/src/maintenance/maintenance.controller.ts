// POST /internal/maintenance (runMaintenance, INT-014.1): worker role only, authenticated by Cloud
// Run IAM (the Scheduler's OIDC token, ADR-0009). POST /__test/maintenance {scope}: the same service
// on the api, only with ENABLE_TEST_HOOKS (never staging/production, TC-143), for E2E (TC-052).
import { Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { Operation } from '../common/auth/operation.decorator.js';
import { Checker, objectBody, oneOf } from '../common/validation.js';
import { MaintenanceService, type MaintenanceScope } from './maintenance.service.js';

const SCOPES = ['auto', 'storage', 'full'] as const;

function scopeOf(body: unknown): MaintenanceScope {
  if (
    body === undefined ||
    body === null ||
    (typeof body === 'object' && Object.keys(body).length === 0)
  )
    return 'auto';
  const c = new Checker();
  const b = objectBody(c, body, ['scope']);
  const s = oneOf(c, 'scope', b.scope, SCOPES, false);
  c.done();
  return s ?? 'auto';
}

@Controller()
export class MaintenanceController {
  constructor(@Inject(MaintenanceService) private readonly maintenance: MaintenanceService) {}

  @Operation('runMaintenance')
  @HttpCode(200)
  run(@Body() body: unknown) {
    return this.maintenance.run(scopeOf(body));
  }
}

@Controller('__test')
export class TestMaintenanceController {
  constructor(@Inject(MaintenanceService) private readonly maintenance: MaintenanceService) {}

  @Post('maintenance')
  @HttpCode(200)
  run(@Body() body: unknown) {
    return this.maintenance.run(scopeOf(body));
  }
}
