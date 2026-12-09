import { expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import { createNode } from '../../../src/nodes';
import { getNodeRotatedVisualBounds } from '../../../src/geometry';
import { getPrimaryContent, getVisibleContentBounds } from '../../../src/scene';
import { createStandaloneSceneGraph } from '../../../src/testing';

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const rect: fc.Arbitrary<Rect> = fc.record({
  x: fc.integer({ min: -100_000, max: 100_000 }),
  y: fc.integer({ min: -100_000, max: 100_000 }),
  width: fc.integer({ min: 1, max: 5_000 }),
  height: fc.integer({ min: 1, max: 5_000 }),
});

function pageOf(rects: readonly Rect[]) {
  const graph = createStandaloneSceneGraph();
  const ids = rects.map((transform) => {
    const node = createNode('rect', {
      transform: { ...transform, rotation: 0 },
    });
    graph.addNode(node);
    return node.id;
  });
  return { graph, ids };
}

function contains(outer: Rect, inner: Rect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

it.prop([fc.array(rect, { minLength: 1, maxLength: 40 })])(
  'the primary bounds lie inside the visible content bounds',
  (rects) => {
    const { graph } = pageOf(rects);
    const primary = getPrimaryContent(graph)!;
    expect(contains(getVisibleContentBounds(graph)!, primary.bounds)).toBe(
      true,
    );
  },
);

it.prop([
  fc
    .array(rect, { minLength: 1, maxLength: 40 })
    .chain((rects) =>
      fc.tuple(
        fc.constant(rects),
        fc.shuffledSubarray(rects, { minLength: rects.length }),
      ),
    ),
])('the result does not depend on insertion order', ([rects, shuffled]) => {
  const first = pageOf(rects);
  const second = pageOf(shuffled);
  const a = getPrimaryContent(first.graph)!;
  const b = getPrimaryContent(second.graph)!;
  expect(b.bounds).toEqual(a.bounds);
  const rectsOf = (
    ids: readonly string[],
    page: typeof first,
    source: readonly Rect[],
  ) =>
    ids
      .map((id) => source[page.ids.indexOf(id)]!)
      .map((r) => `${r.x},${r.y},${r.width},${r.height}`)
      .sort();
  expect(rectsOf(b.rootIds, second, shuffled)).toEqual(
    rectsOf(a.rootIds, first, rects),
  );
});

it.prop([rect])('a one-unit page is framed on that unit', (only) => {
  const { graph, ids } = pageOf([only]);
  expect(getPrimaryContent(graph)).toEqual({
    bounds: getNodeRotatedVisualBounds(graph, ids[0]!),
    rootIds: ids,
  });
});
