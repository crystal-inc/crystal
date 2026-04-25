import type { Paint } from './paint';
import type { BlendMode } from './blend';

export interface Stroke {
  /**
   * Stable reference identifier for external systems (variable binding,
   * animations, component overrides). Generated lazily via generateId()
   * when first referenced externally. Not an entity identity — purely a
   * handle for referencing this specific stroke within the node's strokes array.
   */
  referenceId?: string;
  paint: Paint;
  width: number;
  opacity: number;
  position: 'inside' | 'outside' | 'center';
  visible: boolean;
  blendMode?: BlendMode;
}
