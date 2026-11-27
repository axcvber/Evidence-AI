import { redirect } from 'next/navigation';
import { PageHeader } from '@/components/page-header';
import { ProfileForm } from '@/features/account/profile-form';
import { getServerSession } from '@/lib/session';

export const metadata = { title: 'Profile' };

export default async function ProfilePage() {
  const session = await getServerSession();
  if (!session) redirect('/login?next=/account/profile');
  return (
    <>
      <PageHeader title="Account" description="Your personal settings, across all workspaces." />
      <ProfileForm name={session.user.name} email={session.user.email} />
    </>
  );
}
