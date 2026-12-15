import { describe, expect, it } from 'vitest';
import { createNode } from '../../src/nodes';
import { createStandaloneSceneGraph } from '../../src/testing';
import {
  PLACE_RIGHT_GAP,
  placeRightOfContent,
} from '../../src/geometry/placeRightOfContent';

describe('placeRightOfContent', () => {
  it('starts at the origin on an empty page', () => {
    expect(placeRightOfContent(createStandaloneSceneGraph())).toEqual({
      x: 0,
      y: 0,
    });
  });

  it('centres content of a known size on the origin of an empty page', () => {
    expect(
      placeRightOfContent(createStandaloneSceneGraph(), {
        width: 1440,
        height: 3600,
      }),
    ).toEqual({ x: -720, y: -1800 });
  });

  it('lands right of the rightmost root, aligned with the topmost root', () => {
    const g = createStandaloneSceneGraph();
    g.addNode(
      createNode('rect', {
        transform: { x: 10, y: 50, width: 100, height: 20 },
      }),
    );
    g.addNode(
      createNode('frame', {
        transform: { x: 300, y: -20, width: 200, height: 80 },
      }),
    );
    expect(placeRightOfContent(g)).toEqual({
      x: 500 + PLACE_RIGHT_GAP,
      y: -20,
    });
  });

  it('measures only the roots named as content', () => {
    const g = createStandaloneSceneGraph();
    const kept = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100 },
    });
    g.addNode(kept);
    g.addNode(
      createNode('rect', {
        transform: { x: 5000, y: 5000, width: 100, height: 100 },
      }),
    );
    expect(placeRightOfContent(g, undefined, [kept.id])).toEqual({
      x: 100 + PLACE_RIGHT_GAP,
      y: 0,
    });
    expect(placeRightOfContent(g, { width: 40, height: 20 }, [])).toEqual({
      x: -20,
      y: -10,
    });
  });

  it('measures what a root draws: its rotated box', () => {
    const g = createStandaloneSceneGraph();
    // A 100×100 square turned 90° about its centre covers the same square.
    // Turned 45°, it reaches 50·√2 out from its centre (50, 50) each way.
    g.addNode(
      createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 45 },
      }),
    );
    const reach = 50 * Math.SQRT2;
    const placed = placeRightOfContent(g);
    expect(placed.x).toBeCloseTo(50 + reach + PLACE_RIGHT_GAP, 6);
    expect(placed.y).toBeCloseTo(50 - reach, 6);
  });
});
