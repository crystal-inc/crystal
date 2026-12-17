import {
  type Paint as NeutralPaint,
  imageFill,
  linearGradient,
  radialGradient,
  solid,
} from '../../paint';
import type { CrystalPaint } from '../../backends/crystal/surface';
import { Unavailable } from '../../errors';
import { crystalRGBAToHex, hexToCrystalRGBA } from './color';

/**
 * Convert a neutral {@link NeutralPaint} into a {@link CrystalPaint}.
 *
 * - `solid` → `{ type: 'solid', color }`. The color's alpha rides in `color.a`;
 *   the neutral paint-level `opacity` is NOT folded here: a crystal fill carries
 *   that on its Fill wrapper (wired at the adapter in Task 3).
 * - `linear-gradient` → `{ type: 'linear-gradient', angle, stops }`. crystal is
 *   ANGLE-BASED: no matrix, no endpoint pair, only the angle convention differs
 *   (see {@link CRYSTAL_ANGLE_OFFSET}).
 * - `radial-gradient` → the SAME stops, carrying `center` / `radius` only when
 *   the neutral paint has them (crystal supports radial natively: a real
 *   conversion, not a throw).
 */
/**
 * The neutral angle is CSS's (0° points up, 90° right); crystal's points right
 * at 0° and down at 90° (render-core `render/paints/shaders.rs` walks
 * `(cos θ, sin θ)` in y-down space), so crystal = neutral − 90°. Kept local:
 * this package imports nothing from the editor (license boundary), so the
 * cross-host test pins it against the Penpot and Figma converters instead.
 */
export const CRYSTAL_ANGLE_OFFSET = 90;

export function convertPaintToCrystal(paint: NeutralPaint): CrystalPaint {
  switch (paint.type) {
    case 'solid':
      return { type: 'solid', color: hexToCrystalRGBA(paint.color) };
    case 'linear-gradient':
      return {
        type: 'linear-gradient',
        angle: paint.angle - CRYSTAL_ANGLE_OFFSET,
        stops: paint.stops.map((s) => ({
          position: s.position,
          color: hexToCrystalRGBA(s.color),
        })),
        // crystal carries the full 2×3 transform natively: no down-projection.
        ...(paint.transform ? { transform: [...paint.transform] } : {}),
      };
    case 'radial-gradient':
      return {
        type: 'radial-gradient',
        center: { ...paint.center },
        radius: { ...paint.radius },
        stops: paint.stops.map((s) => ({
          position: s.position,
          color: hexToCrystalRGBA(s.color),
        })),
        ...(paint.transform ? { transform: [...paint.transform] } : {}),
      };
    case 'image':
      return {
        type: 'image',
        imageHash: paint.imageHash,
        scaleMode: paint.scaleMode,
        ...(paint.adjustments ? { adjustments: { ...paint.adjustments } } : {}),
        ...(paint.cropTransform
          ? { cropTransform: [...paint.cropTransform] }
          : {}),
        ...(paint.tileScale === undefined
          ? {}
          : { tileScale: paint.tileScale }),
      };
    default: {
      const _never: never = paint;
      throw new Unavailable(
        'node.fill',
        'crystal',
        `unsupported paint type: ${JSON.stringify(_never)}`,
      );
    }
  }
}

/**
 * Inverse of {@link convertPaintToCrystal}: a {@link CrystalPaint} back to neutral.
 * Reads the four paint types the neutral SDK models: solid, linear (angle
 * shifted back to CSS), radial (carrying `center` / `radius` when present), and
 * image; no outbound-only asymmetry, crystal round-trips all four in both
 * directions.
 *
 * The crystal-native union ALSO carries `angular-gradient` / `diamond-gradient` /
 * `image` (mirroring `@repo/paint`). Angular and diamond have no neutral shape.
 * Reading either degrades HONESTLY
 * with a typed {@link Unavailable}, the never-silent read degrade, rather than
 * dropping the fill or fabricating a wrong neutral paint.
 */
export function convertPaintToNeutral(gp: CrystalPaint): NeutralPaint {
  switch (gp.type) {
    case 'solid':
      return solid(crystalRGBAToHex(gp.color));
    case 'linear-gradient':
      return linearGradient({
        angle: gp.angle + CRYSTAL_ANGLE_OFFSET,
        stops: gp.stops.map((s) => ({
          color: crystalRGBAToHex(s.color),
          position: s.position,
        })),
        ...(gp.transform ? { transform: [...gp.transform] } : {}),
      });
    case 'radial-gradient':
      return radialGradient({
        center: { ...gp.center },
        radius: { ...gp.radius },
        stops: gp.stops.map((s) => ({
          color: crystalRGBAToHex(s.color),
          position: s.position,
        })),
        ...(gp.transform ? { transform: [...gp.transform] } : {}),
      });
    case 'angular-gradient':
    case 'diamond-gradient':
      throw new Unavailable(
        'paint.toNeutral',
        'crystal',
        `neutral paint has no ${gp.type} representation`,
      );
    case 'program':
      // The neutral SDK has no program paint; reading one is never silent.
      throw new Unavailable(
        'paint.toNeutral',
        'crystal',
        'neutral paint has no program representation',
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
      throw new Unavailable(
        'paint.toNeutral',
        'crystal',
        `cannot read crystal paint type: ${JSON.stringify(_never)}`,
      );
    }
  }
}
