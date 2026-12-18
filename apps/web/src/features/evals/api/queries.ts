'use client';

import type {
  AddEvalCaseBody,
  EvalCandidateStatus,
  EvalCaseType,
  EvalRunConfigInput,
  EvalSetFile,
} from '@evidence/shared';
import { documentEndpoints, evalEndpoints, workspaceSettingsEndpoints } from '@evidence/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useWorkspace } from '@/features/workspace/context/workspace-context';
import { workspaceKeys } from '@/features/workspace/api/keys';
import { browserApi } from '@/lib/api/browser-api';
import { evalKeys } from './keys';
import {
  evalCaseListOptions,
  evalComparisonOptions,
  evalResultListOptions,
  evalRunListOptions,
  evalRunOptions,
  evalSetListOptions,
} from './options';

function useKeys() {
  const id = useWorkspace().workspace.id;
  return { ...evalKeys(id), settings: workspaceKeys(id).settings };
}

export function useEvalSets() {
  return useQuery(evalSetListOptions(useWorkspace().workspace.id, browserApi));
}

export function useEvalCases(evalSetId: string, type: EvalCaseType | undefined) {
  return useInfiniteQuery(
    evalCaseListOptions(useWorkspace().workspace.id, evalSetId, type, browserApi),
  );
}

export function useImportEvalSet() {
  const keys = useKeys();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: EvalSetFile) => browserApi(evalEndpoints.importSet, { body: file }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.sets }),
  });
}

export function useDeleteEvalSet() {
  const keys = useKeys();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (evalSetId: string) =>
      browserApi(evalEndpoints.deleteSet, { params: { evalSetId } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: keys.sets });
      await queryClient.invalidateQueries({ queryKey: keys.runs });
    },
  });
}

/** The set as its JSON file, for download. */
export function exportEvalSet(evalSetId: string) {
  return browserApi(evalEndpoints.exportSet, { params: { evalSetId } });
}

/** Runs, newest first (one page of 100); refreshes while any is queued or running. */
export function useEvalRuns(evalSetId?: string) {
  return useQuery(evalRunListOptions(useWorkspace().workspace.id, evalSetId, browserApi));
}

export function useEvalRun(evalRunId: string) {
  return useQuery(evalRunOptions(useWorkspace().workspace.id, evalRunId, browserApi));
}

/** Every result of a run (pages of 100); refreshes with the run while it is active. */
export function useEvalResults(evalRunId: string, active: boolean) {
  return useInfiniteQuery(
    evalResultListOptions(useWorkspace().workspace.id, evalRunId, active, browserApi),
  );
}

export function useEvalComparison(base: string, target: string) {
  return useQuery(evalComparisonOptions(useWorkspace().workspace.id, base, target, browserApi));
}

export function useStartEvalRun() {
  const keys = useKeys();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ evalSetId, config }: { evalSetId: string; config: EvalRunConfigInput }) =>
      browserApi(evalEndpoints.startRun, { params: { evalSetId }, body: config }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.runs }),
  });
}

export function useDeleteEvalRun() {
  const keys = useKeys();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (evalRunId: string) =>
      browserApi(evalEndpoints.deleteRun, { params: { evalRunId } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.runs }),
  });
}

/** The models a run can use (the same list as the workspace's AI model setting). */
export function useAvailableModels() {
  return useQuery({
    queryKey: useKeys().settings,
    queryFn: () => browserApi(workspaceSettingsEndpoints.get, {}),
  });
}

/** Answers members shared for evals, newest first, a page at a time. */
export function useEvalCandidates(status: EvalCandidateStatus) {
  const keys = useKeys();
  return useInfiniteQuery({
    queryKey: [...keys.candidates, status],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      browserApi(evalEndpoints.listCandidates, {
        query: { limit: 25, cursor: pageParam, status },
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}

export function useDismissEvalCandidate() {
  const keys = useKeys();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (evalCandidateId: string) =>
      browserApi(evalEndpoints.dismissCandidate, { params: { evalCandidateId } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.candidates }),
  });
}

export function useAddEvalCase() {
  const keys = useKeys();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ evalSetId, body }: { evalSetId: string; body: AddEvalCaseBody }) =>
      browserApi(evalEndpoints.addCase, { params: { evalSetId }, body }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: keys.sets });
      await queryClient.invalidateQueries({ queryKey: keys.candidates });
    },
  });
}

/** Titles of every document the admin can read, to pick evidence from. */
export function useReadableDocumentTitles(enabled: boolean) {
  return useQuery({
    queryKey: useKeys().documentTitles,
    enabled,
    queryFn: async () => {
      const titles = new Set<string>();
      let cursor: string | undefined;
      do {
        const page = await browserApi(documentEndpoints.list, { query: { limit: 100, cursor } });
        for (const document of page.items) titles.add(document.title);
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      return [...titles].sort((a, b) => a.localeCompare(b));
    },
  });
}
