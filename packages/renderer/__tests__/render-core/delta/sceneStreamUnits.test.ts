import { expect, it } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph, createTestNode } from '@repo/engine/testing';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import { DeferredSceneUnits } from '../../../src/render-core/delta/sceneStream';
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

it('takes an outer required set whole when a set nested in it is walked first', () => {
  const graph = createStandaloneSceneGraph();
  graph.batchUpdate(() => {
    graph.addNode({ ...createTestNode('frame'), id: 'outer' });
    for (let v = 0; v < 4; v += 1) {
      graph.addNode({ ...createTestNode('frame'), id: `v${v}` }, 'outer');
      for (let n = 0; n < 100; n += 1)
        graph.addNode({ ...createTestNode('rect'), id: `v${v}-${n}` }, `v${v}`);
    }
    graph.addNode({ ...createTestNode('frame'), id: 'inner' }, 'v0');
  });
  const units = new DeferredSceneUnits();
  units.reset(['outer']);
  // The outer set is larger than one frame; the inner one comes first.
  const taken = units.take(graph, ['inner', 'outer'], () => [], false, 200, true);
  expect(taken).toEqual([{ id: 'outer', whole: true }]);
  expect(units.size).toBe(0);
});

it('orders the children a finished stream sends under a split node it moved', () => {
  const graph = createStandaloneSceneGraph();
  graph.batchUpdate(() => {
    graph.addNode({ ...createTestNode('frame'), id: 'far' });
    graph.addNode({ ...createTestNode('frame'), id: 'near' });
    graph.addNode({ ...createTestNode('frame'), id: 'outer' }, 'near');
    graph.addNode({ ...createTestNode('frame'), id: 'inner' }, 'outer');
    for (const id of ['c1', 'c2', 'c3'])
      graph.addNode({ ...createTestNode('rect'), id }, 'inner');
  });
  const serializer = new DeltaSerializerV2(graph, new LocalScene(graph));
  // One node per frame splits `near`, `outer` and `inner`: only `c2` goes whole.
  serializer.setSceneStreamFocus(() => ['c2'], 1);
  const pool = new DecodedPoolV2();
  applyDeltaV2ToPool(pool, serializer.serializeBulk());
  // Into a root not yet sent: the stream finishes, `c1` and `c3` arrive under `inner`.
  graph.moveNode('outer', 'far');
  applyDeltaV2ToPool(pool, serializer.serializeIncremental());
  expect(serializer.hasDeferredScene()).toBe(false);
  expect(canonicalDump(pool, serializer, graph)).toEqual(fullBulkDump(graph));
  serializer.dispose();
});
