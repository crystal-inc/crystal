import type { DashboardRoute } from '@/navigation/routes';
import { AppShell } from '@/shared/app-shell';
import { WorkspaceRouteTitle } from './WorkspaceRouteTitle';

export function WorkspaceTopBar({ route }: { route: DashboardRoute }) {
  return (
    <AppShell.TopBar
      aria-label='Workspace titlebar'
      className='bg-transparent'
    >
      <WorkspaceRouteTitle route={route} />
    </AppShell.TopBar>
  );
}
