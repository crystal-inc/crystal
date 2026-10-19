/**
 * A bulk delta re-serializes the whole effective scene, so any work it repeats
 * per node, per layout pass or per instance multiplies with the document. On a
 * 100k-node file this frame decides how long opening takes. These tests count
 * the work a bulk does at its owning boundaries, so a per-node Yjs read, a
 * re-walked hierarchy or a per-instance digest cannot return unnoticed.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
} from '@repo/engine/testing';
import { componentLayerId, LocalScene } from '@repo/engine/scene';
import { createInstanceNode } from '@repo/engine/nodes';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';

const digests = vi.hoisted(() => ({ calls: 0, overrideHashes: 0 }));
vi.mock('@repo/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@repo/shared')>();
  return {
    ...actual,
    sha256: (value: string | Uint8Array) => {
      digests.calls += 1;
      return actual.sha256(value);
    },
  };
});

vi.mock('@repo/engine/scene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@repo/engine/scene')>();
  return {
    ...actual,
    normalizedInstanceOverridesHash: (
      ...args: Parameters<typeof actual.normalizedInstanceOverridesHash>
    ) => {
      digests.overrideHashes += 1;
      return actual.normalizedInstanceOverridesHash(...args);
    },
  };
});

afterEach(() => vi.restoreAllMocks());

const HUG_ROW = {
  mode: 'flex',
  direction: 'horizontal',
  sizing: { horizontal: 'hug', vertical: 'hug' },
  alignment: { horizontal: 'start', vertical: 'start' },
  distribution: { mode: 'packed', gap: 4 },
  wrap: false,
  counterAxis: { mode: 'auto' },
  stacking: 'last-on-top',
  padding: { top: 5, right: 5, bottom: 5, left: 5 },
  strokesIncludedInLayout: true,
} as const;

/** One component (a Hug row variant with two layers) and `cards` Hug-row
 *  cards, each holding a rectangle and an instance with one override. */
function design(cards: number) {
  const graph = createStandaloneSceneGraph();
  const set = createTestNode('frame', {
    componentSet: { defaultVariantId: 'variant', variantAxes: [] },
  });
  set.id = 'set';
  const variant = createTestNode('frame', {
    componentVariant: { coordinates: {} },
    children: { clipContent: false, flexLayout: HUG_ROW },
  });
  variant.id = 'variant';
  const title = createTestNode('rect', {
    componentLayer: { id: componentLayerId('title') },
  });
  title.id = 'title';
  const icon = createTestNode('rect', {
    componentLayer: { id: componentLayerId('icon') },
  });
  icon.id = 'icon';
  graph.batchUpdate(() => {
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(title, variant.id);
    graph.addNode(icon, variant.id);
    for (let index = 0; index < cards; index += 1) {
      const card = createTestNode('frame', {
        transform: { x: 0, y: index * 200, width: 10, height: 10 },
        children: { clipContent: false, flexLayout: HUG_ROW },
      });
      card.id = `card-${index}`;
      graph.addNode(card);
      const rect = createTestNode('rect');
      rect.id = `card-${index}-rect`;
      graph.addNode(rect, card.id);
      const instance = createInstanceNode({
        transform: { x: 0, y: 0, width: 30, height: 20, rotation: 0 },
        componentSetId: set.id,
        variantId: variant.id,
      });
      instance.id = `card-${index}-instance`;
      instance.components.instanceOverrides = {
        properties: [
          {
            layerPath: [componentLayerId('title')],
            property: {
              kind: 'component-field',
              component: 'appearance',
              path: ['opacity'],
            },
            value: { kind: 'value', value: 0.5 },
          },
        ],
      };
      graph.addNode(instance, card.id);
    }
  });
  return graph;
}

function serializer(graph: ReturnType<typeof design>) {
  return new DeltaSerializerV2(graph, new LocalScene(graph), {
    pageId: 'page',
    components: createTestComponentIndex(graph),
  });
}

/** Work one warm bulk does: the first bulk fills the graph's sorted index. */
function measureBulk(cards: number) {
  const graph = design(cards);
  const writer = serializer(graph);
  const first = writer.serializeBulk();
  const reads = vi.spyOn(Y.Map.prototype, 'get');
  const childReads = vi.spyOn(LocalScene.prototype, 'getEffectiveChildEntries');
  digests.calls = 0;
  digests.overrideHashes = 0;
  const second = writer.serializeBulk();
  const work = {
    yMapReads: reads.mock.calls.length,
    childReads: childReads.mock.calls.length,
    digests: digests.calls,
    overrideHashes: digests.overrideHashes,
    nodes: graph.getAllNodes().size,
  };
  reads.mockRestore();
  childReads.mockRestore();
  return { work, first, second };
}

describe('bulk serialization work', () => {
  it('reads child order from the scene index, not Yjs', () => {
    const { work, first, second } = measureBulk(8);
    expect(work.yMapReads).toBe(0);
    expect(new Uint8Array(second)).toEqual(new Uint8Array(first));
  });

  it('walks each effective parent a bounded number of times, whatever the instance count', () => {
    const small = measureBulk(4).work;
    const large = measureBulk(24).work;
    // Each extra card adds three nodes, each visited once by the bulk walk,
    // plus the card container's one children read for its layout. Neither the
    // layout passes nor re-resolving the component per instance may add more.
    const extraCards = 20;
    expect(large.nodes - small.nodes).toBe(extraCards * 3);
    expect(large.childReads - small.childReads).toBe(extraCards * 4);
  });

  it('digests each distinct instance-override value once per batch', () => {
    const { work } = measureBulk(12);
    // Twelve identical instances in identical cards: one canonical value.
    expect(work.digests).toBe(1);
  });

  it("hashes each instance's overrides once per bulk, not once per read", () => {
    const { work } = measureBulk(12);
    expect(work.overrideHashes).toBe(12);
  });
});
