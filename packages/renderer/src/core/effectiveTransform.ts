/**
 * Helpers for reading node transforms with local presence overrides layered
 * on top. During a gesture the dragged nodes' real transforms in the
 * SceneGraphLike are stale — the in-flight values live in `PresenceProvider`.
 * Renderers and helpers that compute handles, selection bounds, or snap
 * targets from the dragged nodes must merge overrides to stay in sync with
 * what the body renderer is actually drawing.
 *
 * Drag presence keeps true world x/y. Resize/rotate/scale presence is a hybrid
 * transport value: x/y encode a parent-local target plus the committed parent
 * offset, rotation encodes a reversible world delta, and the remaining box
 * fields are local. The decoder below is the one inverse used by selection
 * chrome and the render-core modifier bridge.
 */
import {
  IDENTITY_AFFINE,
  concatAffine,
  decomposeAffine,
  getNodeWorldCorners,
  getParentWorldOffset,
  isFiniteAffine,
  isFinitePoint,
  mapAffinePoint,
  nodeWorldAffine,
  transformAffine,
  translateAffine,
  wrapSignedDegrees,
  type Point,
  type WorldTransformCache,
} from '@repo/engine/geometry';
import type { TransformComponent } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type {
  GestureKind,
  NodeComponentOverride,
  PresenceProvider,
} from './PresenceProvider';

export interface EffectiveWorldTransform {
  x: number;
  y: number;
  rotation: number;
  /**
   * Shear, in degrees — carried for the same reason as `rotation`: everything
   * downstream that turns this into corners feeds `getRotatedCornersWorld`,
   * which needs BOTH angles to describe the shape. Dropping it here would make
   * every chrome surface draw a rectangle around a parallelogram.
   */
  skew: number;
}

export interface EffectiveLocalSize {
  width: number;
  height: number;
}

export interface CommittedWorldTransform {
  readonly rotation: number;
}

function isBoxTransformGesture(
  kind: GestureKind,
): kind is Extract<GestureKind, 'resize' | 'rotate' | 'scale'> {
  return kind === 'resize' || kind === 'rotate' || kind === 'scale';
}

/**
 * Invert the resize/rotate/scale presence transport into the parent-local box
 * that pointerup commits. Drag is deliberately excluded: its x/y remain true
 * world positions so a preview reparent can change the body's parent without
 * changing the cursor target.
 */
export function decodeHybridTransformOverride(
  kind: GestureKind,
  override: NodeComponentOverride['transform'] | undefined,
  committedLocal: TransformComponent,
  committedWorld: CommittedWorldTransform,
  committedParentOffset: Point,
): TransformComponent | null {
  if (!isBoxTransformGesture(kind)) return null;

  return {
    ...committedLocal,
    x:
      override?.x === undefined
        ? committedLocal.x
        : override.x - committedParentOffset.x,
    y:
      override?.y === undefined
        ? committedLocal.y
        : override.y - committedParentOffset.y,
    width: override?.width ?? committedLocal.width,
    height: override?.height ?? committedLocal.height,
    rotation:
      override?.rotation === undefined
        ? committedLocal.rotation
        : committedLocal.rotation +
          wrapSignedDegrees(override.rotation - committedWorld.rotation),
    skew: override?.skew ?? committedLocal.skew,
    flipHorizontal:
      override?.flipHorizontal ?? committedLocal.flipHorizontal,
  };
}

function liveBoxProjection(
  graph: SceneGraphLike,
  worldTransformCache: WorldTransformCache,
  nodeId: string,
  kind: Extract<GestureKind, 'resize' | 'rotate' | 'scale'>,
  override: NonNullable<NodeComponentOverride['transform']>,
): {
  readonly local: TransformComponent;
  readonly world: ReturnType<typeof transformAffine>;
} | null {
  const node = graph.getNode(nodeId);
  if (!node) return null;

  const local = decodeHybridTransformOverride(
    kind,
    override,
    node.components.transform,
    worldTransformCache.get(graph, nodeId),
    getParentWorldOffset(graph, node.parentId),
  );
  if (!local) return null;
  const parentWorld = node.parentId
    ? nodeWorldAffine(graph, node.parentId)
    : IDENTITY_AFFINE;
  const world = concatAffine(parentWorld, transformAffine(local));
  return { local, world };
}

function cornersFromProjection(
  transform: TransformComponent,
  world: ReturnType<typeof transformAffine>,
): readonly [Point, Point, Point, Point] | null {
  if (
    !Number.isFinite(transform.width) ||
    !Number.isFinite(transform.height) ||
    !isFiniteAffine(world)
  ) {
    return null;
  }
  const corners = [
    mapAffinePoint(world, { x: 0, y: 0 }),
    mapAffinePoint(world, { x: transform.width, y: 0 }),
    mapAffinePoint(world, { x: transform.width, y: transform.height }),
    mapAffinePoint(world, { x: 0, y: transform.height }),
  ] as const;
  return corners.every(isFinitePoint) ? corners : null;
}

/**
 * Return the four live world corners for selection/body-aligned geometry.
 * Box gestures decode back to local and compose through the complete committed
 * parent affine. Drag translates M12A's committed corners by its true world
 * position delta. With no node-relevant override, M12A is used verbatim.
 */
export function getEffectiveWorldCorners(
  graph: SceneGraphLike,
  worldTransformCache: WorldTransformCache,
  presence: PresenceProvider,
  nodeId: string,
): readonly [Point, Point, Point, Point] | null {
  const node = graph.getNode(nodeId);
  if (!node) return null;
  const localPresence = presence.getLocalPresence();
  const override = localPresence?.overrides.get(nodeId);
  if (!localPresence || !override?.transform) {
    return getNodeWorldCorners(graph, nodeId);
  }

  if (isBoxTransformGesture(localPresence.kind)) {
    const projection = liveBoxProjection(
      graph,
      worldTransformCache,
      nodeId,
      localPresence.kind,
      override.transform,
    );
    return projection
      ? cornersFromProjection(projection.local, projection.world)
      : null;
  }

  if (localPresence.kind !== 'drag') {
    return getNodeWorldCorners(graph, nodeId);
  }

  const committed = getNodeWorldCorners(graph, nodeId);
  if (!committed) return null;
  const committedWorld = worldTransformCache.get(graph, nodeId);
  const dx = override.transform.x - committedWorld.x;
  const dy = override.transform.y - committedWorld.y;
  const translation = translateAffine(dx, dy);
  const corners = [
    mapAffinePoint(translation, committed[0]),
    mapAffinePoint(translation, committed[1]),
    mapAffinePoint(translation, committed[2]),
    mapAffinePoint(translation, committed[3]),
  ] as const;
  return corners.every(isFinitePoint) ? corners : null;
}

/**
 * Returns the effective world transform for a node, merging any presence
 * override on top of the cached graph world transform.
 *
 * Drag x/y are true world positions and remain verbatim. For box gestures the
 * hybrid override is decoded through the same projection as live corners, then
 * reported in the exact compatibility shape `getWorldTransform` will expose
 * after commit. Consumers that need the complete affine (including composed
 * axis scale) must still use {@link getEffectiveWorldCorners}.
 */
export function getEffectiveWorldTransform(
  graph: SceneGraphLike,
  worldTransformCache: WorldTransformCache,
  presence: PresenceProvider,
  nodeId: string,
): EffectiveWorldTransform {
  const world = worldTransformCache.get(graph, nodeId);
  const localPresence = presence.getLocalPresence();
  const override = localPresence?.overrides.get(nodeId);
  if (!override) {
    return { x: world.x, y: world.y, rotation: world.rotation, skew: world.skew };
  }

  if (
    localPresence &&
    override.transform &&
    isBoxTransformGesture(localPresence.kind)
  ) {
    const projection = liveBoxProjection(
      graph,
      worldTransformCache,
      nodeId,
      localPresence.kind,
      override.transform,
    );
    if (projection) {
      const centre = mapAffinePoint(projection.world, {
        x: projection.local.width / 2,
        y: projection.local.height / 2,
      });
      const { rotation, skew } = decomposeAffine(projection.world);
      return {
        x: centre.x - projection.local.width / 2,
        y: centre.y - projection.local.height / 2,
        rotation,
        skew,
      };
    }
  }

  return {
    x: override.transform?.x ?? world.x,
    y: override.transform?.y ?? world.y,
    rotation: override.transform?.rotation ?? world.rotation,
    // `skew` is optional on a transform, so an override that carries no shear
    // falls through to the composed world value — the committed shear keeps
    // showing during a gesture that does not touch it. A multi-selection resize
    // DOES produce one (it stretches every member along the selection box's
    // axes, which shears a member sitting at an angle to that box), and it
    // arrives here through the same slot.
    skew: override.transform?.skew ?? world.skew,
  };
}

/**
 * Returns the effective local width/height for a node. Presence overrides
 * width/height directly (local dimensions).
 */
export function getEffectiveLocalSize(
  graph: SceneGraphLike,
  presence: PresenceProvider,
  nodeId: string,
): EffectiveLocalSize | null {
  const node = graph.getNode(nodeId);
  if (!node) return null;
  const t = node.components.transform;
  const override = presence.getLocalPresence()?.overrides.get(nodeId);
  return {
    width: override?.transform?.width ?? t.width,
    height: override?.transform?.height ?? t.height,
  };
}
