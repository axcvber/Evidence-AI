import { RunDetailPage } from '@/features/evals/components/run-detail-page';

export const metadata = { title: 'Eval run' };

export default async function Page({ params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  return <RunDetailPage runId={runId} />;
}
