import { usePages } from './usePage';
import { useSceneHasRootNodes } from './useSceneHasRootNodes';

/**
 * Whether THIS canvas shows the empty-page mark: its page is new and still has
 * nothing on it. Read in the canvas's own scope, so Main and a side canvas
 * each answer for their own page.
 */
export function useEmptyCanvasIntroPending(): boolean {
  const { pages, activePageId } = usePages();
  const hasRootNodes = useSceneHasRootNodes();
  const page = pages.find((candidate) => candidate.id === activePageId);
  return page?.emptyCanvasIntroPending === true && !hasRootNodes;
}
