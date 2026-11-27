import { ROUTES, withQuery } from '@evidence/shared';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AuthCard } from '@/features/auth/auth-card';
import { MyInvitations } from '@/features/invitations/my-invitations';
import { getServerSession } from '@/lib/session';

export const metadata = { title: 'Invitations' };

export default async function InvitationsPage() {
  const session = await getServerSession();
  if (!session) redirect(withQuery(ROUTES.LOGIN, { next: ROUTES.INVITATIONS }));
  return (
    <AuthCard
      title="Invitations"
      description={
        <>
          Workspaces that invited <strong>{session.user.email}</strong>.
        </>
      }
      footer={<Link href={ROUTES.HOME}>Back</Link>}
    >
      <MyInvitations emptyText="You have no pending invitations." />
    </AuthCard>
  );
}
