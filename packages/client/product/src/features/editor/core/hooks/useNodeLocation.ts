import { useSceneStore } from '@/features/editor/core/stores/scene';
import { usePages } from './usePage';

const LOCATION_SEPARATOR = ' › ';

/**
 * Where a node sits: its page, then its ancestors top-down
 * ("Page 1 › Hero › Card"). The ancestor path is selected as a string so a
 * reader re-renders only when the text actually changes.
 */
export function useNodeLocation(nodeId: string | undefined): string {
  const ancestorPath = useSceneStore((s) =>
    nodeId === undefined
      ? ''
      : s
          .getAncestors(nodeId)
          .map((ancestor) => ancestor.name)
          .reverse()
          .join(LOCATION_SEPARATOR),
  );
  const { pages, activePageId } = usePages();
  const pageName = pages.find((page) => page.id === activePageId)?.name ?? '';
  return [pageName, ancestorPath].filter(Boolean).join(LOCATION_SEPARATOR);
}
