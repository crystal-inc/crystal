/**
 * Walk the current hover state + presence overrides into the WORLD-space hover
 * box the engine-drawn chrome pass consumes (`FlatChromeBox | null`). This is the
 * world-space sibling of the live PixiJS `HoverRenderer`, which computes the same
 * effective box in SCREEN space for its own 1px outline draw. Both read effective
 * (presence-aware) transforms, so the two renderers paint the same outline.
 *
 * Gating mirrors `HoverRenderer.update` EXACTLY — a hover box is emitted ONLY
 * when the move tool is active, something is hovered, the hovered node is NOT in
 * the selection (the selection box already outlines it), and the node exists.
 * Null in every other case.
 *
 * The wire record carries a world box (`x,y,w,h,rotation`); render-core projects
 * it to screen at draw time with the SAME viewport the tile blit used, so the
 * hover outline can't swim. The 1px stroke is constant-px render-side.
 */
import type { WorldTransformCache } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { PresenceProvider } from '../core/PresenceProvider';
import { getEffectiveLocalSize, getEffectiveWorldTransform } from '../core/effectiveTransform';
import { degToRad, type FlatChromeBox } from './encodeChrome';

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
 * Build the hover outline's world box, or null when the hover outline should not
 * be drawn. Gating is identical to `HoverRenderer.update`.
 */
export function collectHoverChrome(inputs: CollectHoverChromeInputs): FlatChromeBox | null {
  const { hoveredId, selectedIds, tool, graph, presence, worldTransformCache } = inputs;

  if (hoveredId === null || selectedIds.has(hoveredId) || tool !== 'move') {
    return null;
  }

  const node = graph.getNode(hoveredId);
  if (!node) return null;

  const size = getEffectiveLocalSize(graph, presence, hoveredId) ?? node.components.transform;
  const world = getEffectiveWorldTransform(graph, worldTransformCache, presence, hoveredId);

  return {
    x: world.x,
    y: world.y,
    w: size.width,
    h: size.height,
    rotation: degToRad(world.rotation),
  };
}
