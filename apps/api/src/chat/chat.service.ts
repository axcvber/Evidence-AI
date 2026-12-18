import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import type {
  CitationVerification,
  HistoryMessage,
  ModelRegistry,
  RetrievedPassage,
  UsageLimits,
} from '@evidence/ai';
import {
  answerQuestion,
  assertWithinLimit,
  CostLimitExceededError,
  EmptyAnswerError,
  FirstTextTimeoutError,
  HISTORY_MESSAGES,
  isProviderOutage,
  StreamInterruptedError,
  withTrace,
  withUsageMetadata,
} from '@evidence/ai';
import type { Database, MessageSource } from '@evidence/db';
import {
  citations,
  conversations,
  loadUserPrincipals,
  messages,
  withTenantContext,
} from '@evidence/db';
import type {
  AnswerStatus,
  ChatModelId,
  CitationCheck,
  ChatSource,
  chatEndpoints,
  ValidatedInput,
} from '@evidence/shared';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { createUIMessageStream, pipeUIMessageStreamToResponse, UIMessageStreamWriter } from 'ai';
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import { DATABASE } from '../database/database.module.js';
import type { Actor } from '../documents/actor.js';
import { CostLimitError } from '../search/search.errors.js';
import { SearchService } from '../search/search.service.js';
import { runInTenantTransaction } from '../tenancy/run-in-tenant-transaction.js';
import { TenantDb } from '../tenancy/tenant-db.js';
import { USAGE_LIMITS } from '../usage/usage-limits.module.js';
import {
  MODEL_REGISTRY,
  WorkspaceSettingsService,
} from '../workspace-settings/workspace-settings.service.js';
import { ChatNotConfiguredError, ConversationNotFoundError } from './chat.errors.js';
import type { ChatUIMessage } from './chat-message.js';
import { excerptOf } from './excerpt.js';

export type ChatInput = ValidatedInput<typeof chatEndpoints.send>['body'];

export interface ChatOptions {
  /** Below this reranker score for the best passage, answer "not found" without a model call. */
  minRelevance: number;
  /** The AI SDK's retries per model before falling back (default 1; tests use 0). */
  maxRetries?: number;
}
export const CHAT_OPTIONS = Symbol('CHAT_OPTIONS');

/**
 * One retry per model, then the next provider: the asker is waiting, and the AI SDK's backoff
 * made a Gemini 503 ("high demand") take 18 s before falling back with its default of two.
 */
const CHAT_MAX_RETRIES = 1;
const TITLE_CHARS = 80;

/** One question and everything needed to answer it once the request has committed. */
interface Turn {
  actor: Actor;
  conversationId: string;
  messageId: string;
  question: string;
  history: HistoryMessage[];
  model: ChatModelId;
  collectionIds: string[] | undefined;
  startedAt: number;
}

/** What the answer has produced so far, saved even when it fails. */
interface Progress {
  text: string;
  searchQuery: string | null;
  sources: MessageSource[];
  firstTokenMs: number | null;
  model: ChatModelId | null;
  fellBack: boolean;
  inputTokens: number;
  outputTokens: number;
  verification: CitationVerification | null;
}

const TEXT_ID = 'answer';

function titleOf(question: string): string {
  const line = question.replace(/\s+/g, ' ').trim();
  return line.length > TITLE_CHARS ? `${line.slice(0, TITLE_CHARS - 1)}…` : line;
}

function chatSource(result: RetrievedPassage, n: number): ChatSource {
  return {
    n,
    chunkId: result.chunkId,
    documentId: result.documentId,
    versionId: result.versionId,
    chunkIndex: result.chunkIndex,
    documentTitle: result.documentTitle,
    headingPath: result.headingPath,
    pageStart: result.pageStart,
    pageEnd: result.pageEnd,
    excerpt: excerptOf(result.text),
  };
}

/** What the asker sees when an answer fails after the stream has started. */
function clientMessage(error: unknown): string {
  // From a model call, or from retrieval's embedding (which SearchService turns into its 402).
  if (error instanceof CostLimitExceededError || error instanceof CostLimitError) {
    return error.message;
  }
  if (
    error instanceof StreamInterruptedError ||
    error instanceof EmptyAnswerError ||
    error instanceof FirstTextTimeoutError ||
    isProviderOutage(error)
  ) {
    return 'The AI provider is unavailable right now. Please try again in a moment.';
  }
  return 'Something went wrong while answering. Please try again.';
}

/**
 * Answers a question from the passages the asker may read, as an AI SDK UI message stream.
 * The request's transaction only checks access and saves the question; the answer streams
 * after it commits (`TenantDb.afterCommit`), so no database transaction waits on a model, and
 * uses short tenant transactions of its own.
 */
@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly tenantDb: TenantDb,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(MODEL_REGISTRY) private readonly registry: ModelRegistry,
    @Inject(CHAT_OPTIONS) private readonly options: ChatOptions,
    private readonly search: SearchService,
    private readonly settings: WorkspaceSettingsService,
    @Inject(USAGE_LIMITS) private readonly limits: UsageLimits,
  ) {}

  /** Who a turn's paid calls are for, with the usage limits they must stay within. */
  private callContext(actor: Actor) {
    return { ...actor, limits: this.limits };
  }

  /** Checks and saves the question in the request's transaction; the answer streams after. */
  async start(actor: Actor, input: ChatInput, response: ServerResponse): Promise<void> {
    const turn = await this.prepare(actor, input);
    this.tenantDb.afterCommit(() => {
      this.respond(turn, response);
      return Promise.resolve();
    });
  }

  /**
   * One whole turn without HTTP, for scripts (the demo template's showcase): the question is
   * saved in its own tenant transaction, then the answer is generated, checked and saved as
   * for a request. Resolves when the answer is saved.
   */
  async askAndWait(actor: Actor, input: ChatInput): Promise<{ conversationId: string }> {
    const turn = await runInTenantTransaction(this.db, actor, () => this.prepare(actor, input));
    const reader = this.uiStream(turn, new AbortController().signal).getReader();
    while (!(await reader.read()).done) {
      // Only the saved answer matters here, not the stream.
    }
    return { conversationId: turn.conversationId };
  }

  /** The checks and the saved question of a turn, in the current tenant transaction. */
  private async prepare(actor: Actor, input: ChatInput): Promise<Turn> {
    const startedAt = performance.now();
    if (!this.search.configured || this.registry.available().length === 0) {
      throw new ChatNotConfiguredError();
    }
    try {
      await assertWithinLimit(this.db, {
        ...this.callContext(actor),
        estimatedCostUsd: 0,
      });
    } catch (error) {
      if (error instanceof CostLimitExceededError) throw new CostLimitError(error);
      throw error;
    }

    const conversationId = input.conversationId ?? randomUUID();
    const history = input.conversationId
      ? await this.continueConversation(input.conversationId)
      : await this.startConversation(actor, conversationId, input.message);
    await this.tenantDb.tx.insert(messages).values({
      tenantId: actor.tenantId,
      conversationId,
      userId: actor.userId,
      role: 'user',
      content: input.message,
    });

    const turn: Turn = {
      actor,
      conversationId,
      messageId: randomUUID(),
      question: input.message,
      history,
      model: await this.settings.chatModel(actor.tenantId),
      collectionIds: input.collectionIds,
      startedAt,
    };
    return turn;
  }

  private async startConversation(
    actor: Actor,
    id: string,
    question: string,
  ): Promise<HistoryMessage[]> {
    await this.tenantDb.tx.insert(conversations).values({
      id,
      tenantId: actor.tenantId,
      userId: actor.userId,
      title: titleOf(question),
    });
    return [];
  }

  /** The conversation's recent messages; RLS shows only the asker's own conversations. */
  private async continueConversation(id: string): Promise<HistoryMessage[]> {
    const tx = this.tenantDb.tx;
    const [conversation] = await tx
      .update(conversations)
      .set({ updatedAt: new Date() })
      .where(eq(conversations.id, id))
      .returning({ id: conversations.id });
    if (!conversation) throw new ConversationNotFoundError();
    const recent = await tx
      .select({ role: messages.role, content: messages.content })
      .from(messages)
      .where(and(eq(messages.conversationId, id), ne(messages.content, '')))
      .orderBy(desc(messages.createdAt))
      .limit(HISTORY_MESSAGES);
    return recent.reverse();
  }

  private respond(turn: Turn, response: ServerResponse): void {
    // The asker went away: stop generating (and paying), and save what there is.
    const abort = new AbortController();
    response.on('close', () => {
      if (!response.writableFinished) abort.abort();
    });
    const stream = this.uiStream(turn, abort.signal);
    void pipeUIMessageStreamToResponse({
      response,
      stream,
      // The SDK always sends `Connection: keep-alive`, even when the request asked to close.
      // Node's parser then refuses the next request on that socket, so a proxy that reuses it
      // (Next's rewrite does) gets an empty 400. Answer with what the request asked for.
      headers: {
        connection: /\bclose\b/i.test(response.req.headers.connection ?? '')
          ? 'close'
          : 'keep-alive',
        // Compressing proxies buffer the whole stream (Next's gzip held every answer until it
        // ended); `no-transform` tells them to pass it through as is, and
        // `X-Accel-Buffering: no` does the same for nginx-style proxies.
        'cache-control': 'no-cache, no-transform',
        'x-accel-buffering': 'no',
      },
      // A comment every 15 s keeps proxies from timing out (Next's dev proxy: 30 s idle) while
      // a reasoning model thinks before its first word.
      keepAliveMs: 15_000,
    }).catch((error: unknown) => {
      this.logger.warn(
        `Streaming the answer failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    });
  }

  /** The turn's answer as a UI message stream; generating it saves the answer. */
  private uiStream(turn: Turn, abortSignal: AbortSignal) {
    return createUIMessageStream<ChatUIMessage>({
      execute: async ({ writer }) => {
        await withTrace(
          'chat',
          { ...turn.actor, input: { question: turn.question, followUp: turn.history.length > 0 } },
          () =>
            withUsageMetadata({ messageId: turn.messageId }, () =>
              this.answer(turn, writer, abortSignal),
            ),
          (status) => ({ status }),
        );
      },
      onError: (error) => {
        if (
          !(error instanceof CostLimitExceededError) &&
          !(error instanceof CostLimitError) &&
          !isProviderOutage(error)
        ) {
          this.logger.error(
            `Answer failed: ${error instanceof Error ? (error.stack ?? error.message) : 'unknown error'}`,
          );
        }
        return clientMessage(error);
      },
    });
  }

  private async answer(
    turn: Turn,
    writer: UIMessageStreamWriter<ChatUIMessage>,
    abortSignal: AbortSignal,
  ): Promise<AnswerStatus> {
    const progress: Progress = {
      text: '',
      searchQuery: null,
      sources: [],
      firstTokenMs: null,
      model: null,
      fellBack: false,
      inputTokens: 0,
      outputTokens: 0,
      verification: null,
    };
    const metadata = { conversationId: turn.conversationId, messageId: turn.messageId };
    writer.write({ type: 'start', messageId: turn.messageId, messageMetadata: metadata });
    const writeText = (delta: string) => {
      progress.firstTokenMs ??= Math.round(performance.now() - turn.startedAt);
      progress.text += delta;
      writer.write({ type: 'text-delta', id: TEXT_ID, delta });
    };

    let status: AnswerStatus;
    try {
      status = await this.generate(turn, writer, abortSignal, progress, writeText);
    } catch (error) {
      if (error instanceof StreamInterruptedError) progress.text = error.text;
      await this.save(turn, 'failed', progress, null);
      throw error;
    }
    const citationCheck = this.citationCheckOf(status, progress);
    await this.save(turn, status, progress, citationCheck);
    writer.write({
      type: 'finish',
      messageMetadata: {
        ...metadata,
        status,
        model: progress.model ?? undefined,
        fellBack: progress.fellBack,
        citationCheck: citationCheck ?? undefined,
      },
    });
    return status;
  }

  private async generate(
    turn: Turn,
    writer: UIMessageStreamWriter<ChatUIMessage>,
    abortSignal: AbortSignal,
    progress: Progress,
    writeText: (delta: string) => void,
  ): Promise<AnswerStatus> {
    const { actor } = turn;
    const outcome = await answerQuestion(
      { ...this.search.retrievalDeps, registry: this.registry },
      this.callContext(actor),
      {
        question: turn.question,
        history: turn.history,
        model: turn.model,
        principalsFor: (tx) => loadUserPrincipals(tx, actor.userId),
        minRelevance: this.options.minRelevance,
        filters: { collectionIds: turn.collectionIds },
        maxRetries: this.options.maxRetries ?? CHAT_MAX_RETRIES,
        abortSignal,
      },
      {
        onStage: (stage) => {
          writer.write({ type: 'data-status', data: { stage }, transient: true });
        },
        onQuery: (query) => {
          progress.searchQuery = query;
        },
        onSources: (results) => {
          progress.sources = results.map((result, index) => ({
            n: index + 1,
            chunkId: result.chunkId,
            documentId: result.documentId,
            versionId: result.versionId,
            rerankScore: result.rerankScore,
          }));
          writer.write({
            type: 'data-sources',
            data: { sources: results.map((result, index) => chatSource(result, index + 1)) },
          });
        },
        onTextStart: () => writer.write({ type: 'text-start', id: TEXT_ID }),
        onText: writeText,
        onTextEnd: () => writer.write({ type: 'text-end', id: TEXT_ID }),
        onSoftFailure: (step, error) => {
          const name = error instanceof Error ? error.name : 'unknown error';
          this.logger.warn(
            step === 'rewrite'
              ? `Query rewriting failed, searching with the question as typed: ${name}`
              : `Reranking failed, keeping the hybrid order: ${name}`,
          );
        },
      },
    );
    Object.assign(progress, {
      model: outcome.model,
      fellBack: outcome.fellBack,
      inputTokens: outcome.inputTokens,
      outputTokens: outcome.outputTokens,
      verification: outcome.verification,
    });
    if (outcome.verification) this.streamCitations(writer, outcome.verification);
    return outcome.status;
  }

  /** Streams each citation's verdict (rule 4); a failed check leaves them unverified. */
  private streamCitations(
    writer: UIMessageStreamWriter<ChatUIMessage>,
    verification: CitationVerification,
  ): void {
    if (verification.check === 'failed') {
      this.logger.warn(
        `Citation check failed, citations left unverified: ${verification.error instanceof Error ? verification.error.name : 'unknown error'}`,
      );
    }
    if (verification.citations.length > 0) {
      writer.write({
        type: 'data-citations',
        data: {
          citations: verification.citations.map(({ n, sentenceStart, sentenceEnd, verdict }) => ({
            n,
            sentenceStart,
            sentenceEnd,
            verdict,
          })),
        },
      });
    }
  }

  /** Answers that didn't complete (failed, stopped) aren't checked: null. */
  private citationCheckOf(status: AnswerStatus, progress: Progress): CitationCheck | null {
    if (status === 'answered') return progress.verification?.check ?? 'not_needed';
    return status === 'not_found' ? 'not_needed' : null;
  }

  /** Saves the assistant message with what the turn cost (all its usage_events rows). */
  private async save(
    turn: Turn,
    status: AnswerStatus,
    progress: Progress,
    citationCheck: CitationCheck | null,
  ): Promise<void> {
    const { actor } = turn;
    const startedAt = new Date(Date.now() - (performance.now() - turn.startedAt) - 1000);
    await withTenantContext(this.db, actor, async (tx) => {
      const cost = await tx.execute<{ total: string }>(sql`
        select coalesce(sum(cost_usd), 0)::text as total from usage_events
        where tenant_id = ${actor.tenantId}
          and created_at >= ${startedAt}
          and metadata ->> 'messageId' = ${turn.messageId}`);
      await tx.insert(messages).values({
        id: turn.messageId,
        tenantId: actor.tenantId,
        conversationId: turn.conversationId,
        userId: actor.userId,
        role: 'assistant',
        content: progress.text,
        status,
        searchQuery: progress.searchQuery,
        sources: progress.sources,
        model: progress.model,
        fellBack: progress.fellBack,
        inputTokens: progress.inputTokens,
        outputTokens: progress.outputTokens,
        costUsd: cost.rows[0]?.total ?? '0',
        latencyMs: Math.round(performance.now() - turn.startedAt),
        firstTokenMs: progress.firstTokenMs,
        citationCheck,
      });
      const verified = progress.verification?.citations ?? [];
      if (verified.length > 0) {
        await tx.insert(citations).values(
          verified.map((citation) => ({
            tenantId: actor.tenantId,
            messageId: turn.messageId,
            userId: actor.userId,
            sourceNumber: citation.n,
            chunkId: citation.chunkId,
            sentenceStart: citation.sentenceStart,
            sentenceEnd: citation.sentenceEnd,
            verdict: citation.verdict,
            reason: citation.reason,
          })),
        );
      }
    });
  }
}
