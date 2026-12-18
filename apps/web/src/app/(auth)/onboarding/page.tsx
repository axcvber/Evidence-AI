import { ROUTES, withQuery } from '@evidence/shared';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AuthCard } from '@/features/auth/components/auth-card';
import { CreateWorkspaceForm } from '@/features/auth/components/create-workspace-form';
import { MyInvitations } from '@/features/invitations/components/my-invitations';
import { YourWorkspaces } from '@/features/workspace/components/your-workspaces';
import { getServerSession } from '@/lib/session';

export const metadata = { title: 'Create a workspace' };

export default async function OnboardingPage() {
  const session = await getServerSession();
  if (!session) redirect(withQuery(ROUTES.LOGIN, { next: ROUTES.ONBOARDING }));

  return (
    <AuthCard
      title="Create a workspace"
      description="A workspace holds your team's documents. You'll be its owner."
      footer={
        session.activeWorkspace && (
          <Link href={ROUTES.WORKSPACE(session.activeWorkspace.slug).ASK}>
            Back to {session.activeWorkspace.name}
          </Link>
        )
      }
    >
      <MyInvitations />
      <YourWorkspaces />
      <CreateWorkspaceForm />
    </AuthCard>
  );
}
