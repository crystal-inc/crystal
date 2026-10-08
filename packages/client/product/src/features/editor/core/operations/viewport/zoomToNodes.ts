import { getUnionWorldBounds } from '@repo/engine/geometry';
import type { WorkspaceDoc } from '@repo/workspace';
import { focusBounds } from '../interactive/focusBounds';
import { useActivePageStore } from '../../stores/activePage';

/** Reveal the first matching node's page and frame the requested nodes on that page. */
export function zoomToNodes(doc: WorkspaceDoc, ids: readonly string[]): boolean {
  const page = doc.getPages().find((candidate) => ids.some((id) => candidate.sceneGraph.getNode(id) !== undefined));
  if (!page) return false;
  const bounds = getUnionWorldBounds(page.sceneGraph, ids.filter((id) => page.sceneGraph.getNode(id) !== undefined));
  if (!bounds) return false;
  const active = useActivePageStore.getState();
  if (active.activePageId !== page.id) active.setActivePageId(page.id);
  focusBounds(bounds);
  return true;
}
