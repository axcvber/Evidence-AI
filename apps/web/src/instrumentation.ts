// Runs once when a Next.js server starts, before it handles a request. Next calls `register` in
// every runtime and bundles this file for each, so Node-only code lives in instrumentation-node.ts,
// imported only in Node.js (Next's "Importing runtime-specific code"); the Edge bundle leaves it out.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./instrumentation-node');
  }
}
