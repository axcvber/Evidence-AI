import { AccessForm } from '@/features/site-access/components/access-form';
import { safeRedirectPath } from '@/lib/redirect';

export const metadata = { title: 'Access code' };

export default async function AccessPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  return <AccessForm next={safeRedirectPath(next)} />;
}
