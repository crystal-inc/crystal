import { useNavigation } from '@/navigation/RouterProvider';
import {
  DashboardBackButton,
  DASHBOARD_BACK_BUTTON_LEADING_OFFSET,
} from '@/shared/app-shell/controls/DashboardBackButton';
import { NotificationCenter } from '@/features/notifications/ui/NotificationCenter';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { useState } from 'react';
import { ShareDialog } from '@/features/sharing/ui/ShareDialog';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useProjectRoute } from '../projects/queries/useProjectRoute';
import { type ProjectId } from '@repo/workspace';
import { type DashboardRoute } from '@/navigation/routes';
import {
  AppShell,
  DASHBOARD_BAR_HEIGHT,
  WORK_SURFACE_CONTENT_INSET,
  WORK_SURFACE_GUTTER,
} from '@/shared/app-shell';
import { CrystalMark } from '@/shared/components/CrystalMark';
import { DASHBOARD_SIDEBAR_WIDTH } from './DashboardSidebar';
import { NewWorkspaceButton } from './NewWorkspaceButton';

/**
 * The dashboard's titlebar — one row, taller than the shell's standard bar
 * because it is the window's whole top strip and its contents were pressed
 * into the corners at the standard inset. Both occupants align to what sits
 * BELOW them rather than to the window: the brand starts where the
 * work-surface sheet starts (past the sidebar, so it heads the content rather
 * than crowding the traffic lights), and the one action ends on the content
 * COLUMN's right edge — the line every card below it ends on — so it keeps
 * the column's own margin from the window instead of touching the border.
 * Identity lives in the sidebar's account row, not here.
 */
export function WorkspaceTopBar({ route }: { route: DashboardRoute }) {
  const { navigate } = useNavigation();
  return (
    <AppShell.TopBar
      aria-label='Workspace titlebar'
      height={DASHBOARD_BAR_HEIGHT}
    >
      {route.screen !== 'dashboard' ? (
        <div
          className='pointer-events-auto absolute flex h-full items-center'
          style={{ left: DASHBOARD_BACK_BUTTON_LEADING_OFFSET }}
        >
          <DashboardBackButton
            onClick={() => navigate({ screen: 'dashboard' })}
          />
        </div>
      ) : null}
      <div
        className='pointer-events-auto flex h-full min-w-0 flex-1 items-center gap-1.5'
        style={{
          // The sheet's left edge: the sidebar's full width plus the gutter
          // the surface keeps from it.
          paddingLeft: DASHBOARD_SIDEBAR_WIDTH + WORK_SURFACE_GUTTER,
          // The content column's right edge: the surface's gutter plus its
          // content inset.
          paddingRight: WORK_SURFACE_GUTTER + WORK_SURFACE_CONTENT_INSET,
        }}
      >
        <div className='flex select-none items-center gap-2'>
          <CrystalMark solid className='size-[18px] shrink-0 text-foreground' />
          <span className='text-title font-semibold tracking-[-0.01em] text-foreground'>
            Crystal
          </span>
        </div>
        {/* The empty run stays a drag region. */}
        <div className='min-w-0 flex-1' />
        {route.screen === 'project' ? (
          <ProjectShare
            key={`${route.projectId}:${route.linkId ?? ''}`}
            projectId={route.projectId}
            linkId={route.linkId}
          />
        ) : null}
        <NotificationsButton />
        <NewWorkspaceButton route={route} />
      </div>
    </AppShell.TopBar>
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
