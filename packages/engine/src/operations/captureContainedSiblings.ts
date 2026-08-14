import {
  canAcceptChildInGraph,
  getCreationDefinitionByType,
} from '../nodes/typeConfig/accessors';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import {
  prepareReversibleSiblingAbsorptionFromPlan,
  type PreparedSiblingAbsorption,
  type ReversibleSiblingAbsorption,
} from './absorbOverlappingNodes';

const CONTAINMENT_TOLERANCE = 1e-6;

export type PreparedContainedSiblingCapture = PreparedSiblingAbsorption;
export type ReversibleContainedSiblingCapture = ReversibleSiblingAbsorption;

/**
 * Freeze the eligible direct siblings below a newly drawn axis-aligned
 * container. CRY-110 deliberately handles ordinary axis-aligned candidates;
 * exact transformed-box containment is a separate extension.
 */
export function prepareContainedSiblingCapture(
  graph: SceneGraphLike,
  containerId: string,
): PreparedContainedSiblingCapture | null {
  const container = graph.getNode(containerId);
  if (!container) return null;
  const interaction = getCreationDefinitionByType(container.type).interaction;
  if (
    !interaction ||
    interaction.kind === 'asset-placement' ||
    !interaction.drag.captureContainedSiblings
  ) {
    return null;
  }
  const siblings = [...graph.getChildIds(container.parentId)];
  const containerIndex = siblings.indexOf(containerId);
  if (containerIndex < 0) return null;
  const containerTransform = container.components.transform;
  const minX = containerTransform.x - CONTAINMENT_TOLERANCE;
  const minY = containerTransform.y - CONTAINMENT_TOLERANCE;
  const maxX =
    containerTransform.x + containerTransform.width + CONTAINMENT_TOLERANCE;
  const maxY =
    containerTransform.y + containerTransform.height + CONTAINMENT_TOLERANCE;
  const children: PreparedSiblingAbsorption['children'][number][] = [];

  for (const siblingId of siblings.slice(0, containerIndex)) {
    const sibling = graph.getNode(siblingId);
    if (!sibling || sibling.components.appearance.locked) continue;
    const transform = sibling.components.transform;
    if (transform.rotation % 360 !== 0 || (transform.skew ?? 0) !== 0) continue;
    if (
      transform.x < minX ||
      transform.y < minY ||
      transform.x + transform.width > maxX ||
      transform.y + transform.height > maxY
    ) {
      continue;
    }
    if (!canAcceptChildInGraph(graph, container, sibling)) continue;
    children.push({
      id: siblingId,
      localX: transform.x - containerTransform.x,
      localY: transform.y - containerTransform.y,
    });
  }

  return children.length === 0 ? null : { absorberId: containerId, children };
}

export function prepareReversibleContainedSiblingCapture(
  graph: SceneGraphLike,
  containerId: string,
): ReversibleContainedSiblingCapture | null {
  const prepared = prepareContainedSiblingCapture(graph, containerId);
  return prepared
    ? prepareReversibleSiblingAbsorptionFromPlan(graph, prepared)
    : null;
}

export {
  applyReversibleSiblingAbsorption as applyReversibleContainedSiblingCapture,
  revertReversibleSiblingAbsorption as revertReversibleContainedSiblingCapture,
} from './absorbOverlappingNodes';
