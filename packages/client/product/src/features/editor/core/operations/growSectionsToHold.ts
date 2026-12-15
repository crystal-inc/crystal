import { getNodeRotatedVisualBounds, unionBounds } from '@repo/engine/geometry';
import { getParentingConfig } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';

/**
 * Grow each section (a container that holds free-standing children) the
 * given layers were just added to until it holds them,
 * keeping the margin it had right of and below what it held before: a copy
 * placed beside its original stays inside the section it belongs to.
 *
 * Only the right and bottom edges move (copies are placed to the right), so
 * no layer of the section moves; a section never shrinks, and a rotated one
 * is left as it is. Writes into the caller's action.
 */
export function growSectionsToHold(
  graph: SceneGraphLike,
  addedIds: readonly string[],
): void {
  const added = new Set(addedIds);
  const sections = new Set<string>();
  for (const id of addedIds) {
    const parentId = graph.getNode(id)?.parentId;
    const parent = parentId ? graph.getNode(parentId) : undefined;
    if (parent && getParentingConfig(parent).holdsFreeStandingChildren)
      sections.add(parent.id);
  }
  for (const sectionId of sections) {
    const section = graph.getNode(sectionId)!;
    if (section.components.transform.rotation !== 0) continue;
    const children = graph.getChildIds(sectionId);
    const held = unionBounds(
      children
        .filter((id) => !added.has(id))
        .map((id) => getNodeRotatedVisualBounds(graph, id)),
    );
    const arriving = unionBounds(
      children
        .filter((id) => added.has(id))
        .map((id) => getNodeRotatedVisualBounds(graph, id)),
    );
    if (!held || !arriving) continue;
    const box = getNodeRotatedVisualBounds(graph, sectionId);
    const right = Math.max(0, box.x + box.width - (held.x + held.width));
    const bottom = Math.max(0, box.y + box.height - (held.y + held.height));
    const grownWidth = Math.max(
      0,
      arriving.x + arriving.width + right - (box.x + box.width),
    );
    const grownHeight = Math.max(
      0,
      arriving.y + arriving.height + bottom - (box.y + box.height),
    );
    if (grownWidth === 0 && grownHeight === 0) continue;
    const { width, height } = section.components.transform;
    graph.updateComponent(sectionId, 'transform', {
      width: width + grownWidth,
      height: height + grownHeight,
    });
  }
}
