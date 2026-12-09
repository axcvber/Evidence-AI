/** Injection token for the Better Auth instance. */
export const AUTH = Symbol('AUTH');
/** Names of the social providers with configured OAuth apps. */
export const SOCIAL_PROVIDERS = Symbol('SOCIAL_PROVIDERS');
/** Where Better Auth's endpoints are mounted. */
export const AUTH_BASE_PATH = '/api/auth';
/** Injection token for the Drizzle database connected as evidence_auth. */
export const AUTH_DB = Symbol('AUTH_DB');
