import { ForgotPasswordForm } from '@/features/auth/components/forgot-password-form';
import { redirectIfSignedIn } from '@/lib/redirect';

export const metadata = { title: 'Forgot password' };

export default async function ForgotPasswordPage() {
  await redirectIfSignedIn();
  return <ForgotPasswordForm />;
}
