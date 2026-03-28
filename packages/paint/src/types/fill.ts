import type { Paint } from './paint';
import type { BlendMode } from './blend';

export interface Fill {
  paint: Paint;
  opacity: number;
  visible: boolean;
  blendMode?: BlendMode;
  styleId?: string;
}
