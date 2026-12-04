import type { EndpointResponse, ValidatedInput } from '@evidence/shared';
import { auditEndpoints, capabilities } from '@evidence/shared';
import { Controller } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { Endpoint, Input } from '../contracts/endpoint.decorator.js';
import { AuditService } from './audit.service.js';

/** The workspace's audit log, for admins and owners (`audit.view`). */
@ApiTags('audit')
@ApiCookieAuth()
@Roles(capabilities['audit.view'].minRole)
@Controller()
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Endpoint(auditEndpoints.list)
  list(
    @Input() { query }: ValidatedInput<typeof auditEndpoints.list>,
  ): Promise<EndpointResponse<typeof auditEndpoints.list>> {
    return this.audit.list(query);
  }
}
