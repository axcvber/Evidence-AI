import { createAiProviders } from '@evidence/ai';
import type { Database, DemoPersonaIds } from '@evidence/db';
import { documents, evalSets, groups, messages } from '@evidence/db';
import type { EvalCase, EvalSetFile } from '@evidence/shared';
import { evalRunConfigSchema, usageLimitsFromEnv } from '@evidence/shared';
import { runEval } from '@evidence/evals';
import type { INestApplicationContext } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { ChatService } from '../chat/chat.service.js';
import { ConversationsService } from '../chat/conversations.service.js';
import { DATABASE } from '../database/database.module.js';
import type { Actor } from '../documents/actor.js';
import { DocumentsService } from '../documents/documents.service.js';
import type { ApiEnv } from '../env.js';
import { EvalRunsService } from '../evals/eval-runs.service.js';
import { runInTenantTransaction } from '../tenancy/run-in-tenant-transaction.js';
import { TenantDb } from '../tenancy/tenant-db.js';
import { type PersonaName } from './demos.js';

// The demo template's showcase (PHASES 5.6): after the corpus is indexed, the template's
// personas use the app through its own services, so every page of a demo cloned from it has
// real content: chats with citations, a follow-up and "not found" answers (which also fill
// the Usage page's unanswered list), a downvoted answer shared with admins, a sharing change
// in the audit log, and two eval runs. Real AI calls, paid once (about $0.50).
//
// Rule from now on: a new user-visible feature adds its step here (and the clone copies its
// rows), so every demo shows it.

export const TEMPLATE_WORKSPACE = { slug: 'demo-template', name: 'Demo template' } as const;

const PERSONA_GROUPS: Record<PersonaName, string[]> = {
  owner: [],
  hr: ['HR'],
  engineering: ['Engineering'],
};

export interface ShowcaseInput {
  env: ApiEnv;
  tenantId: string;
  personas: DemoPersonaIds;
  evalSet: EvalSetFile;
  /** Titles of the corpus files shared with the HR group only. */
  hrTitles: string[];
  log: (line: string) => void;
}

export async function runShowcase(app: INestApplicationContext, input: ShowcaseInput) {
  const { tenantId, personas, evalSet, log } = input;
  const db = app.get<Database>(DATABASE);
  const tenantDb = app.get(TenantDb);
  const chat = app.get(ChatService);
  const conversations = app.get(ConversationsService);
  const actor = (persona: PersonaName): Actor => ({ tenantId, userId: personas[persona] });
  const as = <T>(persona: PersonaName, fn: () => Promise<T>) =>
    runInTenantTransaction(db, actor(persona), fn);

  /** Asks a question (and follow-ups in the same chat); returns the last answer's id. */
  const ask = async (persona: PersonaName, questions: string[]) => {
    let conversationId: string | undefined;
    for (const message of questions) {
      log(`  ${persona}: ${message}`);
      ({ conversationId } = await chat.askAndWait(actor(persona), { message, conversationId }));
    }
    return as(persona, async () => {
      const [answer] = await tenantDb.tx
        .select({ id: messages.id })
        .from(messages)
        .where(
          and(eq(messages.conversationId, conversationId ?? ''), eq(messages.role, 'assistant')),
        )
        .orderBy(desc(messages.createdAt))
        .limit(1);
      return answer?.id ?? '';
    });
  };

  log('Chats');
  let ownerAnswer = '';
  for (const persona of ['owner', 'hr', 'engineering'] as const) {
    const cases = casesFor(evalSet, PERSONA_GROUPS[persona]);
    // A question answered with citations, then a follow-up in the same chat.
    if (cases.followUp) {
      const history = cases.followUp.history.filter((m) => m.role === 'user').map((m) => m.content);
      await ask(persona, [...history, cases.followUp.question]);
    }
    if (cases.factual) {
      const id = await ask(persona, [cases.factual.question]);
      if (persona === 'owner') ownerAnswer = id;
    }
    // Another team's document: "not found" for this persona.
    if (cases.restricted) await ask(persona, [cases.restricted.question]);
  }

  log('A downvoted answer, shared with admins');
  if (ownerAnswer) {
    await as('owner', () =>
      conversations.rate(actor('owner'), ownerAnswer, {
        rating: 'down',
        reason: 'incomplete',
        comment: 'It leaves out who to ask for an exception.',
      }),
    );
    await as('owner', () => conversations.shareForEvals(actor('owner'), ownerAnswer));
  }

  log('A sharing change');
  await shareWithOwner(app, input);

  log('Eval runs (retrieval only over the full set, then the smoke set answered)');
  await runEvalSet(app, input, { answer: false, rerank: false });
  await runEvalSet(app, input, {
    smokeOnly: true,
    // Offline chat models (CHAT_PROVIDER=fake, CI) can't write the judge's verdicts.
    answer: input.env.CHAT_PROVIDER !== 'fake',
    // Cohere's trial key allows 10 rerank calls a minute (RERANKER defaults to cohere with a key).
    rerankPerMinute:
      (input.env.RERANKER ?? (input.env.COHERE_API_KEY ? 'cohere' : 'none')) === 'cohere'
        ? 10
        : undefined,
  });
}

/** The first case of each kind asked as exactly these groups. */
function casesFor(set: EvalSetFile, groupNames: string[]) {
  const same = (c: EvalCase) =>
    c.askAs.groups.length === groupNames.length &&
    groupNames.every((name) => c.askAs.groups.includes(name));
  const first = (type: EvalCase['type']) => set.cases.find((c) => c.type === type && same(c));
  return {
    factual: first('factual'),
    followUp: first('follow_up'),
    restricted: first('restricted'),
  };
}

/** Shares one HR document with the owner too: an audit entry, without changing any eval
 * (runs ask as groups, never as the owner). */
async function shareWithOwner(app: INestApplicationContext, input: ShowcaseInput) {
  const title = input.hrTitles[0];
  if (!title) return;
  const db = app.get<Database>(DATABASE);
  const tenantDb = app.get(TenantDb);
  const hr: Actor = { tenantId: input.tenantId, userId: input.personas.hr };
  await runInTenantTransaction(db, hr, async () => {
    const [document] = await tenantDb.tx
      .select({ id: documents.id })
      .from(documents)
      .where(eq(documents.title, title));
    const [group] = await tenantDb.tx
      .select({ id: groups.id })
      .from(groups)
      .where(eq(groups.name, 'HR'));
    if (!document || !group) return;
    await app.get(DocumentsService).updateSharing(hr, document.id, {
      type: 'restricted',
      groupIds: [group.id],
      userIds: [input.personas.owner],
    });
  });
}

async function runEvalSet(
  app: INestApplicationContext,
  input: ShowcaseInput,
  config: Record<string, unknown>,
) {
  const db = app.get<Database>(DATABASE);
  const tenantDb = app.get(TenantDb);
  const owner: Actor = { tenantId: input.tenantId, userId: input.personas.owner };
  const run = await runInTenantTransaction(db, owner, async () => {
    const [set] = await tenantDb.tx
      .select({ id: evalSets.id })
      .from(evalSets)
      .where(eq(evalSets.name, input.evalSet.name));
    if (!set) throw new Error(`No eval set named "${input.evalSet.name}" in the template`);
    return app.get(EvalRunsService).createRun(owner, set.id, evalRunConfigSchema.parse(config));
  });
  const outcome = await runEval(
    {
      db,
      ...createAiProviders(input.env),
      limits: usageLimitsFromEnv(input.env),
      minRelevance: input.env.ANSWER_MIN_RELEVANCE,
      onProgress: (done, total) => process.stdout.write(`\r    ${String(done)}/${String(total)}`),
    },
    { tenantId: input.tenantId, runId: run.id },
  );
  process.stdout.write('\n');
  if (outcome.status === 'failed') throw new Error(`Eval run failed: ${outcome.error ?? ''}`);
}
