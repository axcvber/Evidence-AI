import { ROUTES, withQuery } from '@evidence/shared';
import { redirect } from 'next/navigation';
import { PageHeader } from '@/components/page-header';
import { ProfileForm } from '@/features/account/components/profile-form';
import { getServerSession } from '@/lib/session';

export const metadata = { title: 'Profile' };

export default async function ProfilePage() {
  const session = await getServerSession();
  if (!session) redirect(withQuery(ROUTES.LOGIN, { next: ROUTES.ACCOUNT.PROFILE }));
  return (
    <>
      <PageHeader title="Account" description="Your personal settings, across all workspaces." />
      <ProfileForm name={session.user.name} email={session.user.email} />
    </>
  );
}
