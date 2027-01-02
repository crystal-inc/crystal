import { useMemo, type ReactNode } from 'react';
import { Panel, PanelReveal, PanelRevealBody } from '@/shared/panel';
import { cn } from '@repo/ui-kit/utils/cn';
import { APP_SHELL_BAR_HEIGHT, WORK_SURFACE_GUTTER } from '../metrics';
import {
  SIDEBAR_LIST_CLASS_NAME,
  SIDEBAR_PROJECTS_CLASS_NAME,
} from './rowStyles';
import { SidebarContext } from './SidebarContext';
import { SidebarScroller } from './SidebarScroller';
import { SidebarToggle } from './SidebarToggle';
import type { SidebarPanel } from './useSidebarPanel';

/**
 * 12px on both sides of the rows and 6px once folded, in step with the width.
 * The container's gutter is 6px of the right one.
 */
const COLUMN_INSET =
  'pr-[calc(6px*var(--panel-reveal))] pl-[calc(6px+6px*var(--panel-reveal))]';

/**
 * The navigation of a window, on the shell left of its container and as tall as
 * the window: the `lead` rows, a list that scrolls (`children`), and its `foot`
 * row, with what folds the sidebar, where it folds, at the end of it. Folded, it
 * is the same column down to its icons, without the list.
 */
export function Sidebar({
  id,
  label,
  resizeLabel,
  sidebar: { open, setOpen, panel, reveal },
  lead,
  footRows,
  foot,
  children,
}: {
  id: string;
  label: string;
  resizeLabel: string;
  sidebar: SidebarPanel;
  lead: ReactNode;
  /**
   * Short rows that stay at the bottom, set apart from the `foot` under them. They share a line
   * where it is wide enough for them, and stand one under another where it is not.
   */
  footRows?: ReactNode;
  /** The row that stays at the bottom: the account. */
  foot?: ReactNode;
  children?: ReactNode;
}) {
  const context = useMemo(() => ({ id, open, setOpen }), [id, open, setOpen]);
  return (
    <PanelReveal
      as='nav'
      id={id}
      aria-label={label}
      open={open}
      size={panel.state.size}
      folds
      reveal={reveal}
      handle={
        // Below the titlebar, whose tabs start at this edge.
        <div
          className='pointer-events-none absolute inset-x-0 bottom-0'
          style={{ top: APP_SHELL_BAR_HEIGHT }}
        >
          <Panel.Provider {...panel}>
            <Panel.ResizeHandle
              label={resizeLabel}
              controls={id}
              indicatorOffset={WORK_SURFACE_GUTTER}
            />
          </Panel.Provider>
        </div>
      }
      // In its own grey on the dashboard too, whose page has a darker one for labels.
      className='pointer-events-auto [--editor-list-label:var(--sidebar-label)]'
    >
      <SidebarContext value={context}>
        <div className='flex min-h-0 flex-1 flex-col bg-app-shell'>
          {/* Level with the titlebar: the window's controls lie over it. */}
          <div
            className='shrink-0'
            style={{ height: APP_SHELL_BAR_HEIGHT }}
            data-tauri-drag-region
          />
          <div
            className={cn(
              // The first row is level with the title rows of the container beside it.
              'shrink-0 pt-[5px]',
              SIDEBAR_LIST_CLASS_NAME,
              COLUMN_INSET,
            )}
          >
            {lead}
          </div>
          <div className='min-h-0 flex-1 overflow-hidden'>
            <PanelRevealBody open={open} size={panel.state.size}>
              <SidebarScroller
                className={cn(
                  'pb-3',
                  SIDEBAR_PROJECTS_CLASS_NAME,
                  COLUMN_INSET,
                )}
              >
                {children}
              </SidebarScroller>
            </PanelRevealBody>
          </div>
          {footRows || foot || setOpen ? (
            <div className='shrink-0'>
              {footRows ? (
                <div
                  className={cn(
                    'flex flex-wrap gap-px pt-2 pb-[7px] [&>button]:w-auto [&>button]:flex-auto [&>button]:pr-1',
                    COLUMN_INSET,
                  )}
                >
                  {footRows}
                </div>
              ) : null}
              <div
                className={cn(
                  'flex min-w-0 gap-px pb-2',
                  footRows
                    ? 'border-t border-[var(--app-hairline)] pt-[7px]'
                    : 'pt-2',
                  open ? 'items-center' : 'flex-col-reverse',
                  COLUMN_INSET,
                )}
              >
                <div className='min-w-0 flex-1'>{foot}</div>
                {setOpen ? <SidebarToggle /> : null}
              </div>
            </div>
          ) : null}
        </div>
      </SidebarContext>
    </PanelReveal>
  );
}
