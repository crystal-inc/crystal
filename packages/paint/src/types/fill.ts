import type { Paint } from './paint';
import type { BlendMode } from './blend';

export interface Fill {
  /**
   * The item's stable identity within its node's collection — what edits,
   * Token bindings, instance overrides and concurrent peers address this
   * fill by, never its position. The document stores one on every item it
   * writes (minting it when absent); it is optional here because an item a
   * caller is about to write may not have one yet, and because documents
   * persisted before ids were mandatory hold items without one.
   */
  referenceId?: string;
  paint: Paint;
  opacity: number;
  visible: boolean;
  blendMode?: BlendMode;
}
