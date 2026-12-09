import type { ConversionResult, HostConverter } from '../HostConverter';
import { type Stroke, stroke } from '../../stroke';
import type {
  CrystalEffect,
  CrystalPaint,
  CrystalProgramEffect,
  CrystalStroke,
} from '../../backends/crystal/surface';
import { Unavailable } from '../../errors';
import { convertPaintToCrystal, convertPaintToNeutral } from './paint';
import { convertEffectToCrystal, convertEffectToNeutral } from './effect';
import { crystalRGBAToHex, hexToCrystalRGBA } from './color';

/**
 * The crystal {@link HostConverter} — TOTAL + BIDIRECTIONAL, and the ONLY one with
 * a real stroke conversion (figma / penpot defer theirs to a thrown
 * `Unavailable`). crystal is our own tool, so the mappings are ~1:1:
 *
 * - `HPaint` = {@link CrystalPaint}; `HStroke` = {@link CrystalStroke}.
 * - Paints round-trip all three types in BOTH directions (no outbound-only
 *   asymmetry) — linear is angle-based, radial is native.
 * - Strokes: the neutral {@link Stroke} is a SOLID-color stroke
 *   (`{ color, width, align?, opacity? }`), so `strokeToHost` builds a
 *   solid-paint crystal stroke and `strokeToNeutral` reads the hex back off its
 *   solid paint. A crystal stroke painted with a GRADIENT has no neutral
 *   representation, so that one case throws a typed `Unavailable`.
 */
export const crystalConverter: HostConverter<
  CrystalPaint,
  CrystalStroke,
  CrystalEffect,
  CrystalEffect | CrystalProgramEffect
> = {
  host: 'crystal',
  // crystal is our own tool — every neutral construct maps ~1:1, so the envelope
  // always carries `degrades: []` (a genuinely unreadable READ throws Unavailable).
  paintToHost: (paint) => ({
    value: convertPaintToCrystal(paint),
    degrades: [],
  }),
  paintToNeutral: convertPaintToNeutral,
  effectToHost: (effect) => ({
    value: convertEffectToCrystal(effect),
    degrades: [],
  }),
  effectToNeutral: convertEffectToNeutral,
  strokeToHost(s: Stroke): ConversionResult<CrystalStroke> {
    const dashed = s.dashPattern !== undefined && s.dashPattern.length > 0;
    return {
      value: {
        paint: { type: 'solid', color: hexToCrystalRGBA(s.color) },
        width: s.width,
        position: s.align ?? 'center',
        opacity: s.opacity ?? 1,
        visible: true,
        // Dash rides 1:1 (crystal is native); neutral `dashPhase` ↔ crystal `dashOffset`.
        // Only attach when actually dashed so a solid stroke stays solid.
        ...(dashed ? { dashPattern: [...s.dashPattern!] } : {}),
        ...(dashed && s.dashCap !== undefined ? { dashCap: s.dashCap } : {}),
        ...(dashed && s.dashPhase !== undefined
          ? { dashOffset: s.dashPhase }
          : {}),
        // Per-side widths ride 1:1 (crystal has native per-side stroke weight); only
        // attach when present so a uniform stroke stays byte-stable (no per-side field).
        ...(s.perSideWidth !== undefined
          ? { perSideWidth: { ...s.perSideWidth } }
          : {}),
      },
      degrades: [],
    };
  },
  strokeToNeutral(gs: CrystalStroke): Stroke {
    if (gs.paint.type !== 'solid') {
      throw new Unavailable(
        'stroke.toNeutral',
        'crystal',
        `neutral stroke is solid-color only; cannot read a crystal ${gs.paint.type} stroke`,
      );
    }
    const dashed = gs.dashPattern !== undefined && gs.dashPattern.length > 0;
    // Per-side reads back ONLY when the sides genuinely differ; an all-equal set
    // collapses to the scalar `width` (mirrors collapseStrokeWeight), so a uniform
    // stroke never gains a spurious per-side field.
    const perSide =
      gs.perSideWidth !== undefined && !crystalSidesAllEqual(gs.perSideWidth)
        ? gs.perSideWidth
        : undefined;
    return stroke({
      color: crystalRGBAToHex(gs.paint.color),
      width: gs.width,
      align: gs.position,
      opacity: gs.opacity,
      ...(dashed ? { dashPattern: [...gs.dashPattern!] } : {}),
      ...(dashed && gs.dashCap !== undefined ? { dashCap: gs.dashCap } : {}),
      ...(dashed && gs.dashOffset !== undefined
        ? { dashPhase: gs.dashOffset }
        : {}),
      ...(perSide !== undefined ? { perSideWidth: { ...perSide } } : {}),
    });
  },
};

/** True when all four sides carry the same width (an effectively-uniform per-side weight). */
function crystalSidesAllEqual(w: {
  top: number;
  right: number;
  bottom: number;
  left: number;
}): boolean {
  return w.top === w.right && w.right === w.bottom && w.bottom === w.left;
}
