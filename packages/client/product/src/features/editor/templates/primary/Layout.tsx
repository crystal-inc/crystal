import { Toaster } from '@repo/ui-kit/feedback/Toaster';
import { Editor } from '@/features/editor/ui/editor';
import { Panel } from '@/features/editor/ui/panel';
import { PrimaryLayersPanel } from './LayersPanel';
import { PrimaryToolbar } from './Toolbar';
import { PrimaryInspector } from './PrimaryInspector';
import { useBootstrapWorkspace } from '@/features/editor/core/workspace/useBootstrapWorkspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { WorkspaceSurfaceProvider } from '@/features/editor/core/workspace/WorkspaceSurfaceProvider';
import {
  useDisableBrowserZoom,
  useZoomKeyboard,
  useInspectorVisible,
} from '@/features/editor/core/hooks';
import { EDITOR_STORAGE_KEYS } from '@/features/editor/core/storage/editorStorage';
import { useNavigation } from '@/navigation/RouterProvider';
import { ModeSwitcher } from '@/features/variables/mode-switcher/components/ModeSwitcher';
import { VariableManager } from '@/features/variables/manager/components/VariableManager';
import {
  VariableManagerVisibilityProvider,
  useVariableManagerVisibilityValue,
} from '@/features/variables/manager/hooks/useVariableManagerVisibility';
import { PrimaryNavProvider } from './PrimaryNavProvider';
import { WorkspacePill } from './shell/WorkspacePill';
import { TopBarPages } from './TopBarPages';
import { TopBarResources } from './TopBarResources';
import { TopBarWorkspace } from './TopBarWorkspace';
import { CanvasShellFrame } from './shell/CanvasShellFrame';
import {
  TitlebarDragRegion,
  TITLEBAR_INSET_STYLE,
} from './shell/TitlebarDragRegion';
import { PanelsCollapsedProvider } from './shell/PanelsCollapsedProvider';
import { usePanelsCollapsed } from './shell/PanelsCollapsedContext';
import {
  SIDE_PANEL_WIDTH,
  PROPERTIES_PANEL_WIDTH,
  LEFT_PANEL_OFFSET,
  INSPECTOR_TOP_OFFSET,
} from './shell/metrics';

interface PrimaryLayoutProps {
  workspaceId: string;
}

export function PrimaryLayout({ workspaceId }: PrimaryLayoutProps) {
  useDisableBrowserZoom();
  useZoomKeyboard();
  const boot = useBootstrapWorkspace(workspaceId);
  const { navigate } = useNavigation();

  if (boot.state === 'error') {
    return (
      <div className='min-h-screen bg-bg flex flex-col items-center justify-center gap-4'>
        <p className='text-foreground-muted text-title'>
          Workspace failed to load
        </p>
        <p className='text-foreground-muted text-section-label'>{boot.error}</p>
        <button
          type='button'
          onClick={() => navigate({ screen: 'picker' })}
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
        <PrimaryEditor />
      </WorkspaceSurfaceProvider>
    </WorkspaceDocProvider>
  );
}

/** Inner component — only mounts after the doc is ready. Wraps the editor
 *  with `VariableManagerVisibilityProvider` so BOTH panels (left + right)
 *  can trigger the manager open/close — without this lift, only the left
 *  panel could open it. `PanelsCollapsedProvider` shares the collapse flag
 *  between the chrome's two states. The `<VariableManager />` renders here once
 *  (a portal-mounted dialog, position independent of its render parent). */
function PrimaryEditor() {
  const visibility = useVariableManagerVisibilityValue();
  return (
    <VariableManagerVisibilityProvider value={visibility}>
      <PrimaryNavProvider>
        <PanelsCollapsedProvider>
          <PrimaryEditorBody />
          <VariableManager />
          {/* The one app-wide toast host — the plugin `notify` side-channel and
              the variable-apply counts both surface here (mounted once). */}
          <Toaster />
        </PanelsCollapsedProvider>
      </PrimaryNavProvider>
    </VariableManagerVisibilityProvider>
  );
}

/** The editor shell + canvas + chrome. Split out of `PrimaryEditor` so it can
 *  READ the collapse flag (it's a child of `PanelsCollapsedProvider`).
 *
 *  - Expanded (default): the docked left panel, whose titlebar band carries the
 *    collapse toggle; the right panel is ALWAYS shown (page/preferences when
 *    nothing is selected).
 *  - Collapsed: the left panel is hidden and the same titlebar controls float
 *    over the shell; the right panel appears only when there's something to
 *    inspect (`useInspectorVisible`). */
function PrimaryEditorBody() {
  const { collapsed } = usePanelsCollapsed();
  const inspectorVisible = useInspectorVisible();

  return (
    <Editor.Provider>
      <Editor.Shell>
        {collapsed && <WorkspacePill />}
        <Editor.Content>
          {!collapsed && (
            <Panel.Provider
              side='left'
              defaultWidth={SIDE_PANEL_WIDTH}
              minWidth={200}
              maxWidth={600}
              offset={LEFT_PANEL_OFFSET}
              ownGlass={false}
              storageKey={EDITOR_STORAGE_KEYS.panelWidth('left')}
            >
              <Panel.Root variant='docked' style={TITLEBAR_INSET_STYLE}>
                <TitlebarDragRegion />
                <PrimaryLayersPanel />
                <Panel.ResizeHandle />
              </Panel.Root>
            </Panel.Provider>
          )}
          <div className='flex flex-col flex-1 min-w-0'>
            <Editor.TopBar>
              <TopBarWorkspace collapsed={collapsed} />
              <div className='absolute left-1/2 top-0 h-full max-w-[50vw] -translate-x-1/2'>
                <TopBarPages />
              </div>
              <ModeSwitcher />
              <TopBarResources />
            </Editor.TopBar>
            <CanvasShellFrame insetLeft={collapsed}>
              <Editor.Canvas />
            </CanvasShellFrame>
          </div>
          {(!collapsed || inspectorVisible) && (
            <Panel.Provider
              side='right'
              defaultWidth={PROPERTIES_PANEL_WIDTH}
              minWidth={200}
              maxWidth={600}
              offset={12}
              topOffset={INSPECTOR_TOP_OFFSET}
              ownGlass={false}
              collapseStorageKey={EDITOR_STORAGE_KEYS.panelCollapsed('right')}
              storageKey={EDITOR_STORAGE_KEYS.panelWidth('right')}
            >
              <PrimaryInspector />
            </Panel.Provider>
          )}
        </Editor.Content>
        <div
          className='fixed left-1/2 z-50 -translate-x-1/2'
          style={{ bottom: 'calc(12px + var(--safe-bottom))' }}
        >
          <PrimaryToolbar />
        </div>
      </Editor.Shell>
    </Editor.Provider>
  );
}
