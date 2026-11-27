import { ROUTES, withQuery } from '@evidence/shared';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { Separator } from '@/components/ui/separator';
import { SidebarInset, SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar';
import { SessionHydrator } from '@/features/auth/session-hydrator';
import { ActivateWorkspace } from '@/features/workspace/activate-workspace';
import { AppSidebar } from '@/features/workspace/app-sidebar';
import { WorkspaceProvider } from '@/features/workspace/workspace-context';
import { getServerSession } from '@/lib/session';

export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const session = await getServerSession();
  if (!session) redirect(withQuery(ROUTES.LOGIN, { next: ROUTES.WORKSPACE(slug).ASK }));
  if (session.activeWorkspace?.slug !== slug) return <ActivateWorkspace slug={slug} />;

  return (
    <WorkspaceProvider value={{ user: session.user, workspace: session.activeWorkspace }}>
      <SessionHydrator session={session} />
      <SidebarProvider>
        <AppSidebar />
        <SidebarInset>
          <header className="flex h-12 items-center gap-2 border-b px-4">
            <SidebarTrigger />
            <Separator orientation="vertical" className="h-4" />
            <span className="text-sm text-muted-foreground">{session.activeWorkspace.name}</span>
          </header>
          <div className="mx-auto w-full max-w-5xl space-y-6 p-6">{children}</div>
        </SidebarInset>
      </SidebarProvider>
    </WorkspaceProvider>
  );
}
