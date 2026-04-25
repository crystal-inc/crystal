import type { RGBA } from './rgba';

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
}
