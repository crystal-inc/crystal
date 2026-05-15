import { hasComponent } from '../guards';
import type { ChildRule } from './types';

/**
 * Relational rules — these require graph traversal (ancestry / descendants),
 * so they can't be expressed declaratively in COMPONENT_CONFIG. Predicate
 * functions are the natural shape.
 */
export const CHILD_RULES: ChildRule[] = [
  {
    reason: 'Node (or its descendants) containing an instance cannot be inserted inside that instances source ComponentSet tree',
    block: ({ parent, child, getAncestors, getDescendants }) => {
      // Collect all ComponentSet IDs referenced by instances in child + descendants
      const referencedSetIds = new Set<string>();
      if (hasComponent(child, 'instance')) {
        referencedSetIds.add(child.components.instance.mainComponentId);
      }
      if (getDescendants) {
        for (const desc of getDescendants(child.id)) {
          if (hasComponent(desc, 'instance')) {
            referencedSetIds.add(desc.components.instance.mainComponentId);
          }
        }
      }

      if (referencedSetIds.size === 0) return false;

      // Check if parent or any ancestor is a referenced ComponentSet
      if (referencedSetIds.has(parent.id)) return true;
      const ancestors = getAncestors?.();
      if (ancestors) {
        for (const ancestor of ancestors) {
          if (referencedSetIds.has(ancestor.id)) return true;
        }
      }
      return false;
    },
  },
];
