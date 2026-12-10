import type { EndpointDefinition, EndpointInput, EndpointResponse } from '@evidence/shared';

/**
 * Calls one API endpoint: `serverApi` in Server Components, `browserApi` in the browser. Query
 * options shared by a server prefetch and a client hook take one, so both fetch the same way.
 */
export type ApiCaller = <T extends EndpointDefinition>(
  contract: T,
  input: EndpointInput<T>,
) => Promise<EndpointResponse<T>>;
