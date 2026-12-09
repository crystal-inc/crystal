import {
  createBehaviorEntry,
  createInstanceNode,
  type BehaviorEntry,
} from '@repo/engine/nodes';
import { componentLayerId, type SceneGraph } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';

const BOX = { x: 0, y: 0, width: 100, height: 60, rotation: 0 } as const;

function behavior(...entries: BehaviorEntry[]) {
  return { behavior: { entries } };
}

/**
 * A page frame whose three cards share a `Lift` hover, a CTA navigating to a
 * frame that no longer exists, and an instance of a component whose one layer
 * carries a `Bounce` press — the shapes the Behavior section aggregates.
 *
 * At the test root because the collector and the section DOM test both read it.
 */
export function seedBehaviorScene(graph: SceneGraph) {
  const lift = ['c1', 'c2', 'c3'].map(() =>
    createBehaviorEntry({ kind: 'hover', title: 'Lift' }),
  );
  const cta = createBehaviorEntry({
    kind: 'navigate',
    title: 'Go',
    navigate: { frameId: 'gone' },
  });
  const bounce = createBehaviorEntry({ kind: 'press', title: 'Bounce' });

  graph.addNode({
    ...createTestNode('frame', {
      transform: { ...BOX, width: 800, height: 600 },
    }),
    id: 'page',
    name: 'page',
  });
  lift.forEach((entry, i) => {
    const id = `c${i + 1}`;
    graph.addNode(
      {
        ...createTestNode('rect', {
          transform: { ...BOX },
          ...behavior(entry),
        }),
        id,
        name: id,
      },
      'page',
    );
  });
  graph.addNode(
    {
      ...createTestNode('rect', { transform: { ...BOX }, ...behavior(cta) }),
      id: 'cta',
      name: 'cta',
    },
    'page',
  );

  graph.addNode({
    ...createTestNode('frame', {
      transform: { ...BOX, x: 1000 },
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    }),
    id: 'set',
    name: 'Button',
  });
  graph.addNode(
    {
      ...createTestNode('frame', {
        transform: { ...BOX },
        componentVariant: { coordinates: {} },
        children: { clipContent: false },
      }),
      id: 'variant',
      name: 'Default',
    },
    'set',
  );
  graph.addNode(
    {
      ...createTestNode('rect', {
        transform: { ...BOX },
        componentLayer: { id: componentLayerId('bounce') },
        ...behavior(bounce),
      }),
      id: 'bounce-layer',
      name: 'Surface',
    },
    'variant',
  );
  graph.addNode(
    {
      ...createInstanceNode({
        transform: { ...BOX, y: 200 },
        componentSetId: 'set',
        variantId: 'variant',
      }),
      id: 'i',
      name: 'Button',
    },
    'page',
  );

  return {
    liftEntryIds: lift.map((entry) => entry.id),
    ctaEntryId: cta.id,
    bounceEntryId: bounce.id,
  };
}

/**
 * A component A whose variant holds an instance of component B, and an
 * instance of A inside the frame `nested-page` — so the layers of `ia` come
 * from TWO component sets.
 */
export function seedNestedSourceScene(graph: SceneGraph) {
  graph.addNode({
    ...createTestNode('frame', {
      transform: { ...BOX, x: 2000 },
      componentSet: { defaultVariantId: 'varB', variantAxes: [] },
    }),
    id: 'setB',
    name: 'Inner',
  });
  graph.addNode(
    {
      ...createTestNode('frame', {
        transform: { ...BOX },
        componentVariant: { coordinates: {} },
        children: { clipContent: false },
      }),
      id: 'varB',
      name: 'Default',
    },
    'setB',
  );
  graph.addNode({
    ...createTestNode('frame', {
      transform: { ...BOX, x: 3000 },
      componentSet: { defaultVariantId: 'varA', variantAxes: [] },
    }),
    id: 'setA',
    name: 'Outer',
  });
  graph.addNode(
    {
      ...createTestNode('frame', {
        transform: { ...BOX },
        componentVariant: { coordinates: {} },
        children: { clipContent: false },
      }),
      id: 'varA',
      name: 'Default',
    },
    'setA',
  );
  graph.addNode(
    {
      ...createInstanceNode({
        transform: { ...BOX },
        componentSetId: 'setB',
        variantId: 'varB',
      }),
      components: {
        ...createInstanceNode({
          transform: { ...BOX },
          componentSetId: 'setB',
          variantId: 'varB',
        }).components,
        componentLayer: { id: componentLayerId('nested-b') },
      },
      id: 'nestedB',
      name: 'Inner',
    },
    'varA',
  );
  graph.addNode({
    ...createTestNode('frame', { transform: { ...BOX, y: 4000 } }),
    id: 'nested-page',
    name: 'nested-page',
  });
  graph.addNode(
    {
      ...createInstanceNode({
        transform: { ...BOX },
        componentSetId: 'setA',
        variantId: 'varA',
      }),
      id: 'ia',
      name: 'Outer',
    },
    'nested-page',
  );
}

/** A behavior layer added inside component B's variant. */
export function behaviorLayerUnderInnerSource(title: string) {
  return {
    ...createTestNode('rect', {
      transform: { ...BOX },
      componentLayer: { id: componentLayerId(`inner-${title}`) },
      ...behavior(createBehaviorEntry({ kind: 'press', title })),
    }),
    id: `inner-${title}`,
    name: title,
  };
}
