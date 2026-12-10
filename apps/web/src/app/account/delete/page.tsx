import { ROUTES, withQuery } from '@evidence/shared';
import { redirect } from 'next/navigation';
import { ConfirmDelete } from '@/features/account/components/confirm-delete';
import { getServerSession } from '@/lib/session';

export const metadata = { title: 'Delete account' };

export default async function DeleteAccountPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  if (!token) redirect(ROUTES.ACCOUNT.SECURITY);
  const session = await getServerSession();
  if (!session)
    redirect(withQuery(ROUTES.LOGIN, { next: withQuery(ROUTES.ACCOUNT.DELETE, { token }) }));
  return <ConfirmDelete token={token} email={session.user.email} />;
}
