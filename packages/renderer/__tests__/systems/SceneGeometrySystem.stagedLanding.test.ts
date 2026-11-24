import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  createInstanceNode,
  createNode,
  type BaseNode,
} from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import type { SceneGraph } from '@repo/engine/scene';
import { allDirty, drain } from './invariants/_fixedFreeGeometryFixture';
import {
  canonical,
  effective,
  owner,
  settle,
} from './invariants/_stagedLanding';

/**
 * A landing holding a component set and flex sections that place instances of
 * it: the instances' boxes come from the set, so what reads them stays
 * private (as on the ordinary path) while the rest is published. The landing
 * publishes what the ordinary path publishes, and its private boxes are those
 * of the same document opened afresh: the ordinary path keeps an instance at
 * the source size it first read until something re-solves it.
 */
function arrive(graph: SceneGraph): string[] {
  const nodes: BaseNode[] = [];
  const add = (node: BaseNode, id: string, parentId: string | null) => {
    node.id = id;
    graph.addNode(node, parentId);
    nodes.push(node);
  };
  const flex = (direction: 'horizontal' | 'vertical', extra = {}) =>
    createNode('frame', {
      transform: { x: 5, y: 5, width: 50, height: 50 },
      children: {
        clipContent: false,
        flexLayout: { ...DEFAULT_FLEX_LAYOUT, direction },
      },
      ...extra,
    });
  graph.batchUpdate(() => {
    add(
      createNode('frame', {
        transform: { x: 900, y: 0, width: 400, height: 400 },
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      'set',
      null,
    );
    add(
      flex('vertical', { componentVariant: { coordinates: {} } }),
      'variant',
      'set',
    );
    for (let i = 0; i < 4; i += 1)
      add(
        createNode('rect', { transform: { x: 0, y: 0, width: 20, height: 7 } }),
        `variant.${i}`,
        'variant',
      );
    add(flex('vertical'), 'page', null);
    for (let s = 0; s < 5; s += 1) {
      add(flex('horizontal'), `section.${s}`, 'page');
      add(
        createInstanceNode({
          transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
          componentSetId: 'set',
          variantId: 'variant',
        }),
        `instance.${s}`,
        `section.${s}`,
      );
      add(
        createNode('rect', {
          transform: { x: 0, y: 0, width: 30, height: 30 },
        }),
        `rect.${s}`,
        `section.${s}`,
      );
    }
  });
  return nodes.map(({ id }) => id);
}

describe('a staged landing holding component sets', () => {
  it('settles its sets and instances where the ordinary path does', () => {
    const staged = owner();
    const reference = owner();
    try {
      arrive(reference.graph);
      settle(reference, drain(reference.graph));
      // The same document opened afresh: settled with no history behind it.
      const fresh = owner(Y.encodeStateAsUpdate(reference.doc));
      for (let frame = 0; frame < 3; frame += 1) {
        fresh.system.update(allDirty());
        drain(fresh.graph);
      }

      const members = arrive(staged.graph);
      drain(staged.graph);
      const port = staged.system.stagedGeometry;
      const set = new Set(members);
      let status = port.step(1, ['set', 'page'], set, 0);
      for (let i = 0; status === 'more' && i < 100_000; i += 1)
        status = port.step(1, ['set', 'page'], set, 0);
      expect(status).toBe('done');
      settle(staged, drain(staged.graph));

      expect(canonical(staged.graph)).toEqual(canonical(reference.graph));
      expect(effective(staged)).toEqual(effective(fresh));
      fresh.close();
      // Something stayed private: the instance-read boxes.
      expect(effective(staged)).not.toEqual(canonical(staged.graph));
    } finally {
      staged.close();
      reference.close();
    }
  });
});
