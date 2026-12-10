import { SetCasesPage } from '@/features/evals/components/set-cases-page';

export const metadata = { title: 'Eval set' };

export default async function Page({ params }: { params: Promise<{ setId: string }> }) {
  const { setId } = await params;
  return <SetCasesPage setId={setId} />;
}
