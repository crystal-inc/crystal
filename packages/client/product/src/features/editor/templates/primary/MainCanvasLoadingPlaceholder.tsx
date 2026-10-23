import { EditorCanvasPlaceholder } from '@/features/editor/ui/status/EditorCanvasPlaceholder';
import { useCanvasLoadingPlaceholderLifted } from '@/features/editor/core/hooks/useRendererStatus';
import { SceneMirrorPreview } from './SceneMirrorPreview';

/**
 * The loading surface's canvas placeholder, kept over the mounted editor's
 * canvas until the renderer has painted the document — so the canvas goes
 * from the placeholder to the file, never through an empty canvas. While it
 * waits it shows this device's last picture of `workspaceId`, when there is
 * one.
 */
export function MainCanvasLoadingPlaceholder({
  workspaceId,
}: {
  readonly workspaceId?: string;
}) {
  const lifted = useCanvasLoadingPlaceholderLifted();
  return (
    <EditorCanvasPlaceholder lifted={lifted} workspaceId={workspaceId}>
      <SceneMirrorPreview workspaceId={workspaceId} />
    </EditorCanvasPlaceholder>
  );
}
