import { expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { createStandaloneSceneGraph, createTestNode } from '../../src/testing';
import { SYS_INDEX, SYS_PARENT_ID, SYS_ID } from '../../src/scene/keys';
import { indexAfter } from '../../src/crdt/FractionalIndex';

function fixture() {
  const doc = new Y.Doc();
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(doc, nodes, Symbol('test'));
  return { doc, nodes, graph };
}

it.each(['reparent', 'recreate'] as const)(
  'removes stale destination membership after raw %s in the same transaction',
  (kind) => {
    const { doc: ydoc, nodes: yNodes, graph } = fixture();
    const add = (
      type: 'frame' | 'rect',
      id: string,
      parent?: string,
      index?: number,
    ) => {
      const node = createTestNode(type);
      node.id = id;
      graph.addNode(node, parent, index);
    };
    try {
      add('frame', 'a');
      add('frame', 'b');
      add('rect', 'x', 'b');
      add('rect', 'y', 'b');
      graph.batchUpdate(() => {
        add('rect', 'seed');
        if (kind === 'reparent') yNodes.get('x')!.set(SYS_PARENT_ID, 'a');
        else {
          yNodes.delete('x');
          add('rect', 'x', 'b');
        }
        graph.moveNode('x', 'b');
        add('rect', 'z', 'b', 1);
      });
      expect(graph.getChildIds('b')).toEqual(['y', 'z', 'x']);
    } finally {
      graph.destroy();
      ydoc.destroy();
    }
  },
);

it('drops old incarnations through repeated moves and reuses the allocator after a failed batch', () => {
  const graph = createStandaloneSceneGraph();
  try {
    for (const id of ['a', 'b', 'c']) {
      const node = createTestNode('rect');
      node.id = id;
      graph.addNode(node);
    }
    expect(() =>
      graph.batchUpdate(() => {
        for (let index = 0; index < 200; index++) graph.moveNode('b', null, 1);
        throw new Error('caller failed');
      }),
    ).toThrow('caller failed');
    graph.batchUpdate(() => {
      graph.moveNode('b', null);
      const node = createTestNode('rect');
      node.id = 'd';
      graph.addNode(node, null, 1);
    });
    expect(graph.getChildIds(null)).toEqual(['a', 'd', 'c', 'b']);
  } finally {
    graph.destroy();
  }
});

it('wraps after position writes without rebuilding unrelated sibling buckets', () => {
  const { doc, nodes, graph } = fixture();
  graph.addNode({ ...createTestNode('frame'), id: 'old' });
  for (const id of ['a', 'b', 'c'])
    graph.addNode({ ...createTestNode('rect'), id }, 'old');
  const scan = vi.spyOn(nodes, Symbol.iterator);
  let scansDuringWrap = -1;
  try {
    graph.batchUpdate(() => {
      for (const id of ['a', 'b', 'c'])
        graph.updateComponent(id, 'transform', { x: 10, y: 20 });
      graph.addNodeWithReparentedChildren(
        { ...createTestNode('frame'), id: 'new' },
        null,
        undefined,
        ['c', 'a', 'b'],
      );
      scansDuringWrap = scan.mock.calls.length;
    });
    expect(scansDuringWrap).toBe(0);
    expect(graph.getRootIds()).toEqual(['old', 'new']);
    expect(graph.getChildIds('old')).toEqual([]);
    expect(graph.getChildIds('new')).toEqual(['c', 'a', 'b']);
    expect(graph.getNode('a')?.components.transform).toMatchObject({
      x: 10,
      y: 20,
    });
  } finally {
    scan.mockRestore();
    graph.destroy();
    doc.destroy();
  }
});

it('retains the live allocation failure for a non-string index tied with a valid string', () => {
  const { doc, nodes, graph } = fixture();
  try {
    // Insertion order ends in 0; a published ID tiebreak would end in 'a0'.
    graph.addNode({ ...createTestNode('rect'), id: 'z' });
    graph.addNode({ ...createTestNode('rect'), id: 'a' });
    doc.transact(() => {
      nodes.get('z')!.set(SYS_INDEX, 'a0');
      nodes.get('a')!.set(SYS_INDEX, 0);
    });
    expect(() =>
      graph.batchUpdate(() => {
        graph.updateComponent('z', 'transform', { x: 12 });
        graph.addNode({ ...createTestNode('rect'), id: 'later' });
      }),
    ).toThrow();
    expect(nodes.has('later')).toBe(false);
  } finally {
    graph.destroy();
    doc.destroy();
  }
});

it('uses unpublished sibling writes when a queued observer transaction has only position changes', () => {
  const { doc, nodes, graph } = fixture();
  graph.addNode({ ...createTestNode('rect'), id: 'seed' });
  nodes.get('seed')!.set(SYS_INDEX, 'a0');
  const random = vi.spyOn(Math, 'random').mockReturnValue(0);
  let queued = false;
  const enqueue = () => {
    if (queued) return;
    queued = true;
    graph.batchUpdate(() => {
      graph.updateComponent('seed', 'transform', { x: 12 });
      graph.addNode({ ...createTestNode('rect'), id: 'queued' }, null, 1);
    });
  };
  doc.on('beforeObserverCalls', enqueue);
  try {
    graph.batchUpdate(() => {
      graph.addNode({ ...createTestNode('rect'), id: 'outer' });
      nodes.get('outer')!.set(SYS_INDEX, 'a1');
    });
    expect(queued).toBe(true);
    expect(graph.getRootIds()).toEqual(['seed', 'queued', 'outer']);
    expect(nodes.get('queued')!.get(SYS_INDEX)).toBeTypeOf('string');
  } finally {
    random.mockRestore();
    doc.off('beforeObserverCalls', enqueue);
    graph.destroy();
    doc.destroy();
  }
});

it.each([1, 30])(
  'adds %i roots without enumerating unrelated parent groups',
  (count) => {
    const { doc, nodes, graph } = fixture();
    try {
      graph.batchUpdate(() => {
        graph.addNode({ ...createTestNode('frame'), id: 'background' });
        for (let i = 0; i < 1000; i++)
          graph.addNode(
            { ...createTestNode('rect'), id: `background-${i}` },
            'background',
          );
      });
      const scan = vi.spyOn(nodes, Symbol.iterator);
      graph.batchUpdate(() => {
        for (let i = 0; i < count; i++)
          graph.addNode({ ...createTestNode('rect'), id: `added-${i}` });
        graph.addNode({ ...createTestNode('frame'), id: 'new-parent' });
        graph.addNode(
          { ...createTestNode('rect'), id: 'new-child' },
          'new-parent',
        );
      });
      const scansDuringInsert = scan.mock.calls.length;
      scan.mockRestore();
      expect(graph.getRootIds()).toEqual([
        'background',
        ...Array.from({ length: count }, (_, i) => `added-${i}`),
        'new-parent',
      ]);
      expect(graph.getChildIds('background')).toHaveLength(1000);
      expect(graph.getChildIds('new-parent')).toEqual(['new-child']);
      expect(scansDuringInsert).toBe(0);
    } finally {
      graph.destroy();
      doc.destroy();
    }
  },
);

it('notices raw sibling changes authored inside a native addition before its record', () => {
  const { doc, nodes, graph } = fixture();
  const random = vi.spyOn(Math, 'random').mockReturnValue(0);
  graph.addNode({ ...createTestNode('rect'), id: 'anchor' });
  const set = nodes.set.bind(nodes);
  const intercept = vi.spyOn(nodes, 'set').mockImplementation((id, value) => {
    const result = set(id, value);
    if (id === 'first')
      nodes
        .get('anchor')!
        .set(SYS_INDEX, indexAfter(value.get(SYS_INDEX) as string));
    return result;
  });
  try {
    graph.batchUpdate(() => {
      graph.addNode({ ...createTestNode('rect'), id: 'first' });
      graph.addNode({ ...createTestNode('rect'), id: 'second' });
    });
    expect(graph.getRootIds()).toEqual(['first', 'anchor', 'second']);
  } finally {
    intercept.mockRestore();
    random.mockRestore();
    graph.destroy();
    doc.destroy();
  }
});

it('appends after repeated raw ordering writes within a live fallback batch', () => {
  const { doc, nodes, graph } = fixture();
  const random = vi.spyOn(Math, 'random').mockReturnValue(0);
  try {
    graph.addNode({ ...createTestNode('rect'), id: 'z-raw' });
    graph.batchUpdate(() => {
      graph.addNode({ ...createTestNode('rect'), id: 'first' });
      nodes
        .get('z-raw')!
        .set(
          SYS_INDEX,
          indexAfter(nodes.get('first')!.get(SYS_INDEX) as string),
        );
      graph.addNode({ ...createTestNode('rect'), id: 'second' });
      nodes
        .get('z-raw')!
        .set(
          SYS_INDEX,
          indexAfter(nodes.get('second')!.get(SYS_INDEX) as string),
        );
      graph.addNode({ ...createTestNode('rect'), id: 'a-final' });
    });
    expect(graph.getRootIds()).toEqual(['first', 'second', 'z-raw', 'a-final']);
  } finally {
    random.mockRestore();
    graph.destroy();
    doc.destroy();
  }
});

it.each([SYS_PARENT_ID, SYS_ID, 'sys:type'])(
  'notices delete-only raw %s after live buckets have seeded',
  (key) => {
    const { doc, nodes, graph } = fixture();
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      graph.addNode({ ...createTestNode('frame'), id: 'parent' });
      graph.addNode({ ...createTestNode('rect'), id: 'raw' }, 'parent');
      graph.batchUpdate(() => {
        graph.addNode({ ...createTestNode('rect'), id: 'first' }, 'parent');
        nodes
          .get('raw')!
          .set(
            SYS_INDEX,
            indexAfter(nodes.get('first')!.get(SYS_INDEX) as string),
          );
        graph.addNode({ ...createTestNode('rect'), id: 'second' }, 'parent');
        nodes.get('raw')!.delete(key);
        graph.addNode({ ...createTestNode('rect'), id: 'final' }, 'parent', 2);
        // Allocation reads the live transaction, before malformed-node shadow recovery.
        expect(graph.getChildIds('parent')).toEqual([
          'first',
          'second',
          'final',
        ]);
      });
    } finally {
      random.mockRestore();
      graph.destroy();
      doc.destroy();
    }
  },
);

it('keeps component-then-move batches to one live sibling scan', () => {
  const { doc, nodes, graph } = fixture();
  try {
    graph.batchUpdate(() => {
      graph.addNode({ ...createTestNode('frame'), id: 'parent' });
      for (let i = 0; i < 60; i++)
        graph.addNode(
          { ...createTestNode('rect'), id: `child-${i}` },
          'parent',
        );
    });
    const scan = vi.spyOn(nodes, Symbol.iterator);
    let scans = -1;
    graph.batchUpdate(() => {
      for (let i = 0; i < 60; i++) {
        graph.updateComponent(`child-${i}`, 'transform', { x: i });
        graph.moveNode(`child-${i}`, null);
      }
      scans = scan.mock.calls.length;
    });
    scan.mockRestore();
    expect(graph.getChildIds('parent')).toEqual([]);
    expect(graph.getRootIds()).toEqual([
      'parent',
      ...Array.from({ length: 60 }, (_, i) => `child-${i}`),
    ]);
    expect(scans).toBeLessThanOrEqual(1);
  } finally {
    graph.destroy();
    doc.destroy();
  }
});

it('drops the cached source parent after reentrant reparenting during allocation', () => {
  const { doc, nodes, graph } = fixture();
  let intercept = false;
  const random = vi.spyOn(Math, 'random').mockImplementation(() => {
    if (intercept) {
      intercept = false;
      nodes.get('x')!.set(SYS_PARENT_ID, 'c');
    }
    return 0;
  });
  try {
    graph.batchUpdate(() => {
      for (const id of ['a', 'b', 'c'])
        graph.addNode({ ...createTestNode('frame'), id });
      for (const id of ['x', 'y'])
        graph.addNode({ ...createTestNode('rect'), id }, 'a');
    });
    graph.batchUpdate(() => {
      nodes
        .get('y')!
        .set(SYS_INDEX, indexAfter(nodes.get('x')!.get(SYS_INDEX) as string));
      graph.addNode({ ...createTestNode('rect'), id: 'seed' });
      intercept = true;
      graph.moveNode('x', 'b');
      graph.addNode({ ...createTestNode('rect'), id: 'z' }, 'a', 1);
    });
    expect(graph.getChildIds('a')).toEqual(['y', 'z']);
    expect(graph.getChildIds('b')).toEqual(['x']);
    expect(graph.getChildIds('c')).toEqual([]);
  } finally {
    random.mockRestore();
    graph.destroy();
    doc.destroy();
  }
});
