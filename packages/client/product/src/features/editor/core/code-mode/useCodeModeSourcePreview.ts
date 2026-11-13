import { usePages } from '../hooks/usePage';
import { usePagePreviews } from '../page-previews/usePagePreviews';

/** Borrow the current page's stored thumbnail; this surface never renders another canvas. */
export function useCodeModeSourcePreview() {
  const { activePageId } = usePages();
  const previews = usePagePreviews();
  const preview = activePageId ? previews.get(activePageId) : undefined;
  return preview?.current ? preview.url : null;
}
