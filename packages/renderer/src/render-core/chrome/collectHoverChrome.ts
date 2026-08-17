/**
 * Walk the current hover state + presence overrides into the WORLD-space hover
 * CONTOUR the chrome pass consumes (`FlatChromeHover | null`). It reads
 * effective (presence-aware) geometry and emits world geometry for the hover
 * outline.
 *
 * A hover outline is emitted only
 * when the move tool is active, something is hovered, the hovered node is NOT in
 * the selection (the selection box already outlines it), and the node exists.
 * Null in every other case.
 *
 * The wire record carries the shape's own contour in world space — see
 * `hoverContour.ts` for why it is a contour rather than a box, and why the
 * curves are not flattened here. Render-core projects it to screen at draw time
 * with the SAME viewport the tile blit used, so the hover outline can't swim.
 * Stroke width is constant-px render-side.
 */
import type { WorldTransformCache } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { PresenceProvider } from '../../core/PresenceProvider';
import {
  createEffectiveTransformFrame,
  projectAuthoredEditNode,
  resolveEffectiveWorldAffine,
} from '../../core/effectiveTransform';
import { nodeUsesComponentAccent } from '../../rendering/helpers/componentAccent';
import { hoverContourVertices } from './hoverContour';
import type { FlatChromeHover } from './encodeChrome';

export interface CollectHoverChromeInputs {
  hoveredId: string | null;
  selectedIds: Set<string>;
  /** The active tool — hover only shows under 'move' (other tools own their UX). */
  tool: string;
  graph: SceneGraphLike;
  presence: PresenceProvider;
  worldTransformCache: WorldTransformCache;
}

/**
 * Build the hover outline's world contour, or null when the hover outline should
 * not be drawn.
 */
export function collectHoverChrome(
  inputs: CollectHoverChromeInputs,
): FlatChromeHover | null {
  const { hoveredId, selectedIds, tool, graph, presence, worldTransformCache } =
    inputs;

  if (hoveredId === null || selectedIds.has(hoveredId) || tool !== 'move') {
    return null;
  }

  const node = graph.getNode(hoveredId);
  if (!node) return null;

  const localPresence = presence.getLocalPresence();
  const frame = createEffectiveTransformFrame(localPresence);
  const contour = hoverContourVertices(
    // The contour is read off the node as the gesture currently has it: a live
    // resize changes the size the shape is built at, and a live corner-radius
    // drag changes how it is rounded.
    projectAuthoredEditNode(
      graph,
      worldTransformCache,
      node,
      localPresence,
      frame,
    ),
    resolveEffectiveWorldAffine(graph, worldTransformCache, hoveredId, frame),
  );
  if (contour === null) return null;

  return {
    contour,
    usesComponentAccent: nodeUsesComponentAccent(graph, node),
  };
}
