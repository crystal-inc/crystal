import fc from 'fast-check';
import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import { DecodedPoolV2, applyDeltaV2ToPool } from './_deltaDecodeV2';

/** Serialize `graph` as a bulk and decode it back into a mirror pool. */
function roundTrip(graph: ReturnType<typeof createStandaloneSceneGraph>): DecodedPoolV2 {
  const buf = new DeltaSerializerV2(graph, new LocalScene(graph)).serializeBulk();
  const pool = new DecodedPoolV2();
  applyDeltaV2ToPool(pool, buf);
  return pool;
}

describe('DeltaSerializerV2 — radial parameter transport', () => {
  it('serializes a polygon as RADIAL parameters without a PATH payload', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      createNode('polygon', {
        transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
        radialShape: { pointCount: 5 },
      }),
      null,
    );

    const shape = roundTrip(graph).get(1);
    expect(shape).toBeDefined();
    expect(shape!.kind).toBe('polygon');
    expect(shape!.radial).toEqual({ pointCount: 5, innerRatio: null });
    expect(shape!.path).toBeNull();
  });

  it('serializes a star as RADIAL parameters without a PATH payload', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      createNode('star', {
        transform: { x: 0, y: 0, width: 120, height: 80, rotation: 0 },
        radialShape: { pointCount: 6, innerRatio: 0.382 },
      }),
      null,
    );

    const shape = roundTrip(graph).get(1);
    expect(shape).toBeDefined();
    expect(shape!.kind).toBe('star');
    expect(shape!.radial).toEqual({
      pointCount: 6,
      innerRatio: Math.fround(0.382),
    });
    expect(shape!.path).toBeNull();
  });

  it('keeps an authored path in PATH and does not fabricate RADIAL parameters', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      createNode('path', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        path: {
          fillRule: 'nonzero',
          subPaths: [
            {
              closed: true,
              vertices: [
                { x: 50, y: 0, handleIn: null, handleOut: null, vertexType: 'straight' },
                { x: 100, y: 100, handleIn: null, handleOut: null, vertexType: 'straight' },
                { x: 0, y: 100, handleIn: null, handleOut: null, vertexType: 'straight' },
              ],
            },
          ],
        },
      }),
      null,
    );

    const shape = roundTrip(graph).get(1);
    expect(shape).toBeDefined();
    expect(shape!.kind).toBe('path');
    expect(shape!.path).not.toBeNull();
    expect(shape!.radial).toBeNull();
  });

  it('property: every valid polygon/star parameter pair round-trips through RADIAL only', () => {
    const ratio = fc.oneof(
      fc.constant(0),
      fc.constant(1),
      fc.float({ min: 0, max: 1, noNaN: true }),
    );

    fc.assert(
      fc.property(
        fc.integer({ min: 3, max: 60 }),
        fc.option(ratio, { nil: undefined }),
        (pointCount, innerRatio) => {
          const type = innerRatio === undefined ? 'polygon' : 'star';
          const graph = createStandaloneSceneGraph();
          graph.addNode(
            createNode(type, {
              transform: { x: 0, y: 0, width: 137, height: 53, rotation: 0 },
              radialShape:
                innerRatio === undefined
                  ? { pointCount }
                  : { pointCount, innerRatio },
            }),
            null,
          );

          const shape = roundTrip(graph).get(1);
          expect(shape).toBeDefined();
          expect(shape!.path).toBeNull();
          expect(shape!.radial).toEqual({
            pointCount,
            innerRatio:
              innerRatio === undefined ? null : Math.fround(innerRatio),
          });
        },
      ),
      { numRuns: 100 },
    );
  });
});
