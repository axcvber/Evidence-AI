import { DynamicModule, Global, Module } from '@nestjs/common';
import { SiteAccessController } from './site-access.controller.js';
import {
  SITE_ACCESS_OPTIONS,
  type SiteAccessOptions,
  SiteAccessService,
} from './site-access.service.js';

@Global()
@Module({})
export class SiteAccessModule {
  static forRoot(options: SiteAccessOptions): DynamicModule {
    return {
      module: SiteAccessModule,
      controllers: [SiteAccessController],
      providers: [{ provide: SITE_ACCESS_OPTIONS, useValue: options }, SiteAccessService],
      exports: [SiteAccessService],
    };
  }
}
