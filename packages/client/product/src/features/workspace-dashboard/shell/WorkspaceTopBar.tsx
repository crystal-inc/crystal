import type { DashboardRoute } from '@/navigation/routes';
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
  return (
    <AppShell.TopBar
      aria-label='Workspace titlebar'
      height={DASHBOARD_BAR_HEIGHT}
    >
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
        <NewWorkspaceButton route={route} />
      </div>
    </AppShell.TopBar>
  );
}
