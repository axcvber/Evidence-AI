import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import type {
  AnswerSource,
  CitationVerification,
  HistoryMessage,
  ModelRegistry,
  UsageLimits,
  VerifiableSource,
} from '@evidence/ai';
import {
  assertWithinLimit,
  buildAnswerPrompt,
  buildRewritePrompt,
  CostLimitExceededError,
  EmptyAnswerError,
  FirstTextTimeoutError,
  generateTextForTenant,
  HISTORY_MESSAGES,
  isNotFoundAnswer,
  isProviderOutage,
  parseRewrite,
  StreamInterruptedError,
  streamTextForTenant,
  verifyCitations,
  withTrace,
  withUsageMetadata,
} from '@evidence/ai';
import type { Database, MessageSource } from '@evidence/db';
import { citations, conversations, messages, withTenantContext } from '@evidence/db';
import type {
  AnswerStatus,
  ChatModelId,
  CitationCheck,
  ChatSource,
  chatEndpoints,
  SearchCandidate,
  ValidatedInput,
} from '@evidence/shared';
import { fastModelFor, NOT_FOUND_ANSWER } from '@evidence/shared';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { createUIMessageStream, pipeUIMessageStreamToResponse, UIMessageStreamWriter } from 'ai';
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import { DATABASE } from '../database/database.module.js';
import type { Actor } from '../documents/actor.js';
import { CostLimitError } from '../search/search.errors.js';
import { SearchService } from '../search/search.service.js';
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

/** Passages given to the model as numbered sources. */
export const ANSWER_SOURCES = 8;
const ANSWER_MAX_OUTPUT_TOKENS = 1500;
/**
 * One retry per model, then the next provider: the asker is waiting, and the AI SDK's backoff
 * made a Gemini 503 ("high demand") take 18 s before falling back with its default of two.
 */
const CHAT_MAX_RETRIES = 1;
const REWRITE_MAX_OUTPUT_TOKENS = 200;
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
  /** The numbered sources with their passages, for the citation check. */
  verifiable: VerifiableSource[];
  verification: CitationVerification | null;
}

const TEXT_ID = 'answer';

function titleOf(question: string): string {
  const line = question.replace(/\s+/g, ' ').trim();
  return line.length > TITLE_CHARS ? `${line.slice(0, TITLE_CHARS - 1)}…` : line;
}

function chatSource(result: SearchCandidate, n: number): ChatSource {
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

function answerSource(result: SearchCandidate, n: number): AnswerSource {
  return {
    n,
    title: result.documentTitle,
    headingPath: result.headingPath,
    pageStart: result.pageStart,
    pageEnd: result.pageEnd,
    text: result.text,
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
    this.tenantDb.afterCommit(() => {
      this.respond(turn, response);
      return Promise.resolve();
    });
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
    const stream = createUIMessageStream<ChatUIMessage>({
      execute: async ({ writer }) => {
        await withTrace(
          'chat',
          { ...turn.actor, input: { question: turn.question, followUp: turn.history.length > 0 } },
          () =>
            withUsageMetadata({ messageId: turn.messageId }, () =>
              this.answer(turn, writer, abort.signal),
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
      verifiable: [],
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
    if (status === 'answered') await this.verify(turn, writer, progress);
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
    if (turn.history.length > 0) {
      writer.write({ type: 'data-status', data: { stage: 'rewriting' }, transient: true });
    }
    const query = turn.history.length > 0 ? await this.rewrite(turn) : turn.question;
    progress.searchQuery = query;

    writer.write({ type: 'data-status', data: { stage: 'searching' }, transient: true });
    const retrieval = await withTenantContext(this.db, actor, (tx) =>
      this.search.retrieveIn(tx, actor, {
        query,
        limit: ANSWER_SOURCES,
        rerank: true,
        collectionIds: turn.collectionIds,
      }),
    );
    const results = retrieval.results;
    const best = results[0]?.rerankScore ?? 0;
    // Weak evidence: say so without paying a model to say it.
    if (results.length === 0 || (retrieval.reranked && best < this.options.minRelevance)) {
      writer.write({ type: 'text-start', id: TEXT_ID });
      writeText(NOT_FOUND_ANSWER);
      writer.write({ type: 'text-end', id: TEXT_ID });
      return 'not_found';
    }

    progress.verifiable = results.map((result, index) => ({
      ...answerSource(result, index + 1),
      chunkId: result.chunkId,
    }));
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
    writer.write({ type: 'data-status', data: { stage: 'answering' }, transient: true });

    writer.write({ type: 'text-start', id: TEXT_ID });
    const answer = await streamTextForTenant(this.db, this.registry, this.callContext(actor), {
      model: turn.model,
      ...buildAnswerPrompt({
        question: turn.question,
        sources: results.map((result, index) => answerSource(result, index + 1)),
        history: turn.history,
      }),
      maxOutputTokens: ANSWER_MAX_OUTPUT_TOKENS,
      maxRetries: this.options.maxRetries ?? CHAT_MAX_RETRIES,
      operation: 'chat.answer',
      abortSignal,
      onText: writeText,
    });
    writer.write({ type: 'text-end', id: TEXT_ID });
    Object.assign(progress, {
      model: answer.model,
      fellBack: answer.fellBack,
      inputTokens: answer.inputTokens,
      outputTokens: answer.outputTokens,
    });
    if (answer.aborted) return 'stopped';
    return isNotFoundAnswer(answer.text) ? 'not_found' : 'answered';
  }

  /**
   * Checks the answer's citations against their passages (rule 4) and streams each verdict.
   * The judge is the fast model of the provider that answered: if the workspace's provider was
   * down, its fast model likely is too. A failed check leaves the answer, unverified.
   */
  private async verify(
    turn: Turn,
    writer: UIMessageStreamWriter<ChatUIMessage>,
    progress: Progress,
  ): Promise<void> {
    writer.write({ type: 'data-status', data: { stage: 'verifying' }, transient: true });
    const verification = await verifyCitations(
      this.db,
      this.registry,
      this.callContext(turn.actor),
      {
        question: turn.question,
        answer: progress.text,
        sources: progress.verifiable,
        model: progress.model ?? turn.model,
        maxRetries: this.options.maxRetries ?? CHAT_MAX_RETRIES,
      },
    );
    progress.verification = verification;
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

  /** A follow-up as a standalone search query; the question as typed if rewriting fails. */
  private async rewrite(turn: Turn): Promise<string> {
    try {
      const { text } = await generateTextForTenant(
        this.db,
        this.registry,
        this.callContext(turn.actor),
        {
          model: fastModelFor(turn.model),
          ...buildRewritePrompt({ question: turn.question, history: turn.history }),
          maxOutputTokens: REWRITE_MAX_OUTPUT_TOKENS,
          maxRetries: this.options.maxRetries ?? CHAT_MAX_RETRIES,
          operation: 'chat.rewrite',
        },
      );
      return parseRewrite(text) ?? turn.question;
    } catch (error) {
      if (error instanceof CostLimitExceededError) throw error;
      this.logger.warn(
        `Query rewriting failed, searching with the question as typed: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
      return turn.question;
    }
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
