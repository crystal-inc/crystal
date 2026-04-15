import type { RGBA } from './rgba';

export type EffectType = 'dropShadow' | 'innerShadow' | 'blur' | 'backgroundBlur';

export interface Effect {
  id: string;
  type: EffectType;
  visible: boolean;
  color?: RGBA;
  offset?: { x: number; y: number };
  radius: number;
  spread?: number;
}
