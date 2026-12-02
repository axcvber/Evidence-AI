import { LangfuseSpanProcessor } from '@langfuse/otel';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';

export interface TracingConfig {
  baseUrl?: string | undefined;
  publicKey?: string | undefined;
  secretKey?: string | undefined;
  /** False turns tracing off even with keys (e.g. e2e). */
  enabled?: boolean | undefined;
  /** Shown in Langfuse as the trace environment, e.g. `development`. */
  environment: string;
}

export interface Tracing {
  /** Sends what is buffered and stops; call it before the process exits. */
  shutdown(): Promise<void>;
}

/**
 * Sends the AI SDK's spans (every embedding, rerank and chat call made with
 * `experimental_telemetry`) and our own observations to Langfuse. Without all three Langfuse
 * settings, or with `enabled: false`, nothing is registered and tracing costs nothing.
 */
export function startTracing(config: TracingConfig): Tracing | null {
  if (config.enabled === false) return null;
  if (!config.baseUrl || !config.publicKey || !config.secretKey) return null;
  const processor = new LangfuseSpanProcessor({
    baseUrl: config.baseUrl,
    publicKey: config.publicKey,
    secretKey: config.secretKey,
    environment: config.environment,
  });
  const provider = new NodeTracerProvider({ spanProcessors: [processor] });
  provider.register();
  return {
    // Langfuse's docs: flush the processor before exit so batched spans are sent.
    shutdown: async () => {
      await processor.forceFlush();
      await provider.shutdown();
    },
  };
}
