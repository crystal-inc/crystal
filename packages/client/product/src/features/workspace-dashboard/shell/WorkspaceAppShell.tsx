import type { CSSProperties, ReactNode } from 'react';
import {
  APP_SHELL_BAR_HEIGHT,
  APP_SHELL_STORAGE_KEYS,
  AppShell,
  DASHBOARD_RIGHT_PANEL_TOP,
  WORK_SURFACE_GUTTER,
  appShellStorage,
  useAppShellLeftPanelController,
  useAppShellRightTrackPanelController,
} from '@/shared/app-shell';
import { Panel } from '@/shared/panel';
import { useNavigation } from '@/navigation/RouterProvider';

interface WorkspaceAppShellProps {
  sidebar: ReactNode;
  titlebar: ReactNode;
  children: ReactNode;
}

const DASHBOARD_PANEL_PERSISTENCE = {
  storage: appShellStorage,
} as const;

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
  sidebar,
  titlebar,
  children,
}: WorkspaceAppShellProps) {
  const { back, forward } = useNavigation();
  const leftPanel = useAppShellLeftPanelController({
    persistence: {
      ...DASHBOARD_PANEL_PERSISTENCE,
      widthKey: APP_SHELL_STORAGE_KEYS.workspaceLeftWidth,
      collapsedKey: APP_SHELL_STORAGE_KEYS.workspaceLeftCollapsed,
    },
  });
  const rightPanel = useAppShellRightTrackPanelController({
    defaultCollapsed: true,
    topOffset: DASHBOARD_RIGHT_PANEL_TOP,
    persistence: {
      ...DASHBOARD_PANEL_PERSISTENCE,
      widthKey: APP_SHELL_STORAGE_KEYS.workspaceRightWidth,
      collapsedKey: APP_SHELL_STORAGE_KEYS.workspaceRightCollapsed,
    },
  });

  return (
    <AppShell.Provider
      state={{
        leftCollapsed: leftPanel.state.collapsed,
        rightCollapsed: rightPanel.state.collapsed,
      }}
      actions={{
        toggleLeft: leftPanel.actions.toggle,
        toggleRight: rightPanel.actions.toggle,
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
        <Panel.Provider {...leftPanel}>
          <AppShell.LeftPanel aria-label='Workspace navigation'>
            <Panel.Docked as='div'>{sidebar}</Panel.Docked>
          </AppShell.LeftPanel>
        </Panel.Provider>

        <AppShell.Main
          style={{ gridColumn: '2 / 4', gridRow: '1 / 3' }}
        >
          <AppShell.WorkSurfaceFrame
            leftInset={leftPanel.state.collapsed ? WORK_SURFACE_GUTTER : 0}
            topInset={WORK_SURFACE_GUTTER}
            // Inset, like the canvas. The same shadow cast outwards lands on the
            // shell, which is white now, so it read as a grey halo around the
            // surface rather than an edge. Drawn inside, it separates the two
            // near-whites from within the surface itself.
            shadow='inset'
          >
            <AppShell.WorkSurface className='flex-row pointer-events-auto'>
              <div className='flex min-h-0 min-w-0 flex-1 flex-col'>
                {titlebar}
                <div className='flex min-h-0 flex-1 flex-col'>
                  {children}
                </div>
              </div>

              <Panel.Provider {...rightPanel}>
                {/* A reserved surface: it holds no content yet, so it is named
                    for what it IS rather than for one feature that might land
                    in it. The AI history lives in the sidebar. */}
                <AppShell.RightPanel.Track aria-label='Side panel'>
                  <AppShell.RightPanel.Surface>
                    <Panel.ResizeHandle />
                  </AppShell.RightPanel.Surface>
                </AppShell.RightPanel.Track>
              </Panel.Provider>

              <AppShell.RightPanel.TrackControls>
                <AppShell.PanelToggle
                  side='right'
                  collapsedLabel='Show side panel'
                  expandedLabel='Hide side panel'
                />
              </AppShell.RightPanel.TrackControls>

              {/* The title row's separator, drawn across the whole surface
                  rather than by the titlebar itself. The titlebar lives in the
                  title column, so a border there stops where the right panel's
                  track begins and the panel reads as hanging under a line that
                  never reached it. */}
              <div
                aria-hidden='true'
                className='pointer-events-none absolute inset-x-0 h-px bg-border'
                style={{ top: APP_SHELL_BAR_HEIGHT }}
              />
            </AppShell.WorkSurface>
          </AppShell.WorkSurfaceFrame>
        </AppShell.Main>

        <AppShell.LeftPanel.CollapsedControls />
      </AppShell.Frame>
    </AppShell.Provider>
  );
}
