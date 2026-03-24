import type { Point } from '../geometry/types';

export type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'hard-light'
  | 'soft-light'
  | 'difference'
  | 'exclusion'
  | 'hue'
  | 'saturation'
  | 'color'
  | 'luminosity';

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
