import {
  visualToStoredCorner,
  type AffineBox,
  type WorldTransformCache,
} from '@repo/engine/geometry';
import { hasComponent, type CornerRadius } from '@repo/engine/nodes';
import {
  isLockedOnCanvas,
  nodeSceneTarget,
  type ResolvedSceneTarget,
  type SceneGraphLike,
} from '@repo/engine/scene';
import { cornersToTuple, expandCornerValue, uniformValue } from '@repo/shared';
import { CORNER_RADIUS_MIN_SIZE } from '../config';
import type { LocalPresenceReader } from '../core/PresenceProvider';
import { createEffectiveTransformFrame } from '../core/effectiveTransform';
import {
  effectiveWorldBoxProjection,
  type EffectiveWorldBoxProjection,
} from '../rendering/helpers/effectiveWorldBox';
import { resolveSelectionAffordances } from './selectionAffordances';
import { resolvedTargetSelectionBox } from './resolvedSelectionGeometry';

export interface SelectionCornerGeometry {
  readonly box: AffineBox;
  readonly radii: [number, number, number, number];
}

/** Stored [TL, TR, BR, BL] radii projected into visual box-corner order. */
export function toVisualCornerOrder(
  stored: readonly [number, number, number, number],
  flipHorizontal: boolean,
): [number, number, number, number] {
  return [
    stored[visualToStoredCorner(0, flipHorizontal)],
    stored[visualToStoredCorner(1, flipHorizontal)],
    stored[visualToStoredCorner(2, flipHorizontal)],
    stored[visualToStoredCorner(3, flipHorizontal)],
  ];
}

function cornerGeometry(
  projection: EffectiveWorldBoxProjection,
  value: CornerRadius,
  scale: number,
): SelectionCornerGeometry | null {
  const { box, flipHorizontal } = projection;
  if (
    box.width * scale < CORNER_RADIUS_MIN_SIZE ||
    box.height * scale < CORNER_RADIUS_MIN_SIZE
  ) {
    return null;
  }
  const stored = cornersToTuple(expandCornerValue(value));
  return { box, radii: toVisualCornerOrder(stored, flipHorizontal) };
}

/** Presence-aware geometry shared by chrome, hit testing, and accessibility. */
export function effectiveNodeCornerGeometry(inputs: {
  readonly graph: SceneGraphLike;
  readonly presence: LocalPresenceReader;
  readonly worldTransformCache: WorldTransformCache;
  readonly nodeId: string;
  readonly scale: number;
}): SelectionCornerGeometry | null {
  const { graph, presence, worldTransformCache, nodeId, scale } = inputs;
  const node = graph.getNode(nodeId);
  if (
    !node ||
    !hasComponent(node, 'cornerRadius') ||
    !resolveSelectionAffordances({
      targets: [{ target: nodeSceneTarget(nodeId), node }],
      lockedOnCanvas: isLockedOnCanvas(graph, nodeId),
    }).cornerRadius.visible
  ) {
    return null;
  }

  const frame = createEffectiveTransformFrame(presence.getLocalPresence());
  const projection = effectiveWorldBoxProjection(
    graph,
    worldTransformCache,
    presence,
    nodeId,
    frame,
  );
  if (projection === null) return null;
  const value =
    frame.presence?.overrides.get(nodeId)?.cornerRadius?.cornerRadius ??
    node.components.cornerRadius.cornerRadius;
  return cornerGeometry(projection, value, scale);
}

/** Resolved instance-layer geometry through the same final corner projection. */
export function resolvedTargetCornerGeometry(
  target: ResolvedSceneTarget,
  scale: number,
): SelectionCornerGeometry | null {
  if (
    !resolveSelectionAffordances({
      targets: [{ target: target.target, node: target.node }],
    }).cornerRadius.visible
  ) {
    return null;
  }
  const projection = resolvedTargetSelectionBox(target);
  if (projection === null) return null;
  return cornerGeometry(
    projection,
    target.node.components.cornerRadius?.cornerRadius ?? uniformValue(0),
    scale,
  );
}
