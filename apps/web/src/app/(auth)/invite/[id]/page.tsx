import { ROUTES, withQuery } from '@evidence/shared';
import Link from 'next/link';
import { AcceptInvitation } from '@/features/auth/components/accept-invitation';
import { AuthCard } from '@/features/auth/components/auth-card';
import { getServerSession } from '@/lib/session';

export const metadata = { title: 'Join a workspace' };

export default async function InvitePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getServerSession();
  const next = ROUTES.INVITE(id);

  if (!session) {
    return (
      <AuthCard
        title="Join a workspace"
        description="Use the email address the invitation was sent to."
      >
        <div className="flex gap-4 text-sm">
          <Link href={withQuery(ROUTES.SIGNUP, { next })}>Create an account</Link>
          <Link href={withQuery(ROUTES.LOGIN, { next })}>Sign in</Link>
        </div>
      </AuthCard>
    );
  }
  return (
    <AuthCard
      title="Join a workspace"
      description={
        <>
          Signed in as <strong>{session.user.email}</strong>. The invitation must be for this
          address.
        </>
      }
    >
      <AcceptInvitation invitationId={id} />
    </AuthCard>
  );
}
