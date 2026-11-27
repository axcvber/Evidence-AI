import { redirect } from 'next/navigation';
import { ConfirmDelete } from '@/features/account/confirm-delete';
import { getServerSession } from '@/lib/session';

export const metadata = { title: 'Delete account' };

export default async function DeleteAccountPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  if (!token) redirect('/account/security');
  const session = await getServerSession();
  if (!session) redirect(`/login?next=${encodeURIComponent(`/account/delete?token=${token}`)}`);
  return <ConfirmDelete token={token} email={session.user.email} />;
}
