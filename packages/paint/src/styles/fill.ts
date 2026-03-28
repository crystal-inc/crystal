import type { Paint } from '../types/paint';
import type { BlendMode } from './blend';

export interface Fill {
  paint: Paint;
  opacity: number;
  visible: boolean;
  blendMode?: BlendMode;
  styleId?: string;
}
