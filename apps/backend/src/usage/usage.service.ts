// getUsage (T-051; BE-044 AC1, BE-045, NFR-004; INT-011.2): database and file storage against the
// free limits, which are configuration (Q-053). `warning` from 80 % of the limit. A source that
// fails makes the whole call fail: an unknown size is never reported as zero.
import { Inject, Injectable } from '@nestjs/common';
import type { components } from '@tahub/contracts';
import { Clock } from '../clock/clock.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/config.js';
import { UsageSizes } from './usage-sizes.js';

type Usage = components['schemas']['Usage'];
type Meter = components['schemas']['UsageMeter'];

const WARNING_RATIO = 0.8;

function meter(usedBytes: number, limitBytes: number): Meter {
  const ratio = usedBytes / limitBytes;
  return { usedBytes, limitBytes, ratio, warning: ratio >= WARNING_RATIO };
}

@Injectable()
export class UsageService {
  constructor(
    @Inject(UsageSizes) private readonly sizes: UsageSizes,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async get(): Promise<Usage> {
    const [databaseBytes, cvFilesBytes, incomingBytes, backupsBytes, lastBackupAt] =
      await Promise.all([
        this.sizes.databaseBytes(),
        this.sizes.cvFilesBytes(),
        this.sizes.incomingBytes(),
        this.sizes.backupsBytes(),
        this.sizes.lastBackupAt(),
      ]);
    return {
      database: meter(databaseBytes, this.config.freeDbLimitBytes),
      storage: {
        ...meter(cvFilesBytes + incomingBytes + backupsBytes, this.config.freeStorageLimitBytes),
        breakdown: { cvFilesBytes, backupsBytes, incomingBytes },
      },
      lastBackupAt: lastBackupAt?.toISOString() ?? null,
      measuredAt: this.clock.now().toISOString(),
    };
  }
}
