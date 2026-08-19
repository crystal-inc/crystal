import type { ReactNode } from 'react';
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
      <AppShell.Frame aria-label='Workspace dashboard' className='bg-app-shell'>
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
