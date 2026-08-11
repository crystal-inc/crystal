import { useMemo, useState, type CSSProperties } from 'react';
import { Editor } from '@/features/editor/ui/editor';
import { Panel } from '@/shared/panel';
import {
  AppShell,
  CANVAS_SIDEBAR_DEFAULT_WIDTH,
  NAVIGATION_PANEL_DEFAULT_WIDTH,
  PROPERTIES_PANEL_DEFAULT_WIDTH,
  WORK_SURFACE_GUTTER,
  useAppShellLeftPanelController,
  useAppShellRightOverlayPanelController,
  useAppShellWorkSpaceController,
} from '@/shared/app-shell';
import { Sidebar } from './Sidebar';
import { PrimaryToolbar } from './Toolbar';
import { InspectorContent } from './Inspector';
import { EditorZoomControl } from './InspectorControls';
import { useBootstrapWorkspace } from '@/features/editor/core/workspace/useBootstrapWorkspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { WorkspaceSurfaceProvider } from '@/features/editor/core/workspace/WorkspaceSurfaceProvider';
import {
  useDisableBrowserZoom,
  useZoomKeyboard,
  useInspectorVisible,
} from '@/features/editor/core/hooks';
import {
  EDITOR_STORAGE_KEYS,
  editorPanelPersistence,
} from '@/features/editor/core/storage/editorStorage';
import { useNavigation } from '@/navigation/RouterProvider';
import {
  RequireWorkspaceCatalog,
  WorkspaceVisitRecorder,
} from '@/features/workspace-catalog';
import {
  RequireWorkspacePreviewRuntime,
  WorkspacePreviewLifecycle,
} from '@/features/workspace-preview';
import { ModeSwitcher } from '@/features/variables/mode-switcher/components/ModeSwitcher';
import { VariableManager } from '@/features/variables/manager/components/VariableManager';
import {
  VariableManagerVisibilityProvider,
  useVariableManagerVisibilityValue,
} from '@/features/variables/manager/hooks/useVariableManagerVisibility';
import { VariablesSpace } from '@/features/variables/space';
import { PrimaryNavProvider } from './PrimaryNavProvider';
import { WorkSpaceContext } from './WorkSpaceContext';
import { TopBarPages } from './TopBarPages';
import { TopBarPlay } from './TopBarPlay';
import { TopBarResources } from './TopBarResources';
import { TopBarWorkspace } from './TopBarWorkspace';
import { usePublishCanvasViewportRect } from './shell/usePublishCanvasViewportRect';
import { TOOLBAR_EDGE_GAP } from '@/features/editor/ui/toolbar/metrics';

interface PrimaryLayoutProps {
  workspaceId: string;
}

interface NavigationActions {
  back(): void;
  forward(): void;
}

const EDITOR_CHROME_SURFACE_STYLE = {
  backgroundColor: 'var(--app-surface-bg)',
} satisfies CSSProperties;

interface EditorWorkSurfaceStyle extends CSSProperties {
  '--app-shell-bg': string;
}

const EDITOR_WORK_SURFACE_STYLE: EditorWorkSurfaceStyle = {
  '--app-shell-bg': 'var(--app-surface-bg)',
};

export function PrimaryLayout({ workspaceId }: PrimaryLayoutProps) {
  useDisableBrowserZoom();
  useZoomKeyboard();
  const boot = useBootstrapWorkspace(workspaceId);
  const { navigate, back, forward } = useNavigation();

  if (boot.state === 'error') {
    return (
      <div className='min-h-screen bg-bg flex flex-col items-center justify-center gap-4'>
        <p className='text-foreground-muted text-title'>
          Workspace failed to load
        </p>
        <p className='text-foreground-muted text-section-label'>{boot.error}</p>
        <button
          type='button'
          onClick={() => navigate({ screen: 'agent' })}
          className='px-4 py-2 rounded-lg bg-primary text-primary-foreground text-title font-medium hover:bg-primary/90 transition-colors cursor-pointer'
        >
          Back to workspaces
        </button>
      </div>
    );
  }

  if (boot.state === 'loading') {
    return (
      <div className='min-h-screen bg-bg flex items-center justify-center'>
        <p className='text-foreground-muted text-title'>Loading...</p>
      </div>
    );
  }

  return (
    <WorkspaceDocProvider value={boot.doc}>
      <WorkspaceSurfaceProvider value={boot.surface}>
        {/*
          Two product-wide acquisitions this open document feeds. Each gate
          mounts its owner when its acquisition is ready — on a cold deep link
          that is after the editor is already on screen — and neither withholds
          the editor: a catalog that never opens leaves the name inert, and a
          host that cannot bake leaves the card without a picture.
        */}
        <RequireWorkspaceCatalog>
          <WorkspaceVisitRecorder workspaceId={workspaceId} />
        </RequireWorkspaceCatalog>
        <RequireWorkspacePreviewRuntime>
          <WorkspacePreviewLifecycle workspace={boot.doc} />
        </RequireWorkspacePreviewRuntime>
        <PrimaryEditor back={back} forward={forward} />
      </WorkspaceSurfaceProvider>
    </WorkspaceDocProvider>
  );
}

/** Inner component — only mounts after the doc is ready. Wraps the editor
 *  with `VariableManagerVisibilityProvider` so BOTH the sidebar and the
 *  inspector can trigger the manager open/close — without this lift, only the
 *  sidebar could open it. The `<VariableManager />` renders here once (a
 *  portal-mounted dialog, position independent of its render parent). */
function PrimaryEditor({ back, forward }: NavigationActions) {
  const visibility = useVariableManagerVisibilityValue();
  return (
    <VariableManagerVisibilityProvider value={visibility}>
      <PrimaryNavProvider>
        <PrimaryEditorBody back={back} forward={forward} />
        <VariableManager />
      </PrimaryNavProvider>
    </VariableManagerVisibilityProvider>
  );
}

/** The editor shell + canvas + chrome.
 *
 *  - Expanded (default): the docked sidebar, whose titlebar band carries the
 *    collapse toggle; the inspector is ALWAYS shown (page/preferences when
 *    nothing is selected).
 *  - Collapsed: the sidebar is hidden and the same titlebar controls float over
 *    the shell; the inspector appears only when there's something to inspect
 *    (`useInspectorVisible`). */
function PrimaryEditorBody({ back, forward }: NavigationActions) {
  const inspectorVisible = useInspectorVisible();
  const canvasViewportRef = usePublishCanvasViewportRect();
  // Controllers stay mounted independently of whether their visual panel is
  // currently composed. Collapse and resize state therefore survive the
  // editor's selection-driven panel gates.
  const sidebarPanel = useAppShellLeftPanelController({
    defaultWidth: CANVAS_SIDEBAR_DEFAULT_WIDTH,
    persistence: editorPanelPersistence({
      widthKey: EDITOR_STORAGE_KEYS.sidebarWidth,
      collapsedKey: EDITOR_STORAGE_KEYS.sidebarCollapsed,
    }),
  });
  const inspectorPanel = useAppShellRightOverlayPanelController({
    persistence: editorPanelPersistence({
      widthKey: EDITOR_STORAGE_KEYS.inspectorWidth,
      collapsedKey: EDITOR_STORAGE_KEYS.inspectorCollapsed,
    }),
  });
  const workSpacePanel = useAppShellWorkSpaceController({
    persistence: editorPanelPersistence({
      widthKey: EDITOR_STORAGE_KEYS.workSpaceWidth,
      collapsedKey: EDITOR_STORAGE_KEYS.workSpaceCollapsed,
    }),
  });
  // The space's own panel context is scoped to the work row. Chrome that lives
  // outside it (the left panel's nav) toggles the space through this value.
  const workSpace = useMemo(
    () => ({
      open: !workSpacePanel.state.collapsed,
      toggle: workSpacePanel.actions.toggle,
    }),
    [workSpacePanel.state.collapsed, workSpacePanel.actions],
  );
  const [sidebarEntering, setSidebarEntering] = useState(
    () => !sidebarPanel.state.collapsed,
  );
  const sidebarCollapsed = sidebarPanel.state.collapsed;
  const inspectorComposed = !sidebarCollapsed || inspectorVisible;
  const sidebarEntryStyle = sidebarEntering
    ? ({
        '--app-shell-panel-entry-width': `${Math.min(
          NAVIGATION_PANEL_DEFAULT_WIDTH,
          sidebarPanel.state.width,
        )}px`,
      } as CSSProperties)
    : undefined;
  const sidebarSurfaceStyle = {
    ...EDITOR_CHROME_SURFACE_STYLE,
    ...sidebarEntryStyle,
  };

  return (
    <Editor.Provider>
      <AppShell.Provider
        state={{
          leftCollapsed: sidebarCollapsed,
          rightCollapsed: inspectorPanel.state.collapsed,
        }}
        actions={{
          toggleLeft: sidebarPanel.actions.toggle,
          toggleRight: inspectorPanel.actions.toggle,
          back,
          forward,
        }}
        meta={{}}
      >
        <WorkSpaceContext value={workSpace}>
          <AppShell.Frame aria-label='Editor shell'>
            {/*
              One full-window renderer layer under the whole shell, never inside
              AppShell.Main, Editor.Content, or the work-surface frame. The
              native Metal surface stays pinned to the window while the shared
              frame's inner box reports the visible hole left by opaque chrome.
            */}
            <div className='absolute inset-0 z-0'>
              <Editor.Canvas />
            </div>

            <AppShell.LeftPanel.CollapsedControls />

            <AppShell.Main
              className='pointer-events-none'
              style={{ gridColumn: '1 / 4', gridRow: '1 / 3' }}
            >
              <Editor.Content>
                <Panel.Provider {...sidebarPanel}>
                  <AppShell.LeftPanel aria-label='Sidebar'>
                    <Panel.Docked
                      as='div'
                      className={
                        sidebarEntering ? 'app-shell-panel-enter' : undefined
                      }
                      style={sidebarSurfaceStyle}
                      onAnimationEnd={(event) => {
                        if (event.target === event.currentTarget) {
                          setSidebarEntering(false);
                        }
                      }}
                    >
                      <AppShell.LeftPanel.Titlebar />
                      <Sidebar />
                    </Panel.Docked>
                  </AppShell.LeftPanel>
                </Panel.Provider>

                <div className='flex flex-col flex-1 min-w-0'>
                  <AppShell.TopBar
                    aria-label='Editor titlebar'
                    style={EDITOR_CHROME_SURFACE_STYLE}
                  >
                    <TopBarWorkspace collapsed={sidebarCollapsed} />
                    {/* Layout centering preserves native accessibility geometry. */}
                    <div className='pointer-events-none absolute inset-x-0 top-0 flex h-full justify-center'>
                      <div className='pointer-events-auto max-w-[50vw]'>
                        <TopBarPages />
                      </div>
                    </div>
                    <ModeSwitcher />
                    {/* Trailing cluster, sized to the properties-panel column so
                        it lines up with the inspector below. Play closes the bar. */}
                    <div
                      className='pointer-events-auto ml-auto mr-3 flex h-full shrink-0 items-center justify-end gap-1.5'
                      style={{ width: PROPERTIES_PANEL_DEFAULT_WIDTH }}
                    >
                      <TopBarResources />
                      <TopBarPlay />
                    </div>
                  </AppShell.TopBar>
                  {/* The work row. The space and the canvas frame are flex
                      siblings, so opening the space narrows the canvas by
                      taking the width — the frame republishes its own rect. */}
                  <div className='flex min-h-0 min-w-0 flex-1'>
                    <Panel.Provider {...workSpacePanel}>
                      <AppShell.WorkSpace aria-label='Variables'>
                        <VariablesSpace />
                      </AppShell.WorkSpace>
                    </Panel.Provider>
                    <AppShell.WorkSurfaceFrame
                      leftInset={sidebarCollapsed ? WORK_SURFACE_GUTTER : 0}
                      shadow='inset'
                      style={EDITOR_WORK_SURFACE_STYLE}
                      surfaceRef={canvasViewportRef}
                    />
                  </div>
                </div>
              </Editor.Content>
            </AppShell.Main>

            {inspectorComposed && (
              <>
                <Panel.Provider {...inspectorPanel}>
                  <AppShell.RightPanel.Overlay aria-label='Inspector'>
                    <AppShell.RightPanel.Surface>
                      <InspectorContent />
                    </AppShell.RightPanel.Surface>
                  </AppShell.RightPanel.Overlay>
                </Panel.Provider>

                <AppShell.RightPanel.Controls>
                  <EditorZoomControl />
                  <AppShell.PanelToggle
                    side='right'
                    collapsedLabel='Show inspector'
                    expandedLabel='Hide inspector'
                  />
                </AppShell.RightPanel.Controls>
              </>
            )}

            {/* Layout centering preserves native accessibility geometry. */}
            <div
              className='pointer-events-none fixed inset-x-0 z-50 flex justify-center'
              style={{
                bottom: `calc(${TOOLBAR_EDGE_GAP}px + var(--safe-bottom))`,
              }}
            >
              <div className='pointer-events-auto'>
                <PrimaryToolbar />
              </div>
            </div>
          </AppShell.Frame>
        </WorkSpaceContext>
      </AppShell.Provider>
    </Editor.Provider>
  );
}
