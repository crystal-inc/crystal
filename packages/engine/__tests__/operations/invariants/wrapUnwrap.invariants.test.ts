import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { unwrapContainer, wrapInContainer } from '@repo/engine/operations';
import type { SceneGraphLike } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type { Point } from '@repo/engine/geometry';
import {
  PIXEL_SNAP_TOLERANCE,
  expectSamePoints,
  worldCorners,
} from '../_worldPlacement';

/**
 * Wrapping and unwrapping are structural edits: nothing on screen may move,
 * turn or change stacking. World corners come from the composed chain
 * (`worldCorners`), never from the operations' own helpers.
 */

const angle = fc.oneof(fc.constant(0), fc.integer({ min: -179, max: 179 }));

const boxArb = fc.record({
  x: fc.integer({ min: -300, max: 300 }),
  y: fc.integer({ min: -300, max: 300 }),
  width: fc.integer({ min: 1, max: 200 }),
  height: fc.integer({ min: 1, max: 200 }),
  rotation: angle,
});

const scenarioArb = fc.record({
  // The frame the container lives in (null: the page root).
  outer: fc.option(boxArb, { nil: null }),
  container: boxArb,
  containerType: fc.constantFrom<'frame' | 'group'>('frame', 'group'),
  children: fc.array(boxArb, { minLength: 1, maxLength: 4 }),
  siblingsBefore: fc.integer({ min: 0, max: 3 }),
  siblingsAfter: fc.integer({ min: 0, max: 3 }),
});

type Scenario = typeof scenarioArb extends fc.Arbitrary<infer T> ? T : never;

function rect(id: string, transform: Partial<Scenario['container']> = {}) {
  return { ...createNode('rect', { transform }), id };
}

function build(s: Scenario) {
  const graph = createStandaloneSceneGraph();
  let parentId: string | null = null;
  if (s.outer) {
    graph.addNode({
      ...createNode('frame', { transform: s.outer }),
      id: 'outer',
    });
    parentId = 'outer';
  }
  for (let i = 0; i < s.siblingsBefore; i++)
    graph.addNode(rect(`before${i}`), parentId);
  graph.addNode(
    { ...createNode(s.containerType, { transform: s.container }), id: 'c' },
    parentId,
  );
  const childIds = s.children.map((box, i) => {
    graph.addNode(rect(`child${i}`, box), 'c');
    return `child${i}`;
  });
  for (let i = 0; i < s.siblingsAfter; i++)
    graph.addNode(rect(`after${i}`), parentId);
  return { graph, parentId, childIds };
}

function cornersOf(graph: SceneGraphLike, ids: readonly string[]) {
  return new Map<string, Point[]>(
    ids.map((id) => [id, worldCorners(graph, id)]),
  );
}

/**
 * The child's exact position after the unwrap is (-96.5, 55.5): both axes snap
 * by exactly half a unit, so its corners move by the whole snap tolerance.
 */
const HALF_UNIT_SNAP_ON_BOTH_AXES: Scenario = {
  outer: null,
  container: { x: 0, y: 0, width: 4, height: 156, rotation: -90 },
  containerType: 'frame',
  children: [{ x: 0, y: 0, width: 45, height: 4, rotation: -105 }],
  siblingsBefore: 0,
  siblingsAfter: 0,
};

describe('unwrapContainer invariants', () => {
  it.prop([scenarioArb, fc.boolean()], {
    examples: [[HALF_UNIT_SNAP_ON_BOTH_AXES, false]],
  })(
    'keeps every child’s world corners and puts the children in the container’s slot, in order',
    (scenario, batched) => {
      const { graph, parentId, childIds } = build(scenario);
      const before = cornersOf(graph, childIds);
      const order = graph.getChildIds(parentId);
      const slot = order.indexOf('c');
      const expectedOrder = [
        ...order.slice(0, slot),
        ...childIds,
        ...order.slice(slot + 1),
      ];

      if (batched) graph.batchUpdate(() => unwrapContainer(graph, 'c'));
      else unwrapContainer(graph, 'c');

      expect(graph.getNode('c')).toBeUndefined();
      expect([...graph.getChildIds(parentId)]).toEqual(expectedOrder);
      for (const id of childIds) {
        expectSamePoints(
          worldCorners(graph, id),
          before.get(id)!,
          PIXEL_SNAP_TOLERANCE,
        );
      }
    },
  );
});

const looseLayerArb = fc.record({
  // Each selected layer sits in its own (possibly rotated) frame, or at root.
  parent: fc.option(boxArb, { nil: null }),
  box: boxArb,
});

describe('wrapInContainer invariants', () => {
  it.prop([fc.array(looseLayerArb, { minLength: 1, maxLength: 4 })])(
    'keeps every wrapped layer’s world corners, from any parent',
    (layers) => {
      const graph = createStandaloneSceneGraph();
      const ids = layers.map((layer, i) => {
        let parentId: string | null = null;
        if (layer.parent) {
          graph.addNode({
            ...createNode('frame', { transform: layer.parent }),
            id: `p${i}`,
          });
          parentId = `p${i}`;
        }
        graph.addNode(rect(`n${i}`, layer.box), parentId);
        return `n${i}`;
      });
      const before = cornersOf(graph, ids);

      const wrapper = wrapInContainer(graph, ids, 'frame');

      expect(wrapper).not.toBeNull();
      for (const id of ids) {
        expect(graph.getNode(id)!.parentId).toBe(wrapper);
        expectSamePoints(worldCorners(graph, id), before.get(id)!, 1e-6);
      }
    },
  );

  it.prop([
    scenarioArb,
    fc.integer({ min: 0, max: 3 }),
    fc.integer({ min: 1, max: 4 }),
  ])(
    'unwrap(wrap(run)) restores the world corners and the sibling order of a contiguous run',
    (scenario, from, length) => {
      // Reuse the container's children as the siblings to wrap.
      const { graph, childIds } = build(scenario);
      const start = Math.min(from, childIds.length - 1);
      const run = childIds.slice(start, start + length);
      const order = [...graph.getChildIds('c')];
      const before = cornersOf(graph, childIds);

      const wrapper = wrapInContainer(graph, run, 'group');
      expect(wrapper).not.toBeNull();
      for (const id of run) {
        expectSamePoints(worldCorners(graph, id), before.get(id)!, 1e-6);
      }

      unwrapContainer(graph, wrapper!);

      expect([...graph.getChildIds('c')]).toEqual(order);
      for (const id of childIds) {
        expectSamePoints(
          worldCorners(graph, id),
          before.get(id)!,
          PIXEL_SNAP_TOLERANCE,
        );
      }
    },
  );
});
