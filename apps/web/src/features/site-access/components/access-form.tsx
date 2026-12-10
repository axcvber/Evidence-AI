'use client';

import { siteAccessEndpoints } from '@evidence/shared';
import { useState, type SubmitEvent } from 'react';
import { AuthCard, FormError } from '@/features/auth/components/auth-card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError } from '@/lib/api/api-error';
import { browserApi } from '@/lib/api/browser-api';
import { formText } from '@/lib/form-data';

/** The site access gate's one field. A good code sets the cookie and returns to `next`. */
export function AccessForm({ next }: { next: string }) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = formText(new FormData(event.currentTarget), 'code');
    setPending(true);
    setError('');
    try {
      await browserApi(siteAccessEndpoints.enter, { body: { code } });
      // A full load, so the proxy sees the new cookie.
      window.location.assign(next);
    } catch (cause) {
      setPending(false);
      setError(cause instanceof ApiError ? cause.message : 'Something went wrong. Try again.');
    }
  }

  return (
    <AuthCard
      title="Enter your access code"
      description="This demo is private. Use the access code you were given."
    >
      <form onSubmit={(e) => void onSubmit(e)} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="code">Access code</Label>
          <Input
            id="code"
            name="code"
            required
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="XXXX-XXXX-XXXX-XXXX"
          />
        </div>
        <FormError>{error}</FormError>
        <Button type="submit" className="w-full" disabled={pending}>
          Continue
        </Button>
      </form>
    </AuthCard>
  );
}
