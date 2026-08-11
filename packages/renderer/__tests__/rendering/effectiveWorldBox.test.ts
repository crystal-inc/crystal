import { describe, expect, it } from 'vitest';
import {
  getNodeWorldCorners,
  getRotatedCornersWorld,
  WorldTransformCache,
  type Point,
} from '@repo/engine/geometry';
import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type { PresenceProvider } from '../../src/core/PresenceProvider';
import { effectiveWorldBox } from '../../src/rendering/helpers/effectiveWorldBox';

const noPresence: PresenceProvider = {
  getLocalPresence: () => null,
  getRemotePresences: () => new Map(),
  setLocalPresence: () => {},
  subscribe: () => () => {},
} as unknown as PresenceProvider;

function maxCornerDrift(
  actual: readonly Point[],
  expected: readonly Point[],
): number {
  return Math.max(
    ...expected.map((point) =>
      Math.min(
        ...actual.map((candidate) =>
          Math.hypot(candidate.x - point.x, candidate.y - point.y),
        ),
      ),
    ),
  );
}

describe('effectiveWorldBox', () => {
  it('returns null when the node does not exist', () => {
    const graph = createStandaloneSceneGraph();

    expect(
      effectiveWorldBox(
        graph,
        new WorldTransformCache(),
        noPresence,
        'missing',
      ),
    ).toBeNull();
  });

  it('reconstructs all four corners after nested skew, rotation, and mirroring', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('frame', {
        transform: {
          x: 100,
          y: 60,
          width: 300,
          height: 200,
          rotation: 20,
          skew: 35,
        },
      }),
      id: 'parent',
    });
    graph.addNode(
      {
        ...createNode('rect', {
          transform: {
            x: 40,
            y: 30,
            width: 120,
            height: 80,
            rotation: -15,
            skew: -20,
            flipHorizontal: true,
          },
        }),
        id: 'child',
      },
      'parent',
    );

    const box = effectiveWorldBox(
      graph,
      new WorldTransformCache(),
      noPresence,
      'child',
    );
    const expected = getNodeWorldCorners(graph, 'child')!;

    expect(box).not.toBeNull();
    const actual = getRotatedCornersWorld(
      box!.x,
      box!.y,
      box!.width,
      box!.height,
      box!.rotation,
      box!.skew,
    );
    expect(maxCornerDrift(actual, expected)).toBeLessThan(1e-9);
  });

  it('preserves the finite zero-width projection policy', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', {
        transform: {
          x: 10,
          y: 20,
          width: 0,
          height: 50,
          rotation: 17,
          skew: -18,
        },
      }),
      id: 'line',
    });

    const box = effectiveWorldBox(
      graph,
      new WorldTransformCache(),
      noPresence,
      'line',
    );

    expect(box).not.toBeNull();
    expect(box!.width).toBeCloseTo(0, 12);
    expect(Object.values(box!).every(Number.isFinite)).toBe(true);
  });
});
