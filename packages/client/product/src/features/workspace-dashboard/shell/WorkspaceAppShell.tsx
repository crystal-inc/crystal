import type { ReactNode } from 'react';
import type { DashboardRoute } from '@/navigation/routes';
import { DashboardPrompt } from '../shared/prompt/DashboardPrompt';
import { TrayWindow } from '@/shared/app-shell/layouts/TrayWindow';
import { DashboardSidebar } from './DashboardSidebar';
import { WorkspaceTopBar } from './WorkspaceTopBar';

/**
 * Collections where a new file is most often started: they open with the compact prompt, the home
 * screen's own prompt without its greeting.
 */
const PROMPTED_SCREENS: ReadonlySet<DashboardRoute['screen']> = new Set([
  'recents',
  'drafts',
  'project',
]);

/**
 * The dashboard window: the shared tray window with the dashboard's sidebar, its action bar as the
 * tray's first row, and the compact prompt on the collections that start files.
 * `actions` are the route's own controls (view mode, import), placed before New file.
 */
export function WorkspaceAppShell({
  route,
  actions,
  bar,
  current = true,
  children,
}: {
  route: DashboardRoute;
  actions?: ReactNode;
  /** A page of the window that is not a collection (Settings) brings its own bar. */
  bar?: ReactNode;
  /** False while the tray shows such a page: no sidebar row is then the open one. */
  current?: boolean;
  children: ReactNode;
}) {
  return (
    <TrayWindow
      label='Workspace dashboard'
      sidebar={<DashboardSidebar route={route} current={current} />}
    >
      {bar ?? <WorkspaceTopBar route={route} actions={actions} />}
      {current && PROMPTED_SCREENS.has(route.screen) ? (
        <div className='shrink-0 px-10 pb-2'>
          <DashboardPrompt variant='compact' />
        </div>
      ) : null}
      {children}
    </TrayWindow>
  );
}
