import type { BaseNode, NodeComponents, NodeType, OptionalComponentKey } from './types';

export function hasComponent<K extends keyof NodeComponents>(
  node: BaseNode,
  key: K,
): node is BaseNode & { components: Required<Pick<NodeComponents, K>> } {
  return key in node.components && node.components[key] !== undefined;
}

/**
 * Component keys that mark a node as an inert container — invisible
 * to snapping, drop targets, and frame insertion. Add new keys here.
 */
const INERT_COMPONENT_KEYS: OptionalComponentKey[] = ['componentSet'];

export function isInertContainer(node: BaseNode): boolean {
  return INERT_COMPONENT_KEYS.some((key) => hasComponent(node, key));
}

/**
 * Node types whose interiors are click-transparent — only their outline is a
 * hit target (for point hit-tests and marquee selection). Add new types here.
 */
const OUTLINE_ONLY_HIT_TYPES: ReadonlySet<NodeType> = new Set<NodeType>(['slice']);

export function hasOutlineOnlyHit(node: BaseNode): boolean {
  return OUTLINE_ONLY_HIT_TYPES.has(node.type);
}

type ChildRuleContext = {
  parent: BaseNode;
  child: BaseNode;
  getAncestors?: () => BaseNode[];
  getDescendants?: (id: string) => BaseNode[];
};

interface ChildRule {
  reason: string;
  /** Return true to block insertion */
  block: (ctx: ChildRuleContext) => boolean;
}

/**
 * Rules checked in order. If any returns true, insertion is blocked.
 * Each rule is responsible for allowing its own exceptions (e.g. existing children).
 */
const CHILD_RULES: ChildRule[] = [
  {
    reason: 'Inert containers only accept their own variants',
    block: ({ parent, child }) =>
      isInertContainer(parent) && child.parentId !== parent.id,
  },
  {
    reason: 'Variants can only live inside a ComponentSet',
    block: ({ parent, child }) =>
      hasComponent(child, 'component') &&
      !hasComponent(child, 'componentSet') &&
      !hasComponent(parent, 'componentSet'),
  },
  {
    reason: 'Instances are read-only — never accept children',
    block: ({ parent }) => hasComponent(parent, 'instance'),
  },
  {
    reason: 'Slice cannot accept children',
    block: ({ parent }) => parent.type === 'slice',
  },
  {
    reason: 'Slice can only be parented to a container (frame/component) or root',
    block: ({ parent, child }) =>
      child.type === 'slice' && !hasComponent(parent, 'children'),
  },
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

/**
 * Check if a parent can accept a child node.
 * If any rule blocks, returns false. Otherwise returns true.
 */
export function canAcceptChild(
  parent: BaseNode,
  child: BaseNode,
  getAncestors?: () => BaseNode[],
  getDescendants?: (id: string) => BaseNode[],
): boolean {
  return !CHILD_RULES.some((r) => r.block({ parent, child, getAncestors, getDescendants }));
}
