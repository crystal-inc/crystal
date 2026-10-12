import { createPortal } from 'react-dom';
import { useEditorContentMount } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useMountedPageCanvas } from '@/features/editor/core/hooks/useMountedPageCanvas';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { TextEditorOverlay } from '@/features/text-editor/TextEditorOverlay';
import { EditorImagePlacer } from '../canvas/EditorImagePlacer';
import { EditorDropOverlay } from '../canvas/EditorDropOverlay';
import { EditorCanvasRoot } from './CanvasRoot';
import { useUndoSelectionSidecar } from '@/features/editor/core/workspace/useUndo';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useCanvasSessionStatus } from '@/features/editor/core/workspace/useCanvasSessionStatus';
import { useEmptyCanvasIntroPending } from '@/features/editor/core/hooks/useEmptyCanvasIntroPending';
import { EmptyCanvasIntro } from '@/features/editor/ui/empty-canvas/EmptyCanvasIntro';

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
  const attached = useMountedPageCanvas(owned);
  // A retained Page's graph is detached while its outlet is absent. Mount
  // graph consumers only after this mount owns the renewed state attachment.
  return attached ? <AttachedPageCanvas owned={owned} /> : null;
}
function AttachedPageCanvas({
  owned,
}: {
  owned: ReturnType<typeof createPageCanvasSession>;
}) {
  const status = useCanvasSessionStatus(owned.session);
  useUndoSelectionSidecar(
    owned.session.document,
    owned.session.binding,
    owned.session.state.acceptsCommands,
  );
  return (
    <WorkspaceDocProvider value={owned.session.document}>
      <CanvasSessionProvider value={owned.session}>
        <EditorCanvasRoot>
          <PageEmptyCanvasIntro />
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

/** This canvas's own empty-page mark, for its own page. */
function PageEmptyCanvasIntro() {
  return useEmptyCanvasIntroPending() ? <EmptyCanvasIntro /> : null;
}
