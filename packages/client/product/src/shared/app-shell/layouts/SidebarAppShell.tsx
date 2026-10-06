import type { CSSProperties, ReactNode } from 'react';
import { useNavigation } from '@/navigation/RouterProvider';
import { AppShell, WORK_SURFACE_GUTTER } from '../index';

const SHELL_STYLE: CSSProperties & {
  '--app-shell-bg': string;
  '--color-app-shell': string;
} = {
  '--app-shell-bg': 'var(--app-surface-bg)',
  '--color-app-shell': 'var(--app-surface-bg)',
};

/** Permanent sidebar beside the same work-surface sheet used by the canvas. */
export function SidebarAppShell({
  label,
  titlebar,
  sidebar,
  children,
}: {
  label: string;
  titlebar: ReactNode;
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
        className='bg-app-shell'
        style={SHELL_STYLE}
      >
        <AppShell.Main
          aria-label={label}
          style={{ gridColumn: '1 / 4', gridRow: '1 / 3' }}
        >
          {titlebar}
          <div className='flex min-h-0 min-w-0 flex-1'>
            {sidebar}
            <AppShell.WorkSurfaceFrame
              leftInset={WORK_SURFACE_GUTTER}
              shadow='inset'
            >
              <AppShell.WorkSurface className='pointer-events-auto'>
                <div className='flex min-h-0 min-w-0 flex-1 flex-col'>
                  {children}
                </div>
              </AppShell.WorkSurface>
            </AppShell.WorkSurfaceFrame>
          </div>
        </AppShell.Main>
      </AppShell.Frame>
    </AppShell.Provider>
  );
}
