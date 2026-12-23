import { TitlebarTextButton } from '@/shared/app-shell/controls/TitlebarTextButton';
import { WindowBar } from '@/shared/app-shell/controls/WindowBar';
import { PlaceTab } from '@/shared/app-shell/tabs/PlaceTab';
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

/** The page a route names, as the bar's open tab; it also titles the page, which has no other title. */
function BarPlace({ name }: { name: string }) {
  return (
    <>
      <h1 className='sr-only'>{name}</h1>
      <PlaceTab name={name} />
    </>
  );
}

/** A project's name, in the bar as Drafts' is; nothing until the project has loaded. */
function ProjectBarPlace({
  projectId,
  linkId,
}: {
  projectId: ProjectId;
  linkId?: string;
}) {
  const project = useProjectSummary(projectId, linkId);
  return project ? <BarPlace name={project.name} /> : null;
}

/** The page a collection route names. A project's comes from the project. */
const ROUTE_TITLES: Partial<Record<DashboardRoute['screen'], string>> = {
  recents: 'Recents',
  drafts: 'Drafts',
  'shared-with-me': 'Shared with me',
};

/**
 * The page's action bar, in the window's titlebar: the page as the open tab, away from Home, and
 * at the end the route's controls, as tall as the tab. They end on New file, the page's one filled
 * button.
 */
export function WorkspaceTopBar({
  route,
  actions,
}: {
  route: DashboardRoute;
  actions?: ReactNode;
}) {
  const title = ROUTE_TITLES[route.screen];
  return (
    <WindowBar
      role='toolbar'
      aria-label='Workspace actions'
      // Home has none: the prompt's question titles it.
      lead={
        title ? (
          <BarPlace name={title} />
        ) : route.screen === 'project' ? (
          <ProjectBarPlace projectId={route.projectId} linkId={route.linkId} />
        ) : null
      }
    >
      <div className='pointer-events-none ml-auto flex shrink-0 items-center gap-1.5 *:pointer-events-auto'>
        {route.screen === 'project' ? (
          <ProjectShare
            key={`${route.projectId}:${route.linkId ?? ''}`}
            projectId={route.projectId}
            linkId={route.linkId}
          />
        ) : null}
        <NotificationsButton />
        {actions}
        <NewWorkspaceButton route={route} appearance='bar' />
      </div>
    </WindowBar>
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
      <TitlebarTextButton
        disabled={query.isFetching}
        onClick={() => setOpen(true)}
      >
        Share project
      </TitlebarTextButton>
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
      <TitlebarTextButton onClick={() => setOpen(true)}>
        Notifications
      </TitlebarTextButton>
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
