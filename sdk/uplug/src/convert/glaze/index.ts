import type { HostConverter } from '../HostConverter';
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
  paintToHost: convertPaintToGlaze,
  paintToNeutral: convertPaintToNeutral,
  effectToHost: convertEffectToGlaze,
  effectToNeutral: convertEffectToNeutral,
  strokeToHost(s: Stroke): GlazeStroke {
    return {
      paint: { type: 'solid', color: hexToGlazeRGBA(s.color) },
      width: s.width,
      position: s.align ?? 'center',
      opacity: s.opacity ?? 1,
      visible: true,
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
    return stroke({
      color: glazeRGBAToHex(gs.paint.color),
      width: gs.width,
      align: gs.position,
      opacity: gs.opacity,
    });
  },
};
