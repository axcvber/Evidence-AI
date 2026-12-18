'use client';

import { ApiErrorAlert } from '@/components/api-error-alert';
import { PageHeader } from '@/components/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DatasetsPanel } from './datasets/datasets-panel';
import { FeedbackPanel } from './feedback/feedback-panel';
import { useEvalSets } from '../../api/queries';
import { RunsPanel } from './runs/runs-panel';
import { EvalsOnly } from '../shared/evals-only';

/** Evals: runs with their trends, the eval sets, and answers members shared for review. */
export function EvalsPage() {
  return (
    <EvalsOnly>
      <Evals />
    </EvalsOnly>
  );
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
