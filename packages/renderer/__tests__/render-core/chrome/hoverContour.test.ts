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
  it('carries the shape a node draws, in the space its affine puts it', () => {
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
  });

  /**
   * A path far past the wire's ceiling degrades to its box rather than to
   * nothing: still an outline, on the element the click will take, and still a
   * count the u16 on the wire can hold.
   */
  it('falls back to the box when a path is longer than the wire allows', () => {
    const huge = pathNode([ring(HOVER_CONTOUR_MAX_VERTICES + 1)], 80, 60);
    expect(
      hoverContourVertices(huge, IDENTITY_AFFINE)!.map((v) => [v.ax, v.ay]),
    ).toEqual([
      [0, 0],
      [80, 0],
      [80, 60],
      [0, 60],
    ]);

    // One vertex under the ceiling still ships its own shape.
    const large = pathNode([ring(HOVER_CONTOUR_MAX_VERTICES)], 80, 60);
    expect(hoverContourVertices(large, IDENTITY_AFFINE)).toHaveLength(
      HOVER_CONTOUR_MAX_VERTICES,
    );
  });

  /**
   * What a hover COSTS is bounded, and by a number rather than by a hope. The
   * outline is re-encoded whenever the pointer moves onto something new, so the
   * ceiling on its vertices is also the ceiling on the bytes that move — and
   * this reads it off the wire's own record size rather than restating it.
   */
  it('bounds what one hover can cost, in bytes off the wire', () => {
    const huge = pathNode([ring(HOVER_CONTOUR_MAX_VERTICES + 1)], 80, 60);
    const worst = pathNode([ring(HOVER_CONTOUR_MAX_VERTICES)], 80, 60);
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
    const cost = (node: BaseNode): number =>
      measureChrome({
        ...empty,
        hover: {
          contour: hoverContourVertices(node, IDENTITY_AFFINE)!,
          usesComponentAccent: false,
        },
      }) - measureChrome(empty);

    // 114 KiB is the worst a hover can put on the wire…
    expect(budget).toBe(114688);
    expect(cost(worst)).toBe(budget);
    // …and a path past the ceiling costs a box, not more.
    expect(cost(huge)).toBe(4 * CHROME_HOVER_VERTEX_RECORD_SIZE);
  });

  it('answers null when the geometry cannot be measured', () => {
    const broken = createTestNode('rect', {
      transform: { x: 0, y: 0, width: 40, height: 20 },
    });
    // A singular affine collapses the shape to nothing anyone could point at.
    expect(
      hoverContourVertices(broken, { a: 0, b: 0, c: 0, d: 0, tx: NaN, ty: 0 }),
    ).toBeNull();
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
