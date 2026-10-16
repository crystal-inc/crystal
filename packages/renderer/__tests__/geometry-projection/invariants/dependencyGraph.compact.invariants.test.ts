import { it, fc } from '@fast-check/vitest';
import { expect, test } from 'vitest';
import {
  DEFAULT_FLEX_LAYOUT,
  DEFAULT_FLEX_ITEM_LAYOUT,
} from '@repo/engine/layout';
import {
  createStandaloneSceneGraph,
  createTestNode as createNode,
} from '@repo/engine/testing';
import {
  GEOMETRY_QUANTITIES,
  buildCompactGeometryDependencies,
  buildGeometryDependencies,
  buildGeometryNodeOrder,
  materializeGeometryDependencies,
  planGeometryAffectedIds,
  planGeometryWorklist,
  type GeometryInvalidationFact,
} from '../../../src/systems/sceneGeometry/dependencyGraph';
import { graphGeometryRead } from '../../../src/systems/sceneGeometry/readPlan';

const compareIds = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;
const originalQuantities = [...GEOMETRY_QUANTITIES];

test('keeps the first edge when raw ID encoding collides across dependency patterns', () => {
  const graph = createStandaloneSceneGraph();
  try {
    const first = createNode('frame');
    first.id = 'X\0reservation-inline\0Y';
    const second = createNode('frame');
    second.id = `Y\0final-transform\0${first.id}`;
    const child = createNode('rect');
    child.id = 'X';
    graph.addNode(first);
    graph.addNode(second);
    graph.addNode(child, second.id);
    const read = graphGeometryRead(graph);
    const order = buildGeometryNodeOrder(read);
    const expected = buildGeometryDependencies(read, order);
    const compact = materializeGeometryDependencies(
      buildCompactGeometryDependencies(read, order),
    );
    expect(compact).toEqual(expected);
    expect(expected.edges).toContainEqual({
      from: { nodeId: first.id, quantity: 'final-transform' },
      to: { nodeId: first.id, quantity: 'allocated-inline' },
      reason: 'container-allocation',
      backEdge: false,
    });
    expect(
      expected.edges.some(
        (edge) =>
          edge.from.nodeId === child.id &&
          edge.from.quantity === 'reservation-inline' &&
          edge.to.nodeId === second.id &&
          edge.to.quantity === 'allocated-inline',
      ),
    ).toBe(false);
  } finally {
    graph.destroy();
  }
});

const rows = fc.array(
  fc.record({
    text: fc.boolean(),
    hug: fc.boolean(),
    absolute: fc.boolean(),
    parent: fc.nat(),
    documentRank: fc.integer({ min: 0, max: 3 }),
    suffix: fc.oneof(
      fc.string({ maxLength: 8 }),
      fc.constant('\0allocated-inline\0'),
    ),
  }),
  { minLength: 1, maxLength: 25 },
);
const facts = fc.array(
  fc.record({
    node: fc.nat(),
    quantity: fc.constantFrom(...originalQuantities),
  }),
  { maxLength: 75 },
);

const borrowedArrayMethod = fc.constantFrom('map', 'push', undefined);

function captureArrayReceivers<T>(
  method: 'map' | 'push' | undefined,
  receivers: Set<unknown[]>,
  run: () => T,
): T {
  if (method === undefined) return run();
  const descriptor = Object.getOwnPropertyDescriptor(Array.prototype, method)!;
  Object.defineProperty(Array.prototype, method, {
    ...descriptor,
    value(this: unknown[], ...args: unknown[]) {
      const result = Reflect.apply(descriptor.value, this, args);
      if (this.length > 0 && this.every((item) => typeof item === 'string')) {
        receivers.add(this);
      }
      return result;
    },
  });
  try {
    return run();
  } finally {
    Object.defineProperty(Array.prototype, method, descriptor);
  }
}

it.prop([rows, facts, fc.boolean(), fc.boolean(), borrowedArrayMethod], {
  numRuns: 150,
  examples: [
    [
      Array.from({ length: 12 }, (_, index) => ({
        text: false,
        hug: false,
        absolute: false,
        parent: index % 4 === 0 ? 0 : Math.floor(index / 4),
        documentRank: 0,
        suffix: '',
      })),
      [
        { node: 4, quantity: 'intrinsic-inline' },
        { node: 8, quantity: 'allocated-inline' },
        { node: 4, quantity: 'allocated-inline' },
      ],
      false,
      true,
      'map',
    ],
  ],
})(
  'preserves captured edges and exact frontier order before and after public adjacency mutation',
  (descriptions, inputs, expose, tiedComparator, borrowedMethod) => {
    const graph = createStandaloneSceneGraph();
    try {
      const ids: string[] = [];
      const containers: string[] = [];
      descriptions.forEach((row, index) => {
        const node = createNode(
          index % 4 === 0 ? 'frame' : row.text ? 'text' : 'rect',
        );
        node.id = `n-${index}-${row.suffix}`;
        if (node.components.children) {
          node.components.children.flexLayout = {
            ...DEFAULT_FLEX_LAYOUT,
            sizing: {
              horizontal: row.hug ? 'hug' : 'fixed',
              vertical: row.hug ? 'hug' : 'fixed',
            },
          };
        }
        if (row.absolute)
          node.components.layoutChild = {
            ...DEFAULT_FLEX_ITEM_LAYOUT,
            participation: 'absolute',
          };
        graph.addNode(node, containers[row.parent % containers.length]);
        ids.push(node.id);
        if (node.components.children) containers.push(node.id);
      });
      const version = graph.getVersion();
      const read = graphGeometryRead(graph);
      const capturedOrder = buildGeometryNodeOrder(read);
      const order = {
        ...capturedOrder,
        documentOrderByNodeId: tiedComparator
          ? new Map(
              ids.map((id, index) => [id, descriptions[index]!.documentRank]),
            )
          : capturedOrder.documentOrderByNodeId,
      };
      const publicIndex = buildGeometryDependencies(read, order);
      const reads: string[] = [];
      const receivers = new Set<unknown[]>();
      const compactRead = {
        ...read,
        getNode(id: string) {
          reads.push(id);
          return read.getNode(id);
        },
      };
      const compact = captureArrayReceivers(borrowedMethod, receivers, () =>
        buildCompactGeometryDependencies(compactRead, order),
      );
      const capturedReads = reads.length;
      const invalidations: GeometryInvalidationFact[] = inputs.map((input) => ({
        nodeId: ids[input.node % ids.length]!,
        quantity: input.quantity,
        reason: 'node-change',
      }));
      const compare = tiedComparator ? () => 0 : compareIds;
      const affected = captureArrayReceivers(borrowedMethod, receivers, () => [
        ...planGeometryAffectedIds(compact, invalidations, compare),
      ]);
      const expected = [
        ...planGeometryAffectedIds(publicIndex, invalidations, compare),
      ];
      expect(affected).toEqual(expected);
      // A borrowed method may retain its receiver. Only scratch/public data
      // can escape; editing it after return must not corrupt the retained CSR.
      for (const receiver of receivers) receiver[0] = '\0mutated-csr-node';
      expect([
        ...planGeometryAffectedIds(compact, invalidations, compare),
      ]).toEqual(expected);
      expect(materializeGeometryDependencies(compact)).toEqual(publicIndex);
      // Exposure drops the private representation permanently. Mutating the
      // public map must affect the next frontier without rereading live nodes.
      if (expose) {
        Reflect.apply(Map.prototype.clear, compact.outgoing, []);
        Reflect.apply(Map.prototype.clear, publicIndex.outgoing, []);
      }
      expect([
        ...planGeometryAffectedIds(compact, invalidations, compare),
      ]).toEqual([
        ...planGeometryAffectedIds(publicIndex, invalidations, compare),
      ]);
      expect(planGeometryWorklist(compact, invalidations, compare)).toEqual(
        planGeometryWorklist(publicIndex, invalidations, compare),
      );
      expect(reads).toHaveLength(capturedReads);
      expect(graph.getVersion()).toBe(version);
    } finally {
      graph.destroy();
    }
  },
);

it.prop([fc.subarray(originalQuantities), fc.boolean()], { numRuns: 40 })(
  'private addresses survive an exported vocabulary alias before or after capture',
  (vocabulary, beforeCapture) => {
    const graph = createStandaloneSceneGraph();
    try {
      const frame = createNode('frame');
      const text = createNode('text');
      graph.addNode(frame);
      graph.addNode(text, frame.id);
      const read = graphGeometryRead(graph);
      const order = buildGeometryNodeOrder(read);
      const replaceVocabulary = () =>
        Reflect.apply(Array.prototype.splice, GEOMETRY_QUANTITIES, [
          0,
          GEOMETRY_QUANTITIES.length,
          ...vocabulary,
        ]);
      if (beforeCapture) replaceVocabulary();
      const publicIndex = buildGeometryDependencies(read, order);
      const compact = buildCompactGeometryDependencies(read, order);
      if (!beforeCapture) replaceVocabulary();
      const invalidations: GeometryInvalidationFact[] = [
        {
          nodeId: text.id,
          quantity: 'intrinsic-inline',
          reason: 'node-change',
        },
      ];
      expect([
        ...planGeometryAffectedIds(compact, invalidations, compareIds),
      ]).toEqual([
        ...planGeometryAffectedIds(publicIndex, invalidations, compareIds),
      ]);
      expect(materializeGeometryDependencies(compact)).toEqual(publicIndex);
    } finally {
      Reflect.apply(Array.prototype.splice, GEOMETRY_QUANTITIES, [
        0,
        GEOMETRY_QUANTITIES.length,
        ...originalQuantities,
      ]);
      graph.destroy();
    }
  },
);
