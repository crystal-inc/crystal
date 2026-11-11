import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { uniformValue } from '@repo/shared';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import { applyDeltaV2ToPool, DecodedPoolV2 } from './_deltaDecodeV2';

const RED = { r: 1, g: 0, b: 0, a: 1 };

describe('delta sections — program items', () => {
  it('program fills and effects are not encoded until supported', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 60, rotation: 0 },
        fills: {
          fills: [
            { paint: { type: 'solid', color: RED }, opacity: 1, visible: true },
            {
              paint: { type: 'program', programId: 'p', inputs: {} },
              opacity: 1,
              visible: true,
            },
          ],
        },
        strokes: {
          strokes: [
            {
              paint: { type: 'program', programId: 'p', inputs: {} },
              weight: uniformValue(2),
              opacity: 1,
              position: 'center',
              visible: true,
            },
          ],
        },
        effects: {
          effects: [
            { type: 'blur', visible: true, radius: 4 },
            { type: 'program', programId: 'p', inputs: {}, visible: true },
          ],
        },
      }),
    );

    const serializer = new DeltaSerializerV2(graph, new LocalScene(graph));
    const pool = new DecodedPoolV2();
    // The test decoder twin throws on a malformed delta, so decoding at all
    // proves the wire stayed valid.
    applyDeltaV2ToPool(pool, serializer.serializeBulk());

    const shapes = pool.sortedIds().map((id) => pool.get(id)!);
    expect(shapes).toHaveLength(1);
    expect(shapes[0]!.fills).toHaveLength(1);
    expect(shapes[0]!.strokes).toHaveLength(0);
    expect(shapes[0]!.effects).toHaveLength(1);
  });
});
