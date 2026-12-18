import { SignupForm } from '@/features/auth/components/signup-form';
import { getSocialProviders } from '@/lib/auth-providers';
import { redirectIfSignedIn, safeRedirectPath } from '@/lib/redirect';

export const metadata = { title: 'Create account' };

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const next = safeRedirectPath((await searchParams).next);
  await redirectIfSignedIn(next);
  return <SignupForm next={next} providers={await getSocialProviders()} />;
}
