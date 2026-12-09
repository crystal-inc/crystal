/**
 * What a staged landing is to everything but the document: not pointable
 * (spatial index, hence hover, click and marquee) and not a snap target,
 * until the frame it is revealed.
 */
import { describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { LocalScene, type ComponentIndexReader } from '@repo/engine/scene';
import { SpatialIndex } from '@repo/engine/geometry';
import { getSnapTargets } from '@repo/engine/snapping';
import { SpatialIndexSystem } from '../../../src/systems/SpatialIndexSystem';
import type { SharedEngineContext } from '../../../src/core/EnginePlugin';
import { withStagedRoots } from '../../../src/core/arrivalStaging/snapExclusions';
import { createStagingHarness } from './_stagingHarness';

function setup() {
  const graph = createStandaloneSceneGraph();
  const existing = createNode('rect', {
    transform: { x: -500, y: 0, width: 50, height: 50 },
  });
  graph.addNode(existing, null);
  const spatialIndex = new SpatialIndex();
  const insertionIndex = new SpatialIndex();
  const components = createTestComponentIndex(graph, 'page');
  const context = {
    state: {
      getGraph: () => graph,
      getActivePageId: () => 'page',
      getComponentIndex: () => components as unknown as ComponentIndexReader,
    },
    localScene: new LocalScene(graph),
    spatialIndex,
    insertionIndex,
    insertionIndexGraph: null,
    insertionIndexVersion: -1,
    dirtyTracker: { markNode: () => {} },
    requestRender: () => {},
  } as unknown as SharedEngineContext;
  const system = new SpatialIndexSystem();
  const harness = createStagingHarness(graph, {
    threshold: 10,
    sliceNodes: 20,
    onSystems: (flags) => system.update(flags),
  });
  context.staging = harness.staging;
  system.init(context);
  const root = createNode('frame', {
    transform: { x: 0, y: 0, width: 400, height: 400 },
    children: { clipContent: false },
  });
  graph.addNode(root, null);
  for (let i = 0; i < 60; i += 1)
    graph.addNode(
      createNode('rect', {
        transform: { x: i * 5, y: 10, width: 4, height: 4 },
      }),
      root.id,
    );
  const everywhere = { x: -1000, y: -1000, width: 3000, height: 3000 };
  return { graph, harness, system, spatialIndex, root, existing, everywhere };
}

describe('staged landing consumers', () => {
  it('keeps a landing out of the spatial index until it is revealed', () => {
    const { harness, spatialIndex, root, existing, everywhere, system } =
      setup();
    harness.frame();
    harness.frame();
    harness.frame();
    expect(harness.staging.isStaged(root.id)).toBe(true);
    expect(spatialIndex.search(everywhere)).toEqual([existing.id]);
    harness.settle();
    expect(harness.staging.isStaged(root.id)).toBe(false);
    const hits = new Set(spatialIndex.search(everywhere));
    expect(hits.has(root.id)).toBe(true);
    expect(hits.size).toBe(62);
    system.destroy();
    harness.dispose();
  });

  it('keeps a landing out of snap targets until it is revealed', () => {
    const { graph, harness, root, existing } = setup();
    harness.frame();
    const ids = (exclude: readonly string[]) =>
      getSnapTargets(graph, [existing.id], exclude).map((t) => t.id);
    expect(
      ids(withStagedRoots({ staging: harness.staging }, [existing.id])),
    ).not.toContain(root.id);
    harness.settle();
    expect(
      ids(withStagedRoots({ staging: harness.staging }, [existing.id])),
    ).toContain(root.id);
    harness.dispose();
  });
});
