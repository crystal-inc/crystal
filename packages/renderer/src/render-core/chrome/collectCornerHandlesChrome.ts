import { cornersToTuple, expandCornerValue, uniformValue } from '@repo/shared';
/**
 * Walk the current selection + presence overrides into the WORLD-space
 * corner-radius drag handles the chrome pass consumes
 * (`FlatCornerHandles | null`).
 *
 * Handles are emitted only
 * when:
 *   - no transform gesture is active (the renderer hides them mid-resize/rotate),
 *   - exactly ONE node is selected,
 *   - that node has a `cornerRadius` component, and
 *   - the node's SCREEN size is at least `CORNER_RADIUS_MIN_SIZE` (40px) on BOTH
 *     axes (`width * scale`, `height * scale`).
 * Null in every other case.
 *
 * The wire record carries the node's PURE WORLD box (`x,y,w,h,rotation,skew`) + the
 * four effective corner radii — NOT the inset offsets. Render-core applies the
 * 16px screen-floor + the 3.5px circle + the 1px stroke at draw time
 * (constant-px belongs render-side), projecting with the SAME viewport the tile
 * blit used so the handles can't swim.
 */
import type { WorldTransformCache } from '@repo/engine/geometry';
import { hasComponent } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { PresenceProvider } from '../../core/PresenceProvider';
import { createEffectiveTransformFrame } from '../../core/effectiveTransform';
import { CORNER_RADIUS_MIN_SIZE } from '../../config';
import { toVisualCornerOrder } from '../../interactions/helpers/selectionHitGeometry';
import { effectiveWorldBoxProjection } from '../../rendering/helpers/effectiveWorldBox';
import { degToRad, type FlatCornerHandles } from './encodeChrome';

export interface CollectCornerHandlesChromeInputs {
  selectedIds: Set<string>;
  /** True while a transform gesture is live (handles hidden, matches the renderer). */
  transformActive: boolean;
  /** Viewport scale — drives the ≥40px screen-size gate. */
  scale: number;
  graph: SceneGraphLike;
  presence: PresenceProvider;
  worldTransformCache: WorldTransformCache;
}

/**
 * Build the corner-radius handles' world record, or null when no handles should
 * show.
 */
export function collectCornerHandlesChrome(
  inputs: CollectCornerHandlesChromeInputs,
): FlatCornerHandles | null {
  const {
    selectedIds,
    transformActive,
    scale,
    graph,
    presence,
    worldTransformCache,
  } = inputs;

  if (transformActive || selectedIds.size !== 1) return null;

  const id = selectedIds.values().next().value!;
  const node = graph.getNode(id);
  if (!node || !hasComponent(node, 'cornerRadius')) return null;

  const transformFrame = createEffectiveTransformFrame(
    presence.getLocalPresence(),
  );
  const projection = effectiveWorldBoxProjection(
    graph,
    worldTransformCache,
    presence,
    id,
    transformFrame,
  );
  if (!projection) return null;
  const { box, flipHorizontal } = projection;
  const { width, height } = box;
  if (
    width * scale < CORNER_RADIUS_MIN_SIZE ||
    height * scale < CORNER_RADIUS_MIN_SIZE
  ) {
    return null;
  }

  // Effective radii are presence-aware: an active corner-radius gesture overrides
  // the committed component value. Scalar broadens to all four corners.
  const presenceOverride = transformFrame.presence?.overrides.get(id);
  const cr =
    presenceOverride?.cornerRadius?.cornerRadius ??
    node.components.cornerRadius?.cornerRadius ??
    uniformValue(0);
  const stored = cornersToTuple(expandCornerValue(cr));

  // The Rust chrome pass places handle i at box-corner i (frac order, no flip),
  // matching `cornerHandleScreenPositions`. For a flipped node the radius painted
  // at box-corner i is the STORED radius at `visualToStoredCorner(i)`, so remap to
  // visual order here — the handle inset then hugs the rounded corner the user sees
  // and stays in lockstep with the hit-test (`buildCornerRadiusHitHandles`). The
  // box corners themselves don't move under a flip; the complete projected box
  // preserves their affine placement while this remap preserves radius identity.
  const radii = toVisualCornerOrder(stored, flipHorizontal);

  return {
    x: box.x,
    y: box.y,
    w: width,
    h: height,
    rotation: degToRad(box.rotation),
    skew: degToRad(box.skew),
    radii,
  };
}
