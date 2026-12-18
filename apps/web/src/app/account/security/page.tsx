import { ROUTES, withQuery } from '@evidence/shared';
import { redirect } from 'next/navigation';
import { PageHeader } from '@/components/page-header';
import { ConnectedAccountsCard } from '@/features/account/components/connected-accounts-card';
import { DeleteAccountCard } from '@/features/account/components/delete-account-card';
import { EmailCard } from '@/features/account/components/email-card';
import { PasswordCard } from '@/features/account/components/password-card';
import { getSocialProviders } from '@/lib/auth-providers';
import { getServerSession } from '@/lib/session';

export const metadata = { title: 'Security' };

export default async function SecurityPage({
  searchParams,
}: {
  searchParams: Promise<{ 'email-change'?: string; error?: string }>;
}) {
  const session = await getServerSession();
  if (!session) redirect(withQuery(ROUTES.LOGIN, { next: ROUTES.ACCOUNT.SECURITY }));
  const params = await searchParams;
  // Email-change links and provider connections both come back here; `error` says which failed.
  const emailChange = params['email-change'] === 'continued';
  const emailOutcome = emailChange ? (params.error ? 'link-error' : 'continued') : undefined;

  return (
    <>
      <PageHeader title="Security" description="How you sign in, and how to leave." />
      <PasswordCard email={session.user.email} />
      <EmailCard email={session.user.email} outcome={emailOutcome} />
      <ConnectedAccountsCard
        providers={await getSocialProviders()}
        linkError={emailChange ? undefined : params.error}
      />
      <DeleteAccountCard email={session.user.email} />
    </>
  );
}
