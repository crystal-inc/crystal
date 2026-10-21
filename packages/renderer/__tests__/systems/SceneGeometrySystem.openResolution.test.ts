/**
 * SceneGeometrySystem — opening a page resolves each instance root once.
 *
 * `rebind` captures every container size through an instance-resolved view,
 * which resolves every instance root of the page. The first frame after it is
 * a whole-scene resync, and it used to recapture through a fresh view and
 * then capture a third time at the end of the update — resolving every
 * instance root of the page three times for one answer. On a 100k-node file
 * with ~14k instances that was the bulk of the geometry system's first frame.
 */
import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import type {
  ComponentIndexChange,
  ComponentIndexReader,
  SceneGraphLike,
} from '@repo/engine/scene';
import { SceneGeometrySystem } from '../../src/systems/SceneGeometryProjection';
import { ALL_SENTINEL } from '../../src/core/DirtyTracker';
import { geometryTestScene } from './_geometryTestScene';
import type { DirtyFlags } from '../../src/types';

const PAGE = 'page-1';

function resync(): DirtyFlags {
  return {
    isEmpty: false,
    nodes: new Set([ALL_SENTINEL]),
    nodeTouches: new Map(),
    viewport: true,
    selection: true,
    background: true,
    cursor: true,
    editing: true,
    tokens: true,
    presence: true,
  };
}

/** Instances of a hugging variant inside a Flex row, so their boxes matter. */
function sceneWithInstances(): SceneGraphLike &
  ReturnType<typeof createStandaloneSceneGraph> {
  const graph = createStandaloneSceneGraph();
  graph.addNode({
    ...createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    }),
    id: 'set',
  });
  graph.updateComponent('set', 'componentSet', { defaultVariantId: 'variant' });
  graph.updateComponent('set', 'children', {});
  graph.addNode(
    {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        componentVariant: { coordinates: {} },
      }),
      id: 'variant',
    },
    'set',
  );
  for (let i = 0; i < 3; i += 1)
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: i * 10, y: 0, width: 5, height: 5, rotation: 0 },
        }),
        id: `layer-${i}`,
      },
      'variant',
    );
  graph.addNode({
    ...createNode('frame', {
      transform: { x: 300, y: 0, width: 400, height: 120, rotation: 0 },
      children: { clipContent: false, flexLayout: DEFAULT_FLEX_LAYOUT },
    }),
    id: 'row',
  });
  for (let i = 0; i < 4; i += 1)
    graph.addNode(
      {
        ...createNode('frame', {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
          instance: { componentSetId: 'set', variantId: 'variant' },
        }),
        id: `instance-${i}`,
      },
      'row',
    );
  return graph;
}

function open(options: { readonly changeBeforeFirstFrame: boolean }) {
  const graph = sceneWithInstances();
  const index = createTestComponentIndex(graph, PAGE);
  const listeners = new Set<(change: ComponentIndexChange) => void>();
  let reads = 0;
  // Every instance resolution reads the component index; count those reads.
  const components = {
    subscribeComponentIndex: (
      listener: (change: ComponentIndexChange) => void,
    ) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as Record<string, unknown>;
  for (const [key, value] of Object.entries(index))
    components[key] =
      typeof value === 'function'
        ? (...args: unknown[]) => {
            reads += 1;
            return (value as (...a: unknown[]) => unknown).apply(index, args);
          }
        : value;
  const scene = geometryTestScene(graph);
  const system = new SceneGeometrySystem();
  system.init({
    localScene: scene,
    state: {
      getGraph: () => graph,
      getActivePageId: () => PAGE,
      getComponentIndex: () => components as unknown as ComponentIndexReader,
      getEditingState: () => ({ nodeId: null }),
      updateComponent: (id: string, key: never, partial: never) =>
        graph.updateComponent(id, key, partial),
      commitEphemeral: (fn: () => void) => fn(),
    },
  } as never);
  const readsAtInit = reads;
  if (options.changeBeforeFirstFrame)
    for (const listener of [...listeners])
      listener({
        pageId: PAGE,
        componentSetIds: new Set(['set']),
        dependentInstances: [],
      } as unknown as ComponentIndexChange);
  system.update(resync());
  const settled = [...graph.getAllNodes().keys()]
    .sort()
    .map((id) => [id, scene.getEffectiveNode(id)?.components.transform]);
  system.destroy();
  return {
    readsAtInit,
    firstFrameReads: reads - readsAtInit,
    settled,
    listeners: listeners.size,
  };
}

describe('SceneGeometrySystem opening a page', () => {
  it('resolves no instance root again on the resync that follows init', () => {
    const reused = open({ changeBeforeFirstFrame: false });
    expect(reused.readsAtInit).toBeGreaterThan(0);
    expect(reused.firstFrameReads).toBe(0);
    expect(reused.listeners).toBe(0);
  });

  it('settles exactly what a fresh capture settles', () => {
    const reused = open({ changeBeforeFirstFrame: false });
    // A component change revokes the rebind's view: the first frame then
    // resolves through fresh views, as every resync did before.
    const fresh = open({ changeBeforeFirstFrame: true });
    expect(fresh.firstFrameReads).toBeGreaterThan(0);
    expect(reused.settled).toEqual(fresh.settled);
  });
});
