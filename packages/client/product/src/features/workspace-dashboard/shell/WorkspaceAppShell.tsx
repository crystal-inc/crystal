import type { ReactNode } from 'react';
import { Toaster } from '@repo/ui-kit/feedback/Toaster';
import {
  APP_SHELL_STORAGE_KEYS,
  AppShell,
  CANVAS_CORNER_RADIUS,
  INSPECTOR_OFFSET,
  INSPECTOR_TOP_OFFSET,
  INSPECTOR_WIDTH,
  SIDEBAR_WIDTH,
  TITLEBAR_HEIGHT,
  TRAFFIC_LIGHT_RESERVE,
  appShellStorage,
  useAppShellContext,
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
  const leftPanel = usePanelController({
    side: 'left',
    defaultWidth: SIDEBAR_WIDTH,
    minWidth: SIDEBAR_WIDTH,
    maxWidth: SIDEBAR_WIDTH,
    offset: 0,
    ownGlass: false,
    persistence: {
      ...DASHBOARD_PANEL_PERSISTENCE,
      collapsedKey: APP_SHELL_STORAGE_KEYS.workspaceLeftCollapsed,
    },
  });
  const rightPanel = usePanelController({
    side: 'right',
    defaultWidth: INSPECTOR_WIDTH,
    minWidth: 200,
    maxWidth: 600,
    offset: INSPECTOR_OFFSET,
    topOffset: INSPECTOR_TOP_OFFSET,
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
      <AppShell.Frame
        aria-label='Workspace dashboard'
        className='bg-editor-shell'
      >
        <Panel.Provider {...leftPanel}>
          <AppShell.LeftPanel
            aria-label='Workspace navigation'
            width={leftPanel.state.width}
          >
            <Panel.Root as='div' variant='docked'>
              {sidebar}
            </Panel.Root>
          </AppShell.LeftPanel>
        </Panel.Provider>

        {titlebar}

        <AppShell.Main>
          <AppShell.WorkSurface
            className='overflow-hidden'
            style={{ borderTopLeftRadius: CANVAS_CORNER_RADIUS }}
          >
            <div
              className='flex h-full min-h-0 w-full min-w-0 flex-col'
              style={{ alignItems: 'center', justifyContent: 'center' }}
            >
              {children}
            </div>
          </AppShell.WorkSurface>
        </AppShell.Main>

        <Panel.Provider {...rightPanel}>
          <AppShell.RightTrack
            aria-label='AI history'
            className='relative'
            width={rightPanel.state.width + rightPanel.state.offset}
          >
            <AppShell.WorkSurface className='h-full'>
              <div
                aria-hidden='true'
                className='absolute inset-x-0 top-0'
                data-tauri-drag-region
                style={{ height: TITLEBAR_HEIGHT }}
              />
              <Panel.Root as='div' style={{ position: 'absolute' }}>
                <AiHistoryPanel />
                <Panel.ResizeHandle />
              </Panel.Root>
            </AppShell.WorkSurface>
          </AppShell.RightTrack>
        </Panel.Provider>

        <CollapsedSidebarControl />
        <Toaster />
        <AppShell.RightControls>
          <AppShell.PanelToggle
            side='right'
            collapsedLabel='Show AI history'
            expandedLabel='Hide AI history'
            className='bg-editor-control hover:bg-editor-control-hover'
          />
        </AppShell.RightControls>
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
        className='bg-editor-control hover:bg-editor-control-hover'
      />
    </div>
  );
}
