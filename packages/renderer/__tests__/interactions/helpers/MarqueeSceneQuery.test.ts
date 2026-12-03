import { expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { MarqueeSceneQuery } from '../../../src/interactions/helpers/MarqueeSceneQuery';
import type { ArrivalStagingRead } from '../../../src/core/arrivalStaging/types';
import { makeHarness } from '../_selectionHarness';

it('does not offer a staged (departing) frame to the marquee', () => {
  const graph = createStandaloneSceneGraph();
  const frame = createTestNode('frame', {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
  });
  graph.addNode(frame);
  const { ctx } = makeHarness(graph);
  // The main index already leaves a staged node out.
  ctx.spatialIndex.remove(frame.id);
  ctx.staging = { isStaged: (id) => id === frame.id } as ArrivalStagingRead;
  ctx.localScene!.forOwner('drag').overrideNode(frame.id, {
    transform: { x: 10 },
  });
  const query = new MarqueeSceneQuery(ctx);
  query.begin();
  try {
    const { candidateIds } = query.query({
      x: -500,
      y: -500,
      width: 1000,
      height: 1000,
    });
    expect(candidateIds).not.toContain(frame.id);
  } finally {
    query.destroy();
  }
});
