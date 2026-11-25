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
