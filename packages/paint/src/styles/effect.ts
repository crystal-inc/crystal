import type { RGBA } from '../types/rgba';

export type EffectType = 'dropShadow' | 'innerShadow' | 'blur' | 'backgroundBlur';

export interface Effect {
  type: EffectType;
  visible: boolean;
  color?: RGBA;
  offset?: { x: number; y: number };
  radius: number;
  spread?: number;
}
