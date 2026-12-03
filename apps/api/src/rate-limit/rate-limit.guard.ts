import type { RateLimitAction } from '@evidence/shared';
import {
  applyDecorators,
  CanActivate,
  ExecutionContext,
  Injectable,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiServiceUnavailableResponse, ApiTooManyRequestsResponse } from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface.js';
import { MissingTenantContextError } from '../tenancy/tenant-db.js';
import { RateLimitService } from './rate-limit.service.js';

const RATE_LIMIT = 'rateLimit:action';

/** Counts the request against the caller's and the workspace's limits for `action`. */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly limits: RateLimitService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const action = this.reflector.get<RateLimitAction | undefined>(
      RATE_LIMIT,
      context.getHandler(),
    );
    if (!action) return true;
    const tenant = context.switchToHttp().getRequest<AuthenticatedRequest>().tenantContext;
    if (!tenant?.userId) throw new MissingTenantContextError();
    await this.limits.consume(action, tenant.tenantId, tenant.userId);
    return true;
  }
}

/**
 * Rate-limits a route per member and per workspace (CHAT_RATE_LIMIT_*, SEARCH_RATE_LIMIT_*). A route
 * guard, so it runs after the global AuthGuard and RolesGuard: only requests that are allowed
 * at all are counted.
 */
export const RateLimit = (action: RateLimitAction) =>
  applyDecorators(
    SetMetadata(RATE_LIMIT, action),
    UseGuards(RateLimitGuard),
    ApiTooManyRequestsResponse({
      description: 'RATE_LIMITED: too many requests from you or your workspace (see Retry-After)',
    }),
    ApiServiceUnavailableResponse({
      description: "RATE_LIMIT_UNAVAILABLE: limits can't be checked right now",
    }),
  );
