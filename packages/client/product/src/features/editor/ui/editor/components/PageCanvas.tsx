import { createPortal } from 'react-dom';
import { useEditorContentMount } from '@/features/editor/core/workspace/EditorSpaceContext';
import { WorkspaceCanvas } from './WorkspaceCanvas';
import { useMountedPageCanvas } from '@/features/editor/core/hooks/useMountedPageCanvas';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { TextEditorOverlay } from '@/features/text-editor/TextEditorOverlay';
import { EditorImagePlacer } from '../canvas/EditorImagePlacer';
import { EditorDropOverlay } from '../canvas/EditorDropOverlay';
import { EditorCanvasRoot } from './CanvasRoot';
import { useOpenPageCanvasBeside } from '@/features/editor/core/hooks/useOpenPageCanvasBeside';
import { useUndoSelectionSidecar } from '@/features/editor/core/workspace/useUndo';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useCanvasSessionStatus } from '@/features/editor/core/workspace/useCanvasSessionStatus';

/** UI supplies the canvas rendering adapter to the core-owned Page action. */
export function useOpenPageBeside() {
  return useOpenPageCanvasBeside((request) => (
    <WorkspaceCanvas key={request.descriptor.viewId} request={request} />
  ));
}
export function PageCanvas({
  owned,
}: {
  owned: ReturnType<typeof createPageCanvasSession>;
}) {
  const mount = useEditorContentMount();
  return mount ? (
    mount.active && mount.outlet ? (
      createPortal(<MountedPageCanvas owned={owned} />, mount.outlet)
    ) : null
  ) : (
    <MountedPageCanvas owned={owned} />
  );
}
function MountedPageCanvas({
  owned,
}: {
  owned: ReturnType<typeof createPageCanvasSession>;
}) {
  const status = useCanvasSessionStatus(owned.session);
  useMountedPageCanvas(owned);
  useUndoSelectionSidecar(
    owned.session.document,
    owned.session.binding,
    owned.session.state.acceptsCommands,
  );
  return (
    <WorkspaceDocProvider value={owned.session.document}>
      <CanvasSessionProvider value={owned.session}>
        <EditorCanvasRoot>
          <EditorDropOverlay />
          <EditorImagePlacer />
          <TextEditorOverlay />
          {status.kind === 'fatal' ? (
            <div
              role='alert'
              className='absolute inset-0 z-30 flex items-center justify-center bg-background p-6 text-label'
            >
              Canvas unavailable: {status.reason}
            </div>
          ) : null}
        </EditorCanvasRoot>
      </CanvasSessionProvider>
    </WorkspaceDocProvider>
  );
}
