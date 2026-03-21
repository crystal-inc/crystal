import type { Point } from '@/types/geometry';

export type BlendMode = 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten';

export interface Fill {
  type: 'solid' | 'gradient';
  color: string;
  opacity: number;
  visible: boolean;
}

export interface Stroke {
  color: string;
  width: number;
  opacity: number;
  position: 'inside' | 'outside' | 'center';
  visible: boolean;
}

export interface Effect {
  type: 'dropShadow' | 'innerShadow' | 'blur' | 'backgroundBlur';
  visible: boolean;
  color?: string;
  offset?: Point;
  radius: number;
  spread?: number;
}

export interface NodeStyles {
  fills: Fill[];
  strokes: Stroke[];
  cornerRadius: number | [number, number, number, number];
  blendMode: BlendMode;
  effects: Effect[];
}
