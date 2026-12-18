// Runs once when a Next.js server starts, before it handles a request: check every server
// variable now, so a misconfigured deploy fails at startup instead of on the first request.
// (next.config only reads what the build needs: `getBuildEnv` in env.ts.) Next keeps serving
// 500s when `register` throws, so the process exits instead: the container then fails to start
// and its log says which variable is wrong.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { getServerEnv } = await import('./env');
  try {
    getServerEnv();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
