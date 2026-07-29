import type { ReactNode } from 'react';
import { Toaster } from '@repo/ui-kit/feedback/Toaster';
import {
  APP_SHELL_BAR_HEIGHT,
  APP_SHELL_STORAGE_KEYS,
  AppShell,
  CONTROL_HEIGHT,
  RIGHT_PANEL_OFFSET,
  RIGHT_PANEL_WIDTH,
  TRAFFIC_LIGHT_RESERVE,
  WORK_SURFACE_GUTTER,
  appShellStorage,
  useAppShellContext,
  useAppShellLeftPanelController,
} from '@/shared/app-shell';
import { Panel, usePanelController } from '@/shared/panel';
import { AiHistoryPanel } from '../ai-history/AiHistoryPanel';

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
  const leftPanel = useAppShellLeftPanelController({
    persistence: {
      ...DASHBOARD_PANEL_PERSISTENCE,
      widthKey: APP_SHELL_STORAGE_KEYS.workspaceLeftWidth,
      collapsedKey: APP_SHELL_STORAGE_KEYS.workspaceLeftCollapsed,
    },
  });
  const rightPanel = usePanelController({
    side: 'right',
    defaultWidth: RIGHT_PANEL_WIDTH,
    minWidth: 200,
    maxWidth: 600,
    offset: RIGHT_PANEL_OFFSET,
    topOffset: APP_SHELL_BAR_HEIGHT,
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
      }}
      meta={{}}
    >
      <AppShell.Frame aria-label='Workspace dashboard' className='bg-app-shell'>
        <Panel.Provider {...leftPanel}>
          <AppShell.LeftPanel aria-label='Workspace navigation'>
            <Panel.Root as='div' variant='docked'>
              {sidebar}
            </Panel.Root>
          </AppShell.LeftPanel>
        </Panel.Provider>

        {titlebar}

        <AppShell.Main style={{ gridColumn: '2 / 4' }}>
          <AppShell.WorkSurfaceFrame
            leftInset={leftPanel.state.collapsed ? WORK_SURFACE_GUTTER : 0}
          >
            <AppShell.WorkSurface className='flex-row pointer-events-auto'>
              <div className='flex min-h-0 min-w-0 flex-1 flex-col'>
                {children}
              </div>

              <Panel.Provider {...rightPanel}>
                <AppShell.RightTrack
                  aria-label='AI history'
                  className='relative pointer-events-auto'
                  width={rightPanel.state.width + rightPanel.state.offset}
                >
                  <Panel.Root as='div' style={{ position: 'absolute' }}>
                    <AiHistoryPanel />
                    <Panel.ResizeHandle />
                  </Panel.Root>
                </AppShell.RightTrack>
              </Panel.Provider>

              <AppShell.RightControls
                topOffset={(APP_SHELL_BAR_HEIGHT - CONTROL_HEIGHT) / 2}
              >
                <AppShell.PanelToggle
                  side='right'
                  collapsedLabel='Show AI history'
                  expandedLabel='Hide AI history'
                  className='bg-app-control hover:bg-app-control-hover'
                />
              </AppShell.RightControls>
            </AppShell.WorkSurface>
          </AppShell.WorkSurfaceFrame>
        </AppShell.Main>

        <CollapsedSidebarControl />
        <Toaster />
      </AppShell.Frame>
    </AppShell.Provider>
  );
}

function CollapsedSidebarControl() {
  const {
    state: { leftCollapsed },
  } = useAppShellContext();

  if (!leftCollapsed) return null;

  return (
    <div
      className='pointer-events-auto absolute top-1.5 z-50'
      style={{ left: TRAFFIC_LIGHT_RESERVE }}
    >
      <AppShell.PanelToggle
        side='left'
        className='bg-app-control hover:bg-app-control-hover'
      />
    </div>
  );
}
