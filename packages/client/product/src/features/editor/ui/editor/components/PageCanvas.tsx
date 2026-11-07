import { createPortal } from 'react-dom';
import { useEditorContentMount } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useMountedPageCanvas } from '@/features/editor/core/hooks/useMountedPageCanvas';
import {
  CanvasSessionProvider,
  useCanvasSession,
} from '@/features/editor/core/workspace/CanvasSessionContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { EditorCanvas } from './Canvas';
import { useUndoSelectionSidecar } from '@/features/editor/core/workspace/useUndo';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useCanvasSessionStatus } from '@/features/editor/core/workspace/useCanvasSessionStatus';
import { useEmptyCanvasIntroPending } from '@/features/editor/core/hooks/useEmptyCanvasIntroPending';
import { EmptyCanvasIntro } from '@/features/editor/ui/empty-canvas/EmptyCanvasIntro';
import { CanvasOutlet } from './CanvasOutlet';

export function PageCanvas({
  owned,
}: {
  owned: ReturnType<typeof createPageCanvasSession>;
}) {
  const mount = useEditorContentMount();
  if (mount?.movable)
    return mount.active ? (
      <CanvasOutlet outlet={mount.outlet} cover>
        <MountedPageCanvas owned={owned} />
      </CanvasOutlet>
    ) : null;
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
  useUndoSelectionSidecar(
    owned.session.document,
    owned.session.binding,
    owned.session.state.acceptsCommands,
  );
  return (
    <WorkspaceDocProvider value={owned.session.document}>
      <CanvasSessionProvider value={owned.session}>
        <EditorCanvas>
          <CanvasPaneDecorations />
        </EditorCanvas>
      </CanvasSessionProvider>
    </WorkspaceDocProvider>
  );
}

/** Empty and unavailable states are scoped to the canvas's current pane. */
export function CanvasPaneDecorations() {
  const status = useCanvasSessionStatus(useCanvasSession());
  const empty = useEmptyCanvasIntroPending();
  if (status.kind === 'fatal')
    return (
      <div
        role='alert'
        className='absolute inset-0 z-30 flex items-center justify-center bg-background p-6 text-label'
      >
        Canvas unavailable: {status.reason}
      </div>
    );
  return empty ? <EmptyCanvasIntro /> : null;
}
