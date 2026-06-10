import { describe, it, expect } from 'vitest';
import { BooleanOperationShape, computeBooleanSilhouette } from '../../src/shapes/BooleanOperationShape';
import type { BaseNode, SubPath } from '@repo/engine/nodes';

function rectChild(id: string, x: number, y: number, w: number, h: number, rotation = 0): BaseNode {
  return {
    id,
    type: 'rect',
    name: 'rect',
    parentId: 'bool_1',
    components: {
      transform: { x, y, width: w, height: h, rotation },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      fills: { fills: [] },
      strokes: { strokes: [] },
    },
  } as BaseNode;
}

function booleanNode(op: 'union' | 'subtract' | 'intersect' | 'exclude'): BaseNode {
  return {
    id: 'bool_1',
    type: 'boolean_operation',
    name: 'Boolean',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      children: { clipContent: false },
      booleanOperation: { op },
      fills: { fills: [{ paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, opacity: 1, visible: true }] },
      strokes: { strokes: [] },
    },
  } as BaseNode;
}

/** Total signed area of a set of closed subpaths (shoelace, abs). */
function totalArea(subPaths: SubPath[]): number {
  let area = 0;
  for (const sp of subPaths) {
    const v = sp.vertices;
    let a = 0;
    for (let i = 0; i < v.length; i++) {
      const p = v[i]!;
      const q = v[(i + 1) % v.length]!;
      a += p.x * q.y - q.x * p.y;
    }
    area += Math.abs(a) / 2;
  }
  return area;
}

function mockContext(children: BaseNode[]) {
  return {
    state: {
      getViewport: () => ({ x: 0, y: 0, scale: 1 }),
      getGraph: () => ({ getChildren: (_id: string) => children }),
    },
    layers: {},
    lodFlags: { showText: true, showShadows: true, solidFills: false, showContainerLabels: true },
  } as any;
}

describe('computeBooleanSilhouette', () => {
  it('returns empty for no children', () => {
    expect(computeBooleanSilhouette('union', [])).toEqual([]);
  });

  it('returns the single child silhouette (positioned) for one child', () => {
    // 50x50 rect at (10, 20) → area 2500
    const result = computeBooleanSilhouette('union', [rectChild('a', 10, 20, 50, 50)]);
    expect(result.length).toBeGreaterThan(0);
    expect(totalArea(result)).toBeCloseTo(2500, 0);
  });

  it('positions child subpaths in PARENT-local space (offset by child x/y)', () => {
    // A single child at (10, 20) — every vertex must be >= the offset.
    const result = computeBooleanSilhouette('union', [rectChild('a', 10, 20, 50, 50)]);
    const xs = result.flatMap((sp) => sp.vertices.map((v) => v.x));
    const ys = result.flatMap((sp) => sp.vertices.map((v) => v.y));
    expect(Math.min(...xs)).toBeCloseTo(10, 1);
    expect(Math.min(...ys)).toBeCloseTo(20, 1);
    expect(Math.max(...xs)).toBeCloseTo(60, 1);
    expect(Math.max(...ys)).toBeCloseTo(70, 1);
  });

  it('union of two overlapping rects has area less than the sum (overlap merged)', () => {
    // Two 100x100 rects overlapping by 50x50.
    const a = rectChild('a', 0, 0, 100, 100);
    const b = rectChild('b', 50, 50, 100, 100);
    const result = computeBooleanSilhouette('union', [a, b]);
    const area = totalArea(result);
    // sum = 20000, overlap = 2500 → union = 17500.
    expect(area).toBeCloseTo(17500, -1);
  });

  it('subtract removes the clip region from the first child', () => {
    // base 100x100 at origin, clip 50x50 at (50,50) corner → 10000 - 2500 = 7500.
    const base = rectChild('a', 0, 0, 100, 100);
    const clip = rectChild('b', 50, 50, 100, 100);
    const result = computeBooleanSilhouette('subtract', [base, clip]);
    expect(totalArea(result)).toBeCloseTo(7500, -1);
  });

  it('intersect keeps only the overlapping region', () => {
    const a = rectChild('a', 0, 0, 100, 100);
    const b = rectChild('b', 50, 50, 100, 100);
    const result = computeBooleanSilhouette('intersect', [a, b]);
    expect(totalArea(result)).toBeCloseTo(2500, -1);
  });

  it('exclude keeps the symmetric difference (sum minus 2x overlap)', () => {
    const a = rectChild('a', 0, 0, 100, 100);
    const b = rectChild('b', 50, 50, 100, 100);
    const result = computeBooleanSilhouette('exclude', [a, b]);
    // 20000 - 2*2500 = 15000.
    expect(totalArea(result)).toBeCloseTo(15000, -1);
  });
});

describe('BooleanOperationShape', () => {
  it('can be instantiated with a boolean_operation node', () => {
    const children = [rectChild('a', 0, 0, 100, 100)];
    const shape = new BooleanOperationShape(booleanNode('union'), mockContext(children));
    expect(shape).toBeDefined();
    expect(shape.container).toBeDefined();
  });

  it('initializes (draws silhouette) without error', () => {
    const children = [rectChild('a', 0, 0, 100, 100), rectChild('b', 50, 50, 100, 100)];
    const shape = new BooleanOperationShape(booleanNode('union'), mockContext(children));
    expect(() => shape.init()).not.toThrow();
  });

  it('handles a boolean node with no children without error', () => {
    const shape = new BooleanOperationShape(booleanNode('union'), mockContext([]));
    expect(() => shape.init()).not.toThrow();
  });

  it('handles each op without error', () => {
    const children = [rectChild('a', 0, 0, 100, 100), rectChild('b', 50, 50, 100, 100)];
    for (const op of ['union', 'subtract', 'intersect', 'exclude'] as const) {
      const shape = new BooleanOperationShape(booleanNode(op), mockContext(children));
      expect(() => shape.init()).not.toThrow();
    }
  });
});
