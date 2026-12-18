import { ROUTES, withQuery } from '@evidence/shared';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { SessionHydrator } from '@/features/auth/components/session-hydrator';
import { ActivateWorkspace } from '@/features/workspace/components/activate-workspace';
import { AppSidebar } from '@/features/shell/components/app-sidebar';
import { WorkspaceHeader } from '@/features/shell/components/workspace-header';
import { WorkspaceProvider } from '@/features/workspace/context/workspace-context';
import { getServerSession } from '@/lib/session';
import { SIDEBAR_COOKIE_NAME, sidebarOpenFromCookie } from '@/lib/sidebar-state';

export default async function WorkspaceLayout({
  children,
  breadcrumbs,
  params,
}: {
  children: ReactNode;
  breadcrumbs: ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const session = await getServerSession();
  if (!session) redirect(withQuery(ROUTES.LOGIN, { next: ROUTES.WORKSPACE(slug).ASK }));
  if (session.activeWorkspace?.slug !== slug) return <ActivateWorkspace slug={slug} />;
  // The sidebar as it was left (collapsed or expanded), so a reload doesn't flip it open.
  const sidebarOpen = sidebarOpenFromCookie((await cookies()).get(SIDEBAR_COOKIE_NAME)?.value);

  return (
    <WorkspaceProvider value={{ user: session.user, workspace: session.activeWorkspace }}>
      <SessionHydrator session={session} />
      <SidebarProvider defaultOpen={sidebarOpen}>
        <AppSidebar />
        <SidebarInset>
          <WorkspaceHeader breadcrumbs={breadcrumbs} />
          {/* The chat runs to the bottom of the screen: no bottom padding under its question box. */}
          <div className="mx-auto w-full max-w-5xl space-y-6 p-6 has-[[data-chat-page]]:pb-0">
            {children}
          </div>
        </SidebarInset>
      </SidebarProvider>
    </WorkspaceProvider>
  );
}
