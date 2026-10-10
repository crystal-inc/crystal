import { expect, it, vi } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import { textSchema } from '@repo/engine/nodes';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { SceneGeometryProjection } from '../../../src/systems/SceneGeometryProjection';
import { graphGeometryRead } from '../../../src/systems/sceneGeometry/readPlan';
import * as dependencies from '../../../src/systems/sceneGeometry/dependencyGraph';
import { DEFAULT_GEOMETRY_STAGES } from '../../../src/systems/sceneGeometry/defaultStages';
import { GeometryMissingBoundsError } from '../../../src/geometry-projection/environment';

it('keeps prepared stage discovery inside the diagnostic boundary', () => {
  const graph = createStandaloneSceneGraph();
  try {
    const node = createTestNode('rect');
    graph.addNode(node);
    const baseRead = graphGeometryRead(graph);
    const prepared = dependencies.buildGeometryNodeOrder(baseRead);
    const read = {
      ...baseRead,
      getNode: (id: string): never => {
        throw new GeometryMissingBoundsError(id);
      },
    };
    const options = { textLayoutMetrics: null };
    const actual = new SceneGeometryProjection(options).project(
      read,
      {},
      prepared,
    );
    const reference = new SceneGeometryProjection({
      ...options,
      stages: DEFAULT_GEOMETRY_STAGES.map((stage) => ({ ...stage })),
    }).project(read, {}, prepared);
    expect(actual).toEqual(reference);
    expect(actual.diagnostics).toEqual([
      {
        kind: 'missing-bounds',
        passes: 1,
        stages: ['auto-layout'],
        affectedIds: [node.id],
      },
    ]);
  } finally {
    graph.destroy();
  }
});

it.each(['depth', 'role-predicate'] as const)(
  'keeps a later role %s failure inside its own stage diagnostic boundary',
  (failure) => {
    const graph = createStandaloneSceneGraph();
    try {
      const group = createTestNode('group');
      graph.addNode(group);
      const baseRead = graphGeometryRead(graph);
      const prepared = dependencies.buildGeometryNodeOrder(baseRead);
      const read = {
        ...baseRead,
        ...(failure === 'depth'
          ? {
              getParentId: (id: string): never => {
                throw new GeometryMissingBoundsError(id);
              },
            }
          : {
              getNode: (id: string) => {
                const node = baseRead.getNode(id);
                return node === undefined
                  ? undefined
                  : {
                      ...node,
                      get type(): never {
                        throw new GeometryMissingBoundsError(id);
                      },
                    };
              },
            }),
      };
      const options = { textLayoutMetrics: null };
      const actual = new SceneGeometryProjection(options).project(
        read,
        {},
        prepared,
      );
      const reference = new SceneGeometryProjection({
        ...options,
        stages: DEFAULT_GEOMETRY_STAGES.map((stage) => ({ ...stage })),
      }).project(read, {}, prepared);
      expect(actual).toEqual(reference);
      expect(actual.diagnostics).toEqual([
        {
          kind: 'missing-bounds',
          passes: 1,
          stages: ['group-resize'],
          affectedIds: [group.id],
        },
      ]);
    } finally {
      graph.destroy();
    }
  },
);

it('classifies an earlier node before reading a later node in the same role', () => {
  const graph = createStandaloneSceneGraph();
  try {
    const first = createTestNode('rect');
    const later = createTestNode('rect');
    graph.addNode(first);
    graph.addNode(later);
    const baseRead = graphGeometryRead(graph);
    const prepared = dependencies.buildGeometryNodeOrder(baseRead);
    const read = {
      ...baseRead,
      getNode: (id: string) => {
        if (id === later.id) throw new GeometryMissingBoundsError('later-read');
        const node = baseRead.getNode(id);
        return node === undefined
          ? undefined
          : {
              ...node,
              components: {
                ...node.components,
                get children(): never {
                  throw new GeometryMissingBoundsError('earlier-predicate');
                },
              },
            };
      },
    };
    const options = { textLayoutMetrics: null };
    const actual = new SceneGeometryProjection(options).project(
      read,
      {},
      prepared,
    );
    const reference = new SceneGeometryProjection({
      ...options,
      stages: DEFAULT_GEOMETRY_STAGES.map((stage) => ({ ...stage })),
    }).project(read, {}, prepared);
    expect(actual).toEqual(reference);
    expect(actual.diagnostics).toEqual([
      {
        kind: 'missing-bounds',
        passes: 1,
        stages: ['auto-layout'],
        affectedIds: [first.id, later.id, 'earlier-predicate'].sort(),
      },
    ]);
  } finally {
    graph.destroy();
  }
});

it.each([
  { direction: 'horizontal', groupSizing: 'fixed' },
  { direction: 'vertical', groupSizing: 'fixed' },
  { direction: 'horizontal', groupSizing: 'fill' },
  { direction: 'vertical', groupSizing: 'fill' },
] as const)(
  'matches ordinary stage discovery across mixed nested scopes: $direction/$groupSizing',
  ({ direction, groupSizing }) => {
    const graph = createStandaloneSceneGraph();
    try {
      const outer = createTestNode('frame', {
        transform: { width: 320, height: 180 },
        children: {
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            direction,
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
            padding: { top: 0, right: 0, bottom: 0, left: 0 },
          },
        },
      });
      graph.addNode(outer);
      const nested = createTestNode('frame', {
        children: {
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            sizing: { horizontal: 'hug', vertical: 'hug' },
          },
        },
      });
      graph.addNode(nested, outer.id);
      const group = createTestNode('group', {
        layoutChild: {
          ...DEFAULT_FLEX_ITEM_LAYOUT,
          sizing: { horizontal: groupSizing, vertical: 'fixed' },
        },
      });
      graph.addNode(group, outer.id);
      const leaf = createTestNode('rect', {
        transform: { x: 37, y: 19, width: 41, height: 23, rotation: 17 },
      });
      graph.addNode(leaf, group.id);
      for (const id of ['z', 'é']) {
        const text = createTestNode('text');
        text.id = id;
        graph.addNode(text, nested.id);
        graph.updateComponent(text.id, 'text', { autoResize: 'auto-both' });
        const doc = textSchema.nodes.doc!.create(null, [
          textSchema.nodes.paragraph!.create(null, [
            textSchema.text('x'.repeat(2000)),
          ]),
        ]);
        prosemirrorJSONToYXmlFragment(
          textSchema,
          doc.toJSON(),
          graph.getNode(id)!.components.text!.doc,
        );
      }
      graph.addNode(
        createTestNode('rect', { appearance: { visible: false } }),
        nested.id,
      );
      const absolute = createTestNode('rect', {
        layoutChild: { ...DEFAULT_FLEX_ITEM_LAYOUT, participation: 'absolute' },
        constraints: { horizontal: 'max', vertical: 'center' },
      });
      graph.addNode(absolute, outer.id);
      graph.addNode(createTestNode('rect'));
      const read = graphGeometryRead(graph);
      const previousContainerSizes = new Map([
        [outer.id, { width: 250, height: 120 }],
      ]);
      for (const options of [
        {},
        { invalidatedIds: [outer.id] },
        {
          invalidations: [
            {
              nodeId: leaf.id,
              quantity: 'intrinsic-inline' as const,
              reason: 'child-size' as const,
            },
          ],
        },
      ]) {
        const project = (ordinary: boolean) =>
          new SceneGeometryProjection({
            ...(ordinary
              ? {
                  stages: DEFAULT_GEOMETRY_STAGES.map((stage) => ({
                    ...stage,
                  })),
                }
              : {}),
            getTextLayoutMetrics: () => ({
              internFont: () => 0,
              measureText: (request) => ({
                revision: request.revision,
                logicalSize: { width: 27.25, height: 18.5 },
                firstLine: { blockSize: 18.5, baselineFromTop: 14 },
              }),
            }),
          }).project(read, { ...options, previousContainerSizes });
        expect(project(false)).toEqual(project(true));
      }
    } finally {
      graph.destroy();
    }
  },
);

it.each(['full', 'scope', 'facts'] as const)(
  'projects a %s frontier identically without constructing unused dependencies',
  (mode) => {
    const graph = createStandaloneSceneGraph();
    const compare = (left: string, right: string) =>
      left < right ? -1 : left > right ? 1 : 0;
    try {
      const frame = createTestNode('frame', {
        children: {
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            sizing: { horizontal: 'hug', vertical: 'hug' },
            distribution: { mode: 'packed', gap: 0 },
            padding: { top: 0, right: 0, bottom: 0, left: 0 },
          },
        },
      });
      frame.id = 'frame';
      graph.addNode(frame);
      for (const [index, id] of ['first', 'second'].entries()) {
        const child = createTestNode('rect', {
          transform: { x: 500 + index * 200 },
        });
        child.id = id;
        graph.addNode(child, frame.id);
      }
      const read = graphGeometryRead(graph);
      const prepared = dependencies.buildGeometryDependencyGraph(read, compare);
      const options =
        mode === 'full'
          ? {}
          : mode === 'scope'
            ? { invalidatedIds: [frame.id] }
            : {
                invalidations: [frame.id, 'first', 'second'].map((nodeId) => ({
                  nodeId,
                  quantity: 'final-transform' as const,
                  reason: 'node-change' as const,
                })),
              };
      const projection = new SceneGeometryProjection();
      const expected = projection.project(
        read,
        { ...options, maxTasks: Number.MAX_SAFE_INTEGER },
        prepared,
      );
      const expand = vi.spyOn(dependencies, 'buildGeometryDependencies');
      const build = vi.spyOn(dependencies, 'buildGeometryDependencyGraph');
      try {
        const actual = projection.project(read, options);
        expect(actual).toEqual(expected);
        expect(actual.patches.get('first')?.transform?.x).toBe(0);
        expect(actual.patches.get('second')?.transform?.x).toBe(100);
        expect(expand).not.toHaveBeenCalled();
        expect(build).not.toHaveBeenCalled();
      } finally {
        expand.mockRestore();
        build.mockRestore();
      }
    } finally {
      graph.destroy();
    }
  },
);

it('requires an indexed fact on every node before accepting a complete frontier', () => {
  const order = {
    depthByNodeId: new Map([
      ['first', 0],
      ['second', 0],
    ]),
  };
  const fact = (nodeId: string) => ({
    nodeId,
    quantity: 'final-transform' as const,
    reason: 'node-change' as const,
  });
  expect(
    dependencies.coversGeometryScope(order, [
      fact('first'),
      fact('first'),
      fact('foreign'),
    ]),
  ).toBe(false);
  expect(
    dependencies.coversGeometryScope(order, [
      fact('first'),
      fact('second'),
      fact('foreign'),
    ]),
  ).toBe(true);
});

it('uses the reachable node frontier without ordering unused quantities for a partial edit', () => {
  const graph = createStandaloneSceneGraph();
  const compare = (left: string, right: string) =>
    left < right ? -1 : left > right ? 1 : 0;
  try {
    const frame = createTestNode('frame', {
      children: {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'hug', vertical: 'hug' },
        },
      },
    });
    graph.addNode(frame);
    const first = createTestNode('rect');
    const second = createTestNode('rect');
    graph.addNode(first, frame.id);
    graph.addNode(second, frame.id);
    const unrelated = createTestNode('rect');
    graph.addNode(unrelated);
    const read = graphGeometryRead(graph);
    const prepared = dependencies.buildGeometryDependencyGraph(read, compare);
    const invalidations = [
      {
        nodeId: first.id,
        quantity: 'intrinsic-inline' as const,
        reason: 'node-change' as const,
      },
    ];
    const projection = new SceneGeometryProjection();
    const expected = projection.project(
      read,
      { invalidations, maxTasks: Number.MAX_SAFE_INTEGER },
      prepared,
    );
    const order = vi.spyOn(dependencies, 'planGeometryWorklist');
    try {
      const actual = projection.project(read, { invalidations }, prepared);
      expect(actual).toEqual(expected);
      expect(actual.patches.has(second.id)).toBe(true);
      expect(actual.patches.has(unrelated.id)).toBe(false);
      expect(order).not.toHaveBeenCalled();
    } finally {
      order.mockRestore();
    }
  } finally {
    graph.destroy();
  }
});

it('preserves the collapsed worklist order for canonically equivalent Unicode node IDs', () => {
  const graph = createStandaloneSceneGraph();
  const compare = (left: string, right: string) =>
    left < right ? -1 : left > right ? 1 : 0;
  try {
    for (const id of ['é', 'e\u0301']) {
      const node = createTestNode('rect');
      node.id = id;
      graph.addNode(node);
    }
    const index = dependencies.buildGeometryDependencies(
      graphGeometryRead(graph),
      dependencies.buildGeometryNodeOrder(graphGeometryRead(graph)),
    );
    const facts = ['e\u0301', 'é', 'e\u0301', 'foreign'].map((nodeId) => ({
      nodeId,
      quantity: 'final-transform' as const,
      reason: 'node-change' as const,
    }));
    expect([
      ...dependencies.planGeometryAffectedIds(index, facts, compare),
    ]).toEqual([
      ...new Set(
        dependencies
          .planGeometryWorklist(index, facts, compare)
          .map(({ nodeId }) => nodeId),
      ),
    ]);
  } finally {
    graph.destroy();
  }
});

it('preserves text-budget admission when a complete frontier mixes quantity-order groups', () => {
  const graph = createStandaloneSceneGraph();
  try {
    for (const id of ['é', 'e\u0301']) {
      const node = createTestNode('text');
      node.id = id;
      graph.addNode(node);
      graph.updateComponent(id, 'text', { autoResize: 'auto-both' });
      const doc = textSchema.nodes.doc!.create(null, [
        textSchema.nodes.paragraph!.create(null, [
          textSchema.text('x'.repeat(2000)),
        ]),
      ]);
      prosemirrorJSONToYXmlFragment(
        textSchema,
        doc.toJSON(),
        graph.getNode(id)!.components.text!.doc,
      );
    }
    const options = {
      invalidations: [
        {
          nodeId: 'é',
          quantity: 'allocated-inline' as const,
          reason: 'node-change' as const,
        },
        {
          nodeId: 'e\u0301',
          quantity: 'final-transform' as const,
          reason: 'node-change' as const,
        },
      ],
    };
    const read = graphGeometryRead(graph);
    const prepared = dependencies.buildGeometryDependencyGraph(read, (a, b) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    const project = (exact: boolean) =>
      new SceneGeometryProjection({
        ...(exact
          ? { stages: DEFAULT_GEOMETRY_STAGES.map((stage) => ({ ...stage })) }
          : {}),
        getTextLayoutMetrics: () => ({
          internFont: () => 0,
          measureText: (request) => ({
            revision: request.revision,
            logicalSize: { width: 20, height: 10 },
            firstLine: { blockSize: 10, baselineFromTop: 8 },
          }),
        }),
      }).project(read, options, prepared);
    const expected = project(true);
    expect(expected.patches.has('e\u0301')).toBe(true);
    expect(expected.patches.has('é')).toBe(false);
    expect(project(false)).toEqual(expected);
  } finally {
    graph.destroy();
  }
});
