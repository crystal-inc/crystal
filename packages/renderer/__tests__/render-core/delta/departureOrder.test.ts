/**
 * A layer moved out of a parent that departs in the same batch keeps its
 * children, their order and their ids, whichever of them changed first.
 */
import { describe, expect, it } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import { applyDeltaV2ToPool, DecodedPoolV2 } from './_deltaDecodeV2';
import { canonicalDump, fullBulkDump } from './_poolDump';

/** `outer` holds `inner`, which holds three layers; `other` stands beside it. */
function mirroredScene() {
  const graph = createStandaloneSceneGraph();
  const add = (id: string, type: 'frame' | 'rect', parentId: string | null) =>
    graph.addNode({ ...createTestNode(type), id }, parentId);
  add('other', 'rect', null);
  add('outer', 'frame', null);
  add('inner', 'frame', 'outer');
  for (const id of ['first', 'second', 'third']) add(id, 'rect', 'inner');
  const localScene = new LocalScene(graph);
  const serializer = new DeltaSerializerV2(graph, localScene);
  const pool = new DecodedPoolV2();
  applyDeltaV2ToPool(pool, serializer.serializeBulk());
  return { graph, localScene, serializer, pool };
}

/** A child and the outer frame change before the inner frame leaves it. */
function unwrapInner({ graph }: ReturnType<typeof mirroredScene>): void {
  graph.updateComponent('first', 'transform', { x: 1 });
  graph.updateComponent('outer', 'transform', { x: 1 });
  graph.moveNode('inner', null);
  graph.removeNode('outer');
}

describe('a layer moved out of a departing parent', () => {
  it('keeps its children in order and every id', () => {
    const scene = mirroredScene();
    const { graph, serializer, pool } = scene;
    const ids = ['inner', 'first', 'second', 'third'];
    const before = ids.map((id) => serializer.internedId(id));

    unwrapInner(scene);
    applyDeltaV2ToPool(pool, serializer.serializeIncremental());

    expect(canonicalDump(pool, serializer, graph)).toEqual(fullBulkDump(graph));
    expect(ids.map((id) => serializer.internedId(id))).toEqual(before);
  });

  it('keeps them while a preview is shown', () => {
    const scene = mirroredScene();
    const { graph, localScene, serializer, pool } = scene;
    const ids = ['inner', 'first', 'second', 'third'];
    const before = ids.map((id) => serializer.internedId(id));
    const preview = localScene.forOwner('test');
    preview.overrideNode('other', { transform: { x: 5 } });
    applyDeltaV2ToPool(pool, serializer.serializeIncremental());

    unwrapInner(scene);
    applyDeltaV2ToPool(pool, serializer.serializeIncremental());
    expect(ids.map((id) => serializer.internedId(id))).toEqual(before);

    preview.clear();
    applyDeltaV2ToPool(pool, serializer.serializeIncremental());
    expect(canonicalDump(pool, serializer, graph)).toEqual(fullBulkDump(graph));
  });
});
