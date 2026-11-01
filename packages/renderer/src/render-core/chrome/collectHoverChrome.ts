/**
 * Walk the current hover state + presence overrides into the WORLD-space hover
 * CONTOUR the chrome pass consumes (`FlatChromeHover | null`). It reads
 * effective (presence-aware) geometry and emits world geometry for the hover
 * outline.
 *
 * A hover outline is emitted only when the move tool is active, something is
 * hovered, the node exists, and it has measurable geometry. Null in every other
 * case.
 *
 * Being SELECTED is not one of those conditions, and the collector is not told
 * the selection at all. It used to be: while both were the same rectangle, the
 * selection box simply covered the hover outline and drawing it was waste. They
 * are no longer the same shape — the selection frame is a rectangle with
 * handles, this is the element's own contour — so suppressing hover on a
 * selected element threw away the only thing on screen showing its shape.
 *
 * The wire record carries the shape's own contour in world space — see
 * `hoverContour.ts` for why it is a contour rather than a box, and why the
 * curves are not flattened here. Render-core projects it to screen at draw time
 * with the SAME viewport the tile blit used, so the hover outline can't swim.
 * Stroke width is constant-px render-side.
 */
import type { WorldTransformCache } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { LocalPresenceReader } from '../../core/PresenceProvider';
import {
  createEffectiveTransformFrame,
  projectAuthoredEditNode,
  resolveEffectiveWorldAffine,
} from '../../core/effectiveTransform';
import { nodeUsesComponentAccent } from '../../rendering/helpers/componentAccent';
import { hoverContourVertices, type HoverContourCache } from './hoverContour';
import type { FlatChromeHover } from './encodeChrome';

export interface CollectHoverChromeInputs {
  hoveredId: string | null;
  contourCache?: HoverContourCache;
  /** The active tool — hover only shows under 'move' (other tools own their UX). */
  tool: string;
  graph: SceneGraphLike;
  presence: LocalPresenceReader;
  worldTransformCache: WorldTransformCache;
  transformFrame?: ReturnType<typeof createEffectiveTransformFrame>;
}

/**
 * Build the hover outline's world contour, or null when the hover outline should
 * not be drawn.
 */
export function collectHoverChrome(
  inputs: CollectHoverChromeInputs,
): FlatChromeHover | null {
  const { hoveredId, tool, graph, presence, worldTransformCache } = inputs;

  if (hoveredId === null || tool !== 'move') return null;

  const node = graph.getNode(hoveredId);
  if (!node) return null;

  const localPresence = presence.getLocalPresence();
  const frame =
    inputs.transformFrame ?? createEffectiveTransformFrame(localPresence);
  const projected = projectAuthoredEditNode(
    graph,
    worldTransformCache,
    node,
    localPresence,
    frame,
  );
  const affine = resolveEffectiveWorldAffine(
    graph,
    worldTransformCache,
    hoveredId,
    frame,
  );
  const contour = inputs.contourCache
    ? inputs.contourCache.get(projected, affine, graph.getVersion())
    : hoverContourVertices(projected, affine);
  if (contour === null) return null;

  return {
    contour,
    usesComponentAccent: nodeUsesComponentAccent(graph, node),
  };
}
