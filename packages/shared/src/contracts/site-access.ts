import { z } from 'zod';
import { defineEndpoint } from './define.js';

export const enterSiteAccessBodySchema = z.object({
  code: z.string().trim().min(1, 'Enter your access code').max(100),
});

export const siteAccessEndpoints = {
  enter: defineEndpoint({
    method: 'POST',
    path: '/site-access',
    summary: 'Enter an access code; sets the site access cookie',
    body: enterSiteAccessBodySchema,
    response: z.object({ ok: z.literal(true) }),
  }),
};
