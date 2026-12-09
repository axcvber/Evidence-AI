import { AsyncLocalStorage } from 'node:async_hooks';
import { ConsoleLogger, type LoggerService, type LogLevel } from '@nestjs/common';

/** What every log line written while handling a request carries (set by requestIdMiddleware). */
export const requestContext = new AsyncLocalStorage<{ requestId: string }>();

export type LogFormat = 'json' | 'pretty';

type JsonOptions = Parameters<ConsoleLogger['getJsonLogObject']>[1];

/**
 * One JSON object per line (read in Dokploy): Nest's JSON mode plus the request ID of the
 * request being handled, so every line of one request can be found from the ID its error
 * response or a user report gives. Never log bodies, questions, cookies or tokens.
 */
export class JsonLogger extends ConsoleLogger {
  constructor() {
    super({ json: true, colors: false });
  }

  protected override getJsonLogObject(message: unknown, options: JsonOptions) {
    const requestId = requestContext.getStore()?.requestId;
    return { ...super.getJsonLogObject(message, options), ...(requestId && { requestId }) };
  }
}

/** The app's logger: JSON in production, Nest's readable format elsewhere (LOG_FORMAT). */
export function createLogger(format: LogFormat, logLevels?: LogLevel[]): LoggerService {
  const logger = format === 'json' ? new JsonLogger() : new ConsoleLogger();
  if (logLevels) logger.setLogLevels(logLevels);
  return logger;
}
