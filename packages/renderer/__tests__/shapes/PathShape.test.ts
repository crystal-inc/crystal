import { describe, it, expect } from 'vitest';
import { PathShape, hasOverlappingNonNestedSubPaths } from '../../src/shapes/PathShape';
import type { BaseNode, PathVertex, SubPath } from '@repo/engine/nodes';

function makePathNode(subPaths: SubPath[]): BaseNode {
  return {
    id: 'path_1',
    type: 'path',
    name: 'path',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      path: { subPaths, fillRule: 'nonzero' },
      fills: { fills: [] },
      strokes: { strokes: [{ paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, width: 1, opacity: 1, position: 'center', visible: true }] },
      effects: { effects: [] },
    },
  } as BaseNode;
}

function straightVertex(x: number, y: number): PathVertex {
  return { x, y, handleIn: null, handleOut: null, vertexType: 'straight' };
}

function curvedVertex(x: number, y: number, hInX: number, hInY: number, hOutX: number, hOutY: number): PathVertex {
  return { x, y, handleIn: { x: hInX, y: hInY }, handleOut: { x: hOutX, y: hOutY }, vertexType: 'mirrored' };
}

describe('PathShape', () => {
  const mockContext = {
    state: { getViewport: () => ({ x: 0, y: 0, scale: 1 }) },
    layers: {},
    lodFlags: { showText: true, showShadows: true, solidFills: false, showContainerLabels: true },
  } as any;

  it('can be instantiated with a path node', () => {
    const node = makePathNode([]);
    const shape = new PathShape(node, mockContext);
    expect(shape).toBeDefined();
    expect(shape.container).toBeDefined();
  });

  it('handles empty subPaths without error', () => {
    const node = makePathNode([]);
    const shape = new PathShape(node, mockContext);
    expect(() => shape.init()).not.toThrow();
  });

  it('handles subPath with straight vertices', () => {
    const node = makePathNode([{
      vertices: [straightVertex(0, 0), straightVertex(50, 50), straightVertex(100, 0)],
      closed: true,
    }]);
    const shape = new PathShape(node, mockContext);
    expect(() => shape.init()).not.toThrow();
  });

  it('handles subPath with curved vertices', () => {
    const node = makePathNode([{
      vertices: [
        curvedVertex(0, 50, 0, -27, 0, 27),
        curvedVertex(50, 100, -27, 0, 27, 0),
        curvedVertex(100, 50, 0, 27, 0, -27),
        curvedVertex(50, 0, 27, 0, -27, 0),
      ],
      closed: true,
    }]);
    const shape = new PathShape(node, mockContext);
    expect(() => shape.init()).not.toThrow();
  });

  it('handles multiple subPaths (compound path)', () => {
    const outer = { vertices: [straightVertex(0, 0), straightVertex(100, 0), straightVertex(100, 100), straightVertex(0, 100)], closed: true };
    const inner = { vertices: [straightVertex(25, 25), straightVertex(75, 25), straightVertex(75, 75), straightVertex(25, 75)], closed: true };
    const node = makePathNode([outer, inner]);
    const shape = new PathShape(node, mockContext);
    expect(() => shape.init()).not.toThrow();
  });
});

function rect(x: number, y: number, w: number, h: number): SubPath {
  return {
    vertices: [
      straightVertex(x, y),
      straightVertex(x + w, y),
      straightVertex(x + w, y + h),
      straightVertex(x, y + h),
    ],
    closed: true,
  };
}

describe('hasOverlappingNonNestedSubPaths', () => {
  it('false for a single subpath', () => {
    expect(hasOverlappingNonNestedSubPaths([rect(0, 0, 10, 10)])).toBe(false);
  });

  it('false for disjoint subpaths', () => {
    expect(hasOverlappingNonNestedSubPaths([
      rect(0, 0, 10, 10),
      rect(100, 100, 10, 10),
    ])).toBe(false);
  });

  it('false for fully-nested subpaths (outer + cutout topology)', () => {
    // Larger outer, smaller inside it — typical icon cutout. checkForHoles
    // handles this case without needing XOR.
    expect(hasOverlappingNonNestedSubPaths([
      rect(0, 0, 100, 100),
      rect(20, 20, 60, 60),
    ])).toBe(false);
  });

  it('false when bboxes touch but do not overlap', () => {
    expect(hasOverlappingNonNestedSubPaths([
      rect(0, 0, 10, 10),
      rect(10, 0, 10, 10),
    ])).toBe(false);
  });

  it('true for overlapping-but-not-nested subpaths', () => {
    // Two squares with shared interior — fill-rule=evenodd needs XOR here
    // because PixiJS checkForHoles only detects containment, not overlap.
    expect(hasOverlappingNonNestedSubPaths([
      rect(0, 0, 20, 20),
      rect(10, 10, 20, 20),
    ])).toBe(true);
  });

  it('true if any pair anywhere in the list overlaps non-nestedly', () => {
    expect(hasOverlappingNonNestedSubPaths([
      rect(0, 0, 100, 100),
      rect(20, 20, 30, 30),
      rect(50, 50, 100, 100),
    ])).toBe(true);
  });

  it('detects bezier-handle overlap even when anchor-only bboxes would miss it', () => {
    // A 2-vertex closed cubic with anchors at (0, 5)→(0, -5) but handles
    // fanning right to ~(10, 5) / ~(10, -5) — the curve bulges into x>0
    // even though both anchors sit on x=0. Anchor-only bbox would say
    // width=0 → no overlap with a rect at x in [3,8]. Handle-aware bbox
    // (used after the Copilot fix) catches the actual curve extent.
    const curveBulgingRight: SubPath = {
      vertices: [
        { x: 0, y: 5, handleIn: null, handleOut: { x: 10, y: 0 }, vertexType: 'asymmetric' },
        { x: 0, y: -5, handleIn: { x: 10, y: 0 }, handleOut: null, vertexType: 'asymmetric' },
      ],
      closed: true,
    };
    const overlapRect = rect(3, -10, 5, 20); // x in [3, 8], y in [-10, 10]
    expect(hasOverlappingNonNestedSubPaths([curveBulgingRight, overlapRect])).toBe(true);
  });

  it('handle-aware bbox does not produce false positives for disjoint curves', () => {
    // Same curve but the rect sits further right than the curve's handle
    // extent (anchors at x=0, handles to x=10 max → curve bbox x in [0, 10]).
    // A rect at x in [15, 25] doesn't overlap.
    const curveBulgingRight: SubPath = {
      vertices: [
        { x: 0, y: 5, handleIn: null, handleOut: { x: 10, y: 0 }, vertexType: 'asymmetric' },
        { x: 0, y: -5, handleIn: { x: 10, y: 0 }, handleOut: null, vertexType: 'asymmetric' },
      ],
      closed: true,
    };
    const farRect = rect(15, -10, 10, 20);
    expect(hasOverlappingNonNestedSubPaths([curveBulgingRight, farRect])).toBe(false);
  });
});
