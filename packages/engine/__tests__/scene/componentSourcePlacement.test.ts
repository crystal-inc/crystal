import { describe, expect, it } from 'vitest';
import {
  createNode,
  type BaseNode,
  type TransformComponent,
} from '../../src/nodes';
import { isComponentSourcePlacementChange } from '../../src/scene/componentSourcePlacement';

const rootSet = {
  ...createNode('frame', {
    componentSet: { defaultVariantId: '', variantAxes: [] },
  }),
  id: 'set',
};
const variant = () => ({
  ...createNode('frame', { componentVariant: { coordinates: {} } }),
  parentId: rootSet.id,
});
function placement(before: BaseNode, after: BaseNode) {
  return isComponentSourcePlacementChange(before, after, (id) =>
    id === before.id && before.parentId === rootSet.id ? rootSet : undefined,
  );
}
function changedTransform(node: BaseNode, patch: Partial<TransformComponent>) {
  return {
    ...node,
    components: {
      ...node.components,
      transform: { ...node.components.transform, ...patch },
    },
  };
}

describe('component source placement', () => {
  it('keeps existing occurrences independent of variant X, Y and rotation', () => {
    const source = variant();
    expect(
      placement(
        source,
        changedTransform(source, { x: 100, y: -200, rotation: 37 }),
      ),
    ).toBe(true);
  });
  it.each(['width', 'height', 'skew', 'flipHorizontal'] as const)(
    'keeps %s as source content',
    (key) => {
      const source = variant();
      const patch =
        key === 'flipHorizontal'
          ? { flipHorizontal: true }
          : { [key]: (source.components.transform[key] ?? 0) + 5 };
      expect(placement(source, changedTransform(source, patch))).toBe(false);
    },
  );
  it('treats the set wrapper as canvas geometry, keeping layout and metadata edits significant', () => {
    const source = createNode('frame', {
      componentSet: { defaultVariantId: 'v', variantAxes: [] },
    });
    expect(
      placement(
        source,
        changedTransform(source, { x: 400, width: 900, rotation: 41 }),
      ),
    ).toBe(true);
    expect(
      placement(source, {
        ...source,
        components: {
          ...source.components,
          componentSet: {
            ...source.components.componentSet!,
            defaultVariantId: 'other',
          },
        },
      }),
    ).toBe(false);
    expect(
      placement(source, {
        ...source,
        components: {
          ...source.components,
          appearance: { ...source.components.appearance, opacity: 0.5 },
        },
      }),
    ).toBe(false);
  });
  it('keeps nested source placement significant for its enclosing component', () => {
    const outerSet = { ...rootSet, id: 'outer-set' };
    const outerVariant = {
      ...variant(),
      id: 'outer-variant',
      parentId: outerSet.id,
    };
    const innerSet = { ...rootSet, id: 'inner-set', parentId: outerVariant.id };
    const source = { ...variant(), parentId: innerSet.id };
    const nodes = new Map(
      [outerSet, outerVariant, innerSet, source].map((node) => [node.id, node]),
    );
    expect(
      isComponentSourcePlacementChange(
        source,
        changedTransform(source, { x: 40 }),
        (id) => {
          const parentId = nodes.get(id)?.parentId;
          return parentId ? nodes.get(parentId) : undefined;
        },
      ),
    ).toBe(false);
  });
  it('does not filter ordinary child placement or a source reparent', () => {
    const child = createNode('rect');
    expect(placement(child, changedTransform(child, { x: 40 }))).toBe(false);
    const source = variant();
    expect(placement(source, { ...source, parentId: 'other' })).toBe(false);
  });
});
