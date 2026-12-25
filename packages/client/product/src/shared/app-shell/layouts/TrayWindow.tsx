import type { ReactNode } from 'react';
import { AppShell } from '../index';
import { WORK_SURFACE_GUTTER } from '../metrics';

/**
 * The window of the dashboard and Settings, in the editor's frame: the sidebar and the page's bar
 * (`bar`, a `WindowBar`) on the shell, the page in the container beside them. The container and
 * the sidebar stand where the editor has them, so opening a file moves neither. Colours come from
 * the `.dashboard-surface` scope this frame opens, its rows' measures from `.dashboard-window`.
 */
export function TrayWindow({
  label,
  sidebar,
  bar,
  children,
}: {
  label: string;
  sidebar: ReactNode;
  bar: ReactNode;
  children: ReactNode;
}) {
  return (
    <AppShell.Frame
      aria-label={label}
      className='dashboard-surface dashboard-window bg-app-shell'
    >
      <AppShell.Main
        aria-label={label}
        style={{ gridColumn: '1 / 4', gridRow: '1 / 3' }}
      >
        <div className='flex min-h-0 min-w-0 flex-1'>
          {sidebar}
          <div className='flex min-h-0 min-w-0 flex-1 flex-col'>
            {bar}
            <AppShell.WorkSurfaceFrame leftInset={WORK_SURFACE_GUTTER}>
              <AppShell.WorkSurface className='pointer-events-auto'>
                {children}
              </AppShell.WorkSurface>
            </AppShell.WorkSurfaceFrame>
          </div>
        </div>
      </AppShell.Main>
    </AppShell.Frame>
  );
}
