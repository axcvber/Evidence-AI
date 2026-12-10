import type { WorkspaceRoutes } from '@evidence/shared';
import { documentEndpoints, evalEndpoints, ROUTES } from '@evidence/shared';
import type { NamedRecord } from '@/features/shell/lib/breadcrumb-trail';
import { breadcrumbTrail } from '@/features/shell/lib/breadcrumb-trail';
import { WorkspaceBreadcrumbs } from '@/features/shell/components/workspace-breadcrumbs';
import { serverApi } from '@/lib/api/server-api';
import { getServerSession } from '@/lib/session';

/** The header's breadcrumbs for every workspace page, names included, rendered on the server. */
export default async function Breadcrumbs({
  params,
}: {
  params: Promise<{ slug: string; segments: string[] }>;
}) {
  const { slug, segments } = await params;
  const workspace = (await getServerSession())?.activeWorkspace;
  if (workspace?.slug !== slug) return null;

  const routes = ROUTES.WORKSPACE(slug);
  const { crumbs, record } = breadcrumbTrail(routes, segments);
  const name = record ? await recordName(record) : undefined;
  const last = crumbs.at(-1);
  if (name && last) last.label = name;

  return <WorkspaceBreadcrumbs workspace={rootCrumb(workspace.name, routes)} crumbs={crumbs} />;
}

function rootCrumb(name: string, routes: WorkspaceRoutes) {
  return { label: name, href: routes.ASK };
}

/**
 * The record's name through the API, so access is checked as on the page itself. Any refusal
 * (not shared, wrong role, deleted) keeps the generic label; the page shows the error.
 */
async function recordName(record: NamedRecord): Promise<string | undefined> {
  try {
    switch (record.kind) {
      case 'document':
        return (await serverApi(documentEndpoints.get, { params: { documentId: record.id } }))
          .title;
      case 'evalRun': {
        const run = await serverApi(evalEndpoints.getRun, { params: { evalRunId: record.id } });
        return `${run.evalSetName} run`;
      }
      case 'evalSet': {
        const sets = await serverApi(evalEndpoints.listSets, { query: { limit: 100 } });
        return sets.items.find((set) => set.id === record.id)?.name;
      }
    }
  } catch {
    return undefined;
  }
}
