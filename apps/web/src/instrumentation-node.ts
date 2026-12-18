import { getServerEnv } from './env';

// Imported by instrumentation.ts when the Node.js server starts: check every server variable now,
// so a misconfigured deploy fails at startup instead of on the first request. (next.config only
// reads what the build needs: `getBuildEnv` in env.ts.) Next keeps serving 500s when `register`
// throws, so the process exits instead: the container then fails to start and its log says which
// variable is wrong.
try {
  getServerEnv();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
