/**
 * Helpers for reading node transforms with local presence overrides layered
 * on top. During a gesture the dragged nodes' real transforms in the
 * SceneGraphLike are stale: the in-flight values live in `PresenceProvider`.
 * Renderers and helpers that compute handles, selection bounds, or snap
 * targets from the dragged nodes must merge overrides to stay in sync with
 * what the body renderer is actually drawing.
 *
 * Drag presence keeps true world x/y. Local-transform presence is already a
 * complete parent-local box. Resize/rotate/scale presence is a hybrid transport
 * value: x/y encode a parent-local target plus the committed parent offset,
 * rotation encodes a reversible world delta, and the remaining box fields are
 * local. The decoder below is the one inverse used by selection chrome and the
 * render-core modifier bridge.
 */
import { committedSceneGraph } from '../rendering/helpers/projectedSceneGraph';
import {
  IDENTITY_AFFINE,
  concatAffine,
  decomposeAffine,
  getNodeWorldCorners,
  getParentWorldOffset,
  invertAffine,
  isFiniteAffine,
  isFinitePoint,
  mapAffinePoint,
  transformAffine,
  translateAffine,
  wrapSignedDegrees,
  type Affine2D,
  type Point,
  type WorldTransformCache,
} from '@repo/engine/geometry';
import type { BaseNode, TransformComponent } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type {
  GesturePresence,
  GestureKind,
  NodeComponentOverride,
  LocalPresenceReader,
} from './PresenceProvider';

export interface EffectiveWorldTransform {
  x: number;
  y: number;
  rotation: number;
  /**
   * Shear, in degrees, carried for the same reason as `rotation`: everything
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

/**
 * One immutable presence read plus the derived transforms resolved from it.
 * Selection measurement shares this context across every member so one box
 * cannot combine two animation frames. The caches also ensure that a carried
 * ancestor is decoded and composed once no matter how many descendants need
 * live geometry in that frame.
 */
export interface EffectiveTransformFrame {
  readonly presence: GesturePresence | null;
  readonly boxTransformAncestry: Map<string, boolean>;
  readonly localTransforms: Map<string, TransformComponent | null>;
  readonly worldAffines: Map<string, Affine2D>;
  readonly resolvingWorld: Set<string>;
}

export function createEffectiveTransformFrame(
  presence: GesturePresence | null,
): EffectiveTransformFrame {
  return {
    presence,
    boxTransformAncestry: new Map(),
    localTransforms: new Map(),
    worldAffines: new Map(),
    resolvingWorld: new Set(),
  };
}

function hasBoxTransformInAncestry(
  graph: SceneGraphLike,
  nodeId: string,
  frame: EffectiveTransformFrame,
): boolean {
  const presence = frame.presence;
  if (!presence || !isBoxTransformGesture(presence.kind)) return false;

  const lineage: string[] = [];
  const seen = new Set<string>();
  let currentId: string | null = nodeId;
  let hasOverride = false;
  while (currentId) {
    const cached = frame.boxTransformAncestry.get(currentId);
    if (cached !== undefined) {
      hasOverride = cached;
      break;
    }
    if (seen.has(currentId)) {
      throw new Error(
        `hasBoxTransformInAncestry('${nodeId}'): cycle detected at '${currentId}'`,
      );
    }
    seen.add(currentId);
    lineage.push(currentId);
    if (presence.overrides.get(currentId)?.transform) {
      hasOverride = true;
      break;
    }
    currentId = graph.getNode(currentId)?.parentId ?? null;
  }
  for (const id of lineage) {
    frame.boxTransformAncestry.set(id, hasOverride);
  }
  return hasOverride;
}

function isBoxTransformGesture(
  kind: GestureKind,
): kind is Extract<
  GestureKind,
  'creation' | 'local-transform' | 'resize' | 'rotate' | 'scale'
> {
  return (
    kind === 'creation' ||
    kind === 'local-transform' ||
    kind === 'resize' ||
    kind === 'rotate' ||
    kind === 'scale'
  );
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
  if (
    !isBoxTransformGesture(kind) ||
    kind === 'creation' ||
    kind === 'local-transform'
  )
    return null;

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
    flipHorizontal: override?.flipHorizontal ?? committedLocal.flipHorizontal,
  };
}

/**
 * The committed scene box-gesture transport is encoded against, under any
 * projected view of it. A parent placed by private derived geometry (Auto
 * Layout) is drawn elsewhere than committed, so the drawn view cannot decode.
 */
export function transportSceneGraph(
  graph: SceneGraphLike,
  nodeId: string,
): SceneGraphLike {
  const committed = committedSceneGraph(graph);
  return committed.getNode(nodeId) ? committed : graph;
}

/** The parent offset the transport adds to a target local x/y. Encoder and
 * every decoder read it here, so the two sides cannot disagree. */
export function transportParentOffset(
  graph: SceneGraphLike,
  nodeId: string,
): Point {
  const committed = transportSceneGraph(graph, nodeId);
  return getParentWorldOffset(
    committed,
    committed.getNode(nodeId)?.parentId ?? null,
  );
}

/** Decode a drag's world box origin through a previously inverted parent.
 * Shared by the frame decoder and compiled expression readouts; preserving
 * the centre operation order also preserves equality at floating boundaries.
 */
export function decodeDragWorldPosition(
  inverseParent: Affine2D,
  size: EffectiveLocalSize,
  world: Point,
): Point | null {
  const centre = mapAffinePoint(inverseParent, {
    x: world.x + size.width / 2,
    y: world.y + size.height / 2,
  });
  return isFinitePoint(centre)
    ? { x: centre.x - size.width / 2, y: centre.y - size.height / 2 }
    : null;
}

/**
 * Resolve one node's transform in its committed parent's local space from the
 * captured presence frame. Local-transform overrides layer directly; canvas box
 * gestures use the canonical hybrid decoder; drag's world-box origin is mapped
 * back through the same effective ancestor chain that will position local
 * geometry.
 */
export function resolveEffectiveLocalTransform(
  graph: SceneGraphLike,
  worldTransformCache: WorldTransformCache,
  nodeId: string,
  frame: EffectiveTransformFrame,
): TransformComponent | null {
  if (frame.localTransforms.has(nodeId)) {
    return frame.localTransforms.get(nodeId) ?? null;
  }
  const node = graph.getNode(nodeId);
  if (!node) {
    frame.localTransforms.set(nodeId, null);
    return null;
  }

  const presence = frame.presence;
  const override = presence?.overrides.get(nodeId)?.transform;
  let local = node.components.transform;
  if (
    (presence?.kind === 'creation' || presence?.kind === 'local-transform') &&
    override
  ) {
    local = { ...local, ...override };
  } else if (presence && override && isBoxTransformGesture(presence.kind)) {
    const committed = transportSceneGraph(graph, nodeId);
    local =
      decodeHybridTransformOverride(
        presence.kind,
        override,
        node.components.transform,
        worldTransformCache.get(committed, nodeId),
        transportParentOffset(committed, nodeId),
      ) ?? node.components.transform;
  } else if (presence?.kind === 'drag' && override) {
    const committedWorld = worldTransformCache.get(graph, nodeId);
    const parentWorld = node.parentId
      ? resolveEffectiveWorldAffine(
          graph,
          worldTransformCache,
          node.parentId,
          frame,
        )
      : IDENTITY_AFFINE;
    let position: Point | null;
    try {
      position = decodeDragWorldPosition(invertAffine(parentWorld), local, {
        x: override.x ?? committedWorld.x,
        y: override.y ?? committedWorld.y,
      });
    } catch {
      frame.localTransforms.set(nodeId, null);
      return null;
    }
    if (!position) {
      frame.localTransforms.set(nodeId, null);
      return null;
    }
    local = {
      ...local,
      x: position.x,
      y: position.y,
    };
  }
  frame.localTransforms.set(nodeId, local);
  return local;
}

/**
 * Project one canonical authored node through the active local gesture.
 *
 * The gesture already owns the complete component overrides. This reader only
 * applies their replace semantics and delegates transform transport decoding to
 * the same effective-transform path used by canvas chrome and body rendering.
 * LocalScene and keyed-presence previews never enter this projection.
 */
export function projectAuthoredEditNode(
  graph: SceneGraphLike,
  worldTransformCache: WorldTransformCache,
  node: BaseNode,
  presence: GesturePresence | null,
  frame = createEffectiveTransformFrame(presence),
): BaseNode {
  const override = presence?.overrides.get(node.id);
  if (!override) return node;

  const transform = override.transform
    ? resolveEffectiveLocalTransform(graph, worldTransformCache, node.id, frame)
    : null;
  return {
    ...node,
    components: {
      ...node.components,
      ...override,
      ...(transform ? { transform } : {}),
    },
  };
}

/** Compose one captured frame through the node's committed ancestor chain. */
export function resolveEffectiveWorldAffine(
  graph: SceneGraphLike,
  worldTransformCache: WorldTransformCache,
  nodeId: string,
  frame: EffectiveTransformFrame,
): Affine2D {
  const cached = frame.worldAffines.get(nodeId);
  if (cached) return cached;

  const lineage: BaseNode[] = [];
  let currentId: string | null = nodeId;
  let world = IDENTITY_AFFINE;
  try {
    while (currentId !== null) {
      const known = frame.worldAffines.get(currentId);
      if (known) {
        world = known;
        break;
      }
      if (frame.resolvingWorld.has(currentId)) {
        throw new Error(
          `resolveEffectiveWorldAffine('${nodeId}'): cycle detected at '${currentId}'`,
        );
      }
      const node = graph.getNode(currentId);
      if (!node) break;
      frame.resolvingWorld.add(currentId);
      lineage.push(node);
      currentId = node.parentId;
    }
    // A drag override may read its parent's effective world transform while
    // decoding its local position. Publish ancestors before their children.
    for (let i = lineage.length - 1; i >= 0; i--) {
      const id = lineage[i]!.id;
      const local = resolveEffectiveLocalTransform(
        graph,
        worldTransformCache,
        id,
        frame,
      );
      world = local
        ? concatAffine(world, transformAffine(local))
        : IDENTITY_AFFINE;
      frame.worldAffines.set(id, world);
    }
    return world;
  } finally {
    for (const node of lineage) frame.resolvingWorld.delete(node.id);
  }
}

function liveBoxProjection(
  graph: SceneGraphLike,
  worldTransformCache: WorldTransformCache,
  nodeId: string,
  frame: EffectiveTransformFrame,
): {
  readonly local: TransformComponent;
  readonly world: Affine2D;
} | null {
  const local = resolveEffectiveLocalTransform(
    graph,
    worldTransformCache,
    nodeId,
    frame,
  );
  if (!local) return null;
  const world = resolveEffectiveWorldAffine(
    graph,
    worldTransformCache,
    nodeId,
    frame,
  );
  return { local, world };
}

function cornersFromProjection(
  transform: TransformComponent,
  world: Affine2D,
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
 * Box gestures decode back to local and compose through every effective parent
 * in the captured frame. Drag translates M12A's committed corners by its true
 * world position delta. With no node-relevant override, M12A is used verbatim.
 */
export function getEffectiveWorldCorners(
  graph: SceneGraphLike,
  worldTransformCache: WorldTransformCache,
  presence: LocalPresenceReader,
  nodeId: string,
  frame = createEffectiveTransformFrame(presence.getLocalPresence()),
): readonly [Point, Point, Point, Point] | null {
  const node = graph.getNode(nodeId);
  if (!node) return null;
  const localPresence = frame.presence;
  const override = localPresence?.overrides.get(nodeId);
  if (hasBoxTransformInAncestry(graph, nodeId, frame)) {
    const projection = liveBoxProjection(
      graph,
      worldTransformCache,
      nodeId,
      frame,
    );
    return projection
      ? cornersFromProjection(projection.local, projection.world)
      : null;
  }

  if (!localPresence || !override?.transform) {
    return getNodeWorldCorners(graph, nodeId);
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
  presence: LocalPresenceReader,
  nodeId: string,
  frame = createEffectiveTransformFrame(presence.getLocalPresence()),
): EffectiveWorldTransform {
  const world = worldTransformCache.get(graph, nodeId);
  const localPresence = frame.presence;
  const override = localPresence?.overrides.get(nodeId);
  if (hasBoxTransformInAncestry(graph, nodeId, frame)) {
    const projection = liveBoxProjection(
      graph,
      worldTransformCache,
      nodeId,
      frame,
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

  if (!override) {
    return {
      x: world.x,
      y: world.y,
      rotation: world.rotation,
      skew: world.skew,
    };
  }

  return {
    x: override.transform?.x ?? world.x,
    y: override.transform?.y ?? world.y,
    rotation: override.transform?.rotation ?? world.rotation,
    // `skew` is optional on a transform, so an override that carries no shear
    // falls through to the composed world value: the committed shear keeps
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
  presence: LocalPresenceReader,
  nodeId: string,
  frame = createEffectiveTransformFrame(presence.getLocalPresence()),
): EffectiveLocalSize | null {
  const node = graph.getNode(nodeId);
  if (!node) return null;
  const t = node.components.transform;
  const override = frame.presence?.overrides.get(nodeId);
  return {
    width: override?.transform?.width ?? t.width,
    height: override?.transform?.height ?? t.height,
  };
}
