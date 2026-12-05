import { describe, expect, it } from 'vitest';
import { IDENTITY_AFFINE, transformAffine } from '@repo/engine/geometry';
import type { BaseNode, SubPath } from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';
import {
  HOVER_CONTOUR_MAX_VERTICES,
  HoverContourCache,
  hoverContourVertices,
} from '../../../src/render-core/chrome/hoverContour';
import { CHROME_HOVER_VERTEX_RECORD_SIZE } from '../../../src/render-core/generated/deltaLayoutV2';
import {
  measureChrome,
  type FlatChromeState,
} from '../../../src/render-core/chrome/encodeChrome';

function pathNode(subPaths: SubPath[], width = 100, height = 100): BaseNode {
  return createTestNode('path', {
    transform: { x: 0, y: 0, width, height },
    path: { subPaths, fillRule: 'nonzero' },
  });
}

function ring(count: number): SubPath {
  return {
    closed: true,
    vertices: Array.from({ length: count }, (_, index) => ({
      x: index,
      y: index % 2,
      handleIn: null,
      handleOut: null,
      vertexType: 'straight' as const,
    })),
  };
}

describe('hoverContourVertices', () => {
  it('projects a painted outline and returns null for singular geometry', () => {
    const node = createTestNode('rect', {
      transform: { x: 0, y: 0, width: 40, height: 20 },
    });
    const affine = transformAffine({
      x: 100,
      y: 50,
      width: 40,
      height: 20,
      rotation: 0,
      skew: 0,
    });

    expect(
      hoverContourVertices(node, affine)!.map((v) => [v.ax, v.ay]),
    ).toEqual([
      [100, 50],
      [140, 50],
      [140, 70],
      [100, 70],
    ]);

    // A singular affine collapses the shape to nothing anyone could point at.
    expect(
      hoverContourVertices(node, { a: 0, b: 0, c: 0, d: 0, tx: NaN, ty: 0 }),
    ).toBeNull();
  });

  /**
   * A path far past the wire's ceiling degrades to its box rather than to
   * nothing: still an outline, on the element the click will take, and still a
   * count the u16 on the wire can hold.
   */
  it('limits vertices and measured wire bytes while degrading long paths to a box', () => {
    const huge = pathNode([ring(HOVER_CONTOUR_MAX_VERTICES + 1)], 80, 60);
    const fallback = hoverContourVertices(huge, IDENTITY_AFFINE)!;
    expect(fallback.map((v) => [v.ax, v.ay])).toEqual([
      [0, 0],
      [80, 0],
      [80, 60],
      [0, 60],
    ]);

    // One vertex under the ceiling still ships its own shape.
    const large = pathNode([ring(HOVER_CONTOUR_MAX_VERTICES)], 80, 60);
    const largest = hoverContourVertices(large, IDENTITY_AFFINE)!;
    expect(largest).toHaveLength(HOVER_CONTOUR_MAX_VERTICES);

    const budget = HOVER_CONTOUR_MAX_VERTICES * CHROME_HOVER_VERTEX_RECORD_SIZE;
    const empty: FlatChromeState = {
      selection: [],
      snapLines: [],
      marquee: null,
      hover: null,
      labels: [],
      cursors: [],
      cornerHandles: [],
      pathVertices: [],
      measureLines: [],
      remoteSelections: [],
      penGuides: [],
      layoutGrids: [],
      autoLayoutMarks: [],
      componentSetOutlines: [],
      selectionColor: 0,
      componentSelectionColor: 0,
      theme: 'light',
    };
    const cost = (contour: typeof largest): number =>
      measureChrome({
        ...empty,
        hover: {
          contour,
          usesComponentAccent: false,
        },
      }) - measureChrome(empty);

    // 114 KiB is the worst a hover can put on the wire…
    expect(budget).toBe(114688);
    expect(cost(largest)).toBe(budget);
    // …and a path past the ceiling costs a box, not more.
    expect(cost(fallback)).toBe(4 * CHROME_HOVER_VERTEX_RECORD_SIZE);
  });
});

it('reuses world contours and invalidates source revisions, snapshots and effective transforms', () => {
  const cache = new HoverContourCache();
  const node = createTestNode('rect', {
    transform: { x: 0, y: 0, width: 100, height: 50 },
  });
  const first = cache.get(node, IDENTITY_AFFINE, 1);
  expect(cache.get(node, { ...IDENTITY_AFFINE }, 1)).toBe(first);
  const moved = cache.get(node, { ...IDENTITY_AFFINE, tx: 40 }, 1);
  expect(moved?.[0]?.ax).toBe(first![0]!.ax + 40);
  node.components.transform.width = 200;
  expect(cache.get(node, IDENTITY_AFFINE, 2)).toEqual(
    hoverContourVertices(node, IDENTITY_AFFINE),
  );
  const replaced = createTestNode('ellipse', {
    transform: { width: 100, height: 50 },
  });
  expect(cache.get(replaced, IDENTITY_AFFINE, 2)).toEqual(
    hoverContourVertices(replaced, IDENTITY_AFFINE),
  );
});
