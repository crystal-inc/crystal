import { expect, it } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph, createTestNode } from '@repo/engine/testing';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import { DecodedPoolV2, applyDeltaV2ToPool } from './_deltaDecodeV2';
import { canonicalDump, fullBulkDump } from './_poolDump';

const SECTIONS = 40;
const PER_SECTION = 50;

/** A page drawn as one tree: one root, its sections, their content. */
function webPage() {
  const graph = createStandaloneSceneGraph();
  graph.batchUpdate(() => {
    graph.addNode({ ...createTestNode('frame'), id: 'page' });
    for (let s = 0; s < SECTIONS; s += 1) {
      graph.addNode({ ...createTestNode('frame'), id: `s${s}` }, 'page');
      for (let n = 0; n < PER_SECTION; n += 1)
        graph.addNode({ ...createTestNode('rect'), id: `s${s}-${n}` }, `s${s}`);
    }
  });
  return graph;
}

it('streams a page drawn as one tree: the bulk holds what is near the view', () => {
  const graph = webPage();
  const serializer = new DeltaSerializerV2(graph, new LocalScene(graph));
  const nodesPerFrame = 500;
  serializer.setSceneStreamFocus(() => ['s0-3'], nodesPerFrame);
  const pool = new DecodedPoolV2();
  const bulk = serializer.serializeBulk();
  applyDeltaV2ToPool(pool, bulk);
  // The page node and the near section, not the page's 2 041 nodes.
  expect(new DataView(bulk).getUint32(6, true)).toBe(2 + PER_SECTION);
  expect(serializer.hasDeferredScene()).toBe(true);

  let frames = 0;
  while (serializer.hasDeferredScene()) {
    const delta = serializer.serializeIncremental(new Set());
    expect(new DataView(delta).getUint32(6, true)).toBeLessThanOrEqual(
      nodesPerFrame + PER_SECTION + 1,
    );
    applyDeltaV2ToPool(pool, delta);
    expect(++frames).toBeLessThan(20);
  }
  expect(canonicalDump(pool, serializer, graph)).toEqual(fullBulkDump(graph));
  serializer.dispose();
});

it('sends a component set nested in a split root with the first bulk', () => {
  const graph = webPage();
  // Far from the view, under a root too large to go whole.
  graph.batchUpdate(() => {
    const set = createTestNode('frame');
    graph.addNode(
      {
        ...set,
        id: 'set',
        components: {
          ...set.components,
          componentSet: { defaultVariantId: 'variant', variantAxes: [] },
        },
      },
      's39',
    );
    graph.addNode({ ...createTestNode('frame'), id: 'variant' }, 'set');
    graph.addNode({ ...createTestNode('rect'), id: 'variant-0' }, 'variant');
  });
  const serializer = new DeltaSerializerV2(graph, new LocalScene(graph));
  serializer.setSceneStreamFocus(() => ['s0-3'], 500);
  const pool = new DecodedPoolV2();
  applyDeltaV2ToPool(pool, serializer.serializeBulk());
  expect(serializer.hasDeferredScene()).toBe(true);
  const inPool = (id: string) => {
    const interned = serializer.internedId(id);
    return interned !== undefined && pool.get(interned) !== undefined;
  };
  for (const id of ['page', 's39', 'set', 'variant', 'variant-0'])
    expect(inPool(id), id).toBe(true);
  // Neither near the view nor on the way to the set: still streams.
  expect(inPool('s20')).toBe(false);

  while (serializer.hasDeferredScene())
    applyDeltaV2ToPool(pool, serializer.serializeIncremental(new Set()));
  expect(canonicalDump(pool, serializer, graph)).toEqual(fullBulkDump(graph));
  serializer.dispose();
});
