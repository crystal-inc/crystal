import { expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  SceneGraph,
  SYS_INDEX,
  SYS_PARENT_ID,
  TRANSFORM_X,
} from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { markCurrentFlexFractionalTransform } from '../../../src/systems/sceneGeometry/types';
import { SceneGeometryProjection } from '../../../src/systems/SceneGeometryProjection';
import {
  collectGeometryInvalidation,
  graphGeometryRead,
  mergeDesiredGeometry,
  writeGeometryPlan,
} from '../../../src/systems/sceneGeometry/readPlan';

it('collects shared native ancestors once while preserving affected-node order', () => {
  const doc = new Y.Doc();
  const graph = new SceneGraph(doc, doc.getMap<Y.Map<unknown>>('nodes'), {});
  const parents: string[] = [];
  const children: string[] = [];
  graph.batchUpdate(() => {
    for (let depth = 0; depth < 32; depth++) {
      const node = createTestNode('frame');
      node.id = `parent-${depth}`;
      graph.addNode(node, parents.at(-1) ?? null);
      parents.push(node.id);
    }
    for (let index = 0; index < 200; index++) {
      const node = createTestNode('rect');
      node.id = `child-${String(index).padStart(3, '0')}`;
      graph.addNode(node, parents.at(-1));
      children.push(node.id);
    }
  });
  const transaction = Object.getOwnPropertyDescriptor(doc, '_transaction')!;
  let reads = 0;
  Object.defineProperty(doc, '_transaction', {
    configurable: true,
    get: () => {
      reads++;
      return transaction.value;
    },
  });
  try {
    const affected = collectGeometryInvalidation(graphGeometryRead(graph), [
      ...[...children].reverse(),
      ...children,
    ]);
    expect([...affected]).toEqual([
      children[0],
      ...[...parents].reverse(),
      ...children.slice(1),
    ]);
    expect(reads).toBeLessThan(children.length * 12);
    reads = 0;
    const result = new SceneGeometryProjection({
      stages: [{ name: 'no-layout', project: () => new Map() }],
    }).project(graphGeometryRead(graph), { invalidatedIds: children });
    expect(result.diagnostics).toEqual([]);
    expect(reads).toBeLessThan(children.length * 40);
  } finally {
    Object.defineProperty(doc, '_transaction', transaction);
    graph.destroy();
    doc.destroy();
  }
});

it('reads repeated parent-cell writes in one active transaction without reusing published ancestry', () => {
  const doc = new Y.Doc();
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(doc, nodes, {});
  const ids = ['a', 'b', 'c', 'parent', 'leaf'];
  graph.batchUpdate(() => {
    for (const id of ids) {
      const node = createTestNode(id === 'leaf' ? 'rect' : 'frame');
      node.id = id;
      graph.addNode(node, id === 'leaf' ? 'parent' : null);
    }
  });
  const read = graphGeometryRead(graph);
  try {
    doc.transact(() => {
      for (const parent of ['a', 'b', 'c']) {
        nodes.get('parent')!.set(SYS_PARENT_ID, parent);
        expect([...collectGeometryInvalidation(read, ['leaf'])]).toEqual([
          'leaf',
          'parent',
          parent,
        ]);
      }
    });
    expect([...collectGeometryInvalidation(read, ['leaf'])]).toEqual([
      'leaf',
      'parent',
      'c',
    ]);
  } finally {
    graph.destroy();
    doc.destroy();
  }
});

it('renews completed ancestry after raw sibling ordering reparents the shared chain', () => {
  const doc = new Y.Doc();
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(doc, nodes, {});
  graph.batchUpdate(() => {
    for (const [id, parent] of [
      ['old-root', null],
      ['new-root', null],
      ['outer', 'old-root'],
      ['middle', 'outer'],
      ['inner', 'middle'],
      ['a', 'inner'],
      ['b', 'inner'],
      ['b-child-1', 'b'],
      ['b-child-2', 'b'],
    ] as const) {
      const node = createTestNode('frame');
      node.id = id;
      graph.addNode(node, parent);
    }
  });
  let edited = false;
  // Creation uses jittered fractional indices. Pin both inputs so the callback
  // fixture has a stable child order regardless of the test runner's random seed.
  nodes.get('b-child-1')!.set(SYS_INDEX, 'a0');
  nodes.get('b-child-2')!.set(SYS_INDEX, {
    [Symbol.toPrimitive]() {
      if (!edited) {
        edited = true;
        graph.moveNode('outer', 'new-root');
      }
      return 'a1';
    },
  });
  try {
    const affected = collectGeometryInvalidation(graphGeometryRead(graph), [
      'b',
      'a',
    ]);
    expect(edited).toBe(true);
    expect([...affected]).toEqual([
      'a',
      'inner',
      'middle',
      'outer',
      'old-root',
      'b',
      'b-child-1',
      'b-child-2',
      'new-root',
    ]);
  } finally {
    graph.destroy();
    doc.destroy();
  }
});

it('keeps the original trace and errors for a replaced adapter parent reader', () => {
  const graph = createStandaloneSceneGraph();
  const node = createTestNode('rect');
  node.id = 'leaf';
  graph.addNode(node);
  const read = graphGeometryRead(graph);
  const trace: string[] = [];
  const error = new Error('parent read');
  const originalGetNode = read.getNode;
  read.getNode = (id) => {
    trace.push(`node:${id}`);
    return originalGetNode(id);
  };
  read.getChildIds = (id) => {
    trace.push(`children:${id}`);
    return [];
  };
  read.getParentId = (id) => {
    trace.push(`parent:${id}`);
    throw error;
  };
  try {
    expect(() => collectGeometryInvalidation(read, ['leaf'])).toThrow(error);
    expect(trace).toEqual(['node:leaf', 'children:leaf', 'parent:leaf']);
  } finally {
    graph.destroy();
  }
});

it('publishes a geometry plan once, with every sibling already at its final position', () => {
  const graph = createStandaloneSceneGraph();
  try {
    const ids = Array.from({ length: 32 }, (_, i) => `rect-${i}`);
    graph.batchUpdate(() => {
      ids.forEach((id) => {
        const node = createTestNode('rect');
        node.id = id;
        graph.addNode(node);
      });
    });
    const snapshots: number[][] = [];
    const unsubscribe = graph.subscribeAll(() => {
      snapshots.push(
        ids.map((id) => graph.getNode(id)!.components.transform.x),
      );
    });
    const final = ids.map((_, i) => 100 + i);
    writeGeometryPlan(
      graph,
      new Map(
        ids.map((id, i) => [
          id,
          {
            transform: {
              ...graph.getNode(id)!.components.transform,
              x: final[i]!,
              y: 200 + i,
            },
          },
        ]),
      ),
    );
    unsubscribe();
    expect(snapshots).toEqual([final]);
    expect(ids.map((id) => graph.getNode(id)!.components.transform.y)).toEqual(
      ids.map((_, i) => 200 + i),
    );
  } finally {
    graph.destroy();
  }
});

it('reconciles a desired geometry transform without rewriting its unchanged fields', () => {
  const doc = new Y.Doc();
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(doc, nodes, {});
  try {
    const node = createTestNode('rect');
    graph.addNode(node);
    const changes: string[][] = [];
    nodes
      .get(node.id)!
      .observe((event) => changes.push([...event.keysChanged]));
    const plan = new Map([
      [node.id, { transform: { ...node.components.transform, x: 200 } }],
    ]);
    graph.batchUpdate(() => {
      writeGeometryPlan(graph, plan);
      // Reconciliation must read the preceding same-transaction write.
      writeGeometryPlan(graph, plan);
    });
    expect(changes).toEqual([[TRANSFORM_X]]);
    expect(graph.getNode(node.id)!.components.transform.x).toBe(200);
    writeGeometryPlan(graph, plan);
    expect(changes).toHaveLength(1);
    // Authored setters keep their explicit-write contract.
    graph.updateComponent(node.id, 'transform', { x: 200 });
    expect(changes).toHaveLength(2);
  } finally {
    graph.destroy();
    doc.destroy();
  }
});

it.each([false, true])(
  'reconciles using canonical precision (preserve fraction: %s)',
  (preserve) => {
    const graph = createStandaloneSceneGraph();
    try {
      const node = createTestNode('rect', {
        transform: {
          x: 0.25,
          y: 10.5,
          width: 12.5,
          height: 0.2,
          rotation: 30,
          skew: 3,
          flipHorizontal: true,
        },
      });
      graph.addNode(node);
      const exact = {
        ...node.components.transform,
        x: 0.25,
        y: 10.5,
        width: 12.5,
        height: 0.2,
      };
      graph.updateComponent(node.id, 'transform', exact, {
        preserveFractionalTransform: true,
      });
      const patch = { transform: { ...exact, rotation: 390 } };
      writeGeometryPlan(
        graph,
        new Map([
          [
            node.id,
            preserve ? markCurrentFlexFractionalTransform(patch) : patch,
          ],
        ]),
      );
      expect(graph.getNode(node.id)!.components.transform).toEqual({
        ...exact,
        x: preserve ? 0.25 : 0,
        y: preserve ? 10.5 : 11,
        width: preserve ? 12.5 : 13,
        height: preserve ? 0.2 : 1,
      });
      const before = graph.getNode(node.id);
      expect(() =>
        writeGeometryPlan(
          graph,
          new Map([
            [
              node.id,
              {
                transform: { ...node.components.transform, x: 200, skew: 90 },
              },
            ],
          ]),
        ),
      ).toThrow();
      expect(graph.getNode(node.id)).toEqual(before);
    } finally {
      graph.destroy();
    }
  },
);

it.each([
  [false, true, 12.25],
  [true, false, 12],
] as const)(
  'honors same-number Flex precision changes (%s → %s)',
  (previousFraction, desiredFraction, persistedWidth) => {
    const graph = createStandaloneSceneGraph();
    try {
      const node = createTestNode('rect', { transform: { width: 10 } });
      graph.addNode(node);
      const current = {
        transform: { ...node.components.transform, width: 12.25 },
      };
      const desired = {
        transform: { ...node.components.transform, width: 12.25 },
      };
      const result = mergeDesiredGeometry(
        graphGeometryRead(graph),
        new Map([
          [
            node.id,
            previousFraction
              ? markCurrentFlexFractionalTransform(current)
              : current,
          ],
        ]),
        new Map([
          [
            node.id,
            desiredFraction
              ? markCurrentFlexFractionalTransform(desired)
              : desired,
          ],
        ]),
      );
      writeGeometryPlan(graph, result);
      expect(graph.getNode(node.id)!.components.transform.width).toBe(
        persistedWidth,
      );
    } finally {
      graph.destroy();
    }
  },
);
