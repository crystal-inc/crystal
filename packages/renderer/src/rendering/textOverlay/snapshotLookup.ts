import type { BaseShape } from '../../shapes/BaseShape';
import type { TextLayoutSnapshot } from '../../shapes/text/TextShape';

export type { TextLayoutSnapshot };

/**
 * Narrow a `BaseShape` to anything that exposes `getLayoutSnapshot()`. Returns
 * the snapshot or `null` when the shape isn't a text shape (or the snapshot
 * isn't ready yet). Duck-typed so the overlay plugin doesn't depend on the
 * concrete `TextShape` class — useful for unit tests and for keeping the
 * cross-plugin contract narrow.
 */
export function hasLayoutSnapshot(
  shape: unknown,
): shape is { getLayoutSnapshot(): TextLayoutSnapshot | null } {
  return (
    typeof shape === 'object' &&
    shape !== null &&
    typeof (shape as { getLayoutSnapshot?: unknown }).getLayoutSnapshot === 'function'
  );
}

export function readLayoutSnapshot(shape: BaseShape | undefined): TextLayoutSnapshot | null {
  if (!shape) return null;
  return hasLayoutSnapshot(shape) ? shape.getLayoutSnapshot() : null;
}
