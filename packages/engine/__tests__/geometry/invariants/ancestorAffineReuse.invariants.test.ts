import fc from 'fast-check';
import { it as property } from '@fast-check/vitest';
import { expect, it, vi } from 'vitest';
import {
  createNode,
  type BaseNode,
  type TransformComponent,
} from '../../../src/nodes';
import { createStandaloneSceneGraph } from '../../../src/testing';
import {
  concatAffine,
  nodeWorldAffine,
  transformAffine,
  withAncestorAffineReuse,
  type Affine2D,
} from '../../../src/geometry/affine';
import { withAncestorAffineScope } from '../../../src/geometry/ancestorAffineReuse';
import * as Y from 'yjs';
import { SceneGraph } from '../../../src/scene/SceneGraph';
import {
  SYS_ID,
  SYS_PARENT_ID,
  TRANSFORM_WIDTH,
  TRANSFORM_X,
} from '../../../src/scene/keys';

function nativeHierarchy(transforms: readonly TransformComponent[]) {
  const ydoc = new Y.Doc();
  const yNodes = ydoc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(ydoc, yNodes, { kind: 'test' });
  const parents: string[] = [];
  const leaves: string[] = [];
  graph.batchUpdate(() => {
    let parentId: string | null = null;
    for (const transform of transforms) {
      const parent = createNode('frame', { transform });
      graph.addNode(parent, parentId);
      parentId = parent.id;
      parents.push(parent.id);
    }
    for (let index = 0; index < 3; index++) {
      const leaf = createNode('rect', {
        transform: { x: index * 173, rotation: 17 },
      });
      graph.addNode(leaf, parentId);
      leaves.push(leaf.id);
    }
  });
  return { ydoc, yNodes, graph, parents, leaves };
}

const finite = fc.double({
  min: -1000,
  max: 1000,
  noNaN: true,
  noDefaultInfinity: true,
});
const nativeTransform = fc.record({
  x: finite,
  y: finite,
  width: fc.double({ min: 1, max: 500, noNaN: true, noDefaultInfinity: true }),
  height: fc.double({ min: 1, max: 500, noNaN: true, noDefaultInfinity: true }),
  rotation: finite,
  skew: fc.double({ min: -45, max: 45, noNaN: true, noDefaultInfinity: true }),
  flipHorizontal: fc.boolean(),
});

it('preserves public multiplication getter order and each partial failure boundary', () => {
  const left: Affine2D = { a: 2, b: 3, c: 5, d: 7, tx: 11, ty: 13 };
  const right: Affine2D = { a: 17, b: 19, c: 23, d: 29, tx: 31, ty: 37 };
  const reads = [
    'left.a',
    'right.a',
    'left.c',
    'right.b',
    'left.b',
    'right.a',
    'left.d',
    'right.b',
    'left.a',
    'right.c',
    'left.c',
    'right.d',
    'left.b',
    'right.c',
    'left.d',
    'right.d',
    'left.a',
    'right.tx',
    'left.c',
    'right.ty',
    'left.tx',
    'left.b',
    'right.tx',
    'left.d',
    'right.ty',
    'left.ty',
  ];
  for (let failAt = 0; failAt <= reads.length; failAt++) {
    const trace: string[] = [];
    const failure = new Error('matrix read failure');
    const observing = (name: string, source: Affine2D): Affine2D => {
      const matrix = { ...source };
      for (const field of ['a', 'b', 'c', 'd', 'tx', 'ty'] as const) {
        Object.defineProperty(matrix, field, {
          get() {
            trace.push(`${name}.${field}`);
            if (trace.length === failAt) throw failure;
            return source[field];
          },
        });
      }
      return matrix;
    };
    const inputLeft = observing('left', left);
    const inputRight = observing('right', right);
    if (failAt === 0) {
      const result = concatAffine(inputLeft, inputRight);
      expect(result).toStrictEqual({
        a: 129,
        b: 184,
        c: 191,
        d: 272,
        tx: 258,
        ty: 365,
      });
      // Do not hand getter-bearing inputs to matcher introspection.
      expect(result === inputLeft || result === inputRight).toBe(false);
      expect(trace).toEqual(reads);
    } else {
      expect(() => concatAffine(inputLeft, inputRight)).toThrow(failure);
      expect(trace).toEqual(reads.slice(0, failAt));
    }
  }
});

it('keeps returned world matrices separate from other queries and cached ancestor inputs', () => {
  const { graph, ydoc, leaves } = nativeHierarchy(
    Array.from({ length: 20 }, (_, index) => ({
      x: index * 3,
      y: index * 7,
      width: 100,
      height: 80,
      rotation: index - 3,
    })),
  );
  try {
    const expected = nodeWorldAffine(graph, leaves[0]!);
    withAncestorAffineReuse(() => {
      const first = nodeWorldAffine(graph, leaves[0]!);
      const second = nodeWorldAffine(graph, leaves[0]!);
      expect(second).not.toBe(first);
      Reflect.set(first, 'a', 999);
      expect(second).toStrictEqual(expected);
      Reflect.set(second, 'tx', Number.MAX_VALUE);
      const third = nodeWorldAffine(graph, leaves[0]!);
      expect(third).toStrictEqual(expected);
      expect(third).not.toBe(second);
    });
    expect(nodeWorldAffine(graph, leaves[0]!)).toStrictEqual(expected);
  } finally {
    graph.destroy();
    ydoc.destroy();
  }
});

property.prop([fc.array(nativeTransform, { minLength: 10, maxLength: 32 })], {
  seed: 20261014,
  numRuns: 120,
})(
  'replays native ancestors exactly and refreshes after transform edits and reparenting in the same scope',
  (transforms) => {
    const { graph, ydoc, parents, leaves } = nativeHierarchy(transforms);
    try {
      const expectedBefore = leaves.map((id) => nodeWorldAffine(graph, id));
      const actual = withAncestorAffineReuse(() => {
        const before = leaves.map((id) => nodeWorldAffine(graph, id));
        graph.updateComponent(parents[0]!, 'transform', { x: 31, width: 179 });
        const moved = leaves.map((id) => nodeWorldAffine(graph, id));
        graph.moveNode(parents.at(-1)!, null);
        return {
          before,
          moved,
          detached: leaves.map((id) => nodeWorldAffine(graph, id)),
        };
      });
      expect(actual.before).toStrictEqual(expectedBefore);
      expect(actual.detached).toStrictEqual(
        leaves.map((id) => nodeWorldAffine(graph, id)),
      );
      graph.moveNode(parents.at(-1)!, parents.at(-2)!);
      expect(actual.moved).toStrictEqual(
        leaves.map((id) => nodeWorldAffine(graph, id)),
      );
    } finally {
      graph.destroy();
      ydoc.destroy();
    }
  },
);

it('declines changed readers and preserves a newly authored cycle after warming native ancestry', () => {
  const { graph, ydoc, yNodes, parents, leaves } = nativeHierarchy(
    Array.from({ length: 20 }, () => ({
      x: 1,
      y: 2,
      width: 100,
      height: 100,
      rotation: 1,
    })),
  );
  const id = leaves[0]!;
  const expected = nodeWorldAffine(graph, id);
  const nativeRead = graph.getNode.bind(graph);
  const error = new Error('changed deep reader');
  try {
    withAncestorAffineReuse(() => {
      expect(nodeWorldAffine(graph, id)).toStrictEqual(expected);
      graph.getNode = (query) => {
        if (query === parents[10]) throw error;
        return nativeRead(query);
      };
      expect(() => nodeWorldAffine(graph, id)).toThrow(error);
      Reflect.deleteProperty(graph, 'getNode');
      expect(() =>
        withAncestorAffineScope(
          () => {
            throw new Error('nested projector');
          },
          () => nodeWorldAffine(graph, id),
        ),
      ).toThrow('nested projector');
      expect(nodeWorldAffine(graph, id)).toStrictEqual(expected);
      const originalNodes = graph.getAllNodes();
      yNodes.get(parents[0]!)!.set(SYS_PARENT_ID, parents.at(-1)!);
      const projected = withAncestorAffineScope(transformAffine, () =>
        nodeWorldAffine(graph, id),
      );
      expect(nodeWorldAffine(graph, id)).toStrictEqual(projected);
      graph.getNode = (query) => {
        const node = originalNodes.get(query);
        return node && query === parents[0]
          ? { ...node, parentId: parents.at(-1)! }
          : node;
      };
      expect(() => nodeWorldAffine(graph, id)).toThrow(
        `nodeWorldAffine('${id}'): cycle detected at node '${parents.at(-1)}'`,
      );
    });
    expect(() => nodeWorldAffine(graph, id)).toThrow(
      `nodeWorldAffine('${id}'): cycle detected at node '${parents.at(-1)}'`,
    );
  } finally {
    Reflect.deleteProperty(graph, 'getNode');
    graph.destroy();
    ydoc.destroy();
  }
});

it.each([TRANSFORM_X, TRANSFORM_WIDTH])(
  'refreshes native ancestry after raw exceptional values in %s',
  (key) => {
    const { graph, ydoc, yNodes, parents, leaves } = nativeHierarchy(
      Array.from({ length: 20 }, () => ({
        x: 1,
        y: 2,
        width: 100,
        height: 100,
        rotation: 1,
      })),
    );
    const root = yNodes.get(parents[0]!)!;
    try {
      for (const value of [-0, NaN, Infinity, Number.MAX_VALUE]) {
        const actual = withAncestorAffineReuse(() => {
          nodeWorldAffine(graph, leaves[0]!);
          root.set(key, value);
          return leaves.map((id) => nodeWorldAffine(graph, id));
        });
        expect(actual).toStrictEqual(
          leaves.map((id) => nodeWorldAffine(graph, id)),
        );
      }
    } finally {
      graph.destroy();
      ydoc.destroy();
    }
  },
);

it.each(['skew', 'flipHorizontal'])(
  'preserves a late inherited %s read after warming native ancestry',
  (key) => {
    const { graph, ydoc, leaves } = nativeHierarchy(
      Array.from({ length: 20 }, (_, level) => ({
        x: 1,
        y: 2,
        width: 100,
        height: 100,
        rotation: 1,
        ...(level > 0 ? { skew: 1, flipHorizontal: true } : {}),
      })),
    );
    // The fresh prefix owns both optional slots; only the previously shared
    // deep root can encounter the new inherited getter.
    for (const id of leaves)
      graph.updateComponent(id, 'transform', { skew: 1, flipHorizontal: true });
    const original = Object.getOwnPropertyDescriptor(Object.prototype, key);
    const failure = new Error(`inherited ${key}`);
    try {
      withAncestorAffineReuse(() => {
        nodeWorldAffine(graph, leaves[0]!);
        Object.defineProperty(Object.prototype, key, {
          configurable: true,
          get: () => {
            throw failure;
          },
        });
        expect(() => nodeWorldAffine(graph, leaves[1]!)).toThrow(failure);
      });
      expect(() => nodeWorldAffine(graph, leaves[1]!)).toThrow(failure);
    } finally {
      if (original) Object.defineProperty(Object.prototype, key, original);
      else Reflect.deleteProperty(Object.prototype, key);
      graph.destroy();
      ydoc.destroy();
    }
  },
);

it('preserves the scalar cycle error when a raw native header aliases a visited node', () => {
  const { graph, ydoc, yNodes, parents, leaves } = nativeHierarchy(
    Array.from({ length: 20 }, () => ({
      x: 1,
      y: 2,
      width: 100,
      height: 100,
      rotation: 1,
    })),
  );
  const id = leaves[0]!;
  const error = `nodeWorldAffine('${id}'): cycle detected at node '${id}'`;
  try {
    withAncestorAffineReuse(() => {
      nodeWorldAffine(graph, id);
      yNodes.get(parents[0]!)!.set(SYS_ID, id);
      expect(() => nodeWorldAffine(graph, id)).toThrow(error);
    });
    expect(() => nodeWorldAffine(graph, id)).toThrow(error);
  } finally {
    graph.destroy();
    ydoc.destroy();
  }
});

const cell = fc.oneof(
  fc.double(),
  fc.constantFrom(
    -0,
    Number.MIN_VALUE,
    Number.MAX_VALUE,
    Infinity,
    -Infinity,
    NaN,
  ),
);
const transform = fc.record({
  x: cell,
  y: cell,
  width: cell,
  height: cell,
  rotation: cell,
  skew: fc.option(cell, { nil: undefined }),
  flipHorizontal: fc.option(fc.boolean(), { nil: undefined }),
});

property.prop([transform, fc.integer({ min: 1, max: 8 })], {
  seed: 20261013,
  numRuns: 200,
})(
  'preserves exact world transforms across equal ancestor chains and edits within one calculation',
  (input, depth) => {
    const graph = createStandaloneSceneGraph();
    const leaves: string[] = [];
    const roots: BaseNode[] = [];
    const nodes = new Map<string, BaseNode>();
    try {
      // Raw readers may contain legacy non-finite inputs which the native writer
      // now rejects. Compare both geometry paths at the same read boundary.
      for (let chain = 0; chain < 2; chain++) {
        let parentId: string | null = null;
        for (let level = 0; level < depth; level++) {
          const parent = createNode('frame');
          parent.parentId = parentId;
          parent.components.transform = input;
          nodes.set(parent.id, parent);
          if (level === 0) roots.push(parent);
          parentId = parent.id;
        }
        const leaf = createNode('rect', { transform: { rotation: 17 } });
        leaf.parentId = parentId;
        nodes.set(leaf.id, leaf);
        leaves.push(leaf.id);
      }
      graph.getNode = (id) => nodes.get(id);
      const expectedBefore = leaves.map((id) => nodeWorldAffine(graph, id));
      const actual = withAncestorAffineReuse(() => {
        const before = leaves.map((id) => nodeWorldAffine(graph, id));
        roots[0]!.components.transform = { ...input, x: 13, width: 79 };
        return {
          before,
          after: leaves.map((id) => nodeWorldAffine(graph, id)),
        };
      });
      expect(actual.before).toStrictEqual(expectedBefore);
      expect(actual.after).toStrictEqual(
        leaves.map((id) => nodeWorldAffine(graph, id)),
      );
    } finally {
      graph.destroy();
    }
  },
);

it('reuses equal ancestor work while preserving every fresh input read and read failure', () => {
  const graph = createStandaloneSceneGraph();
  const input: TransformComponent = {
    x: 10,
    y: 20,
    width: 97,
    height: 43,
    rotation: 37,
    skew: 11,
    flipHorizontal: true,
  };
  const keys = [
    'x',
    'y',
    'width',
    'height',
    'rotation',
    'skew',
    'flipHorizontal',
  ] as const;
  const reads: string[] = [];
  const parents = [createNode('frame'), createNode('frame')];
  const leaves = parents.map((parent) => {
    const leaf = createNode('rect');
    leaf.parentId = parent.id;
    return leaf;
  });
  for (const parent of parents) {
    for (const key of keys) {
      Object.defineProperty(parent.components.transform, key, {
        configurable: true,
        get: () => {
          reads.push(key);
          return input[key];
        },
      });
    }
  }
  const nodes = new Map([...parents, ...leaves].map((node) => [node.id, node]));
  graph.getNode = (id) => nodes.get(id);
  const cosine = vi.spyOn(Math, 'cos');
  try {
    withAncestorAffineReuse(() => {
      const first = nodeWorldAffine(graph, leaves[0]!.id);
      expect(nodeWorldAffine(graph, leaves[1]!.id)).toStrictEqual(first);
      expect(reads).toEqual([...keys, ...keys]);
      expect(
        cosine.mock.calls.filter(([angle]) => angle === (37 * Math.PI) / 180),
      ).toHaveLength(1);
      Object.defineProperty(parents[1]!.components.transform, 'skew', {
        get: () => {
          throw new Error('fresh transform read');
        },
      });
      expect(() => nodeWorldAffine(graph, leaves[1]!.id)).toThrow(
        'fresh transform read',
      );
    });
  } finally {
    cosine.mockRestore();
    graph.destroy();
  }
});

it('keeps custom projectors separate and restores an outer calculation after a nested failure', () => {
  const graph = createStandaloneSceneGraph();
  const leaves: string[] = [];
  graph.batchUpdate(() => {
    for (let index = 0; index < 2; index++) {
      const parent = createNode('frame');
      const leaf = createNode('rect');
      graph.addNode(parent);
      graph.addNode(leaf, parent.id);
      leaves.push(leaf.id);
    }
  });
  const project = vi.fn(transformAffine);
  try {
    withAncestorAffineScope(project, () => {
      nodeWorldAffine(graph, leaves[0]!);
      expect(() =>
        withAncestorAffineScope(
          () => {
            throw new Error('nested projection');
          },
          () => nodeWorldAffine(graph, leaves[1]!),
        ),
      ).toThrow('nested projection');
      nodeWorldAffine(graph, leaves[1]!);
    });
    expect(project).toHaveBeenCalledTimes(2);
    nodeWorldAffine(graph, leaves[0]!);
    expect(project).toHaveBeenCalledTimes(2);
  } finally {
    graph.destroy();
  }
});
