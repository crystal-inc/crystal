import { describe, expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import * as Y from 'yjs';
import { createNode } from '@repo/engine/nodes';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import type { SceneChangeSource, SceneGraph } from '@repo/engine/scene';
import { effectiveSceneGraph } from '../../../src/rendering/helpers/effectiveSceneGraph';
import type { DirtyFlags } from '../../../src/types';
import { drain, fixture } from './_fixedFreeGeometryFixture';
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

function owner() {
  const doc = new Y.Doc();
  doc.clientID = 219;
  const f = fixture(Y.encodeStateAsUpdate(doc));
  doc.destroy();
  // The graph's own writes (its constructor origin) are authored here.
  Object.assign(f.context.state, {
    getGeometryPublicationPermit: (source: SceneChangeSource) =>
      source.kind === 'local-authored' ? () => true : null,
  });
  return f;
}

function canonical(graph: SceneGraph) {
  return [...graph.getAllNodes()]
    .map(([id, node]) => [id, { ...node.components.transform }] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

function effective(f: ReturnType<typeof owner>) {
  return [...effectiveSceneGraph(f.graph, f.local).getAllNodes()]
    .map(([id, node]) => [id, { ...node.components.transform }] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

function settle(f: ReturnType<typeof owner>, first: DirtyFlags): void {
  let dirty = first;
  for (let frame = 0; frame < 12 && !dirty.isEmpty; frame += 1) {
    f.system.update(dirty);
    dirty = drain(f.graph);
  }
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
    ],
    { seed: 20261125, numRuns: 80 },
  )(
    'lands through staging on the mirror and document a one-shot insert gives',
    (root, sliceNodes, edit) => {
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
  );
});
