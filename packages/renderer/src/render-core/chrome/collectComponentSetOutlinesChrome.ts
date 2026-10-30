import {
  IDENTITY_AFFINE,
  boundsFromPoints,
  getRotatedCornersWorld,
  isFinitePoint,
  mapAffinePoint,
  type Point,
  type WorldTransformCache,
} from '@repo/engine/geometry';
import { hasComponent } from '@repo/engine/nodes';
import { hasMultipleVariants, type SceneGraphLike } from '@repo/engine/scene';
import type { LocalPresenceReader } from '../../core/PresenceProvider';
import {
  createEffectiveTransformFrame,
  getEffectiveWorldCorners,
  resolveEffectiveLocalTransform,
  resolveEffectiveWorldAffine,
} from '../../core/effectiveTransform';
import { projectAutoFitContainer } from '../../rendering/helpers/autoFit';
import type { FlatChromeRect } from './encodeChrome';

/** Persistent rectangular chrome for Component Sets containing 2+ variants. */
export function collectComponentSetOutlinesChrome({
  graph,
  presence,
  worldTransformCache,
  transformFrame: preparedFrame,
}: {
  graph: SceneGraphLike;
  presence: LocalPresenceReader;
  worldTransformCache: WorldTransformCache;
  transformFrame?: ReturnType<typeof createEffectiveTransformFrame>;
}): FlatChromeRect[] {
  const outlines: FlatChromeRect[] = [];
  const localPresence = presence.getLocalPresence();
  const transformFrame =
    preparedFrame ?? createEffectiveTransformFrame(localPresence);
  for (const node of graph.getAllNodes().values()) {
    if (!hasComponent(node, 'componentSet')) continue;
    const children = graph.getChildren(node.id);
    if (!hasMultipleVariants(node.id, () => children)) continue;
    const childTransformIsLive = children.some(
      ({ id }) => localPresence?.overrides.get(id)?.transform !== undefined,
    );
    let corners: readonly Point[] | null;
    if (childTransformIsLive) {
      const local = resolveEffectiveLocalTransform(
        graph,
        worldTransformCache,
        node.id,
        transformFrame,
      );
      const effectiveChildren = [];
      let hasInvalidChild = false;
      for (const child of children) {
        const transform = resolveEffectiveLocalTransform(
          graph,
          worldTransformCache,
          child.id,
          transformFrame,
        );
        if (!transform) {
          hasInvalidChild = true;
          break;
        }
        effectiveChildren.push({
          ...child,
          components: { ...child.components, transform },
        });
      }
      const projection =
        local && !hasInvalidChild
          ? projectAutoFitContainer(
              {
                ...node,
                components: { ...node.components, transform: local },
              },
              effectiveChildren,
            )
          : null;
      if (projection) {
        const parentWorld = node.parentId
          ? resolveEffectiveWorldAffine(
              graph,
              worldTransformCache,
              node.parentId,
              transformFrame,
            )
          : IDENTITY_AFFINE;
        const transform = projection.transform;
        const projected = getRotatedCornersWorld(
          transform.x,
          transform.y,
          transform.width,
          transform.height,
          transform.rotation,
          transform.skew ?? 0,
        ).map((corner) => mapAffinePoint(parentWorld, corner));
        corners = projected.every(isFinitePoint) ? projected : null;
      } else {
        corners = null;
      }
    } else {
      corners = getEffectiveWorldCorners(
        graph,
        worldTransformCache,
        presence,
        node.id,
        transformFrame,
      );
    }
    if (!corners) continue;
    const bounds = boundsFromPoints(corners);
    outlines.push({
      x: bounds.x,
      y: bounds.y,
      w: bounds.width,
      h: bounds.height,
    });
  }
  return outlines;
}
