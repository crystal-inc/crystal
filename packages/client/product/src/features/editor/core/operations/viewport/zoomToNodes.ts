import { getUnionWorldBounds } from '@repo/engine/geometry';
import type { WorkspaceDoc } from '@repo/workspace';
import { focusBounds } from '../interactive/focusBounds';
import type { CanvasViewStatePorts } from '../../engine/canvasStateBinding';

/** Reveal the first matching node's page and frame the requested nodes on that page. */
export function zoomToNodes(
  doc: WorkspaceDoc,
  ids: readonly string[],
  ports: CanvasViewStatePorts,
): boolean {
  const page = doc
    .getPages()
    .find((candidate) =>
      ids.some((id) => candidate.sceneGraph.getNode(id) !== undefined),
    );
  if (!page) return false;
  const bounds = getUnionWorldBounds(
    page.sceneGraph,
    ids.filter((id) => page.sceneGraph.getNode(id) !== undefined),
  );
  if (!bounds) return false;
  const active = ports.page.getState();
  if (active.activePageId !== page.id) active.setActivePageId(page.id);
  focusBounds(bounds, ports);
  return true;
}
