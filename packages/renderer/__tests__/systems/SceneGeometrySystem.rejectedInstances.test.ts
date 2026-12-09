/**
 * SceneGeometrySystem — an instance projection the work budget refuses.
 *
 * The refusal is a property of the scene, not of the frame: the same graph is
 * refused again on every frame. It used to leave the system's revision unset,
 * so every following frame — a pan, a zoom, an idle repaint — walked every
 * instance of the page again before being refused again. On a 100k-node file
 * that was 300–1000 ms per camera step.
 */
import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { SceneGeometrySystem } from '../../src/systems/SceneGeometryProjection';
import { geometryTestScene } from './_geometryTestScene';
import type { DirtyFlags } from '../../src/types';

const PAGE = 'page-1';

function viewportOnly(): DirtyFlags {
  return {
    isEmpty: false,
    nodes: new Set(),
    nodeTouches: new Map(),
    viewport: true,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    tokens: false,
    presence: false,
  };
}

/** A variant with a few layers rendered by a few instances. */
function sceneOverInstanceBudget() {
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
  for (let i = 0; i < 5; i += 1)
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: i, y: 0, width: 1, height: 1, rotation: 0 },
        }),
        id: `layer-${i}`,
      },
      'variant',
    );
  for (let i = 0; i < 5; i += 1)
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 300 + i, y: 0, width: 100, height: 100, rotation: 0 },
        instance: { componentSetId: 'set', variantId: 'variant' },
      }),
      id: `instance-${i}`,
    });
  return graph;
}

describe('SceneGeometrySystem with a refused instance projection', () => {
  it('does not walk the scene again on frames that change nothing', () => {
    const graph = sceneOverInstanceBudget();
    let componentReads = 0;
    const index = createTestComponentIndex(graph, PAGE);
    // Every instance walk reads the component index; count those reads.
    const components = new Proxy(index, {
      get(target, key, receiver) {
        const value = Reflect.get(target, key, receiver);
        return typeof value === 'function'
          ? (...args: unknown[]) => {
              componentReads += 1;
              return (value as (...a: unknown[]) => unknown).apply(
                target,
                args,
              );
            }
          : value;
      },
    });
    // A budget too small for even one instance: the projection is refused,
    // deterministically, exactly as an oversized page is by the default one.
    const system = new SceneGeometrySystem(undefined, { instanceWorkLimit: 1 });
    system.init({
      localScene: geometryTestScene(graph),
      state: {
        getGraph: () => graph,
        getActivePageId: () => PAGE,
        getComponentIndex: () => components,
        getEditingState: () => ({ nodeId: null }),
        updateComponent: (id: string, key: never, partial: never) =>
          graph.updateComponent(id, key, partial),
        commitEphemeral: (fn: () => void) => fn(),
      },
    } as never);

    system.update();
    expect(system.getDiagnostics()).toMatchObject([
      { kind: 'budget-exceeded', stages: ['instance-occurrence-projection'] },
    ]);
    const afterFirstFrame = componentReads;
    expect(afterFirstFrame).toBeGreaterThan(0);
    system.update(viewportOnly());
    system.update(viewportOnly());

    expect(componentReads).toBe(afterFirstFrame);
  });
});
