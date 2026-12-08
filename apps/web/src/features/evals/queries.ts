'use client';

import type { EvalCaseType, EvalRun, EvalRunConfigInput, EvalSetFile } from '@evidence/shared';
import { evalEndpoints, workspaceSettingsEndpoints } from '@evidence/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { browserApi } from '@/lib/api/browser-api';

/** How often runs refresh while one is queued or running. */
const POLL_MS = 3_000;
const PAGE_SIZE = 100;

export const isActive = (run: Pick<EvalRun, 'status'>) =>
  run.status === 'queued' || run.status === 'running';

// Keys start with the workspace ID so another workspace's cached data never shows up.
function useKeys() {
  const id = useWorkspace().workspace.id;
  return {
    sets: ['workspace', id, 'eval-sets'] as const,
    runs: ['workspace', id, 'eval-runs'] as const,
    settings: ['workspace', id, 'settings'] as const,
  };
}

export function useEvalSets() {
  return useQuery({
    queryKey: useKeys().sets,
    queryFn: () => browserApi(evalEndpoints.listSets, { query: { limit: 100 } }),
  });
}

export function useEvalCases(evalSetId: string, type: EvalCaseType | undefined) {
  const keys = useKeys();
  return useInfiniteQuery({
    queryKey: [...keys.sets, evalSetId, 'cases', type ?? 'all'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      browserApi(evalEndpoints.listCases, {
        params: { evalSetId },
        query: { limit: PAGE_SIZE, cursor: pageParam, type },
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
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
  const keys = useKeys();
  return useQuery({
    queryKey: [...keys.runs, 'list', evalSetId ?? 'all'],
    queryFn: () => browserApi(evalEndpoints.listRuns, { query: { limit: 100, evalSetId } }),
    refetchInterval: (query) => (query.state.data?.items.some(isActive) ? POLL_MS : false),
  });
}

export function useEvalRun(evalRunId: string) {
  const keys = useKeys();
  return useQuery({
    queryKey: [...keys.runs, 'detail', evalRunId],
    queryFn: () => browserApi(evalEndpoints.getRun, { params: { evalRunId } }),
    refetchInterval: (query) => (query.state.data && isActive(query.state.data) ? POLL_MS : false),
  });
}

/** Every result of a run (pages of 100); refreshes with the run while it is active. */
export function useEvalResults(evalRunId: string, active: boolean) {
  const keys = useKeys();
  return useInfiniteQuery({
    queryKey: [...keys.runs, 'results', evalRunId],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      browserApi(evalEndpoints.listResults, {
        params: { evalRunId },
        query: { limit: PAGE_SIZE, cursor: pageParam },
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    refetchInterval: active ? POLL_MS : false,
  });
}

export function useEvalComparison(base: string, target: string) {
  const keys = useKeys();
  return useQuery({
    queryKey: [...keys.runs, 'compare', base, target],
    queryFn: () => browserApi(evalEndpoints.compareRuns, { query: { base, target } }),
  });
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
