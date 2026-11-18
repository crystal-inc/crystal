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
import { useReadyForDevScope } from '@/features/editor/core/code-mode/CodeCanvasReadyScope';
import { CanvasOutlet } from './CanvasOutlet';
import { CodeCanvasReadyView } from './CodeCanvasReadyView';

type PageCanvasProps = {
  owned: ReturnType<typeof createPageCanvasSession>;
  codeView?: boolean;
};

export function PageCanvas({ owned, codeView }: PageCanvasProps) {
  const mount = useEditorContentMount();
  const canvas = <MountedPageCanvas owned={owned} codeView={codeView} />;
  if (mount?.movable)
    return mount.active ? (
      <CanvasOutlet outlet={mount.outlet} cover>
        {canvas}
      </CanvasOutlet>
    ) : null;
  return mount
    ? mount.active && mount.outlet
      ? createPortal(canvas, mount.outlet)
      : null
    : canvas;
}
function MountedPageCanvas({ owned, codeView }: PageCanvasProps) {
  const attached = useMountedPageCanvas(owned);
  // A retained Page's graph is detached while its outlet is absent. Mount
  // graph consumers only after this mount owns the renewed state attachment.
  return attached ? (
    <AttachedPageCanvas owned={owned} codeView={codeView} />
  ) : null;
}
function AttachedPageCanvas({ owned, codeView = false }: PageCanvasProps) {
  useUndoSelectionSidecar(
    owned.session.document,
    owned.session.binding,
    owned.session.state.acceptsCommands,
  );
  return (
    <WorkspaceDocProvider value={owned.session.document}>
      <CanvasSessionProvider value={owned.session}>
        <PageCanvasContent codeView={codeView} />
      </CanvasSessionProvider>
    </WorkspaceDocProvider>
  );
}

function PageCanvasContent({ codeView }: { codeView: boolean }) {
  const scope = useReadyForDevScope(codeView);
  return (
    <EditorCanvas
      codeCanvas={scope ? <CodeCanvasReadyView scope={scope} /> : undefined}
    >
      <CanvasPaneDecorations showEmptyIntro={!scope} />
    </EditorCanvas>
  );
}

/** Empty and unavailable states are scoped to the canvas's current pane. */
export function CanvasPaneDecorations({
  showEmptyIntro = true,
}: {
  showEmptyIntro?: boolean;
}) {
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
  return empty && showEmptyIntro ? <EmptyCanvasIntro /> : null;
}
