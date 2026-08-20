import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode, cloneNode } from '@repo/engine/nodes';

/**
 * Parametric `polygon` / `star` nodes carry a `radialShape` component
 * (`{ pointCount, innerRatio? }`). The contour is DERIVED from those params, so
 * the params ARE the shape's identity — every native serializer must preserve
 * them exactly.
 *
 * This pins the two canonical Crystal round-trips that a designer relies on:
 *   - native document persistence — the CRDT `SceneGraph` write → read cycle;
 *   - clipboard copy/paste + duplicate — the `cloneNode` deep copy.
 *
 * Neither path may lose or mutate a single radial param (that is what makes a
 * polygon/star round-trip losslessly inside Crystal, before any interchange
 * format enters the picture).
 */
describe('radial shape — native doc + clipboard round-trip', () => {
  it('preserves a polygon’s radialShape through the CRDT SceneGraph (native doc)', () => {
    const graph = createStandaloneSceneGraph();
    const polygon = createNode('polygon', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, radialShape: { pointCount: 7 } });
    graph.addNode(polygon);

    const read = graph.getNode(polygon.id);
    expect(read?.type).toBe('polygon');
    expect(read?.components.radialShape).toEqual({ pointCount: 7 });
    // A polygon has NO inner ratio — the absence must survive too (⇒ not a star).
    expect(read?.components.radialShape?.innerRatio).toBeUndefined();
  });

  it('preserves a star’s radialShape (pointCount + innerRatio) through the CRDT SceneGraph', () => {
    const graph = createStandaloneSceneGraph();
    const star = createNode('star', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, radialShape: { pointCount: 9, innerRatio: 0.3 } });
    graph.addNode(star);

    const read = graph.getNode(star.id);
    expect(read?.type).toBe('star');
    expect(read?.components.radialShape).toEqual({ pointCount: 9, innerRatio: 0.3 });
  });

  it('round-trips an updated radialShape param through updateComponent', () => {
    const graph = createStandaloneSceneGraph();
    const star = createNode('star', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, radialShape: { pointCount: 5, innerRatio: 0.382 } });
    graph.addNode(star);

    graph.updateComponent(star.id, 'radialShape', { pointCount: 12 });

    expect(graph.getNode(star.id)?.components.radialShape).toEqual({
      pointCount: 12,
      innerRatio: 0.382,
    });
  });

  it('preserves radialShape through cloneNode (clipboard / duplicate) as a distinct object', () => {
    const star = createNode('star', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, radialShape: { pointCount: 6, innerRatio: 0.45 } });
    const clone = cloneNode(star, 'variant');

    expect(clone.components.radialShape).toEqual({ pointCount: 6, innerRatio: 0.45 });
    // Deep copy — mutating the clone must not touch the source (no shared ref).
    expect(clone.components.radialShape).not.toBe(star.components.radialShape);
    clone.components.radialShape!.pointCount = 3;
    expect(star.components.radialShape?.pointCount).toBe(6);
  });
});
