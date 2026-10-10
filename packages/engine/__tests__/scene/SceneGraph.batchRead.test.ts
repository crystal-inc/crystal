import * as Y from 'yjs';
import { expect, it, vi } from 'vitest';
import { it as property, fc } from '@fast-check/vitest';
import { uniformValue } from '@repo/shared';
import { createNode } from '../../src/nodes/factory';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { rebuildShadow } from '../../src/scene/shadow';
import { STROKES, TRANSFORM_X } from '../../src/scene/keys';

function fixture() {
  const doc = new Y.Doc();
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(doc, nodes, Symbol('batch-read'));
  for (let i = 0; i < 4; i += 1) {
    const node = createNode('rect');
    node.id = `rect-${i}`;
    graph.addNode(node);
  }
  return { doc, nodes, graph };
}

it('reads unchanged full nodes without inspecting paint after unrelated direct writes', () => {
  const { doc, nodes, graph } = fixture();
  const before = graph.getNode('rect-3');
  const read = vi.spyOn(nodes.get('rect-3')!, 'get');
  try {
    graph.batchUpdate(() => {
      for (let i = 0; i < 3; i += 1) {
        graph.updateComponent(`rect-${i}`, 'transform', { x: 20 + i });
        graph.batchUpdate(() => {
          expect(graph.getNode('rect-3')).toBe(before);
        });
      }
    });
    expect(read.mock.calls.filter(([key]) => key === STROKES)).toHaveLength(0);
  } finally {
    read.mockRestore();
    graph.destroy();
    doc.destroy();
  }
});

it('validates nested strokes before a subsequent geometry write can survive', () => {
  const { doc, nodes, graph } = fixture();
  const id = 'rect-0';
  graph.insertCollectionItem(id, 'strokes', {
    referenceId: 'stroke',
    visible: true,
    paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
    opacity: 1,
    weight: uniformValue(1),
    position: 'center',
  });
  const previousX = nodes.get(id)!.get(TRANSFORM_X);
  let rejectedRead = false;
  try {
    expect(() =>
      graph.batchUpdate(() => {
        graph.updateComponent('rect-1', 'transform', { x: 10 });
        graph.getNode('rect-2');
        graph.updateCollectionItem(id, 'strokes', 0, {
          weight: uniformValue(Number.NaN),
        });
        try {
          if (graph.getNode(id)) {
            graph.updateComponent(id, 'transform', { x: 200 });
          }
        } catch (error) {
          rejectedRead = true;
          throw error;
        }
      }),
    ).toThrow(/InvalidStrokeWeight/);
    expect(rejectedRead).toBe(true);
    expect(nodes.get(id)!.get(TRANSFORM_X)).toBe(previousX);
  } finally {
    graph.destroy();
    doc.destroy();
  }
});

it('drops write-local admission after an exceptional batch and reads the next committed snapshot', () => {
  const { doc, graph } = fixture();
  try {
    expect(() =>
      graph.batchUpdate(() => {
        graph.updateComponent('rect-0', 'transform', { x: 40 });
        graph.getNode('rect-3');
        throw new Error('stop batch');
      }),
    ).toThrow('stop batch');
    const current = graph.getNode('rect-0');
    expect(current?.components.transform.x).toBe(40);
    graph.batchUpdate(() => {
      graph.updateComponent('rect-1', 'transform', { x: 60 });
      expect(graph.getNode('rect-0')).toBe(current);
      graph.updateComponent('rect-0', 'transform', { x: 80 });
      expect(graph.getNode('rect-0')?.components.transform.x).toBe(80);
    });
  } finally {
    graph.destroy();
    doc.destroy();
  }
});

property.prop({
  commands: fc.array(
    fc.record({
      kind: fc.constantFrom('transform', 'name', 'nested', 'remove', 'add'),
      index: fc.integer({ min: 0, max: 3 }),
      value: fc.integer({ min: 1, max: 1000 }),
    }),
    { minLength: 1, maxLength: 60 },
  ),
})(
  'matches full canonical reads throughout mixed nested batches and membership changes',
  ({ commands }) => {
    const { doc, nodes, graph } = fixture();
    try {
      graph.batchUpdate(() => {
        for (const command of commands) {
          const id = `rect-${command.index}`;
          graph.batchUpdate(() => {
            if (command.kind === 'add' && !nodes.has(id)) {
              const node = createNode('rect');
              node.id = id;
              graph.addNode(node);
            } else if (command.kind === 'remove') {
              graph.removeNodeOnly(id);
            } else if (nodes.has(id)) {
              if (command.kind === 'transform') {
                graph.updateComponent(id, 'transform', { x: command.value });
              } else if (command.kind === 'name') {
                graph.updateNode(id, { name: `name-${command.value}` });
              } else if (command.kind === 'nested') {
                if (graph.getCollectionItem(id, 'strokes', 0) === undefined) {
                  graph.insertCollectionItem(id, 'strokes', {
                    referenceId: 'stroke',
                    visible: true,
                    paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
                    opacity: 1,
                    weight: uniformValue(command.value),
                    position: 'center',
                  });
                } else {
                  graph.updateCollectionItem(id, 'strokes', 0, {
                    weight: uniformValue(command.value),
                  });
                }
              }
            }
          });
          for (let i = 0; i < 4; i += 1) {
            const id = `rect-${i}`;
            const raw = nodes.get(id);
            expect(graph.getNode(id)).toEqual(
              raw === undefined ? undefined : (rebuildShadow(raw) ?? undefined),
            );
          }
        }
      });
    } finally {
      graph.destroy();
      doc.destroy();
    }
  },
);
