import { afterAll, beforeAll, expect, it } from 'vitest';
import { WorldTransformCache } from '@repo/engine/geometry';
import { componentLayerId, LocalScene } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
  createTestComponentIndex,
} from '@repo/engine/testing';
import {
  createEffectiveTransformFrame,
  resolveEffectiveWorldAffine,
} from '../../../src/core/effectiveTransform';
import { projectedSceneGraph } from '../../../src/rendering/helpers/projectedSceneGraph';
import {
  collectGeometryInvalidation,
  graphGeometryRead,
} from '../../../src/systems/sceneGeometry/readPlan';
import { updateComponentSetOutlines } from '../../../src/render-core/chrome/collectComponentSetOutlinesChrome';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import { findCanvasInsertionTarget } from '../../../src/render-core/chrome/AutoLayoutInsertionPreview';
import type { SharedEngineContext } from '../../../src/core/EnginePlugin';
import { applyDeltaV2ToPool, DecodedPoolV2 } from './_deltaDecodeV2';
import { DeferredSceneUnits } from '../../../src/render-core/delta/sceneStream';

const depth = 12288;
const last = String(depth - 1);
const graph = createStandaloneSceneGraph();

beforeAll(() => {
  graph.batchUpdate(() => {
    for (let i = 0; i < depth; i++) {
      const node = createTestNode('frame', {
        transform: { x: 1, y: 0, width: 10, height: 10, rotation: 0 },
        children: { clipContent: false },
        ...(i % 1024 === 0
          ? {
              componentSet: {
                defaultVariantId: String(i + 1),
                variantAxes: [],
              },
            }
          : {}),
        ...(i % 1024 === 1 ? { componentVariant: { coordinates: {} } } : {}),
      });
      node.id = String(i);
      graph.addNode(node, i === 0 ? null : String(i - 1));
    }
  });
}, 60000);
afterAll(() => graph.destroy());

it('sends the whole frame and Component Set hierarchy in a bulk', () => {
  const writer = new DeltaSerializerV2(graph, new LocalScene(graph));
  expect(new DataView(writer.serializeBulk()).getUint32(6, true)).toBe(depth);
  expect(writer.internedId(last)).toBeDefined();
});

it('sends all descendants when only an arriving frame is dirty', () => {
  const writer = new DeltaSerializerV2(graph, new LocalScene(graph));
  writer.serializeIncremental(new Set(['0']));
  expect(writer.internedId(last)).toBeDefined();
});

it('retires and restores a deeply nested preview subtree', () => {
  const local = new LocalScene(graph);
  const preview = local.forOwner('preview');
  const writer = new DeltaSerializerV2(graph, local);
  writer.serializeBulk();
  preview.setHidden('1', true);
  writer.serializeIncremental(new Set());
  expect(writer.internedId(last)).toBeUndefined();
  preview.overrideNode('0', { transform: { x: 2 } });
  preview.setHidden('1', false);
  writer.serializeIncremental(new Set());
  expect(writer.internedId(last)).toBeDefined();
});

it('preserves all nodes in projected interaction and invalidation reads', () => {
  const projected = projectedSceneGraph(graph, (id) => graph.getNode(id));
  expect(projected.getDescendants('0').at(-1)?.id).toBe(last);
  expect(collectGeometryInvalidation(graphGeometryRead(projected)).size).toBe(
    depth,
  );
});

it('projects the world transform of the deepest node', () => {
  const affine = resolveEffectiveWorldAffine(
    graph,
    new WorldTransformCache(),
    last,
    createEffectiveTransformFrame(null),
  );
  expect(affine.tx).toBe(depth);
});

it('refreshes Component Set chrome when a distant ancestor or descendant changes', () => {
  const inputs = {
    graph,
    presence: { getLocalPresence: () => null },
    worldTransformCache: new WorldTransformCache(),
  };
  const stale = { x: 1, y: 2, w: 3, h: 4 };
  const previous = new Map([
    ['0', stale],
    ['3072', stale],
  ]);
  expect(
    updateComponentSetOutlines(previous, new Set([last]), inputs)?.get('0'),
  ).toBeNull();
  expect(
    updateComponentSetOutlines(previous, new Set(['0']), inputs)?.get('3072'),
  ).toBeNull();
});

it('selects the visible root on first streaming past ten thousand levels and terminates cycles', () => {
  const frame = graph.getNode('0')!;
  const units = new DeferredSceneUnits();
  units.reset(['0']);
  const lookup = {
    getNode: (id: string) => ({
      ...frame,
      id,
      parentId:
        id === 'cycle' ? id : Number(id) === 0 ? null : String(Number(id) - 1),
    }),
  };
  const offWire = () => false;
  expect(units.unitOf(lookup, '12000', offWire)).toBe('0');
  expect(units.unitOf(lookup, 'cycle', offWire)).toBeUndefined();
});

it('picks the deepest visible insertion target', () => {
  const context = {
    state: { getGraph: () => graph },
    presence: { getLocalPresence: () => null },
    worldTransformCache: new WorldTransformCache(),
  } as unknown as SharedEngineContext;
  expect(
    findCanvasInsertionTarget(context, graph, { x: depth + 2, y: 5 }),
  ).toBe(last);
});

it('installs nested foreign component definitions before encoding the outer instance', () => {
  const count = 4096;
  const source = createStandaloneSceneGraph();
  const consumer = createStandaloneSceneGraph();
  const index = createTestComponentIndex(source, 'source');
  const instance = (i: number) =>
    createTestNode('frame', {
      instance: { componentSetId: 'set' + i, variantId: 'variant' + i },
      componentLayer: { id: componentLayerId('layer' + i) },
    });
  source.batchUpdate(() => {
    for (let i = 0; i < count; i++) {
      const set = createTestNode('frame', {
        componentSet: { defaultVariantId: 'variant' + i, variantAxes: [] },
      });
      source.addNode({ ...set, id: 'set' + i });
      const variant = createTestNode('frame', {
        componentVariant: { coordinates: {} },
      });
      source.addNode({ ...variant, id: 'variant' + i }, 'set' + i);
      if (i)
        source.addNode(
          { ...instance(i), id: 'instance' + i },
          'variant' + (i - 1),
        );
    }
    source.addNode(
      {
        ...createTestNode('rect', {
          componentLayer: { id: componentLayerId('leaf') },
        }),
        id: 'leaf',
      },
      'variant' + (count - 1),
    );
  });
  const root = instance(0);
  root.components.instanceOverrides = {
    properties: [
      {
        layerPath: [
          ...Array.from({ length: count - 1 }, (_, i) =>
            componentLayerId('layer' + (i + 1)),
          ),
          componentLayerId('leaf'),
        ],
        property: {
          kind: 'component-field',
          component: 'appearance',
          path: ['opacity'],
        },
        value: { kind: 'value', value: 0.5 },
      },
    ],
  };
  consumer.addNode(root);
  const writer = new DeltaSerializerV2(consumer, new LocalScene(consumer), {
    pageId: 'consumer',
    components: {
      ...index,
      resolveComponentSet: ({ nodeId }) =>
        index.resolveComponentSet({ nodeId, pageId: 'source' }),
    },
  });
  try {
    const packet = writer.serializeBulk();
    expect(new DataView(packet).getUint32(6, true)).toBe(count * 3 + 1);
    expect(writer.internedId('leaf')).toBeDefined();
    const decoded = new DecodedPoolV2();
    applyDeltaV2ToPool(decoded, packet);
    const override = decoded.get(writer.internedId(root.id)!)?.instanceOverrides
      ?.records[0];
    expect(override?.scope).toHaveLength(count - 1);
    expect(override?.sourceId).toBe(writer.internedId('leaf'));
    expect(override?.opacity).toBe(0.5);
  } finally {
    writer.dispose();
    consumer.destroy();
    source.destroy();
  }
}, 30000);

it('streams a deferred 4096-level frame subtree in, a budget of levels a frame', () => {
  const page = createStandaloneSceneGraph();
  const levels = 4096;
  page.batchUpdate(() => {
    page.addNode({ ...createTestNode('frame'), id: 'visible' });
    for (let i = 0; i < levels; i++)
      page.addNode(
        { ...createTestNode('frame'), id: String(i) },
        i === 0 ? null : String(i - 1),
      );
  });
  const writer = new DeltaSerializerV2(page, new LocalScene(page));
  try {
    writer.setSceneStreamFocus(() => ['visible'], 1024);
    expect(new DataView(writer.serializeBulk()).getUint32(6, true)).toBe(1);
    expect(writer.hasDeferredScene()).toBe(true);
    // Too deep for one frame's budget: the chain is sent a node at a time
    // until what remains of it fits, then whole.
    let frames = 0;
    while (writer.hasDeferredScene() && frames++ < 8)
      writer.serializeIncremental(new Set());
    expect(writer.hasDeferredScene()).toBe(false);
    expect(frames).toBe(4);
    expect(writer.internedId(String(levels - 1))).toBeDefined();
  } finally {
    writer.dispose();
    page.destroy();
  }
}, 30000);
