'use client';

import type { Capability, WorkspaceRoutes } from '@evidence/shared';
import { can, ROUTES } from '@evidence/shared';
import {
  FileText,
  FlaskConical,
  Gauge,
  History,
  MessageSquare,
  Search,
  Settings,
  ShieldCheck,
  type LucideIcon,
  Users,
  UsersRound,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from '@/components/ui/sidebar';
import { AccountMenu } from '@/features/account/components/account-menu';
import { useWorkspace } from '../../workspace/context/workspace-context';
import { WorkspaceSwitcher } from '../../workspace/components/workspace-switcher';

interface NavItem {
  label: string;
  href: (workspace: WorkspaceRoutes) => string;
  icon: LucideIcon;
  /** Hidden from roles without this capability (the API refuses them anyway). */
  capability?: Capability;
}

const sections: { label: string; items: NavItem[] }[] = [
  {
    label: 'Workspace',
    items: [
      { label: 'Ask', href: (w) => w.ASK, icon: MessageSquare, capability: 'ask' },
      { label: 'History', href: (w) => w.HISTORY, icon: History, capability: 'ask' },
      { label: 'Search', href: (w) => w.SEARCH, icon: Search, capability: 'search' },
      {
        label: 'Documents',
        href: (w) => w.DOCUMENTS,
        icon: FileText,
        capability: 'documents.read',
      },
      { label: 'Evals', href: (w) => w.EVALS, icon: FlaskConical, capability: 'evals.run' },
    ],
  },
  {
    label: 'Settings',
    items: [
      { label: 'Workspace', href: (w) => w.SETTINGS.WORKSPACE, icon: Settings },
      { label: 'Members', href: (w) => w.SETTINGS.MEMBERS, icon: Users },
      { label: 'Groups', href: (w) => w.SETTINGS.GROUPS, icon: UsersRound },
      { label: 'Access', href: (w) => w.SETTINGS.ACCESS, icon: ShieldCheck },
      {
        label: 'Usage',
        href: (w) => w.SETTINGS.USAGE,
        icon: Gauge,
        capability: 'usage.view',
      },
    ],
  },
];

export function AppSidebar() {
  const pathname = usePathname();
  const { workspace } = useWorkspace();
  // On phones the sidebar is a sheet over the page: close it once a link is followed.
  const { setOpenMobile } = useSidebar();
  const paths = ROUTES.WORKSPACE(workspace.slug);

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <WorkspaceSwitcher />
      </SidebarHeader>
      <SidebarContent>
        {sections.map((section) => (
          <SidebarGroup key={section.label}>
            <SidebarGroupLabel>{section.label}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {section.items
                  .filter((item) => !item.capability || can(workspace.role, item.capability))
                  .map((item) => {
                    const href = item.href(paths);
                    return (
                      <SidebarMenuItem key={item.label}>
                        <SidebarMenuButton
                          asChild
                          isActive={pathname.startsWith(href)}
                          tooltip={item.label}
                        >
                          <Link href={href} onClick={() => setOpenMobile(false)}>
                            <item.icon />
                            <span>{item.label}</span>
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    );
                  })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarFooter>
        <AccountMenu />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
