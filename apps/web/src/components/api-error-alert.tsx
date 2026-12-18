'use client';

import { capabilities, type Capability } from '@evidence/shared';
import { Clock, ShieldAlert, TriangleAlert, Wallet, WifiOff } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { isApiError } from '@/lib/api/api-error';
import { API_UNAVAILABLE } from '@/lib/api/api-unavailable';

/** Shows an API error; a 403 explains which role is needed instead of a generic failure. */
export function ApiErrorAlert({ error, capability }: { error: unknown; capability?: Capability }) {
  if (isApiError(error, 'INSUFFICIENT_ROLE') || isApiError(error, 'NO_ACTIVE_WORKSPACE')) {
    const needed = capability ? capabilities[capability].minRole : null;
    return (
      <Alert variant={'destructive'}>
        <ShieldAlert />
        <AlertTitle>You don&apos;t have access</AlertTitle>
        <AlertDescription>
          {needed ? `This needs the ${needed} role or higher. ` : ''}
          {error.message}
        </AlertDescription>
      </Alert>
    );
  }
  // Limits, not failures: say what happened and what to do, without a request ID.
  if (isApiError(error, 'RATE_LIMITED')) {
    return (
      <Alert variant={'destructive'}>
        <Clock />
        <AlertTitle>Please wait a moment</AlertTitle>
        <AlertDescription>{error.message}</AlertDescription>
      </Alert>
    );
  }
  if (isApiError(error, API_UNAVAILABLE)) {
    return (
      <Alert variant={'destructive'}>
        <WifiOff />
        <AlertTitle>Can&apos;t reach the server</AlertTitle>
        <AlertDescription>{error.message}</AlertDescription>
      </Alert>
    );
  }
  if (isApiError(error, 'COST_LIMIT_EXCEEDED')) {
    return (
      <Alert variant={'destructive'}>
        <Wallet />
        <AlertTitle>Monthly AI budget reached</AlertTitle>
        <AlertDescription>{error.message}</AlertDescription>
      </Alert>
    );
  }
  return (
    <Alert variant="destructive">
      <TriangleAlert />
      <AlertTitle>Something went wrong</AlertTitle>
      <AlertDescription>
        {error instanceof Error ? error.message : 'Please try again.'}
        {isApiError(error) && error.requestId ? ` (request ${error.requestId})` : ''}
      </AlertDescription>
    </Alert>
  );
}

/** Shown instead of a page whose minimum role the user doesn't have. */
export function RoleRequired({ capability }: { capability: Capability }) {
  return (
    <Alert variant={'destructive'}>
      <ShieldAlert />
      <AlertTitle>{capabilities[capability].label} requires a higher role</AlertTitle>
      <AlertDescription>
        Ask an owner or admin for the {capabilities[capability].minRole} role or higher.
      </AlertDescription>
    </Alert>
  );
}
