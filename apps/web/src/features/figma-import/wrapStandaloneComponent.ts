import { createNode, type BaseNode } from '@repo/engine/nodes';

/**
 * Wraps a Figma standalone COMPONENT (or SYMBOL) variant in a synthetic
 * engine ComponentSet so it matches the codebase invariant "every variant
 * lives inside a Set". Mutates the variant's parentId and transform.
 *
 * Returns the new synthetic Set node — caller pushes it into allNodes and
 * uses its id as the new "root" id for the wrapped subtree.
 */
export function wrapStandaloneComponent(variant: BaseNode): BaseNode {
  const t = variant.components.transform;
  const synthetic = createNode('frame', {
    x: t.x,
    y: t.y,
    width: t.width,
    height: t.height,
  });
  synthetic.name = 'variant-set';
  synthetic.parentId = variant.parentId;
  synthetic.components.componentSet = { defaultVariantId: variant.id };
  synthetic.components.component = { isComponent: true };
  synthetic.components.children = { clipContent: false };

  variant.parentId = synthetic.id;
  variant.components.transform = { ...t, x: 0, y: 0 };

  return synthetic;
}
