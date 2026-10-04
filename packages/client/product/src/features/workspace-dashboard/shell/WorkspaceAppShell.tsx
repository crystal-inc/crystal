import type { ReactNode } from 'react';
import type { DashboardRoute } from '@/navigation/routes';
import { SidebarAppShell } from '@/shared/app-shell/layouts/SidebarAppShell';
import { DashboardSidebar } from './DashboardSidebar';

export function WorkspaceAppShell({
  route,
  titlebar,
  children,
}: {
  route: DashboardRoute;
  titlebar: ReactNode;
  children: ReactNode;
}) {
  return (
    <SidebarAppShell
      label='Workspace dashboard'
      titlebar={titlebar}
      sidebar={<DashboardSidebar route={route} />}
    >
      {children}
    </SidebarAppShell>
  );
}
