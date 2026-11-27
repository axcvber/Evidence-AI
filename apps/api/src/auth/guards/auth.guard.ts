import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { fromNodeHeaders } from 'better-auth/node';
import type { Auth } from '../better-auth/auth.js';
import { AUTH } from '../auth.constants.js';
import type { AuthenticatedRequest } from '../interfaces/authenticated-request.interface.js';
import { IS_PUBLIC } from '../decorators/public.decorator.js';

/**
 * Global guard: every route needs a valid session unless marked @Public(). The session comes
 * from Better Auth's get-session (customized by buildSessionData), which re-reads the
 * membership of the active workspace on every call, so removed members lose access
 * immediately. Only a confirmed membership attaches the tenant context for
 * TenantTransactionInterceptor and the role for RolesGuard. The browser and Next.js read the
 * same session object, so all three always agree.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(AUTH) private readonly auth: Auth,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;
    if (context.getType() !== 'http') return false;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    if (!session) throw new UnauthorizedException();
    request.auth = session;

    // A stale or forged active workspace comes back as null: no tenant context, no role, so
    // tenant routes fail closed with NO_ACTIVE_WORKSPACE.
    const workspace = session.activeWorkspace;
    if (workspace) {
      request.tenantContext = { tenantId: workspace.id, userId: session.user.id };
      request.membershipRole = workspace.role;
    }
    return true;
  }
}
