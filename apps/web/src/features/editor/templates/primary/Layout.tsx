import { useEffect, useState } from 'react';
import { Editor } from '@/features/editor/ui/editor';
import { Panel } from '@/features/editor/ui/panel';
import { PrimaryLayersPanel } from './LayersPanel';
import { PrimaryPropertiesPanel } from './PropertiesPanel';
import { PrimaryToolbar } from './Toolbar';
import { useAutoSave } from '@/features/editor/core/hooks/useAutoSave';
import { useWorkspaceStore } from '@/features/editor/core/stores/workspace';

interface PrimaryLayoutProps {
  workspaceId: string;
  onNavigateHome: () => void;
}

export function PrimaryLayout({ workspaceId, onNavigateHome }: PrimaryLayoutProps) {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);
  const loadWorkspace = useWorkspaceStore((s) => s.loadWorkspace);

  useEffect(() => {
    setReady(false);
    setError(false);
    loadWorkspace(workspaceId).then((success) => {
      if (success) {
        setReady(true);
      } else {
        setError(true);
      }
    });
  }, [workspaceId, loadWorkspace]);

  if (error) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center gap-4">
        <p className="text-foreground-muted text-sm">Workspace not found</p>
        <button
          type="button"
          onClick={onNavigateHome}
          className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors cursor-pointer"
        >
          Back to workspaces
        </button>
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <p className="text-foreground-muted text-sm">Loading...</p>
      </div>
    );
  }

  return <PrimaryEditor onNavigateHome={onNavigateHome} />;
}

/** Inner component — only mounts after workspace is loaded, so useAutoSave is safe. */
function PrimaryEditor({ onNavigateHome }: { onNavigateHome: () => void }) {
  useAutoSave();

  return (
    <Editor.Provider>
      <Editor.Shell>
        <Editor.Content>
          <Panel.Provider side="left" defaultWidth={240}>
            <Panel.Root>
              <PrimaryLayersPanel onNavigateHome={onNavigateHome} />
            </Panel.Root>
          </Panel.Provider>
          <Editor.Canvas />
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
