import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import {
  DEFAULT_PROTOTYPE_TRANSITION,
  type PrototypeInteraction,
} from '@repo/engine/nodes';
import {
  collectPrototypeConnections,
  mergeScreenConnections,
} from '@/features/editor/core/prototype/collectPrototypeConnections';

const navigate = (id: string, frameId: string): PrototypeInteraction => ({
  id,
  trigger: { kind: 'click' },
  action: {
    kind: 'navigate',
    frameId,
    transition: DEFAULT_PROTOTYPE_TRANSITION,
  },
});

function scene() {
  const graph = createStandaloneSceneGraph();
  const add = (id: string, x: number, parent?: string) =>
    graph.addNode(
      {
        ...createTestNode(parent ? 'rect' : 'frame', {
          transform: {
            x,
            y: parent ? 10 : 0,
            width: parent ? 50 : 400,
            height: parent ? 20 : 300,
            rotation: 0,
          },
        }),
        id,
      },
      parent,
    );
  add('home', 0);
  add('detail', 600);
  add('a', 10, 'home');
  add('b', 100, 'home');
  graph.updateComponent('a', 'prototype', {
    interactions: [
      navigate('a1', 'detail'),
      {
        id: 'a2',
        trigger: { kind: 'after-delay', delayMs: 2000 },
        action: { kind: 'back' },
      },
    ],
  });
  graph.updateComponent('b', 'prototype', {
    interactions: [
      navigate('b1', 'detail'),
      navigate('b2', 'gone'),
      {
        id: 'b3',
        trigger: { kind: 'click' },
        action: {
          kind: 'open-overlay',
          frameId: 'detail',
          position: 'bottom',
          closeOnOutsideClick: true,
          transition: DEFAULT_PROTOTYPE_TRANSITION,
        },
      },
    ],
  });
  return graph;
}

describe('collectPrototypeConnections', () => {
  it("records each connection's screen, trigger and overlay position", () => {
    const { connections } = collectPrototypeConnections(scene(), ['a', 'b']);
    const a2 = connections.find((c) => c.interactionId === 'a2')!;
    expect(a2).toMatchObject({
      sourceScreenId: 'home',
      sourceScreenBox: { x: 0, y: 0, width: 400, height: 300 },
      trigger: { kind: 'after-delay', delayMs: 2000 },
      overlayPosition: null,
    });
    expect(
      connections.find((c) => c.interactionId === 'b3')!.overlayPosition,
    ).toBe('bottom');
  });

  // The player ignores a target that is not a screen, so the canvas must not
  // draw it as a connection that works.
  it.each([
    [
      'moved into a Section',
      (graph: ReturnType<typeof scene>) => {
        graph.addNode({ ...createTestNode('section'), id: 'section' });
        graph.moveNode('detail', 'section', 0);
      },
    ],
    [
      'moved into another frame',
      (graph: ReturnType<typeof scene>) => graph.moveNode('detail', 'home', 0),
    ],
  ])('draws a target %s as broken', (_, move) => {
    const graph = scene();
    move(graph);
    const { connections } = collectPrototypeConnections(graph, ['a', 'b']);
    const toDetail = connections.filter((c) => c.targetId === 'detail');
    expect(toDetail).toHaveLength(3);
    expect(toDetail.map((c) => c.targetBox)).toEqual([null, null, null]);
  });
});

describe('mergeScreenConnections', () => {
  it('draws one link per pair of screens, counting the interactions it stands for', () => {
    const { connections } = collectPrototypeConnections(scene(), ['a', 'b']);
    const links = mergeScreenConnections(connections);
    expect(
      links.map(({ sourceScreenId, targetId, count }) => ({
        sourceScreenId,
        targetId,
        count,
      })),
    ).toEqual([
      { sourceScreenId: 'home', targetId: 'detail', count: 3 },
      { sourceScreenId: 'home', targetId: 'gone', count: 1 },
    ]);
    expect(links[0]!.first.interactionId).toBe('a1');
    expect(links[0]!.sourceBox).toEqual({
      x: 0,
      y: 0,
      width: 400,
      height: 300,
    });
    expect(links[1]!.targetBox).toBeNull();
  });
});
