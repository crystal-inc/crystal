import { getUnionWorldBounds } from '@repo/engine/geometry';
import { isInternalPage, type WorkspaceDoc } from '@repo/workspace';
import { focusBounds } from '../interactive/focusBounds';
import type { CanvasViewStatePorts } from '../../engine/canvasStateBinding';

/** Reveal the first matching node's page and frame the requested nodes on that page. */
export function zoomToNodes(
  doc: WorkspaceDoc,
  ids: readonly string[],
  ports: CanvasViewStatePorts,
): boolean {
  const nodePages = doc.createNodePageLookup();
  const owners = new Set(ids.flatMap((id) => nodePages(id)));
  const [only] = owners;
  const page =
    owners.size > 1
      ? doc.getPages().find((candidate) => owners.has(candidate.id))
      : only === undefined
        ? undefined
        : doc.getPage(only);
  // A node kept on an internal page (a library) is not somewhere a user goes.
  if (!page || isInternalPage(page)) return false;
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
