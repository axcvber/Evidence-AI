import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AuthCard } from '@/features/auth/auth-card';
import { CreateWorkspaceForm } from '@/features/auth/create-workspace-form';
import { MyInvitations } from '@/features/invitations/my-invitations';
import { YourWorkspaces } from '@/features/workspace/your-workspaces';
import { getServerSession } from '@/lib/session';

export const metadata = { title: 'Create a workspace' };

export default async function OnboardingPage() {
  const session = await getServerSession();
  if (!session) redirect('/login?next=/onboarding');

  return (
    <AuthCard
      title="Create a workspace"
      description="A workspace holds your team's documents. You'll be its owner."
      footer={
        session.activeWorkspace && (
          <Link href={`/w/${session.activeWorkspace.slug}/ask`}>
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
