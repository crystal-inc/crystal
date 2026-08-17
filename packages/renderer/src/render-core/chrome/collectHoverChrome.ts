/**
 * Walk the current hover state + presence overrides into the WORLD-space hover
 * box the chrome pass consumes (`FlatChromeBox | null`). It reads effective
 * (presence-aware) transforms and emits world geometry for the hover outline.
 *
 * A hover box is emitted only
 * when the move tool is active, something is hovered, the hovered node is NOT in
 * the selection (the selection box already outlines it), and the node exists.
 * Null in every other case.
 *
 * The wire record carries a world box (`x,y,w,h,rotation,skew`); render-core projects
 * it to screen at draw time with the SAME viewport the tile blit used, so the
 * hover outline can't swim. Stroke width is constant-px render-side.
 */
import type { WorldTransformCache } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { PresenceProvider } from '../../core/PresenceProvider';
import { nodeUsesComponentAccent } from '../../rendering/helpers/componentAccent';
import { effectiveWorldBox } from '../../rendering/helpers/effectiveWorldBox';
import { degToRad, type FlatChromeHover } from './encodeChrome';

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
 * be drawn.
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

  const box = effectiveWorldBox(
    graph,
    worldTransformCache,
    presence,
    hoveredId,
  );
  if (!box) return null;

  return {
    x: box.x,
    y: box.y,
    w: box.width,
    h: box.height,
    rotation: degToRad(box.rotation),
    skew: degToRad(box.skew),
    usesComponentAccent: nodeUsesComponentAccent(graph, node),
  };
}
