import { Editor } from '@/features/editor/ui/editor';
import { ScrollArea } from '@repo/ui-kit/containers/ScrollArea';
import { Panel } from '@/features/editor/ui/panel';
import { PrimaryLayersPanel } from './LayersPanel';
import { PrimaryPropertiesPanel } from './PropertiesPanel';
import { PrimaryToolbar } from './Toolbar';
import { useBootstrapWorkspace } from '@/features/editor/core/workspace/useBootstrapWorkspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useDisableBrowserZoom, useZoomKeyboard, useInspectorVisible } from '@/features/editor/core/hooks';
import { EDITOR_STORAGE_KEYS } from '@/features/editor/core/storage/editorStorage';
import { useNavigation } from '@/app/router';
import { ModeSwitcher } from '@/features/variables/mode-switcher/components/ModeSwitcher';
import { VariableManager } from '@/features/variables/manager/components/VariableManager';
import {
  VariableManagerVisibilityProvider,
  useVariableManagerVisibilityValue,
} from '@/features/variables/manager/hooks/useVariableManagerVisibility';
import { PrimaryNavProvider } from './PrimaryNavProvider';
import { PrimaryRail } from './PrimaryRail';
import { LeftGlassTray } from './LeftGlassTray';
import { PanelCard } from './PanelCard';
import { WorkspacePill } from './WorkspacePill';
import { PanelsCollapsedProvider } from './PanelsCollapsedProvider';
import { usePanelsCollapsed } from './PanelsCollapsedContext';
import { SIDE_PANEL_WIDTH, LEFT_PANEL_OFFSET } from './chromeMetrics';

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
      <div className="min-h-screen bg-background flex flex-col items-center justify-center gap-4">
        <p className="text-foreground-muted text-sm">Workspace failed to load</p>
        <p className="text-foreground-muted text-xs">{boot.error}</p>
        <button
          type="button"
          onClick={() => navigate({ screen: 'picker' })}
          className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors cursor-pointer"
        >
          Back to workspaces
        </button>
      </div>
    );
  }

  if (boot.state === 'loading') {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <p className="text-foreground-muted text-sm">Loading...</p>
      </div>
    );
  }

  return (
    <WorkspaceDocProvider value={boot.doc}>
      <PrimaryEditor />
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
        </PanelsCollapsedProvider>
      </PrimaryNavProvider>
    </VariableManagerVisibilityProvider>
  );
}

/** The editor shell + canvas + chrome. Split out of `PrimaryEditor` so it can
 *  READ the collapse flag (it's a child of `PanelsCollapsedProvider`).
 *
 *  - Expanded (default): the rail + left panel (whose header carries the
 *    collapse toggle); the right panel is ALWAYS shown (page/preferences when
 *    nothing is selected).
 *  - Collapsed: the left cluster is hidden and the floating `WorkspacePill`
 *    takes over; the right panel appears only when there's something to inspect
 *    (`useInspectorVisible`) — otherwise it's a bare full-bleed canvas.
 *
 *  The pill and the left cluster are mutually exclusive, so neither needs to
 *  offset vertically to clear the other. */
function PrimaryEditorBody() {
  const { collapsed } = usePanelsCollapsed();
  const inspectorVisible = useInspectorVisible();

  return (
    <Editor.Provider>
      <Editor.Shell>
        {collapsed && <WorkspacePill />}
        {!collapsed && <PrimaryRail />}
        <Editor.Content>
          {!collapsed && (
            <Panel.Provider
              side="left"
              defaultWidth={SIDE_PANEL_WIDTH}
              minWidth={200}
              maxWidth={600}
              offset={LEFT_PANEL_OFFSET}
              ownGlass={false}
              storageKey={EDITOR_STORAGE_KEYS.panelWidth('left')}
            >
              {/* One shared glass spans the rail + this panel; each renders its
                  content on a white card, so the glass reads as a thin border
                  around + between them. */}
              <LeftGlassTray />
              <Panel.Root>
                <PrimaryLayersPanel />
                <Panel.ResizeHandle />
              </Panel.Root>
            </Panel.Provider>
          )}
          <div className="flex flex-col flex-1 min-w-0">
            <ModeSwitcher />
            <div className="relative flex-1">
              <Editor.Canvas />
            </div>
          </div>
          {(!collapsed || inspectorVisible) && (
            <Panel.Provider
              side="right"
              defaultWidth={SIDE_PANEL_WIDTH}
              minWidth={200}
              maxWidth={600}
              storageKey={EDITOR_STORAGE_KEYS.panelWidth('right')}
            >
              <Panel.Root>
                {/* Properties content sits on a white card inside this panel's
                    own glass — same look as the left panel. `min-h-0` lets the
                    scroll container shrink inside the flex column so
                    `overflow-y-auto` engages instead of clipping. */}
                <PanelCard className="flex flex-col flex-1 min-h-0">
                  <ScrollArea className="flex-1 min-h-0">
                    <PrimaryPropertiesPanel />
                  </ScrollArea>
                </PanelCard>
                <Panel.ResizeHandle />
              </Panel.Root>
            </Panel.Provider>
          )}
        </Editor.Content>
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 scale-110 origin-bottom">
          <PrimaryToolbar />
        </div>
      </Editor.Shell>
    </Editor.Provider>
  );
}
