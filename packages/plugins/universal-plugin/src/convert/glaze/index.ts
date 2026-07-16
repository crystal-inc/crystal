import type { ConversionResult, HostConverter } from '../HostConverter';
import { type Stroke, stroke } from '../../stroke';
import type { GlazeEffect, GlazePaint, GlazeStroke } from '../../backends/glaze/surface';
import { Unavailable } from '../../errors';
import { convertPaintToGlaze, convertPaintToNeutral } from './paint';
import { convertEffectToGlaze, convertEffectToNeutral } from './effect';
import { glazeRGBAToHex, hexToGlazeRGBA } from './color';

/**
 * The glaze {@link HostConverter} — TOTAL + BIDIRECTIONAL, and the ONLY one with
 * a real stroke conversion (figma / penpot defer theirs to a thrown
 * `Unavailable`). glaze is our own tool, so the mappings are ~1:1:
 *
 * - `HPaint` = {@link GlazePaint}; `HStroke` = {@link GlazeStroke}.
 * - Paints round-trip all three types in BOTH directions (no outbound-only
 *   asymmetry) — linear is angle-based, radial is native.
 * - Strokes: the neutral {@link Stroke} is a SOLID-color stroke
 *   (`{ color, width, align?, opacity? }`), so `strokeToHost` builds a
 *   solid-paint glaze stroke and `strokeToNeutral` reads the hex back off its
 *   solid paint. A glaze stroke painted with a GRADIENT has no neutral
 *   representation, so that one case throws a typed `Unavailable`.
 */
export const glazeConverter: HostConverter<GlazePaint, GlazeStroke, GlazeEffect> = {
  host: 'glaze',
  // glaze is our own tool — every neutral construct maps ~1:1, so the envelope
  // always carries `degrades: []` (a genuinely unreadable READ throws Unavailable).
  paintToHost: (paint) => ({ value: convertPaintToGlaze(paint), degrades: [] }),
  paintToNeutral: convertPaintToNeutral,
  effectToHost: (effect) => ({ value: convertEffectToGlaze(effect), degrades: [] }),
  effectToNeutral: convertEffectToNeutral,
  strokeToHost(s: Stroke): ConversionResult<GlazeStroke> {
    const dashed = s.dashPattern !== undefined && s.dashPattern.length > 0;
    return {
      value: {
        paint: { type: 'solid', color: hexToGlazeRGBA(s.color) },
        width: s.width,
        position: s.align ?? 'center',
        opacity: s.opacity ?? 1,
        visible: true,
        // Dash rides 1:1 (glaze is native); neutral `dashPhase` ↔ glaze `dashOffset`.
        // Only attach when actually dashed so a solid stroke stays solid.
        ...(dashed ? { dashPattern: [...s.dashPattern!] } : {}),
        ...(dashed && s.dashCap !== undefined ? { dashCap: s.dashCap } : {}),
        ...(dashed && s.dashPhase !== undefined ? { dashOffset: s.dashPhase } : {}),
        // Per-side widths ride 1:1 (glaze has native per-side stroke weight); only
        // attach when present so a uniform stroke stays byte-stable (no per-side field).
        ...(s.perSideWidth !== undefined ? { perSideWidth: { ...s.perSideWidth } } : {}),
      },
      degrades: [],
    };
  },
  strokeToNeutral(gs: GlazeStroke): Stroke {
    if (gs.paint.type !== 'solid') {
      throw new Unavailable(
        'stroke.toNeutral',
        'glaze',
        `neutral stroke is solid-color only; cannot read a glaze ${gs.paint.type} stroke`,
      );
    }
    const dashed = gs.dashPattern !== undefined && gs.dashPattern.length > 0;
    // Per-side reads back ONLY when the sides genuinely differ; an all-equal set
    // collapses to the scalar `width` (mirrors collapseStrokeWeight), so a uniform
    // stroke never gains a spurious per-side field.
    const perSide = gs.perSideWidth !== undefined && !glazeSidesAllEqual(gs.perSideWidth) ? gs.perSideWidth : undefined;
    return stroke({
      color: glazeRGBAToHex(gs.paint.color),
      width: gs.width,
      align: gs.position,
      opacity: gs.opacity,
      ...(dashed ? { dashPattern: [...gs.dashPattern!] } : {}),
      ...(dashed && gs.dashCap !== undefined ? { dashCap: gs.dashCap } : {}),
      ...(dashed && gs.dashOffset !== undefined ? { dashPhase: gs.dashOffset } : {}),
      ...(perSide !== undefined ? { perSideWidth: { ...perSide } } : {}),
    });
  },
};

/** True when all four sides carry the same width (an effectively-uniform per-side weight). */
function glazeSidesAllEqual(w: { top: number; right: number; bottom: number; left: number }): boolean {
  return w.top === w.right && w.right === w.bottom && w.bottom === w.left;
}
