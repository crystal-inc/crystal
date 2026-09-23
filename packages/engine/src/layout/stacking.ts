import type { BaseNode } from '../nodes/types';
import type { FlexStacking } from './flex/types';

/** Effective canvas stacking, independent from the persisted child-list order. */
export function getAutoLayoutStacking(node: BaseNode): FlexStacking {
  return node.components.children?.flexLayout?.stacking ?? 'last-on-top';
}

/** Child ids in paint order; the authored structural order is never mutated. */
export function autoLayoutPaintOrder(
  parent: BaseNode | undefined,
  childIds: readonly string[],
): readonly string[] {
  return parent && getAutoLayoutStacking(parent) === 'first-on-top'
    ? [...childIds].reverse()
    : childIds;
}
