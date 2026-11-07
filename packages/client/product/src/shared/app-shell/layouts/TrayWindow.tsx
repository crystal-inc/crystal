import type { ReactNode } from 'react';
import { useNavigation } from '@/navigation/RouterProvider';
import { AppShell } from '../index';

/**
 * The window of the dashboard's design, shared by every screen built to it (the dashboard and
 * Settings): the shell in `color.bg.app` with the sidebar on it, and beside the sidebar the
 * content tray — `color.bg.subtle`, 12px corners, the ring + drop shadow — held 8px from the
 * window's top, right and bottom edges. There is no title row; the tray's first row is the
 * screen's own bar. Colours come from the `.dashboard-surface` scope this frame opens.
 */
export function TrayWindow({
  label,
  sidebar,
  children,
}: {
  label: string;
  sidebar: ReactNode;
  children: ReactNode;
}) {
  const { back, forward } = useNavigation();
  return (
    <AppShell.Provider
      state={{ leftCollapsed: true, rightCollapsed: true }}
      actions={{ toggleLeft: () => {}, toggleRight: () => {}, back, forward }}
      meta={{}}
    >
      <AppShell.Frame
        aria-label={label}
        className='dashboard-surface'
        style={{ background: 'var(--dashboard-bg-app)' }}
      >
        <AppShell.Main
          aria-label={label}
          style={{ gridColumn: '1 / 4', gridRow: '1 / 3' }}
        >
          <div className='flex min-h-0 min-w-0 flex-1 gap-2 py-2 pr-2'>
            {sidebar}
            <div
              data-work-surface-frame=''
              className='flex min-h-0 min-w-0 flex-1'
            >
              <div
                data-work-surface=''
                className='relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[12px]'
                style={{
                  background: 'var(--dashboard-bg-subtle)',
                  boxShadow: 'var(--dashboard-shadow)',
                }}
              >
                {children}
              </div>
            </div>
          </div>
        </AppShell.Main>
      </AppShell.Frame>
    </AppShell.Provider>
  );
}
