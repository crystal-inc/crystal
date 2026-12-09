import { expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import { createInstanceNode, createNode } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { componentLayerId, type SceneGraph } from '@repo/engine/scene';
import { allDirty, drain } from './_fixedFreeGeometryFixture';
import { canonical, effective, owner, settle } from './_stagedLanding';

/**
 * An instance whose component property shows or hides a layer of its Hug
 * variant: editing the property resizes the instance and the column holding
 * it exactly as projecting the whole scene does.
 */
function build(graph: SceneGraph, shown: readonly boolean[]): void {
  const column = (id: string, parentId: string | null, extra = {}) => {
    const node = createNode('frame', {
      transform: { x: 5, y: 5, width: 50, height: 50 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'vertical',
          sizing: { horizontal: 'hug', vertical: 'hug' },
        },
      },
      ...extra,
    });
    node.id = id;
    graph.addNode(node, parentId);
  };
  graph.batchUpdate(() => {
    const set = createNode('frame', {
      transform: { x: 900, y: 0, width: 400, height: 400 },
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      componentPropertyDefs: {
        definitions: [
          { id: 'show', name: 'Show', type: 'boolean', defaultValue: true },
        ],
      },
    });
    set.id = 'set';
    graph.addNode(set, null);
    column('variant', 'set', { componentVariant: { coordinates: {} } });
    for (const [id, height, conditional] of [
      ['a', 20, false],
      ['b', 30, true],
    ] as const) {
      const rect = createNode('rect', {
        transform: { x: 0, y: 0, width: 40, height },
        componentLayer: { id: componentLayerId(id) },
        ...(conditional ? { componentPropertyRefs: { visible: 'show' } } : {}),
      });
      rect.id = `variant.${id}`;
      graph.addNode(rect, 'variant');
    }
    column('page', null);
    shown.forEach((show, i) => {
      const node = createInstanceNode({
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
        componentSetId: 'set',
        variantId: 'variant',
      });
      node.id = `instance.${i}`;
      node.components.componentProperties = { values: { show } };
      graph.addNode(node, 'page');
    });
  });
}

it.prop(
  [
    fc.array(fc.tuple(fc.boolean(), fc.boolean()), {
      minLength: 1,
      maxLength: 4,
    }),
  ],
  {
    seed: 20261207,
    numRuns: 40,
  },
)(
  'resizes an instance whose property toggles a layer, as a whole projection does',
  (instances) => {
    const edited = owner();
    const reference = owner();
    try {
      build(
        edited.graph,
        instances.map(([before]) => before),
      );
      settle(edited, allDirty());
      drain(edited.graph);
      instances.forEach(([before, after], i) => {
        if (before !== after)
          edited.graph.updateComponent(`instance.${i}`, 'componentProperties', {
            values: { show: after },
          });
      });
      settle(edited, drain(edited.graph));

      build(
        reference.graph,
        instances.map(([, after]) => after),
      );
      settle(reference, allDirty());

      expect(canonical(edited.graph)).toEqual(canonical(reference.graph));
      expect(effective(edited)).toEqual(effective(reference));
    } finally {
      edited.close();
      reference.close();
    }
  },
);
