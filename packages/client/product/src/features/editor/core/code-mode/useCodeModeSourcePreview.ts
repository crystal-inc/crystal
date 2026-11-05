import { usePages } from '../hooks/usePage';
import { usePagePreviews } from '../page-previews/usePagePreviews';

/** Borrow the current page's stored thumbnail; this surface never renders another canvas. */
export function useCodeModeSourcePreview() {
  const { pages, activePageId } = usePages();
  const previews = usePagePreviews();
  const page = pages.find((candidate) => candidate.id === activePageId);
  const preview = page ? previews.get(page.id) : undefined;
  return {
    name: page?.name ?? 'Canvas',
    url: preview?.current ? preview.url : null,
  };
}
