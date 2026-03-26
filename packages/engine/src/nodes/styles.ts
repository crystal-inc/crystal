import type { Point } from '../geometry/types';
import type { Paint, RGBA } from '../color/types';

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
  paint: Paint;
  opacity: number;
  visible: boolean;
  blendMode?: BlendMode;
  styleId?: string;
}

export interface Stroke {
  paint: Paint;
  width: number;
  opacity: number;
  position: 'inside' | 'outside' | 'center';
  visible: boolean;
  blendMode?: BlendMode;
  styleId?: string;
}

export interface Effect {
  type: 'dropShadow' | 'innerShadow' | 'blur' | 'backgroundBlur';
  visible: boolean;
  color?: RGBA;
  offset?: Point;
  radius: number;
  spread?: number;
}
