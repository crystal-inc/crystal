import type { Paint } from './paint';
import type { BlendMode } from './blend';

export interface Fill {
  /**
   * Stable reference identifier for external systems (variable binding,
   * animations, component overrides). Generated lazily via generateId()
   * when first referenced externally. Not an entity identity — purely a
   * handle for referencing this specific fill within the node's fills array.
   */
  referenceId?: string;
  paint: Paint;
  opacity: number;
  visible: boolean;
  blendMode?: BlendMode;
}
