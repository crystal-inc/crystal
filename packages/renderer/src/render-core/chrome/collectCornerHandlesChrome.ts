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
import type { SceneGraphLike } from '@repo/engine/scene';
import type { LocalPresenceReader } from '../../core/PresenceProvider';
import {
  effectiveNodeCornerGeometry,
  type SelectionCornerGeometry,
} from '../../selection/cornerGeometry';
import { degToRad, type FlatCornerHandles } from './encodeChrome';

export interface CollectCornerHandlesChromeInputs {
  selectedIds: ReadonlySet<string>;
  /** True while a transform gesture is live (handles hidden, matches the renderer). */
  transformActive: boolean;
  /** Viewport scale — drives the ≥40px screen-size gate. */
  scale: number;
  graph: SceneGraphLike;
  presence: LocalPresenceReader;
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
  const geometry = effectiveNodeCornerGeometry({
    graph,
    presence,
    worldTransformCache,
    nodeId: id,
    scale,
  });
  return geometry === null ? null : cornerGeometryToChrome(geometry);
}

/** Serialize the shared world geometry into render-core's radians wire shape. */
export function cornerGeometryToChrome(
  geometry: SelectionCornerGeometry,
): FlatCornerHandles {
  const { box, radii } = geometry;
  return {
    x: box.x,
    y: box.y,
    w: box.width,
    h: box.height,
    rotation: degToRad(box.rotation),
    skew: degToRad(box.skew),
    radii,
  };
}
