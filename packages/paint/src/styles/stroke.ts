import type { Paint } from '../types/paint';
import type { BlendMode } from './blend';

export interface Stroke {
  paint: Paint;
  width: number;
  opacity: number;
  position: 'inside' | 'outside' | 'center';
  visible: boolean;
  blendMode?: BlendMode;
  styleId?: string;
}
