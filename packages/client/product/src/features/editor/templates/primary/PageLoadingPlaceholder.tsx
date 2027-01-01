import { EditorCanvasPlaceholder } from '@/features/editor/ui/status/EditorCanvasPlaceholder';
import { useOpeningPageId } from '@/features/editor/core/hooks/useRendererStatus';
import { useCanvasBackgroundOfPage } from '@/features/editor/core/hooks/usePageCanvasBackground';

/**
 * Stands over the main canvas from the choice of another page until the canvas has painted it: at
 * once the plain canvas of that page, and the loading state only when the page takes a moment.
 */
export function PageLoadingPlaceholder() {
  const pageId = useOpeningPageId();
  return pageId === null ? null : <OpeningPage key={pageId} pageId={pageId} />;
}

function OpeningPage({ pageId }: { readonly pageId: string }) {
  const { color } = useCanvasBackgroundOfPage(pageId);
  return <EditorCanvasPlaceholder canvasColor={color} quietStart />;
}
