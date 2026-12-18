import type { EvalRun } from '@evidence/shared';

/** A run the worker hasn't finished: lists and pages refresh while one is. */
export const isActive = (run: Pick<EvalRun, 'status'>) =>
  run.status === 'queued' || run.status === 'running';
