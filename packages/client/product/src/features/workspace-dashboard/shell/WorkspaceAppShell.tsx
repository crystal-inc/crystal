import type { CSSProperties, ReactNode } from 'react';
import { AppShell, WORK_SURFACE_GUTTER } from '@/shared/app-shell';
import { useNavigation } from '@/navigation/RouterProvider';
import type { DashboardRoute } from '@/navigation/routes';
import { DashboardSidebar } from './DashboardSidebar';

interface WorkspaceAppShellProps {
  route: DashboardRoute;
  titlebar: ReactNode;
  children: ReactNode;
}

interface DashboardShellStyle extends CSSProperties {
  '--app-shell-bg': string;
  '--color-app-shell': string;
}

/**
 * The same shell the canvas has: white behind everything, with the work surface
 * carrying the canvas's own default colour on top of it. Stated as an override
 * rather than a token, the way the editor states it, so the two screens agree
 * without the rest of the app following along.
 *
 * Both names, because they are read by different paths and only one of them is
 * lazy. `--app-shell-bg` is what the work-surface decorations read directly.
 * `--color-app-shell` is what `bg-app-shell` compiles to, and its value is
 * substituted where it is declared — at `:root` — so overriding only the raw
 * variable here would leave every `bg-app-shell` still resolving to the old grey.
 */
const DASHBOARD_SHELL_STYLE: DashboardShellStyle = {
  '--app-shell-bg': 'var(--app-surface-bg)',
  '--color-app-shell': 'var(--app-surface-bg)',
};

export function WorkspaceAppShell({
  route,
  titlebar,
  children,
}: WorkspaceAppShellProps) {
  const { back, forward } = useNavigation();

  return (
    <AppShell.Provider
      // The dashboard composes no collapsible panels: the sidebar is permanent
      // chrome and nothing docks on the right, so both sides report collapsed
      // and neither offers a toggle. A reserved-but-empty right panel used to
      // live here; its toggle floated over the sheet with nothing behind it,
      // so the slot returns together with its first real occupant.
      state={{ leftCollapsed: true, rightCollapsed: true }}
      actions={{
        toggleLeft: () => {},
        toggleRight: () => {},
        back,
        forward,
      }}
      meta={{}}
    >
      <AppShell.Frame
        aria-label='Workspace dashboard'
        className='bg-app-shell'
        style={DASHBOARD_SHELL_STYLE}
      >
        <AppShell.Main style={{ gridColumn: '1 / 4', gridRow: '1 / 3' }}>
          {/* The editor's arrangement: the shell bar OWNS the top of the
              window, and the work surface is a separate sheet below it — the
              same rounded, inset-shadowed frame the canvas sits in, carrying
              the canvas's default colour. */}
          {titlebar}
          {/* The AI-app arrangement the editor already uses when its left
              panel is open: the sidebar sits ON THE SHELL, and the grey sheet
              begins to its right — navigation is chrome, content is the
              sheet. Putting the sidebar INSIDE the sheet made it a grey box
              floating in the content it was supposed to stand outside of. */}
          <div className='flex min-h-0 min-w-0 flex-1'>
            <DashboardSidebar route={route} />
            <AppShell.WorkSurfaceFrame
              leftInset={WORK_SURFACE_GUTTER}
              // Inset, like the canvas. The same shadow cast outwards lands on
              // the shell, which is white, so it read as a grey halo around the
              // surface rather than an edge. Drawn inside, it separates the two
              // near-whites from within the surface itself.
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
