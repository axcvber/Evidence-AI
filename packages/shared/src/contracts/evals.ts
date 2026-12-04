import { z } from 'zod';
import { evalCaseFieldsSchema, evalCaseTypeSchema, evalSetFileSchema } from '../evals.js';
import { cursorPageSchema, cursorQuerySchema } from './common.js';
import { defineEndpoint } from './define.js';

export const evalSetSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  caseCount: z.number().int().min(0),
  /** Cases per type (every type present, 0 when none). */
  typeCounts: z.record(evalCaseTypeSchema, z.number().int().min(0)),
  smokeCount: z.number().int().min(0),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type EvalSet = z.output<typeof evalSetSchema>;

export const evalCaseItemSchema = evalCaseFieldsSchema.extend({
  id: z.uuid(),
  position: z.number().int().min(0),
});
export type EvalCaseItem = z.output<typeof evalCaseItemSchema>;

const evalSetParams = z.object({ evalSetId: z.uuid() });

export const evalEndpoints = {
  listSets: defineEndpoint({
    method: 'GET',
    path: '/eval-sets',
    summary: 'List the eval sets of the workspace, by name',
    query: cursorQuerySchema,
    response: cursorPageSchema(evalSetSchema),
  }),
  importSet: defineEndpoint({
    method: 'POST',
    path: '/eval-sets/import',
    summary: 'Create an eval set from its JSON file',
    body: evalSetFileSchema,
    response: evalSetSchema,
    status: 201,
  }),
  exportSet: defineEndpoint({
    method: 'GET',
    path: '/eval-sets/:evalSetId/export',
    summary: 'An eval set as its JSON file (the import format)',
    params: evalSetParams,
    response: evalSetFileSchema,
  }),
  listCases: defineEndpoint({
    method: 'GET',
    path: '/eval-sets/:evalSetId/cases',
    summary: "List an eval set's cases, in order",
    params: evalSetParams,
    query: cursorQuerySchema.extend({ type: evalCaseTypeSchema.optional() }),
    response: cursorPageSchema(evalCaseItemSchema),
  }),
  deleteSet: defineEndpoint({
    method: 'DELETE',
    path: '/eval-sets/:evalSetId',
    summary: 'Delete an eval set with its cases, runs and results',
    params: evalSetParams,
    response: z.object({ deleted: z.literal(true) }),
  }),
};
