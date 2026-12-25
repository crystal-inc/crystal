import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import {
  DEFAULT_PROTOTYPE_TRANSITION,
  type PrototypeComponent,
} from '@repo/engine/nodes';
import { prototypeConnectionIndex } from '@/features/editor/core/prototype/prototypeConnectionIndex';
import { collectPrototypeConnections } from '@/features/editor/core/prototype/collectPrototypeConnections';

const navigateTo = (frameId: string): PrototypeComponent => ({
  interactions: [
    {
      id: 'i1',
      trigger: { kind: 'click' },
      action: {
        kind: 'navigate',
        frameId,
        transition: DEFAULT_PROTOTYPE_TRANSITION,
      },
    },
  ],
});

function scene() {
  const graph = createStandaloneSceneGraph();
  graph.addNode({
    ...createTestNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 300, rotation: 0 },
    }),
    id: 'home',
    name: 'Home',
  });
  graph.addNode({
    ...createTestNode('frame', {
      transform: { x: 600, y: 0, width: 400, height: 300, rotation: 0 },
    }),
    id: 'detail',
    name: 'Detail',
  });
  graph.addNode(
    {
      ...createTestNode('rect', {
        transform: { x: 20, y: 30, width: 100, height: 40, rotation: 0 },
        prototype: navigateTo('detail'),
      }),
      id: 'button',
    },
    'home',
  );
  graph.addNode({ ...createTestNode('rect'), id: 'unrelated' });
  return graph;
}

describe('PrototypeConnectionIndex', () => {
  it('finds the prototype-bearing nodes on the first listener', () => {
    const graph = scene();
    const index = prototypeConnectionIndex(graph);
    const stop = index.subscribe(() => {});
    expect(index.getSnapshot().sourceIds).toEqual(['button']);
    stop();
  });

  it('wakes for its sources, their targets and ancestors — and nothing else', () => {
    const graph = scene();
    const index = prototypeConnectionIndex(graph);
    let calls = 0;
    const stop = index.subscribe(() => calls++);

    graph.updateComponent('unrelated', 'transform', { x: 500 });
    expect(calls).toBe(0);

    graph.updateComponent('home', 'transform', { x: 10 }); // ancestor of a source
    graph.updateComponent('detail', 'transform', { x: 700 }); // a target
    graph.updateComponent('button', 'transform', { x: 30 }); // a source
    expect(calls).toBe(3);

    graph.updateComponent('unrelated', 'prototype', navigateTo('home'));
    expect(calls).toBe(4);
    expect([...index.getSnapshot().sourceIds].sort()).toEqual([
      'button',
      'unrelated',
    ]);

    graph.removeComponent('unrelated', 'prototype');
    expect(index.getSnapshot().sourceIds).toEqual(['button']);
    stop();
  });

  it('wakes when a target stops being a screen, and when it is one again', () => {
    const graph = scene();
    graph.addNode({ ...createTestNode('section'), id: 'section' });
    const index = prototypeConnectionIndex(graph);
    let calls = 0;
    const stop = index.subscribe(() => calls++);
    graph.moveNode('detail', 'section', 0);
    expect(calls).toBe(1);
    graph.moveNode('detail', null, 0);
    expect(calls).toBe(2);
    stop();
  });

  it('holds no graph subscription once nobody listens', () => {
    const graph = scene();
    const index = prototypeConnectionIndex(graph);
    let calls = 0;
    index.subscribe(() => calls++)();
    graph.updateComponent('button', 'transform', { x: 30 });
    expect(calls).toBe(0);
  });
});

describe('collectPrototypeConnections', () => {
  it('reports world boxes, and a missing target as broken', () => {
    const graph = scene();
    graph.addNode({
      ...createTestNode('frame', {
        transform: { x: 0, y: 400, width: 100, height: 100, rotation: 0 },
        prototype: { ...navigateTo('gone'), flowStart: { name: 'Main' } },
      }),
      id: 'start',
    });
    const marks = collectPrototypeConnections(graph, ['button', 'start']);
    expect(marks.connections).toEqual([
      expect.objectContaining({
        sourceId: 'button',
        targetId: 'detail',
        sourceBox: { x: 20, y: 30, width: 100, height: 40 },
        targetBox: { x: 600, y: 0, width: 400, height: 300 },
      }),
      expect.objectContaining({
        sourceId: 'start',
        targetId: 'gone',
        targetBox: null,
      }),
    ]);
    expect(marks.flowStarts).toEqual([
      {
        frameId: 'start',
        name: 'Main',
        box: { x: 0, y: 400, width: 100, height: 100 },
      },
    ]);
  });

  it('marks no flow start left on a layer that is not a screen', () => {
    const graph = scene();
    graph.addNode(
      {
        ...createTestNode('frame', {
          transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 },
          prototype: { interactions: [], flowStart: { name: 'Stale' } },
        }),
        id: 'nested',
      },
      'home',
    );
    expect(collectPrototypeConnections(graph, ['nested']).flowStarts).toEqual(
      [],
    );
  });

  it("draws an instance's own interactions, stored as its root override", () => {
    const graph = scene();
    graph.addNode({
      ...createTestNode('frame', {
        transform: { x: 0, y: 600, width: 100, height: 40, rotation: 0 },
        instance: { componentSetId: 'set', variantId: 'v' },
        instanceOverrides: {
          properties: [
            {
              layerPath: [],
              property: {
                kind: 'component-field',
                component: 'prototype',
                path: ['interactions'],
              },
              value: {
                kind: 'value',
                value: navigateTo('detail').interactions,
              },
            },
          ],
        },
      }),
      id: 'chip',
    });
    const index = prototypeConnectionIndex(graph);
    const stop = index.subscribe(() => {});
    expect([...index.getSnapshot().sourceIds].sort()).toEqual([
      'button',
      'chip',
    ]);
    stop();
    expect(collectPrototypeConnections(graph, ['chip']).connections).toEqual([
      expect.objectContaining({ sourceId: 'chip', targetId: 'detail' }),
    ]);
  });
});
