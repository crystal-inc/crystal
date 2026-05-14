import { createNode, type BaseNode } from '@repo/engine/nodes';

/**
 * Wraps a variant `BaseNode` in a synthetic engine ComponentSet — matches the
 * editor's invariant that every variant lives inside a Set (see `createComponent`).
 * Mutates the variant's `parentId` and `transform`; returns the new Set node.
 *
 * Used by the Figma importer when a standalone Figma COMPONENT/SYMBOL has no
 * surrounding COMPONENT_SET in the source `.fig`. Operates on plain BaseNodes
 * (no SceneGraph dependency) so it runs pre-scene-construction.
 */
export function wrapVariantInComponentSet(variant: BaseNode): BaseNode {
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
