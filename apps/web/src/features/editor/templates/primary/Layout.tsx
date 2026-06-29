import { Editor } from '@/features/editor/ui/editor';
import { ScrollArea } from '@repo/ui-kit/containers/ScrollArea';
import { Panel } from '@/features/editor/ui/panel';
import { PrimaryLayersPanel } from './LayersPanel';
import { PrimaryPropertiesPanel } from './PropertiesPanel';
import { PrimaryToolbar } from './Toolbar';
import { useBootstrapWorkspace } from '@/features/editor/core/workspace/useBootstrapWorkspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useDisableBrowserZoom } from '@/features/editor/core/hooks';
import { useNavigation } from '@/app/router';
import { ModeSwitcher } from '@/features/variables/mode-switcher/components/ModeSwitcher';
import { VariableManager } from '@/features/variables/manager/components/VariableManager';
import {
  VariableManagerVisibilityProvider,
  useVariableManagerVisibilityValue,
} from '@/features/variables/manager/hooks/useVariableManagerVisibility';
import { PrimaryNavProvider } from './PrimaryNavProvider';
import { PrimaryRail, RAIL_WIDTH } from './PrimaryRail';

/** Left-panel inset: rail at left:8 + its width + an 8px gap to the panel. */
const LEFT_PANEL_OFFSET = RAIL_WIDTH + 8 + 8;

interface PrimaryLayoutProps {
  workspaceId: string;
}

export function PrimaryLayout({ workspaceId }: PrimaryLayoutProps) {
  useDisableBrowserZoom();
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
 *  panel could open it. The `<VariableManager />` itself renders here once
 *  (it's a portal-mounted dialog, position is independent of its render
 *  parent). */
function PrimaryEditor() {
  const visibility = useVariableManagerVisibilityValue();
  return (
    <VariableManagerVisibilityProvider value={visibility}>
      <PrimaryNavProvider>
        <PrimaryRail />
        <Editor.Provider>
          <Editor.Shell>
            <Editor.Content>
              <Panel.Provider
                side="left"
                defaultWidth={240}
                minWidth={200}
                maxWidth={600}
                offset={LEFT_PANEL_OFFSET}
                storageKey="panel:left"
              >
                <Panel.Root>
                  <PrimaryLayersPanel />
                  <Panel.ResizeHandle />
                </Panel.Root>
              </Panel.Provider>
              <div className="flex flex-col flex-1 min-w-0">
                <ModeSwitcher />
                <div className="relative flex-1">
                  <Editor.Canvas />
                </div>
              </div>
              <Panel.Provider
                side="right"
                defaultWidth={240}
                minWidth={200}
                maxWidth={600}
                storageKey="panel:right"
              >
                <Panel.Root>
                  {/* Properties content scrolls when it overflows the panel
                      (mirrors the layers panel). `min-h-0` lets the scroll
                      container shrink inside the flex column so `overflow-y-auto`
                      actually engages; without it the content would clip against
                      `Panel.Root`'s `overflow-hidden`. */}
                  <ScrollArea className="flex-1 min-h-0">
                    <PrimaryPropertiesPanel />
                  </ScrollArea>
                  <Panel.ResizeHandle />
                </Panel.Root>
              </Panel.Provider>
            </Editor.Content>
            <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 scale-110 origin-bottom">
              <PrimaryToolbar />
            </div>
          </Editor.Shell>
        </Editor.Provider>
        <VariableManager />
      </PrimaryNavProvider>
    </VariableManagerVisibilityProvider>
  );
}
