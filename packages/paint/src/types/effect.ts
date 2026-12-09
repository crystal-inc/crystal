import type { RGBA } from './rgba';
import type { BlendMode } from './blend';
import type { ProgramEffect } from './program';

export type EffectType =
  | 'dropShadow'
  | 'innerShadow'
  | 'blur'
  | 'backgroundBlur';

/**
 * Every effect type, in the order they are offered to the user.
 *
 * The single list every consumer enumerates from — the properties panel's
 * picker and the scene-snapshot validator. An exporter that must enumerate the
 * types proves exhaustiveness with `assertNever` instead, so it fails to compile
 * on a new type rather than reading this list. Written out by hand
 * anywhere else, a list silently omits a newly added type: the effect exists in
 * the model but cannot be added in the UI, fails validation on serialization, or
 * vanishes from an export, all without a compile error.
 *
 * `EXHAUSTIVE_EFFECT_TYPES` below is what prevents that — it fails to typecheck
 * unless this tuple covers `EffectType` exactly.
 */
export const EFFECT_TYPES = [
  'dropShadow',
  'innerShadow',
  'blur',
  'backgroundBlur',
] as const satisfies readonly EffectType[];

/**
 * Compile-time proof that `EFFECT_TYPES` is complete. Adding a member to
 * `EffectType` without listing it here makes this alias resolve to `never` and
 * the assignment below fails, which is the error that sends you to the list.
 */
type MissingEffectType = Exclude<EffectType, (typeof EFFECT_TYPES)[number]>;
const EXHAUSTIVE_EFFECT_TYPES: [MissingEffectType] extends [never]
  ? true
  : never = true;
void EXHAUSTIVE_EFFECT_TYPES;

export interface BuiltinEffect {
  /**
   * The item's stable identity within its node's collection — what edits,
   * Token bindings, instance overrides and concurrent peers address this
   * effect by, never its position. The document stores one on every item it
   * writes (minting it when absent); it is optional here because an item a
   * caller is about to write may not have one yet, and because documents
   * persisted before ids were mandatory hold items without one.
   */
  referenceId?: string;
  type: EffectType;
  visible: boolean;
  color?: RGBA;
  offset?: { x: number; y: number };
  radius: number;
  spread?: number;
  /**
   * How the effect result composites onto what's beneath it. Shadow types
   * (drop / inner) honor this in the renderer; omitted defaults to `'normal'`
   * (Skia `SrcOver`). Matches the mainstream tool's per-effect `DropShadowEffect.blendMode` /
   * `InnerShadowEffect.blendMode` (Penpot has no per-shadow blend, so a Penpot
   * import/export degrades this to normal).
   */
  blendMode?: BlendMode;
}

/** A built-in effect or an agent-authored program effect; switch on `type`. */
export type Effect = BuiltinEffect | ProgramEffect;
