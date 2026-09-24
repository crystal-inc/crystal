import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import type { FlexLayout } from '@repo/engine/layout';
import {
  nodeSceneTarget,
  resolveSceneTarget,
  type ComponentIndexReader,
  type ResolvedSceneTarget,
} from '@repo/engine/scene';
import { createAutoLayoutEditIntents } from '@/features/editor/core/operations/createAutoLayoutEditIntents';

const sizingArb = fc.constantFrom('fixed' as const, 'hug' as const);
const alignArb = fc.constantFrom(
  'start' as const,
  'center' as const,
  'end' as const,
);
const measureArb = fc.integer({ min: 0, max: 1_000 });
const emptyComponents: ComponentIndexReader = {
  resolveComponentSet: () => undefined,
  getComponentSet: () => undefined,
  getVariant: () => undefined,
  getVariantLayer: () => undefined,
  getInstances: () => [],
};
const layoutArb: fc.Arbitrary<FlexLayout> = fc.record({
  mode: fc.constant('flex' as const),
  direction: fc.constantFrom('horizontal' as const, 'vertical' as const),
  sizing: fc.record({ horizontal: sizingArb, vertical: sizingArb }),
  alignment: fc.record({ horizontal: alignArb, vertical: alignArb }),
  distribution: fc.record({
    mode: fc.constant('packed' as const),
    gap: measureArb,
  }),
  wrap: fc.constant(false),
  counterAxis: fc.constant({ mode: 'auto' as const }),
  stacking: fc.constantFrom('first-on-top' as const, 'last-on-top' as const),
  padding: fc.record({
    top: measureArb,
    right: measureArb,
    bottom: measureArb,
    left: measureArb,
  }),
  strokesIncludedInLayout: fc.boolean(),
});

it.prop([fc.tuple(layoutArb, layoutArb), measureArb])(
  'preserves every unrelated per-node layout field when editing one shared edge',
  (layouts, paddingLeft) => {
    const graph = createStandaloneSceneGraph();
    const targets: ResolvedSceneTarget[] = layouts.map((layout, index) => {
      const id = `frame-${index}`;
      const node = createTestNode('frame', {
        children: {
          clipContent: true,
          flexLayout: layout,
        },
      });
      node.id = id;
      graph.addNode(node);
      return resolveSceneTarget({
        pageId: 'page',
        graph,
        components: emptyComponents,
        target: nodeSceneTarget(id),
      })!;
    });

    const intents = createAutoLayoutEditIntents(
      targets,
      { padding: { left: paddingLeft } },
      () => [],
    );
    const flexWrites = intents.filter(
      (intent) =>
        intent.kind === 'set-property' &&
        intent.property.kind === 'component-field' &&
        intent.property.component === 'children' &&
        intent.property.path[0] === 'flexLayout',
    );

    expect(flexWrites).toHaveLength(
      layouts.filter((layout) => layout.padding.left !== paddingLeft).length,
    );
    for (const intent of flexWrites) {
      expect(intent).toMatchObject({
        property: {
          kind: 'component-field',
          component: 'children',
          path: ['flexLayout', 'padding', 'left'],
        },
        value: paddingLeft,
      });
    }
  },
);
