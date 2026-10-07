import { useMountedPageCanvas } from '@/features/editor/core/hooks/useMountedPageCanvas';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { TextEditorOverlay } from '@/features/text-editor/TextEditorOverlay';
import { EditorImagePlacer } from '../canvas/EditorImagePlacer';
import { EditorDropOverlay } from '../canvas/EditorDropOverlay';
import { EditorCanvasRoot } from './CanvasRoot';
import { useOpenPageCanvasBeside } from '@/features/editor/core/hooks/useOpenPageCanvasBeside';
import { useCanvasSessionStatus } from '@/features/editor/core/workspace/useCanvasSessionStatus';

/** UI supplies the canvas rendering adapter to the core-owned Page action. */
export function useOpenPageBeside() {
  return useOpenPageCanvasBeside((owned) => (
    <PageCanvas key={owned.session.descriptor.viewId} owned={owned} />
  ));
}
function PageCanvas({
  owned,
}: {
  owned: ReturnType<typeof createPageCanvasSession>;
}) {
  const status = useCanvasSessionStatus(owned.session);
  useMountedPageCanvas(owned);
  return (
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
  );
}
