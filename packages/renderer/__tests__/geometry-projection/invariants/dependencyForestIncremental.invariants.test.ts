import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode as createNode,
} from '@repo/engine/testing';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import {
  buildGeometryDependencyGraph,
  buildGeometryDependencyIndex,
  GeometryDependencyForest,
  geometryRootOf,
  type GeometryDependencyIndex,
} from '../../../src/systems/sceneGeometry/dependencyGraph';
import { graphGeometryRead } from '../../../src/systems/sceneGeometry/readPlan';

const compareCodeUnits = (left: string, right: string) =>
  left < right ? -1 : left > right ? 1 : 0;

type Op =
  | {
      kind: 'add';
      type: 'frame' | 'rect' | 'text';
      parent: number;
      flex: boolean;
      hug: boolean;
    }
  | { kind: 'move'; node: number; parent: number }
  | { kind: 'remove'; node: number }
  | { kind: 'flex'; node: number; on: boolean; hug: boolean }
  | { kind: 'absolute'; node: number; on: boolean };

const op: fc.Arbitrary<Op> = fc.oneof(
  fc.record({
    kind: fc.constant('add' as const),
    type: fc.constantFrom('frame' as const, 'rect' as const, 'text' as const),
    parent: fc.nat(),
    flex: fc.boolean(),
    hug: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant('move' as const),
    node: fc.nat(),
    parent: fc.nat(),
  }),
  fc.record({ kind: fc.constant('remove' as const), node: fc.nat() }),
  fc.record({
    kind: fc.constant('flex' as const),
    node: fc.nat(),
    on: fc.boolean(),
    hug: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant('absolute' as const),
    node: fc.nat(),
    on: fc.boolean(),
  }),
);

/** Every source's edges (as a multiset), depths, and document order within each root. */
function shape(
  index: GeometryDependencyIndex,
  roots: readonly string[],
  members: (root: string) => string[],
) {
  return {
    outgoing: [...index.outgoing]
      .map(
        ([key, edges]) =>
          [key, edges.map((e) => JSON.stringify(e)).sort()] as const,
      )
      .sort(([x], [y]) => compareCodeUnits(x, y)),
    depth: [...index.depthByNodeId].sort(([x], [y]) => compareCodeUnits(x, y)),
    order: roots.map((root) =>
      members(root).sort(
        (x, y) =>
          index.documentOrderByNodeId.get(x)! -
          index.documentOrderByNodeId.get(y)!,
      ),
    ),
  };
}

it.prop([fc.boolean(), fc.array(op, { minLength: 1, maxLength: 40 })], {
  numRuns: 200,
})(
  'a forest re-indexing only what changed equals a fresh index after every structural edit',
  (adopted, ops) => {
    const graph = createStandaloneSceneGraph();
    const ids: string[] = [];
    let next = 0;
    const flexLayout = (hug: boolean) => ({
      ...DEFAULT_FLEX_LAYOUT,
      sizing: {
        horizontal: 'fixed' as const,
        vertical: hug ? ('hug' as const) : ('fixed' as const),
      },
    });
    const add = (
      type: 'frame' | 'rect' | 'text',
      parentId: string | undefined,
      flex: boolean,
      hug: boolean,
    ) => {
      const node = createNode(
        type,
        type === 'frame'
          ? {
              children: {
                clipContent: false,
                ...(flex ? { flexLayout: flexLayout(hug) } : {}),
              },
              layoutChild: { ...DEFAULT_FLEX_ITEM_LAYOUT },
            }
          : { layoutChild: { ...DEFAULT_FLEX_ITEM_LAYOUT } },
      );
      node.id = `n${next++}`;
      graph.addNode(node, parentId);
      ids.push(node.id);
      return node.id;
    };
    for (let i = 0; i < 3; i += 1) add('frame', undefined, true, i % 2 === 0);
    const read = graphGeometryRead(graph);
    const forest = adopted
      ? GeometryDependencyForest.adopt(
          buildGeometryDependencyGraph(read, compareCodeUnits),
        )!
      : GeometryDependencyForest.build(read);
    const live = () => ids.filter((id) => graph.getNode(id));
    const frames = () =>
      live().filter((id) => graph.getNode(id)!.components.children);
    const pick = <T>(list: readonly T[], n: number) =>
      list.length ? list[n % list.length] : undefined;
    for (const step of ops) {
      const changed = new Set<string>();
      if (step.kind === 'add') {
        const parent = pick([undefined, ...frames()], step.parent);
        changed.add(add(step.type, parent, step.flex, step.hug));
      } else if (step.kind === 'move') {
        const node = pick(live(), step.node);
        const parent = pick([null, ...frames()], step.parent);
        if (!node || parent === undefined || parent === node) continue;
        if (
          parent !== null &&
          graph.getAncestors(parent).some((a) => a.id === node)
        )
          continue;
        changed.add(node);
        graph.moveNode(node, parent);
      } else if (step.kind === 'remove') {
        const node = pick(live(), step.node);
        if (!node) continue;
        for (const d of graph.getDescendants(node)) changed.add(d.id);
        changed.add(node);
        graph.removeNode(node);
      } else if (step.kind === 'flex') {
        const node = pick(frames(), step.node);
        if (!node) continue;
        changed.add(node);
        graph.updateComponent(
          node,
          'children',
          step.on
            ? { flexLayout: flexLayout(step.hug) }
            : { flexLayout: undefined },
        );
      } else {
        const node = pick(live(), step.node);
        if (!node) continue;
        changed.add(node);
        graph.updateComponent(node, 'layoutChild', {
          participation: step.on ? 'absolute' : 'flow',
        });
      }
      const roots = new Set<string>();
      for (const id of changed) {
        const before = forest.rootOf(id);
        if (before !== undefined) roots.add(before);
        const after = geometryRootOf(read, id);
        if (after !== undefined) roots.add(after);
      }
      forest.replaceRoots(read, roots, undefined, changed);
      const members = (root: string) => [
        root,
        ...graph.getDescendants(root).map((n) => n.id),
      ];
      const pageRoots = [...graph.getRootIds()];
      expect(shape(forest.index, pageRoots, members)).toEqual(
        shape(buildGeometryDependencyIndex(read), pageRoots, members),
      );
    }
  },
);

it.prop([fc.boolean()])(
  'a batch exchanging subtrees between page roots removes both old parent edges',
  (reverse) => {
    const graph = createStandaloneSceneGraph();
    try {
      const add = (id: string, parentId: string | null) => {
        const node = createNode('frame', {
          children: { clipContent: false, flexLayout: DEFAULT_FLEX_LAYOUT },
        });
        node.id = id;
        graph.addNode(node, parentId);
      };
      for (const id of ['a', 'b']) {
        add(id, null);
        add(id + '-from', id);
        add(id + '-to', id);
        add(id + '-child', id + '-from');
      }
      const read = graphGeometryRead(graph);
      const forest = GeometryDependencyForest.build(read);
      graph.batchUpdate(() => {
        graph.moveNode('a-child', 'b-to');
        graph.moveNode('b-child', 'a-to');
      });
      const roots = reverse ? ['b', 'a'] : ['a', 'b'];
      forest.replaceRoots(
        read,
        roots,
        undefined,
        new Set(['a-child', 'b-child']),
      );
      const members = (root: string) => [
        root,
        ...graph.getDescendants(root).map((node) => node.id),
      ];
      const fresh = buildGeometryDependencyIndex(read);
      expect(shape(forest.index, roots, members)).toEqual(
        shape(fresh, roots, members),
      );
    } finally {
      graph.destroy();
    }
  },
);
