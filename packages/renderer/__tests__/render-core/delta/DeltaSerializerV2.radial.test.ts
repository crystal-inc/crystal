import { uniformValue } from '@repo/shared';
import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { buildRadialContour } from '@repo/engine/geometry';
import { solidFill } from '@repo/paint';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import { DecodedPoolV2, applyDeltaV2ToPool } from './_deltaDecodeV2';

/**
 * Task 4.3 — polygon / star nodes transport their DERIVED radial contour through
 * the EXISTING path section, tagged with their own wire kind (polygon 13 / star
 * 14). The engine owns the geometry (`buildRadialContour`); the serializer must
 * NOT re-derive vertices — it emits exactly the engine's canonical contour so
 * the Rust render, hit-test and SVG export all trace the same outline.
 */

/** Serialize `graph` as a bulk and decode it back into a mirror pool. */
function roundTrip(graph: ReturnType<typeof createStandaloneSceneGraph>): DecodedPoolV2 {
  const buf = new DeltaSerializerV2(graph, new LocalScene(graph)).serializeBulk();
  const pool = new DecodedPoolV2();
  applyDeltaV2ToPool(pool, buf);
  return pool;
}

describe('DeltaSerializerV2 — radial (polygon / star) path transport', () => {
  it('serializes a polygon as kind=polygon with its derived contour in the path section', () => {
    const g = createStandaloneSceneGraph();
    const polygon = createNode('polygon', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      radialShape: { pointCount: 5 },
      fills: { fills: [solidFill({ r: 1, g: 0, b: 0, a: 1 }, { opacity: 1 })] },
    });
    g.addNode(polygon, null);

    const shape = roundTrip(g).get(1);
    expect(shape).toBeDefined();
    expect(shape!.kind).toBe('polygon');
    expect(shape!.path).not.toBeNull();

    const expected = buildRadialContour({ pointCount: 5, width: 100, height: 100 });
    expect(expected).not.toBeNull();
    const sub = shape!.path!.subPaths;
    expect(sub).toHaveLength(1);
    expect(sub[0]!.closed).toBe(true);
    // 5 sharp outer vertices — exactly the kernel's contour, not a re-derivation.
    expect(sub[0]!.vertices).toHaveLength(expected!.vertices.length);
    sub[0]!.vertices.forEach((v, i) => {
      expect(v.x).toBeCloseTo(expected!.vertices[i]!.x, 4);
      expect(v.y).toBeCloseTo(expected!.vertices[i]!.y, 4);
    });
    // top-facing: the first vertex sits at the top-center of the box.
    expect(sub[0]!.vertices[0]!.x).toBeCloseTo(50, 4);
    expect(sub[0]!.vertices[0]!.y).toBeCloseTo(0, 4);
  });

  it('serializes a star as kind=star with 2×pointCount contour vertices', () => {
    const g = createStandaloneSceneGraph();
    const star = createNode('star', {
      transform: { x: 0, y: 0, width: 120, height: 80, rotation: 0 },
      radialShape: { pointCount: 5, innerRatio: 0.382 },
      fills: { fills: [solidFill({ r: 0, g: 0, b: 1, a: 1 }, { opacity: 1 })] },
    });
    g.addNode(star, null);

    const shape = roundTrip(g).get(1);
    expect(shape!.kind).toBe('star');
    expect(shape!.path).not.toBeNull();
    const expected = buildRadialContour({
      pointCount: 5,
      innerRatio: 0.382,
      width: 120,
      height: 80,
    });
    expect(shape!.path!.subPaths[0]!.vertices).toHaveLength(expected!.vertices.length);
    expect(shape!.path!.subPaths[0]!.vertices).toHaveLength(10);
  });

  it('bakes corner radius + smoothing INTO the transported contour (rounded → bezier handles)', () => {
    const g = createStandaloneSceneGraph();
    const polygon = createNode('polygon', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      radialShape: { pointCount: 4 },
      cornerRadius: { cornerRadius: uniformValue(12) },
      cornerSmoothing: { cornerSmoothing: 0.6 },
      fills: { fills: [solidFill({ r: 0, g: 1, b: 0, a: 1 }, { opacity: 1 })] },
    });
    g.addNode(polygon, null);

    const shape = roundTrip(g).get(1);
    const expected = buildRadialContour({
      pointCount: 4,
      width: 100,
      height: 100,
      cornerRadius: 12,
      cornerSmoothing: 0.6,
    });
    // Each rounded corner becomes two tangent anchors → 2×pointCount vertices.
    expect(shape!.path!.subPaths[0]!.vertices).toHaveLength(expected!.vertices.length);
    expect(shape!.path!.subPaths[0]!.vertices.length).toBe(8);
    // At least one vertex carries a bezier handle (the rounding rode the wire).
    expect(shape!.path!.subPaths[0]!.vertices.some((v) => v.handleIn !== null || v.handleOut !== null)).toBe(true);
  });

  it('reflects a transform (width/height) change in the transported contour', () => {
    const g = createStandaloneSceneGraph();
    const polygon = createNode('polygon', {
      transform: { x: 0, y: 0, width: 200, height: 60, rotation: 0 },
      radialShape: { pointCount: 3 },
      fills: { fills: [solidFill({ r: 1, g: 1, b: 0, a: 1 }, { opacity: 1 })] },
    });
    g.addNode(polygon, null);

    const shape = roundTrip(g).get(1);
    const expected = buildRadialContour({ pointCount: 3, width: 200, height: 60 });
    const verts = shape!.path!.subPaths[0]!.vertices;
    expect(verts).toHaveLength(expected!.vertices.length);
    // Top-center at half of the (wider) box width.
    expect(verts[0]!.x).toBeCloseTo(100, 4);
    expect(verts[0]!.y).toBeCloseTo(0, 4);
  });
});
