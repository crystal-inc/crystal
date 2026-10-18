import { EditorCanvasPlaceholder } from '@/features/editor/ui/status/EditorCanvasPlaceholder';
import { useCanvasLoadingPlaceholderLifted } from '@/features/editor/core/hooks/useRendererStatus';

/**
 * The loading surface's canvas placeholder, kept over the mounted editor's
 * canvas until the renderer has painted the document — so the canvas goes
 * from the placeholder to the file, never through an empty canvas.
 */
export function MainCanvasLoadingPlaceholder() {
  const lifted = useCanvasLoadingPlaceholderLifted();
  return <EditorCanvasPlaceholder lifted={lifted} />;
}
