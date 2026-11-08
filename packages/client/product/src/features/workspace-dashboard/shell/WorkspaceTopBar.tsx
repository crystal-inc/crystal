import { useNavigation } from '@/navigation/RouterProvider';
import { DashboardBackButton } from '@/shared/app-shell/controls/DashboardBackButton';
import { NotificationCenter } from '@/features/notifications/ui/NotificationCenter';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { useState, type ReactNode } from 'react';
import { ShareDialog } from '@/features/sharing/ui/ShareDialog';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useProjectRoute } from '../projects/queries/useProjectRoute';
import { useProjectSummary } from '../projects/queries/useProjectSummary';
import { type ProjectId } from '@repo/workspace';
import { type DashboardRoute } from '@/navigation/routes';
import { NewWorkspaceButton } from './NewWorkspaceButton';

const BAR_TITLE_CLASS =
  'truncate text-[14px] font-semibold leading-8 tracking-[-0.01em] text-[var(--dashboard-text)]';

/** A project's name, in the bar as Drafts' title is; nothing until the project has loaded. */
function ProjectBarTitle({
  projectId,
  linkId,
}: {
  projectId: ProjectId;
  linkId?: string;
}) {
  const project = useProjectSummary(projectId, linkId);
  return project ? <h1 className={BAR_TITLE_CLASS}>{project.name}</h1> : null;
}

/** The page a collection route names, shown beside the way back. A project's comes from the project. */
const ROUTE_TITLES: Partial<Record<DashboardRoute['screen'], string>> = {
  recents: 'Recents',
  drafts: 'Drafts',
  'shared-with-me': 'Shared with me',
  favorites: 'Favorites',
  'resource-trash': 'Personal trash',
};

/**
 * The sheet's action bar: one row across the top of the content. A route other than the
 * dashboard leads with the way back; the trailing run holds the route's controls and ends on
 * New file, the page's one filled action. It is not a titlebar — the window has none; the empty
 * run between the two ends stays a window drag region because nothing interactive covers it.
 */
export function WorkspaceTopBar({
  route,
  actions,
}: {
  route: DashboardRoute;
  actions?: ReactNode;
}) {
  const { navigate } = useNavigation();
  return (
    <div
      role='toolbar'
      aria-label='Workspace actions'
      // The design's bar: 32px controls 16px from the tray's top and right
      // edges, 8px apart.
      className='flex h-12 shrink-0 items-end gap-2 px-4'
    >
      {route.screen !== 'dashboard' ? (
        <DashboardBackButton
          onClick={() => navigate({ screen: 'dashboard' })}
        />
      ) : null}
      {ROUTE_TITLES[route.screen] ? (
        <h1 className={BAR_TITLE_CLASS}>{ROUTE_TITLES[route.screen]}</h1>
      ) : route.screen === 'project' ? (
        <ProjectBarTitle projectId={route.projectId} linkId={route.linkId} />
      ) : null}
      <div className='min-w-0 flex-1' />
      {route.screen === 'project' ? (
        <ProjectShare
          key={`${route.projectId}:${route.linkId ?? ''}`}
          projectId={route.projectId}
          linkId={route.linkId}
        />
      ) : null}
      <NotificationsButton />
      {actions}
      <NewWorkspaceButton route={route} />
    </div>
  );
}

export function ProjectShare({
  projectId,
  linkId,
}: {
  projectId: ProjectId;
  linkId?: string;
}) {
  const { hosted } = useWorkspaceCatalog();
  const query = useProjectRoute(projectId, linkId);
  const [open, setOpen] = useState(false);
  if (
    hosted?.version !== 2 ||
    query.isError ||
    !query.data ||
    !query.data.project.capabilities.canView
  )
    return null;
  return (
    <>
      <Button disabled={query.isFetching} onClick={() => setOpen(true)}>
        Share project
      </Button>
      {open ? (
        <ShareDialog
          resource={{ kind: 'project', id: projectId }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function NotificationsButton() {
  const { hosted } = useWorkspaceCatalog();
  const [open, setOpen] = useState(false);
  return hosted?.version === 2 ? (
    <>
      <Button onClick={() => setOpen(true)}>Notifications</Button>
      {open ? (
        <Dialog
          open
          onClose={() => setOpen(false)}
          ariaLabel='Notifications'
          className='w-[520px] max-w-[calc(100vw-32px)] max-h-[calc(100dvh-48px)] overflow-y-auto p-4'
        >
          <Button onClick={() => setOpen(false)}>Close</Button>
          <NotificationCenter key={hosted.scope.key} />
        </Dialog>
      ) : null}
    </>
  ) : null;
}
