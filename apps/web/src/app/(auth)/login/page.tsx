import { LoginForm } from '@/features/auth/components/login-form';
import { getSocialProviders } from '@/lib/auth-providers';
import { redirectIfSignedIn, safeRedirectPath } from '@/lib/redirect';

export const metadata = { title: 'Sign in' };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const { next: rawNext, error } = await searchParams;
  const next = safeRedirectPath(rawNext);
  await redirectIfSignedIn(next);
  return <LoginForm next={next} providers={await getSocialProviders()} socialError={error} />;
}
