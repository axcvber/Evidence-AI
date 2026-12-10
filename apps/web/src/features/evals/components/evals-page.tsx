'use client';

import { ApiErrorAlert, RoleRequired } from '@/components/api-error-alert';
import { PageHeader } from '@/components/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useCan } from '@/features/workspace/context/workspace-context';
import { DatasetsPanel } from './datasets-panel';
import { FeedbackPanel } from './feedback-panel';
import { useEvalSets } from '../api/queries';
import { RunsPanel } from './runs-panel';

export function EvalsPage() {
  const allowed = useCan('evals.run');
  if (!allowed) return <RoleRequired capability="evals.run" />;
  return <Evals />;
}

function Evals() {
  const sets = useEvalSets();
  const items = sets.data?.items ?? [];
  return (
    <>
      <PageHeader
        title="Evals"
        description="Measure retrieval and answer quality on labelled questions, and compare runs."
      />
      {sets.error && <ApiErrorAlert error={sets.error} capability="evals.run" />}
      {sets.isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <Tabs defaultValue="runs">
          <TabsList>
            <TabsTrigger value="runs">Runs</TabsTrigger>
            <TabsTrigger value="datasets">Datasets</TabsTrigger>
            <TabsTrigger value="feedback">Feedback</TabsTrigger>
          </TabsList>
          <TabsContent value="runs" className="pt-4">
            <RunsPanel sets={items} />
          </TabsContent>
          <TabsContent value="datasets" className="pt-4">
            <DatasetsPanel sets={items} />
          </TabsContent>
          <TabsContent value="feedback" className="pt-4">
            <FeedbackPanel sets={items} />
          </TabsContent>
        </Tabs>
      )}
    </>
  );
}
