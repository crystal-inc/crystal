/**
 * Focus mode's clear region: the ONE owner of "what Focus mode leaves clear".
 *
 * While a frame is focused, render-core washes everything outside that frame's
 * box in black at `FOCUS_DIM_ALPHA`. This collector answers which box that is —
 * the focused frame's EFFECTIVE world box, read through the same presence-aware
 * geometry the hover and selection collectors use, so a frame being dragged or
 * previewed keeps its clear region under it.
 *
 * World space by the chrome schema's rule: every chrome record is world
 * geometry and render-core projects it with the live viewport, so the dim
 * cannot swim against the tiles. Rotation and shear cross in radians, exactly
 * as a selection box does, which lets render-core reuse its box projection.
 *
 * The result also names the frame it measured. Downstream consumers (label and
 * selection gating) read `frameId` from HERE rather than the raw provider
 * value, so a focus that names a deleted frame neither dims nor hides anything:
 * a missing node, or one with no measurable box, yields `null`.
 */
import type { WorldTransformCache } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { LocalPresenceReader } from '../../core/PresenceProvider';
import { FOCUS_DIM_ALPHA } from '../../config';
import { effectiveWorldBox } from '../../rendering/helpers/effectiveWorldBox';
import { degToRad, type FlatFocusDim } from './encodeChrome';

export interface FocusDimChrome {
  /** The focused frame the dim was measured from — present in the graph. */
  readonly frameId: string;
  readonly dim: FlatFocusDim;
}

export interface CollectFocusDimChromeInputs {
  focusFrameId: string | null;
  graph: SceneGraphLike;
  presence: LocalPresenceReader;
  worldTransformCache: WorldTransformCache;
}

/** The focused frame's clear region, or null when there is nothing to dim around. */
export function collectFocusDimChrome(
  inputs: CollectFocusDimChromeInputs,
): FocusDimChrome | null {
  const { focusFrameId, graph, presence, worldTransformCache } = inputs;
  if (focusFrameId === null) return null;
  if (!graph.getNode(focusFrameId)) return null;

  const box = effectiveWorldBox(
    graph,
    worldTransformCache,
    presence,
    focusFrameId,
  );
  if (box === null) return null;

  const dim: FlatFocusDim = {
    x: box.x,
    y: box.y,
    w: box.width,
    h: box.height,
    rotation: degToRad(box.rotation),
    skew: degToRad(box.skew),
    alpha: FOCUS_DIM_ALPHA,
  };
  for (const value of Object.values(dim)) {
    if (!Number.isFinite(value)) return null;
  }
  return { frameId: focusFrameId, dim };
}
