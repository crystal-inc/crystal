import { Modifier } from '@dnd-kit/abstract';

/**
 * Modifier that locks horizontal movement during drag.
 */
export class RestrictToVerticalAxis extends Modifier {
  apply({ transform }: Parameters<Modifier['apply']>[0]): { x: number; y: number } {
    return { x: 0, y: transform.y };
  }
}
