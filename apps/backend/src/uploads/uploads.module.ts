// T-034 / T-069: uploads (api role only). The combine service holds the instance's one slot.
import { Module, type DynamicModule } from '@nestjs/common';
import { JsonLogger } from '../common/logging/json-logger.js';
import type { AppConfig } from '../config/config.js';
import { CombineService } from './combine/combine.service.js';
import { ImageMagickTools, VipsCliTools } from './combine/photo-tools.js';
import { UploadsController } from './uploads.controller.js';
import { UploadsService } from './uploads.service.js';

@Module({})
export class UploadsModule {
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: UploadsModule,
      controllers: [UploadsController],
      providers: [
        UploadsService,
        {
          provide: CombineService,
          inject: [JsonLogger],
          useFactory: (logger: JsonLogger) =>
            new CombineService({
              tools: config.photoTools === 'vips' ? new VipsCliTools() : new ImageMagickTools(),
              maxMegapixels: config.photoMaxMegapixels,
              slotWaitMs: config.combineSlotWaitMs,
              logger,
            }),
        },
      ],
    };
  }
}
