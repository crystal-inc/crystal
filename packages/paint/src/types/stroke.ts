import type { Paint } from './paint';
import type { BlendMode } from './blend';

export interface Stroke {
  id: string;
  paint: Paint;
  width: number;
  opacity: number;
  position: 'inside' | 'outside' | 'center';
  visible: boolean;
  blendMode?: BlendMode;
}
