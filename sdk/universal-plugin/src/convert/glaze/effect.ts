import type { Effect } from '../../ir/read';
import type { GlazeEffect } from '../../backends/glaze/surface';
import { glazeRGBAToHex, hexToGlazeRGBA } from './color';

/**
 * Neutral {@link Effect} → {@link GlazeEffect}. `type` is 1:1 (both mirror
 * `@repo/paint`'s `EffectType`); the hex color expands to `GlazeRGBA`. Shadow-only
 * fields (`color` / `offset` / `spread`) are carried only when present.
 */
export function convertEffectToGlaze(e: Effect): GlazeEffect {
  const out: GlazeEffect = { type: e.type, visible: e.visible, radius: e.radius };
  if (e.color !== undefined) out.color = hexToGlazeRGBA(e.color);
  if (e.offset !== undefined) out.offset = { x: e.offset.x, y: e.offset.y };
  if (e.spread !== undefined) out.spread = e.spread;
  return out;
}

/**
 * Inverse of {@link convertEffectToGlaze}: a {@link GlazeEffect} back to neutral.
 * The READ path a rich snapshot uses — `GlazeRGBA` folds back into a `#rrggbbaa`
 * hex (alpha pair only when `a < 1`), matching the paint read path.
 */
export function convertEffectToNeutral(e: GlazeEffect): Effect {
  const out: Effect = { type: e.type, visible: e.visible, radius: e.radius };
  if (e.color !== undefined) out.color = glazeRGBAToHex(e.color);
  if (e.offset !== undefined) out.offset = { x: e.offset.x, y: e.offset.y };
  if (e.spread !== undefined) out.spread = e.spread;
  return out;
}
