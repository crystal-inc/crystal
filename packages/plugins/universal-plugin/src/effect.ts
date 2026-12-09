import { type Hex, InvalidPaintError, isValidHex } from './paint';

/**
 * The neutral layer-effect value type, hosted HERE (mirrors `src/stroke.ts`) so
 * the core write path (`ir/operation.ts` → `set-effects`) can reach it without an
 * `ir/read` → core layering smell. `ir/read.ts` re-exports both names, so existing
 * importers (`Effect` from `ir/read`) don't churn.
 *
 * NEUTRAL by construction: like `paint.ts` / `stroke.ts`, there is deliberately NO
 * `@repo/*` import here — `Effect` mirrors `@repo/paint`'s runtime shape by
 * STRUCTURE only, with the color as a hex string (the SDK's neutral color
 * vocabulary) rather than an RGBA object.
 */

/** Neutral effect kind — mirrors `@repo/paint`'s `EffectType` by structure. */
export type EffectType =
  | 'dropShadow'
  | 'innerShadow'
  | 'blur'
  | 'backgroundBlur';

/**
 * A neutral layer effect (shadow / blur). `color` / `offset` / `spread` are
 * shadow-only; `blur` / `backgroundBlur` carry just `radius`.
 */
export interface Effect {
  type: EffectType;
  visible: boolean;
  color?: Hex;
  offset?: { x: number; y: number };
  radius: number;
  spread?: number;
}

/**
 * Build a neutral {@link Effect}, validating the optional shadow `color` up front
 * (mirrors `stroke()` — a bad hex is a never-silent `InvalidPaintError`). The
 * color is only present on shadow kinds, so blur / backgroundBlur skip the check.
 */
export function effect(o: Effect): Effect {
  if (o.color !== undefined && !isValidHex(o.color))
    throw new InvalidPaintError(`invalid hex color: "${o.color}"`);
  return o;
}
