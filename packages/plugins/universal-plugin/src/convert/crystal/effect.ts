import type { Effect } from '../../ir/read';
import { Unavailable } from '../../errors';
import type {
  CrystalEffect,
  CrystalProgramEffect,
} from '../../backends/crystal/surface';
import { crystalRGBAToHex, hexToCrystalRGBA } from './color';

/**
 * Neutral {@link Effect} → {@link CrystalEffect}. `type` is 1:1 (both mirror
 * `@repo/paint`'s `EffectType`); the hex color expands to `CrystalRGBA`. Shadow-only
 * fields (`color` / `offset` / `spread`) are carried only when present.
 */
export function convertEffectToCrystal(e: Effect): CrystalEffect {
  const out: CrystalEffect = {
    type: e.type,
    visible: e.visible,
    radius: e.radius,
  };
  if (e.color !== undefined) out.color = hexToCrystalRGBA(e.color);
  if (e.offset !== undefined) out.offset = { x: e.offset.x, y: e.offset.y };
  if (e.spread !== undefined) out.spread = e.spread;
  return out;
}

/**
 * Inverse of {@link convertEffectToCrystal}: a {@link CrystalEffect} back to neutral.
 * The READ path a rich snapshot uses — `CrystalRGBA` folds back into a `#rrggbbaa`
 * hex (alpha pair only when `a < 1`), matching the paint read path.
 */
export function convertEffectToNeutral(
  e: CrystalEffect | CrystalProgramEffect,
): Effect {
  // The neutral SDK has no program effect; reading one is never silent.
  if (e.type === 'program') {
    throw new Unavailable(
      'effect.toNeutral',
      'crystal',
      'neutral effect has no program representation',
    );
  }
  const out: Effect = { type: e.type, visible: e.visible, radius: e.radius };
  if (e.color !== undefined) out.color = crystalRGBAToHex(e.color);
  if (e.offset !== undefined) out.offset = { x: e.offset.x, y: e.offset.y };
  if (e.spread !== undefined) out.spread = e.spread;
  return out;
}
