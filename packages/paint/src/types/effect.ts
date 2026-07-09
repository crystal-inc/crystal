import type { RGBA } from './rgba';
import type { BlendMode } from './blend';

export type EffectType = 'dropShadow' | 'innerShadow' | 'blur' | 'backgroundBlur';

export interface Effect {
  /**
   * Stable reference identifier for external systems (variable binding,
   * animations, component overrides). Generated lazily via generateId()
   * when first referenced externally. Not an entity identity — purely a
   * handle for referencing this specific effect within the node's effects array.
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
