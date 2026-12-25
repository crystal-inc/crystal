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

/** A sidebar's `head`, down to its line: its 40px control with 12px over and under it. */
const HEAD_HEIGHT = 64;

/**
 * The navigation of a window, on the shell left of its container and as tall as
 * the window: its `head` over a line as wide as the rows, the `lead` rows, a
 * list that scrolls (`children`), and its `foot` row, with what folds the
 * sidebar, where it folds, at the end of it. Folded, it is the same
 * column down to its icons, without the list.
 */
export function Sidebar({
  id,
  label,
  resizeLabel,
  sidebar: { open, setOpen, panel, reveal },
  head,
  lead,
  foot,
  children,
}: {
  id: string;
  label: string;
  resizeLabel: string;
  sidebar: SidebarPanel;
  /** Whose window it is, where the account heads the sidebar. */
  head?: ReactNode;
  lead: ReactNode;
  /** The row that stays at the bottom: the account, or Settings where the account is the `head`. */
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
            <div className={cn('shrink-0', COLUMN_INSET)}>
              <div
                className='flex items-center border-b-[0.5px] border-foreground/10'
                style={{ height: HEAD_HEIGHT }}
              >
                {head}
              </div>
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
          {foot || setOpen ? (
            <div
              className={cn(
                'flex min-w-0 shrink-0 gap-px pt-2 pb-2',
                open ? 'items-center' : 'flex-col-reverse',
                COLUMN_INSET,
              )}
            >
              <div className='min-w-0 flex-1'>{foot}</div>
              {setOpen ? <SidebarToggle /> : null}
            </div>
          ) : null}
        </div>
      </SidebarContext>
    </PanelReveal>
  );
}
