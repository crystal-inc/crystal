import { describe, expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import { createInstanceNode, createNode } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import type { SceneGraph } from '@repo/engine/scene';
import { drain } from './_fixedFreeGeometryFixture';
import { canonical, effective, owner } from './_stagedLanding';

/**
 * A landing holding instances is prepared the same whatever its steps' budget:
 * where the run resolves the instances (one per step, or all in one step) is
 * no part of the answer. Compared with the same landing run in one step.
 */
interface Spec {
  readonly variants: readonly (readonly [number, number])[][];
  readonly instances: readonly {
    readonly variant: number;
    readonly width: number;
    readonly visible: boolean;
  }[];
}

const spec: fc.Arbitrary<Spec> = fc.record({
  variants: fc.array(
    fc.array(
      fc.tuple(
        fc.integer({ min: 1, max: 60 }),
        fc.integer({ min: 1, max: 40 }),
      ),
      { minLength: 1, maxLength: 4 },
    ),
    { minLength: 1, maxLength: 3 },
  ),
  instances: fc.array(
    fc.record({
      variant: fc.nat(2),
      width: fc.integer({ min: 4, max: 200 }),
      visible: fc.boolean(),
    }),
    { minLength: 1, maxLength: 5 },
  ),
});

function arrive(graph: SceneGraph, spec: Spec): Set<string> {
  const ids = new Set<string>();
  const add = (
    node: ReturnType<typeof createNode>,
    id: string,
    parentId: string | null,
  ) => {
    node.id = id;
    graph.addNode(node, parentId);
    ids.add(id);
  };
  const column = (extra = {}) =>
    createNode('frame', {
      transform: { x: 5, y: 5, width: 50, height: 50 },
      children: {
        clipContent: false,
        flexLayout: { ...DEFAULT_FLEX_LAYOUT, direction: 'vertical' },
      },
      ...extra,
    });
  graph.batchUpdate(() => {
    add(
      createNode('frame', {
        transform: { x: 900, y: 0, width: 400, height: 400 },
        componentSet: { defaultVariantId: 'variant.0', variantAxes: [] },
      }),
      'set',
      null,
    );
    spec.variants.forEach((children, v) => {
      add(
        column({ componentVariant: { coordinates: {} } }),
        `variant.${v}`,
        'set',
      );
      children.forEach(([width, height], i) =>
        add(
          createNode('rect', { transform: { x: 0, y: 0, width, height } }),
          `variant.${v}.${i}`,
          `variant.${v}`,
        ),
      );
    });
    add(column(), 'page', null);
    spec.instances.forEach((instance, s) => {
      add(column(), `section.${s}`, 'page');
      const node = createInstanceNode({
        transform: {
          x: 0,
          y: 0,
          width: instance.width,
          height: 10,
          rotation: 0,
        },
        componentSetId: 'set',
        variantId: `variant.${instance.variant % spec.variants.length}`,
      });
      node.components.appearance = {
        ...node.components.appearance,
        visible: instance.visible,
      };
      add(node, `instance.${s}`, `section.${s}`);
    });
  });
  return ids;
}

function land(spec: Spec, deadline: () => number) {
  const f = owner();
  const members = arrive(f.graph, spec);
  drain(f.graph);
  const port = f.system.stagedGeometry;
  let status = port.step(1, ['set', 'page'], members, deadline());
  for (let i = 0; status === 'more' && i < 100_000; i += 1)
    status = port.step(1, ['set', 'page'], members, deadline());
  return { f, status };
}

describe('staged landing holding instances', () => {
  it.prop(
    [
      spec,
      fc.constantFrom<'past' | 'tight' | 'loose'>('past', 'tight', 'loose'),
    ],
    { seed: 20261125, numRuns: 60 },
  )(
    'prepares the same whatever the step budget',
    (input, budget) => {
      const whole = land(input, () => Number.POSITIVE_INFINITY);
      const stepped = land(input, () =>
        budget === 'past'
          ? 0
          : performance.now() + (budget === 'tight' ? 0.05 : 3),
      );
      try {
        expect(stepped.status).toBe(whole.status);
        expect(canonical(stepped.f.graph)).toEqual(canonical(whole.f.graph));
        expect(effective(stepped.f)).toEqual(effective(whole.f));
      } finally {
        whole.f.close();
        stepped.f.close();
      }
    },
    60_000,
  );
});
