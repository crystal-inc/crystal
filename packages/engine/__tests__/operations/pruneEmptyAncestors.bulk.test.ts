import { expect, it } from 'vitest';
import { it as property, fc } from '@fast-check/vitest';
import { uniformValue } from '@repo/shared';
import * as Y from 'yjs';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { createNode } from '../../src/nodes/factory';
import { pruneEmptyAncestors } from '../../src/operations/pruneEmptyAncestors';
import {
  SYS_INDEX,
  SYS_PARENT_ID,
  TRANSFORM_BASIS,
} from '../../src/scene/keys';

function ownedGraph() {
  const ydoc = new Y.Doc();
  const yNodes = ydoc.getMap<Y.Map<unknown>>('nodes');
  return {
    ydoc,
    yNodes,
    graph: new SceneGraph(ydoc, yNodes, { kind: 'test' }),
  };
}

function fixture() {
  const { graph, ydoc, yNodes } = ownedGraph();
  const first = createNode('group');
  const second = createNode('group');
  const survivor = createNode('rect');
  graph.batchUpdate(() => {
    graph.addNode(first);
    graph.addNode(second);
    graph.addNode(survivor);
  });
  return { graph, ydoc, yNodes, first, second, survivor };
}

it('keeps a child moved by a live basis read instead of deleting its new parent', () => {
  const { graph, ydoc, yNodes, first, second, survivor } = fixture();
  try {
    graph.batchUpdate(() => {
      const child = yNodes.get(survivor.id)!;
      yNodes.get(second.id)!.set(TRANSFORM_BASIS, {
        rotation: 0,
        get skew() {
          if (!yNodes.has(first.id) && child.get(SYS_PARENT_ID) !== second.id)
            child.set(SYS_PARENT_ID, second.id);
          return 0;
        },
      });
      expect(pruneEmptyAncestors(graph, [first.id, second.id])).toEqual([
        first.id,
      ]);
      expect(graph.getChildIdsLive(second.id)).toContain(survivor.id);
    });
    expect(graph.getNode(first.id)).toBeUndefined();
    expect(graph.getNode(second.id)).toBeDefined();
    expect(graph.getNode(survivor.id)?.parentId).toBe(second.id);
  } finally {
    graph.destroy();
    ydoc.destroy();
  }
});

it('preserves removal progress before unrelated invalid paint fails publication', () => {
  const { graph, ydoc, yNodes, first, second, survivor } = fixture();
  graph.insertCollectionItem(survivor.id, 'strokes', {
    referenceId: 'stroke',
    visible: true,
    paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
    opacity: 1,
    weight: uniformValue(1),
    position: 'center',
  });
  try {
    expect(() =>
      graph.batchUpdate(() => {
        graph.updateCollectionItem(survivor.id, 'strokes', 0, {
          weight: uniformValue(Number.NaN),
        });
        expect(pruneEmptyAncestors(graph, [first.id, second.id])).toEqual([
          first.id,
          second.id,
        ]);
      }),
    ).toThrow(/InvalidStrokeWeight/);
    expect(yNodes.has(first.id)).toBe(false);
    expect(yNodes.has(second.id)).toBe(false);
    expect(yNodes.has(survivor.id)).toBe(true);
  } finally {
    graph.destroy();
    ydoc.destroy();
  }
});

it('uses live membership when beforeTransaction changes the hierarchy', () => {
  const { graph, ydoc, yNodes, first, second, survivor } = fixture();
  const before = () => yNodes.get(survivor.id)!.set(SYS_PARENT_ID, second.id);
  ydoc.on('beforeTransaction', before);
  try {
    expect(pruneEmptyAncestors(graph, [first.id, second.id])).toEqual([
      first.id,
    ]);
    expect(graph.getNode(second.id)).toBeDefined();
    expect(graph.getNode(survivor.id)?.parentId).toBe(second.id);
  } finally {
    ydoc.off('beforeTransaction', before);
    graph.destroy();
    ydoc.destroy();
  }
});

it('can remove a corrupt empty group after an observer rejected its update', () => {
  const { graph, ydoc, yNodes, first, second } = fixture();
  try {
    expect(() =>
      yNodes.get(first.id)!.set(TRANSFORM_BASIS, {
        rotation: 0,
        skew: 90,
      }),
    ).toThrow();
    expect(graph.hasCompleteShadowProjection()).toBe(false);
    expect(pruneEmptyAncestors(graph, [first.id, second.id])).toEqual([
      first.id,
      second.id,
    ]);
    expect(graph.getNode(first.id)).toBeUndefined();
    expect(graph.getNode(second.id)).toBeUndefined();
  } finally {
    graph.destroy();
    ydoc.destroy();
  }
});

it('does not start a transaction when all ancestors should survive', () => {
  const { graph, ydoc, first, second, survivor } = fixture();
  const frame = createNode('frame');
  graph.addNode(frame);
  graph.moveNode(survivor.id, first.id);
  const before = () => {
    throw new Error('unexpected transaction');
  };
  ydoc.on('beforeTransaction', before);
  try {
    expect(pruneEmptyAncestors(graph, [first.id, frame.id])).toEqual([]);
    expect(graph.getNode(first.id)).toBeDefined();
    expect(graph.getNode(second.id)).toBeDefined();
  } finally {
    ydoc.off('beforeTransaction', before);
    graph.destroy();
    ydoc.destroy();
  }
});

it('honors a custom live membership reader', () => {
  const { graph, ydoc, first, second } = fixture();
  graph.getChildIdsLive = () => ['retained'];
  try {
    expect(pruneEmptyAncestors(graph, [first.id, second.id])).toEqual([]);
    expect(graph.getNode(first.id)).toBeDefined();
    expect(graph.getNode(second.id)).toBeDefined();
  } finally {
    graph.destroy();
    ydoc.destroy();
  }
});

it('preserves a later sibling-order error after removing an earlier ancestor', () => {
  const { graph, ydoc, yNodes, first, second, survivor } = fixture();
  const other = createNode('rect');
  graph.batchUpdate(() => {
    graph.moveNode(survivor.id, second.id);
    graph.addNode(other, second.id);
  });
  const error = new Error('coercive order');
  try {
    yNodes.get(other.id)!.set(SYS_INDEX, {
      [Symbol.toPrimitive]() {
        throw error;
      },
    });
    expect(graph.hasCompleteShadowProjection()).toBe(true);
    expect(() => pruneEmptyAncestors(graph, [first.id, second.id])).toThrow(
      error,
    );
    expect(yNodes.has(first.id)).toBe(false);
    expect(yNodes.has(second.id)).toBe(true);
  } finally {
    graph.destroy();
    ydoc.destroy();
  }
});

property.prop({
  parentChoices: fc.array(fc.nat(100), { minLength: 2, maxLength: 25 }),
  frameChoices: fc.array(fc.boolean(), { minLength: 25, maxLength: 25 }),
  survivors: fc.array(fc.boolean(), { minLength: 25, maxLength: 25 }),
})(
  'matches scalar pruning order and surviving topology across nested forests',
  ({ parentChoices, frameChoices, survivors }) => {
    const owners = [ownedGraph(), ownedGraph()];
    const graphs = owners.map(({ graph }) => graph);
    const parents = parentChoices.map((_, i) => `parent-${i}`);
    const deleted: string[] = [];
    for (let i = 0; i < parents.length; i++) {
      deleted.push(`leaf-${i}-a`);
      if (!survivors[i]) deleted.push(`leaf-${i}-b`);
    }
    const topology = (graph: (typeof graphs)[number]) =>
      [...graph.getAllNodes().values()]
        .map((node) => [node.id, node.parentId, graph.getChildIds(node.id)])
        .sort(([a], [b]) => String(a).localeCompare(String(b)));
    try {
      for (const graph of graphs)
        graph.batchUpdate(() => {
          for (let i = 0; i < parents.length; i++) {
            const node = createNode(frameChoices[i] ? 'frame' : 'group');
            node.id = parents[i]!;
            const parentIndex = (parentChoices[i]! % (i + 1)) - 1;
            graph.addNode(node, parentIndex < 0 ? null : parents[parentIndex]);
            for (const suffix of ['a', 'b']) {
              const child = createNode('rect');
              child.id = `leaf-${i}-${suffix}`;
              graph.addNode(child, node.id);
            }
          }
          for (const id of deleted) graph.removeNodeOnly(id);
        });
      const expected = parents.flatMap((id) =>
        pruneEmptyAncestors(graphs[0]!, id),
      );
      const actual = pruneEmptyAncestors(graphs[1]!, parents);
      expect(actual).toEqual(expected);
      expect(topology(graphs[1]!)).toEqual(topology(graphs[0]!));
    } finally {
      for (const { graph, ydoc } of owners) {
        graph.destroy();
        ydoc.destroy();
      }
    }
  },
);
