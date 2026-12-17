// The provinces table (migration 0003) as the RulesParser's address hint, read once per process.
import { Inject, Injectable } from '@nestjs/common';
import { DATABASE, type Database } from '../database/database.module.js';
import type { ProvinceDirectory } from './rules-parser.js';
import type { Province } from './rules/cv-rules.js';

@Injectable()
export class DbProvinceDirectory implements ProvinceDirectory {
  private cached: Promise<readonly Province[]> | undefined;

  constructor(@Inject(DATABASE) private readonly db: Database) {}

  list(): Promise<readonly Province[]> {
    this.cached ??= this.db.province
      .findMany({ select: { code: true, name: true }, orderBy: { sortOrder: 'asc' } })
      .catch((e: unknown) => {
        this.cached = undefined; // try again on the next job
        throw e;
      });
    return this.cached;
  }
}
