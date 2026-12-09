import { describe, expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import { createNode } from '@repo/engine/nodes';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import type { SceneGraph } from '@repo/engine/scene';
import { allDirty, drain } from './_fixedFreeGeometryFixture';
import { canonical, effective, owner, settle } from './_stagedLanding';
import { createStagingHarness } from '../../core/arrivalStaging/_stagingHarness';
import { canonicalDump, fullBulkDump } from '../../render-core/delta/_poolDump';

/**
 * A landing's geometry prepared in suspended steps (`core/arrivalStaging`)
 * lands exactly where the ordinary path settles the same arrival: the same
 * canonical boxes, nothing kept private, and nothing left for a later frame
 * to project (no echo). Trees arrive without their layout, as imports do.
 */
type Sizing = 'fixed' | 'hug' | 'fill';
interface Spec {
  readonly direction: 'horizontal' | 'vertical';
  readonly sizing: readonly ['fixed' | 'hug', 'fixed' | 'hug'];
  readonly item: readonly [Sizing, Sizing];
  readonly flex: boolean;
  readonly gap: number;
  readonly padding: number;
  readonly width: number;
  readonly height: number;
  readonly children: readonly Spec[];
}

const sizing = fc.constantFrom<Sizing>('fixed', 'hug', 'fill');
const spec: fc.Memo<Spec> = fc.memo((depth) =>
  fc.record({
    direction: fc.constantFrom('horizontal', 'vertical'),
    sizing: fc.tuple(
      fc.constantFrom('fixed', 'hug'),
      fc.constantFrom('fixed', 'hug'),
    ),
    item: fc.tuple(sizing, sizing),
    flex: fc.boolean(),
    gap: fc.integer({ min: 0, max: 24 }),
    padding: fc.integer({ min: 0, max: 16 }),
    width: fc.integer({ min: 10, max: 400 }),
    height: fc.integer({ min: 10, max: 300 }),
    children:
      depth <= 1
        ? fc.constant([])
        : fc.array(spec(depth - 1), { maxLength: 4 }),
  }),
);

/** Adds the arrival in one write; returns its members, parents first. */
function arrive(graph: SceneGraph, root: Spec): string[] {
  const members: string[] = [];
  const add = (node: Spec, id: string, parent: Spec | null) => {
    const leaf = node.children.length === 0;
    const created = createNode(leaf ? 'rect' : 'frame', {
      transform: { x: 3, y: 5, width: node.width, height: node.height },
      ...(leaf
        ? {}
        : {
            children: {
              clipContent: false,
              ...(node.flex
                ? {
                    flexLayout: {
                      ...DEFAULT_FLEX_LAYOUT,
                      direction: node.direction,
                      sizing: {
                        horizontal: node.sizing[0],
                        vertical: node.sizing[1],
                      },
                      distribution: { mode: 'packed' as const, gap: node.gap },
                      padding: {
                        top: node.padding,
                        right: node.padding,
                        bottom: node.padding,
                        left: node.padding,
                      },
                    },
                  }
                : {}),
            },
          }),
      ...(parent?.flex
        ? {
            layoutChild: {
              ...DEFAULT_FLEX_ITEM_LAYOUT,
              sizing: { horizontal: node.item[0], vertical: node.item[1] },
            },
          }
        : {}),
    });
    created.id = id;
    graph.addNode(
      created,
      parent === null ? null : id.slice(0, id.lastIndexOf('.')),
    );
    members.push(id);
    node.children.forEach((child, index) => add(child, `${id}.${index}`, node));
  };
  graph.batchUpdate(() => add(root, 'r', null));
  return members;
}

describe('staged landing geometry', () => {
  it.prop([spec(4)], { seed: 20261124, numRuns: 120 })(
    'settles a suspended landing exactly as the ordinary path settles it',
    (root) => {
      const staged = owner();
      const reference = owner();
      try {
        arrive(reference.graph, root);
        settle(reference, drain(reference.graph));

        const members = arrive(staged.graph, root);
        drain(staged.graph); // staging keeps the arrival from the systems
        const port = staged.system.stagedGeometry;
        // A deadline already past suspends at every pause point.
        let status = port.step(1, ['r'], new Set(members), 0);
        for (let i = 0; status === 'more' && i < 100_000; i += 1)
          status = port.step(1, ['r'], new Set(members), 0);
        if (status === 'fallback') {
          const dirty = drain(staged.graph);
          for (const id of members) dirty.nodes.add(id);
          settle(staged, { ...dirty, isEmpty: false });
        } else {
          expect(status).toBe('done');
          // The landing's own publication needs no further projection.
          staged.system.update(drain(staged.graph));
          expect(drain(staged.graph).nodes.size).toBe(0);
        }
        expect(canonical(staged.graph)).toEqual(canonical(reference.graph));
        expect(effective(staged)).toEqual(effective(reference));
      } finally {
        staged.close();
        reference.close();
      }
    },
    60_000,
  );

  it.prop(
    [
      spec(4),
      fc.integer({ min: 1, max: 40 }),
      fc.option(
        fc.record({
          frame: fc.nat(12),
          x: fc.integer({ min: -50, max: 50 }),
        }),
      ),
      fc.option(fc.nat(12)),
    ],
    { seed: 20261125, numRuns: 80 },
  )(
    'lands through staging on the mirror and document a one-shot insert gives',
    (root, sliceNodes, edit, wholeSceneAt) => {
      const staged = owner();
      const reference = owner();
      const harness = createStagingHarness(staged.graph, {
        threshold: 1,
        sliceNodes,
        host: { getGeometry: () => staged.system.stagedGeometry },
        onSystems: (flags) => staged.system.update(flags),
      });
      try {
        arrive(staged.graph, root);
        arrive(reference.graph, root);
        settle(reference, drain(reference.graph));
        // The root's place is authored whenever it is written: an edit lands
        // the same mid-landing (restarting its geometry) as after it.
        for (let frame = 0; frame < 2000; frame += 1) {
          if (edit && frame === edit.frame) {
            for (const f of [staged, reference])
              f.graph.updateComponent('r', 'transform', { x: edit.x });
            settle(reference, drain(reference.graph));
          }
          harness.frame();
          // A whole-scene projection (a page reopened) leaves the landing's
          // geometry to the landing.
          if (frame === wholeSceneAt) staged.system.update(allDirty());
          if (frame > (edit?.frame ?? 0) && !harness.staging.hasLandings())
            break;
        }
        harness.settle();
        expect(harness.staging.hasLandings()).toBe(false);
        expect(canonical(staged.graph)).toEqual(canonical(reference.graph));
        expect(
          canonicalDump(harness.pool, harness.serializer, staged.graph),
        ).toEqual(fullBulkDump(staged.graph));
      } finally {
        harness.dispose();
        staged.close();
        reference.close();
      }
    },
    60_000,
  );

  it.prop(
    [
      spec(4),
      fc.integer({ min: 1, max: 40 }),
      fc.nat(16),
      fc.integer({ min: 1, max: 90 }),
    ],
    { seed: 20261207, numRuns: 120 },
  )(
    'lays out a member resized at any point of its landing, as a one-shot insert does',
    (root, sliceNodes, editFrame, width) => {
      const staged = owner();
      const reference = owner();
      const harness = createStagingHarness(staged.graph, {
        threshold: 1,
        sliceNodes,
        host: { getGeometry: () => staged.system.stagedGeometry },
        onSystems: (flags) => staged.system.update(flags),
      });
      // As the engine does: the systems read which members staging keeps off layout.
      staged.context.staging = harness.staging;
      try {
        const members = arrive(staged.graph, root);
        arrive(reference.graph, root);
        settle(reference, drain(reference.graph));
        // The deepest member: its box feeds every Hug container above it.
        const leaf = members[members.length - 1]!;
        let edited = false;
        for (let frame = 0; frame < 2000; frame += 1) {
          if (
            !edited &&
            (frame === editFrame ||
              (frame > 0 && !harness.staging.hasLandings()))
          ) {
            edited = true;
            for (const f of [staged, reference])
              f.graph.updateComponent(leaf, 'transform', { width });
            settle(reference, drain(reference.graph));
          }
          harness.frame();
          if (edited && !harness.staging.hasLandings()) break;
        }
        harness.settle();
        expect(harness.staging.hasLandings()).toBe(false);
        expect(canonical(staged.graph)).toEqual(canonical(reference.graph));
        expect(
          canonicalDump(harness.pool, harness.serializer, staged.graph),
        ).toEqual(fullBulkDump(staged.graph));
      } finally {
        harness.dispose();
        staged.close();
        reference.close();
      }
    },
    60_000,
  );
});
