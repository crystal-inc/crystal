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

/** The band of a sidebar's `head`, under the titlebar. */
const HEAD_HEIGHT = 58;

/**
 * The navigation of a window, on the shell left of its container and as tall as
 * the window: its `head`, in a band that ends in a line up to the container, the `lead` rows, a list that scrolls (`children`), and at its
 * foot the account, with what folds the sidebar, where it folds, at the end of
 * its row. Folded, it is the same column down to its icons, without the list.
 */
export function Sidebar({
  id,
  label,
  resizeLabel,
  sidebar: { open, setOpen, panel, reveal },
  head,
  lead,
  account,
  children,
}: {
  id: string;
  label: string;
  resizeLabel: string;
  sidebar: SidebarPanel;
  /** Whose window it is, where the account heads the sidebar. */
  head?: ReactNode;
  lead: ReactNode;
  /** Its foot, where the account does not head the sidebar (`head`). */
  account?: ReactNode;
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
          {head ? (
            // As thin as the container's edge, which it runs into over the gutter between them.
            <div
              aria-hidden='true'
              className='absolute left-0 z-10 border-t-[0.5px] border-foreground/10'
              style={{ top: HEAD_HEIGHT, right: -WORK_SURFACE_GUTTER }}
            />
          ) : null}
          <Panel.Provider {...panel}>
            <Panel.ResizeHandle
              label={resizeLabel}
              controls={id}
              indicatorOffset={WORK_SURFACE_GUTTER}
            />
          </Panel.Provider>
        </div>
      }
      className='pointer-events-auto'
    >
      <SidebarContext value={context}>
        <div className='flex min-h-0 flex-1 flex-col bg-app-shell'>
          {/* Level with the titlebar: the window's controls lie over it. */}
          <div
            className='shrink-0'
            style={{ height: APP_SHELL_BAR_HEIGHT }}
            data-tauri-drag-region
          />
          {head ? (
            <div
              className={cn('flex shrink-0 items-center', COLUMN_INSET)}
              style={{ height: HEAD_HEIGHT }}
            >
              {head}
            </div>
          ) : null}
          <div
            className={cn(
              // The first row is level with the title rows of the container beside it, or 12px
              // under the head's line.
              'shrink-0',
              head ? 'pt-3' : 'pt-[5px]',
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
          {account || setOpen ? (
            <div
              className={cn(
                'flex min-w-0 shrink-0 gap-px pt-2 pb-2',
                open ? 'items-center' : 'flex-col-reverse',
                COLUMN_INSET,
              )}
            >
              <div className='min-w-0 flex-1'>{account}</div>
              {setOpen ? <SidebarToggle /> : null}
            </div>
          ) : null}
        </div>
      </SidebarContext>
    </PanelReveal>
  );
}
