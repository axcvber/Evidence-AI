import type { EndpointResponse, ValidatedInput } from '@evidence/shared';
import { siteAccessEndpoints } from '@evidence/shared';
import { Controller, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { IncomingMessage } from 'node:http';
import { Public } from '../auth/decorators/public.decorator.js';
import { Endpoint, Input } from '../contracts/endpoint.decorator.js';
import { SiteAccessService } from './site-access.service.js';

/** The access page posts here; the gate middleware lets this one route through. */
@Public()
@ApiTags('site-access')
@Controller()
export class SiteAccessController {
  constructor(private readonly gate: SiteAccessService) {}

  @Endpoint(siteAccessEndpoints.enter)
  async enter(
    @Req() request: IncomingMessage,
    @Res({ passthrough: true }) response: { setHeader(name: string, value: string): unknown },
    @Input() { body }: ValidatedInput<typeof siteAccessEndpoints.enter>,
  ): Promise<EndpointResponse<typeof siteAccessEndpoints.enter>> {
    response.setHeader('Set-Cookie', await this.gate.enter(body.code, this.gate.clientIp(request)));
    return { ok: true };
  }
}
