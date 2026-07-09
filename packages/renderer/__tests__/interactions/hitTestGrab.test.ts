/**
 * hitTestGrab — the body grab resolver. Widens every element's hit region by
 * `GRAB_HIT_PADDING` SCREEN px (constant at any zoom) so anything is easy to
 * grab. Twin of `hitTestLabel`; both share the one `GRAB_HIT_PADDING` knob.
 * Assertions are relative to the constant so they hold whatever its value.
 */
import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { SpatialIndex, type ViewportState } from '@repo/engine/geometry';
import { reconcileSpatialIndex } from '../../src/systems/SpatialIndexSystem';
import { hitTestGrab } from '../../src/interactions/helpers/hitTestGrab';
import { GRAB_HIT_PADDING } from '../../src/config';

function setup() {
  const graph = createStandaloneSceneGraph();
  graph.addNode({ ...createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100 } }), id: 'a' });
  const spatialIndex = new SpatialIndex();
  reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));
  return { graph, spatialIndex };
}
const vp1: ViewportState = { x: 0, y: 0, scale: 1 };
const none = new Set<string>();
const RIGHT = 100; // the rect's right edge (world x)

describe('hitTestGrab — GRAB_HIT_PADDING widens the hit region', () => {
  it('a point INSIDE the element hits it', () => {
    const { graph, spatialIndex } = setup();
    expect(hitTestGrab(graph, { x: 50, y: 50 }, vp1, spatialIndex, none)).toBe('a');
  });

  it('a point just OUTSIDE the edge but within the padding still hits', () => {
    const { graph, spatialIndex } = setup();
    expect(hitTestGrab(graph, { x: RIGHT + (GRAB_HIT_PADDING - 1), y: 50 }, vp1, spatialIndex, none)).toBe('a');
  });

  it('a point beyond the padding does NOT hit', () => {
    const { graph, spatialIndex } = setup();
    expect(hitTestGrab(graph, { x: RIGHT + (GRAB_HIT_PADDING + 2), y: 50 }, vp1, spatialIndex, none)).toBeNull();
  });

  it('the padding is constant SCREEN px — its world reach halves at 2x zoom', () => {
    const { graph, spatialIndex } = setup();
    const vp2: ViewportState = { x: 0, y: 0, scale: 2 };
    const reach = GRAB_HIT_PADDING / 2; // screen px → world units at scale 2
    expect(hitTestGrab(graph, { x: RIGHT + (reach + 0.5), y: 50 }, vp2, spatialIndex, none)).toBeNull();
    expect(hitTestGrab(graph, { x: RIGHT + (reach - 0.5), y: 50 }, vp2, spatialIndex, none)).toBe('a');
  });
});
