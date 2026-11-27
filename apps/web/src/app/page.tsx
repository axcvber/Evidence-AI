import { redirect } from 'next/navigation';
import { getServerSession } from '@/lib/session';

/** Sends signed-in users to their workspace and everyone else to sign in. */
export default async function Home() {
  const session = await getServerSession();
  if (!session) redirect('/login');
  redirect(session.activeWorkspace ? `/w/${session.activeWorkspace.slug}/ask` : '/onboarding');
}
