import { localPositionUnderParent } from '../geometry';
import {
  canAcceptChildInGraph,
  getCreationDefinitionByType,
} from '../nodes/typeConfig/accessors';
import type { BaseNode } from '../nodes/types';
import type { SceneGraphLike } from '../scene/SceneGraphLike';

const CONTAINMENT_TOLERANCE = 1e-6;

export interface PreparedContainedSiblingCapture {
  readonly containerId: string;
  readonly children: readonly {
    readonly id: string;
    readonly localX: number;
    readonly localY: number;
  }[];
}

export interface ReversibleContainedSiblingCapture {
  readonly prepared: PreparedContainedSiblingCapture;
  readonly originals: readonly {
    readonly id: string;
    readonly parentId: string | null;
    readonly index: number;
    readonly transform: BaseNode['components']['transform'];
  }[];
}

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
  if (
    !getCreationDefinitionByType(container.type).drag.captureContainedSiblings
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
  const children: PreparedContainedSiblingCapture['children'][number][] = [];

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

  return children.length === 0 ? null : { containerId, children };
}

export function prepareReversibleContainedSiblingCapture(
  graph: SceneGraphLike,
  containerId: string,
): ReversibleContainedSiblingCapture | null {
  const prepared = prepareContainedSiblingCapture(graph, containerId);
  if (!prepared) return null;
  const originals = prepared.children.flatMap(({ id }) => {
    const child = graph.getNode(id);
    if (!child) return [];
    return [
      {
        id,
        parentId: child.parentId,
        index: [...graph.getChildIds(child.parentId)].indexOf(id),
        transform: { ...child.components.transform },
      },
    ];
  });
  return { prepared, originals };
}

export function applyReversibleContainedSiblingCapture(
  graph: SceneGraphLike,
  reversible: ReversibleContainedSiblingCapture,
): void {
  graph.batchUpdate(() => {
    const container = graph.getNode(reversible.prepared.containerId);
    if (!container) return;
    for (const child of reversible.prepared.children) {
      const childNode = graph.getNode(child.id);
      if (!childNode || childNode.id === container.id) continue;
      const liveSiblings = new Set(graph.getChildIdsLive(childNode.parentId));
      if (!liveSiblings.has(child.id) || !liveSiblings.has(container.id))
        continue;
      if (!canAcceptChildInGraph(graph, container, childNode)) continue;
      graph.moveNode(child.id, container.id);
      graph.updateComponent(child.id, 'transform', {
        x: child.localX,
        y: child.localY,
      });
    }
  });
}

export function revertReversibleContainedSiblingCapture(
  graph: SceneGraphLike,
  reversible: ReversibleContainedSiblingCapture,
): void {
  graph.batchUpdate(() => {
    for (const original of reversible.originals) {
      const child = graph.getNode(original.id);
      if (!child || child.parentId !== reversible.prepared.containerId) {
        continue;
      }
      const originalParent =
        original.parentId === null ? null : graph.getNode(original.parentId);
      if (
        original.parentId === null ||
        (originalParent && canAcceptChildInGraph(graph, originalParent, child))
      ) {
        graph.moveNode(original.id, original.parentId, original.index);
        graph.updateComponent(original.id, 'transform', original.transform);
        continue;
      }
      const rootPosition = localPositionUnderParent(graph, original.id, null);
      graph.moveNode(original.id, null);
      graph.updateComponent(original.id, 'transform', {
        ...original.transform,
        x: rootPosition.x,
        y: rootPosition.y,
      });
    }
  });
}
