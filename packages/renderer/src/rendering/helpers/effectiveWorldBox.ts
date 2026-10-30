import {
  affineBoxTransform,
  affineBoxCenter,
  boundsFromPoints,
  invertAffine,
  isFiniteAffine,
  isFiniteAffineBox,
  isFinitePoint,
  mapAffinePoint,
  transformComponentFromAffine,
  type Affine2D,
  type Point,
  type WorldTransformCache,
} from '@repo/engine/geometry';
import type { TransformComponent } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { LocalPresenceReader } from '../../core/PresenceProvider';
import {
  createEffectiveTransformFrame,
  getEffectiveWorldCorners,
  getEffectiveWorldTransform,
  type EffectiveTransformFrame,
} from '../../core/effectiveTransform';
import type { ChromeWorldBox } from './selectionGeometry';

export interface EffectiveWorldBoxProjection {
  readonly box: ChromeWorldBox;
  /** True when the complete effective local-to-world affine reverses parity. */
  readonly flipHorizontal: boolean;
}

const UNIT_BOX: TransformComponent = {
  x: 0,
  y: 0,
  width: 1,
  height: 1,
  rotation: 0,
  skew: 0,
  flipHorizontal: false,
};

function orientationFromCorners(
  graph: SceneGraphLike,
  cache: WorldTransformCache,
  presence: LocalPresenceReader,
  nodeId: string,
  frame: EffectiveTransformFrame,
  corners: readonly [Point, Point, Point, Point],
): Affine2D | null {
  const [nw, ne, , sw] = corners;
  let a = ne.x - nw.x;
  let b = ne.y - nw.y;
  let c = sw.x - nw.x;
  let d = sw.y - nw.y;
  const xDegenerate = a === 0 && b === 0;
  const yDegenerate = c === 0 && d === 0;

  if (xDegenerate && yDegenerate) {
    const world = getEffectiveWorldTransform(
      graph,
      cache,
      presence,
      nodeId,
      frame,
    );
    return affineBoxTransform({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      rotation: world.rotation,
      skew: world.skew,
    });
  }
  if (xDegenerate) {
    a = d;
    b = -c;
  } else if (yDegenerate) {
    c = -b;
    d = a;
  }

  const orientation = { a, b, c, d, tx: 0, ty: 0 };
  return isFiniteAffine(orientation) ? orientation : null;
}

/** Project one node's complete effective affine corners and mirror parity. */
export function effectiveWorldBoxProjection(
  graph: SceneGraphLike,
  cache: WorldTransformCache,
  presence: LocalPresenceReader,
  nodeId: string,
  frame = createEffectiveTransformFrame(presence.getLocalPresence()),
): EffectiveWorldBoxProjection | null {
  const corners = getEffectiveWorldCorners(
    graph,
    cache,
    presence,
    nodeId,
    frame,
  );
  if (!corners || !corners.every(isFinitePoint)) return null;

  const orientation = orientationFromCorners(
    graph,
    cache,
    presence,
    nodeId,
    frame,
    corners,
  );
  if (!orientation) return null;
  const projectedOrientation = transformComponentFromAffine(
    UNIT_BOX,
    orientation,
  );
  if (!projectedOrientation) return null;

  const frameBox: ChromeWorldBox = {
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    rotation: projectedOrientation.rotation,
    skew: projectedOrientation.skew ?? 0,
  };
  const fromFrame = affineBoxTransform(frameBox);
  if (!isFiniteAffineBox(frameBox) || !isFiniteAffine(fromFrame)) return null;

  let toFrame: Affine2D;
  try {
    toFrame = invertAffine(fromFrame);
  } catch {
    return null;
  }
  if (!isFiniteAffine(toFrame)) return null;

  const framePoints = corners.map((corner) => mapAffinePoint(toFrame, corner));
  if (!framePoints.every(isFinitePoint)) return null;
  const bounds = boundsFromPoints(framePoints);
  const centre = mapAffinePoint(
    fromFrame,
    affineBoxCenter({ ...bounds, rotation: 0, skew: 0 }),
  );
  if (!isFinitePoint(centre)) return null;
  const box: ChromeWorldBox = {
    x: centre.x - bounds.width / 2,
    y: centre.y - bounds.height / 2,
    width: bounds.width,
    height: bounds.height,
    rotation: projectedOrientation.rotation,
    skew: projectedOrientation.skew ?? 0,
  };
  return isFiniteAffineBox(box)
    ? {
        box,
        flipHorizontal: projectedOrientation.flipHorizontal ?? false,
      }
    : null;
}

/** Project one node's complete effective affine corners into a chrome world box. */
export function effectiveWorldBox(
  graph: SceneGraphLike,
  cache: WorldTransformCache,
  presence: LocalPresenceReader,
  nodeId: string,
  frame = createEffectiveTransformFrame(presence.getLocalPresence()),
): ChromeWorldBox | null {
  return (
    effectiveWorldBoxProjection(graph, cache, presence, nodeId, frame)?.box ??
    null
  );
}
