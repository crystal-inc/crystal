import { type Paint as NeutralPaint, imageFill, linearGradient, radialGradient, solid } from '../../paint';
import type { GlazePaint } from '../../backends/glaze/surface';
import { Unavailable } from '../../errors';
import { glazeRGBAToHex, hexToGlazeRGBA } from './color';

/**
 * Convert a neutral {@link NeutralPaint} into a {@link GlazePaint}.
 *
 * - `solid` → `{ type: 'solid', color }`. The color's alpha rides in `color.a`;
 *   the neutral paint-level `opacity` is NOT folded here — a glaze fill carries
 *   that on its Fill wrapper (wired at the adapter in Task 3).
 * - `linear-gradient` → `{ type: 'linear-gradient', angle, stops }`. glaze is
 *   ANGLE-BASED, so this is ~1:1 — no matrix, no endpoint pair.
 * - `radial-gradient` → the SAME stops, carrying `center` / `radius` only when
 *   the neutral paint has them (glaze supports radial natively — a real
 *   conversion, not a throw).
 */
export function convertPaintToGlaze(paint: NeutralPaint): GlazePaint {
  switch (paint.type) {
    case 'solid':
      return { type: 'solid', color: hexToGlazeRGBA(paint.color) };
    case 'linear-gradient':
      return {
        type: 'linear-gradient',
        angle: paint.angle,
        stops: paint.stops.map((s) => ({ position: s.position, color: hexToGlazeRGBA(s.color) })),
        // glaze carries the full 2×3 transform natively — no down-projection.
        ...(paint.transform ? { transform: [...paint.transform] } : {}),
      };
    case 'radial-gradient':
      return {
        type: 'radial-gradient',
        center: { ...paint.center },
        radius: { ...paint.radius },
        stops: paint.stops.map((s) => ({ position: s.position, color: hexToGlazeRGBA(s.color) })),
        ...(paint.transform ? { transform: [...paint.transform] } : {}),
      };
    case 'image':
      return {
        type: 'image',
        imageHash: paint.imageHash,
        scaleMode: paint.scaleMode,
        ...(paint.adjustments ? { adjustments: { ...paint.adjustments } } : {}),
        ...(paint.cropTransform ? { cropTransform: [...paint.cropTransform] } : {}),
        ...(paint.tileScale === undefined ? {} : { tileScale: paint.tileScale }),
      };
    default: {
      const _never: never = paint;
      throw new Unavailable('node.fill', 'glaze', `unsupported paint type: ${JSON.stringify(_never)}`);
    }
  }
}

/**
 * Inverse of {@link convertPaintToGlaze}: a {@link GlazePaint} back to neutral.
 * Reads the four paint types the neutral SDK models — solid, linear (angle
 * straight through), radial (carrying `center` / `radius` when present), and
 * image; no outbound-only asymmetry, glaze round-trips all four in both
 * directions.
 *
 * The glaze-native union ALSO carries `angular-gradient` / `diamond-gradient` /
 * `image` (mirroring `@repo/paint`). Angular and diamond have no neutral shape.
 * Reading either degrades HONESTLY
 * with a typed {@link Unavailable} — the never-silent read degrade — rather than
 * dropping the fill or fabricating a wrong neutral paint.
 */
export function convertPaintToNeutral(gp: GlazePaint): NeutralPaint {
  switch (gp.type) {
    case 'solid':
      return solid(glazeRGBAToHex(gp.color));
    case 'linear-gradient':
      return linearGradient({
        angle: gp.angle,
        stops: gp.stops.map((s) => ({ color: glazeRGBAToHex(s.color), position: s.position })),
        ...(gp.transform ? { transform: [...gp.transform] } : {}),
      });
    case 'radial-gradient':
      return radialGradient({
        center: { ...gp.center },
        radius: { ...gp.radius },
        stops: gp.stops.map((s) => ({ color: glazeRGBAToHex(s.color), position: s.position })),
        ...(gp.transform ? { transform: [...gp.transform] } : {}),
      });
    case 'angular-gradient':
    case 'diamond-gradient':
      throw new Unavailable(
        'paint.toNeutral',
        'glaze',
        `neutral paint has no ${gp.type} representation`,
      );
    case 'image':
      return imageFill({
        imageHash: gp.imageHash,
        scaleMode: gp.scaleMode,
        ...(gp.adjustments ? { adjustments: { ...gp.adjustments } } : {}),
        ...(gp.cropTransform ? { cropTransform: [...gp.cropTransform] } : {}),
        ...(gp.tileScale === undefined ? {} : { tileScale: gp.tileScale }),
      });
    default: {
      const _never: never = gp;
      throw new Unavailable('paint.toNeutral', 'glaze', `cannot read glaze paint type: ${JSON.stringify(_never)}`);
    }
  }
}
