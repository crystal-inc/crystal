import {
  canAcceptChildInGraph,
  getCreationDefinitionByType,
} from '../nodes/typeConfig/accessors';
import { getNodeAutoLayout } from '../layout';
import type { NodeType } from '../nodes/types';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { PreparedSiblingReparent } from './reparentSiblings';

const CONTAINMENT_TOLERANCE = 1e-6;

export interface ContainedSiblingCaptureActivation {
  readonly siblingParentId: string | null;
}

/** Resolve document-domain capture policy once when drag creation starts. */
export function resolveContainedSiblingCaptureActivation(
  graph: SceneGraphLike,
  type: NodeType,
  siblingParentId: string | null,
): ContainedSiblingCaptureActivation | null {
  const interaction = getCreationDefinitionByType(type).interaction;
  if (
    !interaction ||
    interaction.kind === 'asset-placement' ||
    !interaction.drag.captureContainedSiblings
  ) {
    return null;
  }
  const parent = siblingParentId ? graph.getNode(siblingParentId) : null;
  return parent == null || getNodeAutoLayout(parent) == null
    ? { siblingParentId }
    : null;
}

/**
 * Freeze the eligible direct siblings below a newly drawn axis-aligned
 * container. CRY-110 deliberately handles ordinary axis-aligned candidates;
 * exact transformed-box containment is a separate extension.
 */
export function prepareContainedSiblingCapture(
  graph: SceneGraphLike,
  containerId: string,
  activation?: ContainedSiblingCaptureActivation | null,
): PreparedSiblingReparent | null {
  const container = graph.getNode(containerId);
  if (!container) return null;
  const resolvedActivation =
    activation === undefined
      ? resolveContainedSiblingCaptureActivation(
          graph,
          container.type,
          container.parentId,
        )
      : activation;
  if (
    !resolvedActivation ||
    resolvedActivation.siblingParentId !== container.parentId
  )
    return null;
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
  const children: PreparedSiblingReparent['children'][number][] = [];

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

  return children.length === 0
    ? null
    : { targetParentId: containerId, children };
}
