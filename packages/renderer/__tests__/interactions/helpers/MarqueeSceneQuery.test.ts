import { expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { MarqueeSceneQuery } from '../../../src/interactions/helpers/MarqueeSceneQuery';
import { ArrivalStaging } from '../../../src/core/arrivalStaging/ArrivalStaging';
import type { ArrivalStagingRead } from '../../../src/core/arrivalStaging/types';
import { createStagingHarness } from '../../core/arrivalStaging/_stagingHarness';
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

it('refreshes overlay candidates when a departure starts and ends during the marquee', () => {
  const graph = createStandaloneSceneGraph();
  const frame = createTestNode('frame', {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
  });
  graph.addNode(frame);
  const { ctx } = makeHarness(graph);
  const staging = new ArrivalStaging({
    getGraph: () => graph,
    getActivePageId: () => 'page',
    isEmitted: () => true,
    canAdmit: () => true,
    getEditingNodeId: () => null,
    isGestureActive: () => true,
    isGeometrySettled: () => true,
    requestFrame: () => {},
    markNodesDirty: () => {},
  });
  ctx.staging = staging;
  ctx.localScene.forOwner('drag').overrideNode(frame.id, {
    transform: { x: 1000 },
  });
  const overlayBounds = { x: 900, y: -100, width: 300, height: 300 };
  const committedBounds = { x: -100, y: -100, width: 300, height: 300 };
  expect(ctx.spatialIndex.search(overlayBounds)).not.toContain(frame.id);

  const query = new MarqueeSceneQuery(ctx);
  query.begin();
  try {
    expect(query.query(overlayBounds).candidateIds).toContain(frame.id);
    const departure = staging.beginDeparture({ pageId: 'page', rootIds: [frame.id] });
    expect(ctx.spatialIndex.search(committedBounds)).toContain(frame.id);
    expect(query.query(committedBounds).candidateIds).not.toContain(frame.id);
    expect(query.query(overlayBounds).candidateIds).not.toContain(frame.id);
    departure.end();
    expect(query.query(overlayBounds).candidateIds).toContain(frame.id);
  } finally {
    query.destroy();
  }
});

it('refreshes overlay candidates when a reparented frame joins an existing departure', () => {
  const graph = createStandaloneSceneGraph();
  const root = createTestNode('frame');
  const moved = createTestNode('frame');
  graph.addNode(root);
  graph.addNode(moved);
  const { ctx } = makeHarness(graph);
  const harness = createStagingHarness(graph);
  ctx.staging = harness.staging;
  ctx.localScene.forOwner('drag').overrideNode(moved.id, {
    transform: { x: 1000 },
  });
  const overlayBounds = { x: 900, y: -100, width: 300, height: 300 };
  const departure = harness.staging.beginDeparture({
    pageId: 'page',
    rootIds: [root.id],
  });
  graph.moveNode(moved.id, root.id);

  const query = new MarqueeSceneQuery(ctx);
  query.begin();
  try {
    const revision = harness.staging.revision;
    expect(query.query(overlayBounds).candidateIds).toContain(moved.id);
    harness.frame();
    expect(harness.staging.isStaged(moved.id)).toBe(true);
    expect(query.query(overlayBounds).candidateIds).not.toContain(moved.id);
    expect(harness.staging.revision).toBeGreaterThan(revision);
    departure.end();
    expect(query.query(overlayBounds).candidateIds).toContain(moved.id);
  } finally {
    query.destroy();
    harness.dispose();
  }
});
