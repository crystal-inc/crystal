import {
  canAcceptChildInGraph,
  getCreationDefinitionByType,
} from '../nodes/typeConfig/accessors';
import {
  getNodeWorldCorners,
  invertAffine,
  mapAffinePoint,
  nodeWorldAffine,
} from '../geometry';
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

/** Freeze the eligible direct siblings below a newly drawn container. */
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
  const containerWorldInverse = invertAffine(
    nodeWorldAffine(graph, containerId),
  );
  const min = -CONTAINMENT_TOLERANCE;
  const maxX = containerTransform.width + CONTAINMENT_TOLERANCE;
  const maxY = containerTransform.height + CONTAINMENT_TOLERANCE;
  const children: PreparedSiblingReparent['children'][number][] = [];

  for (const siblingId of siblings.slice(0, containerIndex)) {
    const sibling = graph.getNode(siblingId);
    if (!sibling || sibling.components.appearance.locked) continue;
    const worldCorners = getNodeWorldCorners(graph, siblingId);
    if (!worldCorners) continue;
    const localCorners = worldCorners.map((corner) =>
      mapAffinePoint(containerWorldInverse, corner),
    );
    if (
      localCorners.some(
        ({ x, y }) => x < min || y < min || x > maxX || y > maxY,
      )
    )
      continue;
    if (!canAcceptChildInGraph(graph, container, sibling)) continue;
    const oppositeCorners = [localCorners[0]!, localCorners[2]!] as const;
    const transform = sibling.components.transform;
    children.push({
      id: siblingId,
      localX:
        (oppositeCorners[0].x + oppositeCorners[1].x) / 2 - transform.width / 2,
      localY:
        (oppositeCorners[0].y + oppositeCorners[1].y) / 2 -
        transform.height / 2,
    });
  }

  return children.length === 0
    ? null
    : { targetParentId: containerId, children };
}
