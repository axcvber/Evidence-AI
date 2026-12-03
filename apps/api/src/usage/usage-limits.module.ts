import type { UsageLimits } from '@evidence/ai';
import { DynamicModule, Global, Module } from '@nestjs/common';

/**
 * Injection token for the monthly AI usage limits (MONTHLY_USAGE_LIMIT_USD,
 * MEMBER_MONTHLY_USAGE_LIMIT_USD): the same for every workspace and member, passed with every
 * metered call. Read at call time, so tests can change them on a running app.
 */
export const USAGE_LIMITS = Symbol('USAGE_LIMITS');

@Global()
@Module({})
export class UsageLimitsModule {
  static forRoot(limits: UsageLimits): DynamicModule {
    return {
      module: UsageLimitsModule,
      providers: [{ provide: USAGE_LIMITS, useValue: limits }],
      exports: [USAGE_LIMITS],
    };
  }
}
