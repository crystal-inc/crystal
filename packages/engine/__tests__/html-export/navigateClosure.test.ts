import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { createBehaviorEntry } from '../../src/nodes/behavior';
import type { BaseNode } from '../../src/nodes/types';
import { collectNavigateClosure } from '../../src/html-export';

type Graph = ReturnType<typeof createStandaloneSceneGraph>;

function frame(graph: Graph, parentId?: string): BaseNode {
  const node = createNode('frame');
  graph.addNode(node, parentId);
  return node;
}

function navigator(
  graph: Graph,
  parentId: string,
  targets: readonly string[],
  enabled = true,
): BaseNode {
  const node = createNode('rect', {
    behavior: {
      entries: targets.map((frameId) =>
        createBehaviorEntry({
          kind: 'navigate',
          enabled,
          navigate: { frameId },
          js: `crystal.navigate(${JSON.stringify(frameId)})`,
        }),
      ),
    },
  });
  graph.addNode(node, parentId);
  return node;
}

describe('collectNavigateClosure', () => {
  it('follows navigate targets transitively in discovery order', () => {
    const graph = createStandaloneSceneGraph();
    const [A, B, C] = [frame(graph), frame(graph), frame(graph)];
    frame(graph); // D is never reached
    navigator(graph, A!.id, [B!.id]);
    navigator(graph, B!.id, [C!.id]);
    expect(collectNavigateClosure(graph, [A!.id])).toEqual([B!.id, C!.id]);
  });

  it('counts entries on the root node itself', () => {
    const graph = createStandaloneSceneGraph();
    const B = frame(graph);
    const A = createNode('frame', {
      behavior: {
        entries: [
          createBehaviorEntry({
            kind: 'navigate',
            navigate: { frameId: B.id },
          }),
        ],
      },
    });
    graph.addNode(A);
    expect(collectNavigateClosure(graph, [A.id])).toEqual([B.id]);
  });

  it('excludes roots, missing targets, slices, disabled entries and targets inside an included frame', () => {
    const graph = createStandaloneSceneGraph();
    const A = frame(graph);
    const B = frame(graph);
    const slice = createNode('slice');
    graph.addNode(slice);
    const child = frame(graph, A.id);
    navigator(graph, A.id, [A.id, 'missing', slice.id, child.id]);
    navigator(graph, A.id, [B.id], false);
    expect(collectNavigateClosure(graph, [A.id])).toEqual([]);
  });

  it('excludes a target nested inside a frame collected earlier', () => {
    const graph = createStandaloneSceneGraph();
    const A = frame(graph);
    const B = frame(graph);
    const inner = frame(graph, B.id);
    navigator(graph, A.id, [B.id, inner.id]);
    expect(collectNavigateClosure(graph, [A.id])).toEqual([B.id]);
  });

  it('terminates on cycles', () => {
    const graph = createStandaloneSceneGraph();
    const A = frame(graph);
    const B = frame(graph);
    navigator(graph, A.id, [B.id]);
    navigator(graph, B.id, [A.id]);
    expect(collectNavigateClosure(graph, [A.id])).toEqual([B.id]);
  });

  it('stops expanding once it has visited maxNodes nodes', () => {
    const graph = createStandaloneSceneGraph();
    const chain = [frame(graph), frame(graph), frame(graph), frame(graph)];
    chain.forEach((node, index) => {
      frame(graph, node.id);
      frame(graph, node.id);
      const next = chain[index + 1];
      navigator(graph, node.id, next ? [next.id] : []);
    });
    const [A, B, C, D] = chain.map((node) => node.id);
    expect(collectNavigateClosure(graph, [A!], { maxNodes: 5 })).toEqual([B]);
    expect(collectNavigateClosure(graph, [A!])).toEqual([B, C, D]);
  });
});
