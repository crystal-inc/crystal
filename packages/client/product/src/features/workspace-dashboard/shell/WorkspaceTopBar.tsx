import type { DashboardRoute } from '@/navigation/routes';
import { AppShell } from '@/shared/app-shell';
import { WorkspaceRouteTitle } from './WorkspaceRouteTitle';

export function WorkspaceTopBar({ route }: { route: DashboardRoute }) {
  return (
    // The row's separator is drawn by the shell across the whole work surface,
    // not here: a border on this header stops at the title column's edge and
    // leaves the right panel hanging under an unfinished line.
    <AppShell.TopBar
      aria-label='Workspace titlebar'
      className='bg-transparent'
    >
      <WorkspaceRouteTitle route={route} />
    </AppShell.TopBar>
  );
}
