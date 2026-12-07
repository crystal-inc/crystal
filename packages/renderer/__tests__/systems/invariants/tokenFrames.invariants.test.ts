import { afterAll, beforeAll, expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import { createInstanceNode, createNode } from '@repo/engine/nodes';
import { componentLayerId } from '@repo/engine/scene';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { SceneGeometrySystem } from '../../../src/systems/SceneGeometryProjection';
import { effectiveSceneGraph } from '../../../src/rendering/helpers/effectiveSceneGraph';
import { setActiveTextLayoutMetricsProvider } from '../../../src/text-metrics';
import { geometryTestScene } from '../_geometryTestScene';
import { allDirty, drain } from './_fixedFreeGeometryFixture';

const ITEMS = ['a', 'b', 'c', 'd'];
const HUG = { horizontal: 'hug', vertical: 'hug' } as const;

// Text size is a function of the encoded body, so a font-size mark moves it.
beforeAll(() => {
  setActiveTextLayoutMetricsProvider({
    internFont: () => 1,
    measureText: (request) => {
      let hash = 7;
      for (const byte of request.document) hash = (hash * 31 + byte) >>> 0;
      return {
        revision: request.revision,
        logicalSize: { width: 20 + (hash % 80), height: 10 + (hash % 30) },
        firstLine: null,
      };
    },
  });
});
afterAll(() => {
  setActiveTextLayoutMetricsProvider(null);
});

function page() {
  const graph = createStandaloneSceneGraph();
  const set = createNode('frame', {
    transform: { x: 0, y: 300, width: 100, height: 100 },
    componentSet: { defaultVariantId: 'variant', variantAxes: [] },
  });
  set.id = 'set';
  graph.addNode(set);
  const variant = createNode('frame', {
    transform: { x: 0, y: 0, width: 40, height: 20 },
    componentVariant: { coordinates: {} },
    children: {
      clipContent: false,
      flexLayout: { ...DEFAULT_FLEX_LAYOUT, sizing: HUG },
    },
  });
  variant.id = 'variant';
  graph.addNode(variant, set.id);
  const layer = createNode('rect', {
    transform: { x: 0, y: 0, width: 30, height: 10 },
    componentLayer: { id: componentLayerId('layer') },
  });
  layer.id = 'layer';
  graph.addNode(layer, variant.id);

  const row = createNode('frame', {
    transform: { x: 0, y: 0, width: 10, height: 10 },
    children: {
      clipContent: false,
      flexLayout: { ...DEFAULT_FLEX_LAYOUT, sizing: HUG },
    },
  });
  row.id = 'row';
  graph.addNode(row);
  for (const id of ITEMS) {
    const item = createNode('rect', {
      transform: { x: 0, y: 0, width: 40, height: 20 },
    });
    item.id = id;
    graph.addNode(item, row.id);
  }
  const instance = createInstanceNode({
    transform: { x: 0, y: 0, width: 40, height: 20, rotation: 0 },
    componentSetId: set.id,
    variantId: variant.id,
  });
  instance.id = 'instance';
  graph.addNode(instance, row.id);
  const text = createNode('text', {
    transform: { x: 0, y: 0, width: 50, height: 20 },
  });
  text.id = 'text';
  graph.addNode(text, row.id);
  graph.updateComponent(text.id, 'text', { autoResize: 'auto-both' });
  graph.editTextBody(text.id, (body) => body.setPlainText('Label'));
  const tail = createNode('rect', {
    transform: { x: 0, y: 0, width: 40, height: 20 },
  });
  tail.id = 'tail';
  graph.addNode(tail, row.id);

  const lone = createNode('frame', {
    transform: { x: 500, y: 0, width: 50, height: 50 },
  });
  lone.id = 'lone';
  graph.addNode(lone);
  const system = new SceneGeometrySystem();
  system.init({
    localScene: geometryTestScene(graph),
    state: {
      getGraph: () => graph,
      getActivePageId: () => 'page',
      getComponentIndex: () => createTestComponentIndex(graph),
      getEditingState: () => ({ nodeId: null }),
      commitEphemeral: (write: () => void) => write(),
    },
  } as never);
  system.update();
  drain(graph);
  return { graph, system };
}

function geometry(graph: ReturnType<typeof createStandaloneSceneGraph>) {
  return [
    ...effectiveSceneGraph(graph, geometryTestScene(graph)).getAllNodes(),
  ].map(([id, node]) => [id, node.components.transform]);
}

type Write =
  | { kind: 'size'; id: string; width: number; height: number }
  | { kind: 'gap'; gap: number }
  | { kind: 'layer-size'; width: number; padding: number }
  | { kind: 'font-size'; size: number };

// What a Token change (add, edit, remove, Theme or status switch) can do to
// geometry: propagation writes the bound values of its consumers — a node's
// own component, an instance override (instance root or a layer inside it),
// or a text mark such as a bound font size.
const write: fc.Arbitrary<Write> = fc.oneof(
  fc.record({
    kind: fc.constant('size' as const),
    id: fc.constantFrom(...ITEMS),
    width: fc.integer({ min: 1, max: 200 }),
    height: fc.integer({ min: 1, max: 200 }),
  }),
  fc.record({
    kind: fc.constant('gap' as const),
    gap: fc.integer({ min: 0, max: 48 }),
  }),
  fc.record({
    kind: fc.constant('layer-size' as const),
    width: fc.integer({ min: 1, max: 200 }),
    padding: fc.integer({ min: 0, max: 24 }),
  }),
  fc.record({
    kind: fc.constant('font-size' as const),
    size: fc.integer({ min: 8, max: 72 }),
  }),
);

function applyOne(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  w: Write,
) {
  if (w.kind === 'size')
    graph.updateComponent(w.id, 'transform', {
      width: w.width,
      height: w.height,
    });
  else if (w.kind === 'gap')
    graph.updateComponent('row', 'children', {
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        distribution: { mode: 'packed', gap: w.gap },
        sizing: HUG,
      },
    });
  else if (w.kind === 'layer-size')
    graph.updateComponent('instance', 'instanceOverrides', {
      properties: [
        {
          layerPath: [componentLayerId('layer')],
          property: {
            kind: 'component-field',
            component: 'transform',
            path: ['width'],
          },
          value: { kind: 'value', value: w.width },
        },
        {
          layerPath: [],
          property: {
            kind: 'component-field',
            component: 'children',
            path: ['flexLayout', 'padding', 'left'],
          },
          value: { kind: 'value', value: w.padding },
        },
      ],
    });
  else
    graph.editTextBody('text', (body) =>
      body.applyMark('fontSize', w.size, { tokenRef: 'font.size' }),
    );
}

it.prop(
  [fc.array(fc.array(write, { maxLength: 4 }), { minLength: 1, maxLength: 5 })],
  { numRuns: 60 },
)('a Token frame settles exactly as a whole-scene projection', (frames) => {
  const candidate = page();
  const reference = page();
  try {
    for (const frame of frames) {
      for (const { graph } of [candidate, reference])
        graph.batchUpdate(() => {
          for (const w of frame) applyOne(graph, w);
        });
      candidate.system.update({ ...drain(candidate.graph), tokens: true });
      drain(reference.graph);
      reference.system.update(allDirty());
      expect(geometry(candidate.graph)).toEqual(geometry(reference.graph));
    }
  } finally {
    for (const { graph, system } of [candidate, reference]) {
      system.destroy();
      graph.destroy();
    }
  }
});
