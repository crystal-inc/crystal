// packages/renderer/src/core/lod.ts
//
// Level-of-detail (LOD) for the renderer: as the user zooms out, expensive
// per-node work (shadows, gradient/pattern fills, text glyph layout, container
// labels) provides ever-diminishing visual value. This module turns a
// continuous viewport `scale` into a small set of boolean flags consumed by the
// shapes + renderers, and is the SINGLE source of truth for zoom quantization
// (Phase 4's effect-cache stepping reuses `quantizeZoom`).
//
// The two design goals:
//   1. Far-zoom-out savings WITHOUT changing normal-zoom appearance — every
//      threshold sits well below 0.5× so a user working at 0.5–2× sees the same
//      pixels they always did.
//   2. No flag thrashing at a threshold — flags are derived from a QUANTIZED
//      zoom step (a ladder band), and the step itself is chosen with HYSTERESIS
//      so panning/jittering exactly at a boundary keeps the prior step.
//
// NOTE: a flag flip triggers a full `markAll()` resync (O(N)); the hysteresis
// below is what keeps those flips rare (only on a real threshold crossing, never
// mid-band jitter). A debounced gesture-freeze (skip LOD recompute mid-zoom-
// gesture, apply once on settle) could be layered on top later if huge pages
// make the per-crossing resync noticeable — not implemented for now since
// crossings are infrequent and only happen at far zoom-out.

import {
  LOD_SHADOWS,
  LOD_HIDE_TEXT,
  LOD_SOLID_FILLS,
  LOD_MIN_LABEL,
} from '../config';

/**
 * Fixed zoom ladder. A continuous scale is snapped DOWN to the largest ladder
 * value it meets-or-exceeds (the band `[ladder[i], ladder[i+1])` maps to
 * `ladder[i]`), clamped to the ends. Ascending order is assumed.
 */
export const LOD_LADDER = [0.1, 0.25, 0.5, 1, 2, 4, 8] as const;

const LADDER_MIN = LOD_LADDER[0];
const LADDER_MAX = LOD_LADDER[LOD_LADDER.length - 1]!;

/**
 * Snap a continuous viewport scale to the ladder band it falls into.
 *
 * Returns the largest ladder step `<= scale`, clamped to the ladder ends.
 * Idempotent within a band — every scale in `[ladder[i], ladder[i+1])` returns
 * the same `ladder[i]`, so `quantizeZoom(quantizeZoom(x)) === quantizeZoom(x)`.
 * Non-finite / non-positive input clamps to the smallest step.
 */
export function quantizeZoom(scale: number): number {
  if (!Number.isFinite(scale) || scale <= 0) {
    // POSITIVE_INFINITY is finite-failing but conceptually "very zoomed in".
    return scale === Number.POSITIVE_INFINITY ? LADDER_MAX : LADDER_MIN;
  }
  if (scale <= LADDER_MIN) return LADDER_MIN;
  if (scale >= LADDER_MAX) return LADDER_MAX;

  let step: number = LADDER_MIN;
  for (const rung of LOD_LADDER) {
    if (rung <= scale) step = rung;
    else break;
  }
  return step;
}

export interface LodFlags {
  /** Render text glyphs (vs. a cheap placeholder bar). */
  readonly showText: boolean;
  /** Build shadow/blur effect structures. */
  readonly showShadows: boolean;
  /** Flatten gradient/pattern fills to a representative solid color. */
  readonly solidFills: boolean;
  /** Show screen-space container labels above frames/sections/component-sets. */
  readonly showContainerLabels: boolean;
}

/** The all-on flags (normal zoom). Used as the engine's initial value. */
export const FULL_DETAIL: LodFlags = {
  showText: true,
  showShadows: true,
  solidFills: false,
  showContainerLabels: true,
};

/**
 * Derive LOD flags from a viewport scale. Pure — the same scale always yields
 * the same flags. Thresholds live in `config.ts`; see the module header for the
 * conservative-defaults rationale.
 */
export function lodFlagsFor(scale: number): LodFlags {
  return {
    showShadows: scale >= LOD_SHADOWS,
    showText: scale >= LOD_HIDE_TEXT,
    solidFills: scale < LOD_SOLID_FILLS,
    showContainerLabels: scale >= LOD_MIN_LABEL,
  };
}

/**
 * Fraction a scale must travel PAST a boundary before a flag/step is allowed to
 * flip. A small band (5%) is enough to stop per-frame oscillation when the user
 * hovers a threshold while panning/zooming, without making a deliberate zoom
 * feel sticky.
 */
const HYSTERESIS = 0.05;

/**
 * One threshold flag with hysteresis. A flag that is ON (scale was above the
 * threshold) only turns OFF once the scale drops below `threshold * (1 - H)`;
 * an OFF flag only turns ON once the scale rises above `threshold * (1 + H)`.
 * In the dead-band `[threshold*(1-H), threshold*(1+H)]` the previous state is
 * held — so jittering exactly at the threshold never flips the flag.
 *
 * `geFlag` semantics: the flag means "scale >= threshold". For "scale <
 * threshold" semantics (solidFills) the caller inverts.
 */
function nextGeFlag(prev: boolean, scale: number, threshold: number): boolean {
  if (prev) return scale >= threshold * (1 - HYSTERESIS);
  return scale >= threshold * (1 + HYSTERESIS);
}

/**
 * Compute the next LOD flags from a scale WITH per-threshold hysteresis.
 *
 * With no previous flags (`null`), returns the bare `lodFlagsFor(scale)`. With
 * previous flags, each flag is held across a small dead-band around its
 * threshold so a scale oscillating at a boundary keeps the prior flag instead
 * of flipping every frame. Flags are derived from the RAW scale (not the
 * coarse zoom ladder) so each threshold gets its own boundary — the ladder is
 * for effect-cache resolution stepping, not for the flag thresholds.
 */
export function nextLodFlags(prev: LodFlags | null, scale: number): LodFlags {
  if (prev === null) return lodFlagsFor(scale);
  return {
    showShadows: nextGeFlag(prev.showShadows, scale, LOD_SHADOWS),
    showText: nextGeFlag(prev.showText, scale, LOD_HIDE_TEXT),
    showContainerLabels: nextGeFlag(prev.showContainerLabels, scale, LOD_MIN_LABEL),
    // solidFills means "scale < LOD_SOLID_FILLS" → it's ON below the threshold.
    // Express via the ge-flag of the inverse condition: solidFills = !(scale >= T).
    solidFills: !nextGeFlag(!prev.solidFills, scale, LOD_SOLID_FILLS),
  };
}
