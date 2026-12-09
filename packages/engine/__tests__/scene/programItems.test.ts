import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import type { Effect, Fill } from '@repo/paint';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { createNode } from '../../src/nodes/factory';

function pFill(referenceId: string, speed: number): Fill {
  return {
    paint: {
      type: 'program',
      programId: 'prog-1',
      inputs: { speed: [speed, speed + 1], on: true, tint: 0.5 },
    },
    opacity: 1,
    visible: true,
    referenceId,
  };
}

const pEffect: Effect = {
  type: 'program',
  programId: 'prog-2',
  inputs: { amount: 3, origin: [0.5, 0.25] },
  visible: true,
  referenceId: 'eff-1',
};

function graphOn(doc: Y.Doc): SceneGraph {
  return new SceneGraph(doc, doc.getMap<Y.Map<unknown>>('nodes'), {
    kind: 'test',
  });
}

function newRect() {
  return createNode('rect', {
    transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
  });
}

describe('program items in SceneGraph', () => {
  it('program fill and effect round-trip through SceneGraph', () => {
    const graph = graphOn(new Y.Doc());
    const node = newRect();
    node.components.fills = { fills: [] };
    graph.addNode(node);
    graph.insertCollectionItem(node.id, 'fills', pFill('f1', 1));
    graph.insertCollectionItem(node.id, 'effects', pEffect);
    const read = graph.getNode(node.id)!;
    expect(read.components.fills!.fills[0]).toEqual(pFill('f1', 1));
    expect(read.components.effects!.effects[0]).toEqual(pEffect);
  });

  it('concurrent knob edits on different fill rows merge', () => {
    const a = new Y.Doc();
    const b = new Y.Doc();
    const graphA = graphOn(a);
    const node = newRect();
    node.components.fills = { fills: [pFill('r1', 1), pFill('r2', 1)] };
    graphA.addNode(node);
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    const graphB = graphOn(b);

    const paintOf = (speed: number) => ({
      type: 'program' as const,
      programId: 'prog-1',
      inputs: { speed: [speed, speed + 1], on: true, tint: 0.5 },
    });
    graphA.updateCollectionItem(node.id, 'fills', 'r1', { paint: paintOf(10) });
    graphB.updateCollectionItem(node.id, 'fills', 'r2', { paint: paintOf(20) });

    Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)));
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));

    for (const g of [graphA, graphB]) {
      const fills = g.getNode(node.id)!.components.fills!.fills;
      expect(
        fills.map(
          (f) =>
            (f.paint as unknown as { inputs: { speed: number[] } }).inputs
              .speed[0],
        ),
      ).toEqual([10, 20]);
    }
  });
});
