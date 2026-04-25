import { Editor } from '@/features/editor/ui/editor';
import { Panel } from '@/features/editor/ui/panel';
import { PrimaryLayersPanel } from './LayersPanel';
import { PrimaryPropertiesPanel } from './PropertiesPanel';
import { PrimaryToolbar } from './Toolbar';
import { useBootstrapWorkspace } from '@/features/editor/core/workspace/useBootstrapWorkspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useNavigation } from '@/app/router';
import { ModeSwitcher } from '@/features/variables/mode-switcher/components/ModeSwitcher';

interface PrimaryLayoutProps {
  workspaceId: string;
}

export function PrimaryLayout({ workspaceId }: PrimaryLayoutProps) {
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

/** Inner component — only mounts after the doc is ready. */
function PrimaryEditor() {
  return (
    <Editor.Provider>
      <Editor.Shell>
        <Editor.Content>
          <Panel.Provider side="left" defaultWidth={240}>
            <Panel.Root>
              <PrimaryLayersPanel />
            </Panel.Root>
          </Panel.Provider>
          <div className="flex flex-col flex-1 min-w-0">
            <ModeSwitcher />
            <div className="relative flex-1">
              <Editor.Canvas />
            </div>
          </div>
          <Panel.Provider side="right" defaultWidth={300}>
            <Panel.Root>
              <PrimaryPropertiesPanel />
            </Panel.Root>
          </Panel.Provider>
        </Editor.Content>
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 scale-110 origin-bottom">
          <PrimaryToolbar />
        </div>
      </Editor.Shell>
    </Editor.Provider>
  );
}
