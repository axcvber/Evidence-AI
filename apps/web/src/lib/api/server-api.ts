import 'server-only';

import type { EndpointDefinition, EndpointInput, EndpointResponse } from '@evidence/shared';
import { getServerEnv } from '@/env';
import { callEndpoint } from './call-endpoint';
import { forwardedHeaders } from './forwarded-headers';

/**
 * Server Components and Server Actions: calls the API directly (API_URL) with the visitor's
 * cookies and address (`forwardedHeaders`), so the API sees the same session as the browser.
 */
export async function serverApi<T extends EndpointDefinition>(
  contract: T,
  input: EndpointInput<T>,
): Promise<EndpointResponse<T>> {
  return callEndpoint(
    { baseUrl: getServerEnv().API_URL, headers: await forwardedHeaders() },
    contract,
    input,
  );
}
