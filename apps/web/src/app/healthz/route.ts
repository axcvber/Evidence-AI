// Liveness of the web app for Dokploy's health check (PHASES 5.4). It calls nothing else, so an
// API outage doesn't mark the web container unhealthy; the proxy lets it through the gate.
export const dynamic = 'force-dynamic';

export function GET(): Response {
  return Response.json({ status: 'ok' }, { headers: { 'Cache-Control': 'no-store' } });
}
