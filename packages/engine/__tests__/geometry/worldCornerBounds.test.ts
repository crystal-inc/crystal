import { afterEach, describe, expect, it } from 'vitest';
import { getNodeRotatedVisualBounds } from '../../src/geometry/bounds';
import { nodeWorldAffine } from '../../src/geometry/affine';
import {
  boundsFromPoints,
  computeCombinedBounds,
} from '../../src/geometry/transform';
import {
  getNodeWorldCornerBounds,
  getNodeWorldCorners,
} from '../../src/geometry/worldCorners';
import { createNode } from '../../src/nodes/factory';
import type { BaseNode } from '../../src/nodes/types';
import { createStandaloneSceneGraph } from '../../src/testing';

const graphs: ReturnType<typeof createStandaloneSceneGraph>[] = [];
afterEach(() => {
  for (const graph of graphs) graph.destroy();
  graphs.length = 0;
});
function view(nodes: readonly BaseNode[]) {
  const graph = createStandaloneSceneGraph();
  graphs.push(graph);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  graph.getNode = (id) => byId.get(id);
  return { graph, byId };
}
function expectSameBounds(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  id: string,
) {
  const corners = getNodeWorldCorners(graph, id);
  const actual = getNodeWorldCornerBounds(graph, id);
  if (corners === null) expect(actual).toBeNull();
  else {
    const expected = boundsFromPoints(corners);
    for (const key of ['x', 'y', 'width', 'height'] as const)
      expect(Object.is(actual![key], expected[key]), key).toBe(true);
  }
}

describe('world corner envelope', () => {
  it('preserves nested skew, reflection, missing parents and a deep chain', () => {
    const nodes: BaseNode[] = [];
    for (let i = 0; i < 500; i++) {
      const node = createNode('frame', {
        transform: {
          x: 0.137,
          y: -0.223,
          width: 97,
          height: 43,
          rotation: (i % 11) - 5,
          skew: (i % 5) - 2,
          flipHorizontal: i % 7 === 0,
        },
      });
      node.parentId = nodes.at(-1)?.id ?? null;
      nodes.push(node);
    }
    const { graph } = view(nodes);
    for (const id of [
      nodes[0]!.id,
      nodes[1]!.id,
      nodes[250]!.id,
      nodes[499]!.id,
      'missing',
    ])
      expectSameBounds(graph, id);
    nodes[0]!.parentId = 'missing-parent';
    expectSameBounds(graph, nodes[499]!.id);
  });

  it('rejects cycles after finite dimension validation, without touching padding early', () => {
    const node = createNode('rect');
    node.parentId = node.id;
    const { graph } = view([node]);
    node.components.transform.width = Infinity;
    Object.defineProperty(node.components, 'effects', {
      get() {
        throw new Error('padding must not be read');
      },
    });
    expect(getNodeWorldCornerBounds(graph, node.id)).toBeNull();
    expect(getNodeRotatedVisualBounds(graph, node.id)).toEqual({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    });
    node.components.transform.width = 10;
    expect(() => getNodeWorldCornerBounds(graph, node.id)).toThrow(
      'cycle detected',
    );
    expect(() => getNodeRotatedVisualBounds(graph, node.id)).toThrow(
      'cycle detected',
    );
  });

  it('preserves graph read order even when a reader changes a returned node', () => {
    const original = createNode('rect');
    const inner = {
      ...original,
      components: {
        ...original.components,
        transform: {
          ...original.components.transform,
          width: 1e150,
          height: 1e150,
        },
      },
    };
    const { graph } = view([original]);
    const trace: string[] = [];
    let reads = 0;
    graph.getNode = (id) => {
      trace.push(id);
      return ++reads === 1 ? inner : original;
    };
    const corners = getNodeWorldCorners(graph, original.id);
    const expectedTrace = trace.slice();
    expect(expectedTrace).toEqual([original.id, original.id]);
    trace.length = 0;
    reads = 0;
    const bounds = getNodeWorldCornerBounds(graph, original.id);
    expect(trace).toEqual(expectedTrace);
    expect(bounds).toEqual(boundsFromPoints(corners!));
    trace.length = 0;
    reads = 0;
    expect(computeCombinedBounds(graph, new Set([original.id]))).toEqual(
      bounds,
    );
    expect(trace).toEqual(expectedTrace);
  });

  it('combines zero-size points and lines while rejecting whole non-finite boxes', () => {
    const box = createNode('rect', {
      transform: { x: 10, y: 20, width: 30, height: 40 },
    });
    const point = createNode('rect', {
      transform: { x: 250, y: -300, width: 0, height: 0 },
    });
    const line = createNode('rect', {
      transform: { x: -100, y: 30, width: 0, height: 70, rotation: 37 },
    });
    const invalid = [NaN, Infinity, -Infinity].map((width) => {
      const node = createNode('rect');
      node.components.transform.width = width;
      node.parentId = node.id;
      return node;
    });
    const overflow = createNode('rect');
    overflow.components.transform = {
      x: Number.MAX_VALUE / 2,
      y: -1000,
      width: Number.MAX_VALUE,
      height: 10,
      rotation: 0,
    };
    const extremes = [-Number.MAX_VALUE, Number.MAX_VALUE].map((x) => {
      const node = createNode('rect');
      node.components.transform = { x, y: 0, width: 0, height: 0, rotation: 0 };
      return node;
    });
    const { graph } = view([
      box,
      point,
      line,
      ...invalid,
      overflow,
      ...extremes,
    ]);
    // A finite world matrix has an overflowing later corner: the entire box
    // must be rejected before its finite first corner enters the envelope.
    expect(
      Object.values(nodeWorldAffine(graph, overflow.id)).every(Number.isFinite),
    ).toBe(true);
    expect(getNodeWorldCorners(graph, overflow.id)).toBeNull();
    const rejectedIds = [
      ...invalid.map((node) => node.id),
      overflow.id,
      'missing',
    ];
    const zero = { x: 0, y: 0, width: 0, height: 0 };
    const boxBounds = { x: 10, y: 20, width: 30, height: 40 };
    for (const [selected, expected] of [
      [[], zero],
      [rejectedIds, zero],
      [[box.id, ...rejectedIds], boxBounds],
      [[...rejectedIds, box.id], boxBounds],
      [[box.id, point.id], { x: 10, y: -300, width: 240, height: 360 }],
      [
        extremes.map((node) => node.id),
        { x: -Number.MAX_VALUE, y: 0, width: Infinity, height: 0 },
      ],
    ] satisfies [string[], ReturnType<typeof computeCombinedBounds>][]) {
      expect(computeCombinedBounds(graph, new Set(selected))).toEqual(expected);
    }
    const corners = [box, point, line].flatMap(
      (node) => getNodeWorldCorners(graph, node.id) ?? [],
    );
    expect(
      computeCombinedBounds(graph, new Set([box.id, point.id, line.id])),
    ).toEqual(boundsFromPoints(corners));
  });
  it('reads the outer padding node before the inner dimensions and world matrix', () => {
    const original = createNode('rect', {
      transform: { x: 11, y: 13, width: 5, height: 7 },
    });
    const inner = {
      ...original,
      components: {
        ...original.components,
        effects: {
          effects: [{ type: 'blur' as const, visible: true, radius: 100 }],
        },
        transform: {
          ...original.components.transform,
          width: 101,
          height: 103,
        },
      },
    };
    const { graph } = view([original]);
    const trace: string[] = [];
    let reads = 0;
    graph.getNode = (id) => {
      trace.push(id);
      return ++reads === 2 ? inner : original;
    };
    Object.defineProperty(original.components, 'effects', {
      get() {
        trace.push('padding:effects');
        return { effects: [{ type: 'blur', visible: true, radius: 4 }] };
      },
    });
    const actual = getNodeRotatedVisualBounds(graph, original.id);
    expect(trace).toEqual([
      original.id,
      original.id,
      original.id,
      'padding:effects',
      'padding:effects',
    ]);
    expect(actual).toEqual({ x: 7, y: 9, width: 109, height: 111 });
  });
});
