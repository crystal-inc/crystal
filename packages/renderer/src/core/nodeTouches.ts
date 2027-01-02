import type { NodeComponents } from '@repo/engine/nodes';
import type { ComponentIndexChange } from '@repo/engine/scene';

/**
 * Whether a change is a repaint: it touched a layer's fills and nothing else,
 * so its box, its place and its children are what they were. `undefined` is a
 * change of the whole layer (see `DirtyFlags.nodeTouches`).
 */
export function touchesOnlyFills(
  touched: ReadonlySet<keyof NodeComponents> | undefined,
): boolean {
  return touched?.size === 1 && touched.has('fills');
}

/**
 * Whether a component change repainted layers and did nothing else, so every
 * instance of the changed sets keeps its box and its layers' places.
 */
export function repaintsOnlyFills(change: ComponentIndexChange): boolean {
  if (change.nodeIds === undefined || change.dependentInstances !== undefined)
    return false;
  for (const id of change.nodeIds)
    if (!touchesOnlyFills(change.touched?.get(id))) return false;
  return true;
}
