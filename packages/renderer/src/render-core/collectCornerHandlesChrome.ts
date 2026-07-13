/**
 * Walk the current selection + presence overrides into the WORLD-space
 * corner-radius drag handles the engine-drawn chrome pass consumes
 * (`FlatCornerHandles | null`). This is the world-space sibling of the live
 * PixiJS `CornerRadiusRenderer`, which computes the same per-corner inset
 * geometry in SCREEN space for its own draw.
 *
 * Gating mirrors `CornerRadiusRenderer.draw` EXACTLY — handles are emitted ONLY
 * when:
 *   - no transform gesture is active (the renderer hides them mid-resize/rotate),
 *   - exactly ONE node is selected,
 *   - that node has a `cornerRadius` component, and
 *   - the node's SCREEN size is at least `CORNER_RADIUS_MIN_SIZE` (40px) on BOTH
 *     axes (`width * scale`, `height * scale`).
 * Null in every other case.
 *
 * The wire record carries the node's PURE WORLD box (`x,y,w,h,rotation`) + the
 * four effective corner radii — NOT the inset offsets. Render-core applies the
 * 16px screen-floor + the 3.5px circle + the 1px stroke at draw time
 * (constant-px belongs render-side), projecting with the SAME viewport the tile
 * blit used so the handles can't swim.
 */
import type { WorldTransformCache } from '@repo/engine/geometry';
import { hasComponent } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { PresenceProvider } from '../core/PresenceProvider';
import { getEffectiveLocalSize, getEffectiveWorldTransform } from '../core/effectiveTransform';
import { CORNER_RADIUS_MIN_SIZE } from '../config';
import { toVisualCornerOrder } from '../interactions/helpers/selectionHitGeometry';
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
 * show. Gating is identical to `CornerRadiusRenderer.draw`.
 */
export function collectCornerHandlesChrome(
  inputs: CollectCornerHandlesChromeInputs,
): FlatCornerHandles | null {
  const { selectedIds, transformActive, scale, graph, presence, worldTransformCache } = inputs;

  if (transformActive || selectedIds.size !== 1) return null;

  const id = selectedIds.values().next().value!;
  const node = graph.getNode(id);
  if (!node || !hasComponent(node, 'cornerRadius')) return null;

  const size = getEffectiveLocalSize(graph, presence, id) ?? node.components.transform;
  const { width, height } = size;
  if (width * scale < CORNER_RADIUS_MIN_SIZE || height * scale < CORNER_RADIUS_MIN_SIZE) {
    return null;
  }

  const world = getEffectiveWorldTransform(graph, worldTransformCache, presence, id);

  // Effective radii are presence-aware: an active corner-radius gesture overrides
  // the committed component value. Scalar broadens to all four corners.
  const presenceOverride = presence.getLocalPresence()?.overrides.get(id);
  const cr = presenceOverride?.cornerRadius?.cornerRadius ?? node.components.cornerRadius?.cornerRadius ?? 0;
  const stored: [number, number, number, number] = Array.isArray(cr) ? cr : [cr, cr, cr, cr];

  // The Rust chrome pass places handle i at box-corner i (frac order, no flip),
  // matching `cornerHandleScreenPositions`. For a flipped node the radius painted
  // at box-corner i is the STORED radius at `visualToStoredCorner(i)`, so remap to
  // visual order here — the handle inset then hugs the rounded corner the user sees
  // and stays in lockstep with the hit-test (`buildCornerRadiusHitHandles`). The
  // box corners themselves don't move under a flip, so no wire/`render/chrome.rs`
  // change is needed (BUG#4).
  const radii = toVisualCornerOrder(stored, node.components.transform.flipHorizontal ?? false);

  return {
    x: world.x,
    y: world.y,
    w: width,
    h: height,
    rotation: degToRad(world.rotation),
    radii,
  };
}
