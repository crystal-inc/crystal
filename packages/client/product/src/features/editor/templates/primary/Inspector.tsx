import { ReactProfilerBoundary } from '../../devtools/ReactProfilerBoundary';
import { CanvasSessionProvider } from '../../core/workspace/CanvasSessionContext';
import { WorkspaceDocProvider } from '../../core/workspace/WorkspaceDocContext';
import { useSharedInspectorSession } from '../../core/hooks/useSharedInspectorSession';
import { useEditorSpace } from '../../core/workspace/EditorSpaceContext';
import { PrimaryPropertiesPanel } from './PropertiesPanel';

/**
 * The editor-owned contents of the global right-panel surface. AppShell owns
 * positioning, clipping, radius, background, and elevation.
 */
export function InspectorContent() {
  const session = useSharedInspectorSession();
  const editor = useEditorSpace();
  if (editor?.panelSpace && !session) return null;
  const panel = <PrimaryPropertiesPanel />;
  return (
    <ReactProfilerBoundary id='inspector'>
      {session ? (
        <WorkspaceDocProvider value={session.document}>
          <CanvasSessionProvider
            key={session.descriptor.viewId}
            value={session}
          >
            {panel}
          </CanvasSessionProvider>
        </WorkspaceDocProvider>
      ) : (
        panel
      )}
    </ReactProfilerBoundary>
  );
}
