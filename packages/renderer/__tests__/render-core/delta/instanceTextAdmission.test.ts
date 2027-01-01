/**
 * Instance occurrence text is measured while a delta is ENCODED, under one
 * 4 KiB admission ledger per wire batch. An agent writes a design as one
 * update (component sets plus many instances whose text is overridden) so a
 * single batch can carry far more than one budget of occurrence text. These
 * tests drive the serializer the way the engine's frame loop does and assert
 * that every instance ends up sized from its own text.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createInstanceNode } from '@repo/engine/nodes';
import {
  createTestComponentIndex,
  createTestNode,
  createStandaloneSceneGraph,
} from '@repo/engine/testing';
import {
  componentLayerId,
  LocalScene,
  type ComponentIndexChange,
  type ComponentIndexChangeSource,
  type ComponentIndexReader,
} from '@repo/engine/scene';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import { setActiveTextLayoutMetricsProvider } from '../../../src/text-metrics';
import { applyDeltaV2ToPool, DecodedPoolV2 } from './_deltaDecodeV2';
import { BoxMirror, cardDesign, overrideProvider } from './_instanceTextDesign';

afterEach(() => setActiveTextLayoutMetricsProvider(null));

/**
 * The engine's push loop: a bulk, then one incremental delta per frame for as
 * long as the serializer still owes instances a re-encode.
 */
function pushUntilSettled(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
) {
  const serializer = new DeltaSerializerV2(graph, new LocalScene(graph), {
    pageId: 'page',
    components: createTestComponentIndex(graph),
  });
  const mirror = new BoxMirror();
  mirror.apply(serializer.serializeBulk());
  let frames = 0;
  while (serializer.pendingInstanceTextIds().length > 0) {
    mirror.apply(serializer.serializeIncremental());
    frames += 1;
    if (frames > 100) throw new Error('never went back to sleep');
  }
  const box = (id: string) => mirror.get(serializer.internedId(id));
  return { box, frames };
}

describe('instance occurrence text beyond one wire batch', () => {
  it.each(['settle', 'cancel'] as const)(
    'tracks deferred preview instances until they %s',
    (action) => {
      const { graph } = cardDesign(0);
      const { graph: previews, instanceIds } = cardDesign(60);
      const overlay = new LocalScene(graph);
      const preview = overlay.forOwner('preview');
      for (const id of instanceIds)
        preview.addGhost(previews.getNode(id)!, null, id);
      const serializer = new DeltaSerializerV2(graph, overlay, {
        pageId: 'page',
        components: createTestComponentIndex(graph),
      });
      const mirror = new BoxMirror();
      overrideProvider();
      try {
        mirror.apply(serializer.serializeBulk());
        expect(serializer.pendingInstanceTextIds().length).toBeGreaterThan(0);
        if (action === 'cancel') {
          preview.clear();
          expect(serializer.pendingInstanceTextIds()).toEqual([]);
        } else {
          let frames = 0;
          while (serializer.pendingInstanceTextIds().length > 0) {
            mirror.apply(serializer.serializeIncremental(new Set()));
            if (++frames > 4) throw new Error('preview text did not settle');
          }
          expect(
            instanceIds.filter(
              (id) => mirror.get(serializer.internedId(id))?.w !== 130,
            ),
          ).toEqual([]);
        }
      } finally {
        serializer.dispose();
      }
    },
  );

  it('retains the deferred tail when a source edit during a preview requires a bulk reseed', () => {
    const { graph: source, instanceIds } = cardDesign(60);
    const graph = createStandaloneSceneGraph();
    for (const id of instanceIds) graph.addNode(source.getNode(id)!);
    const sourceIndex = createTestComponentIndex(source, 'source');
    let publish: ((change: ComponentIndexChange) => void) | undefined;
    const components: ComponentIndexReader & ComponentIndexChangeSource = {
      ...sourceIndex,
      resolveComponentSet: ({ nodeId }) =>
        sourceIndex.resolveComponentSet({ pageId: 'source', nodeId }),
      getInstances: () =>
        instanceIds.map((nodeId) => ({ pageId: 'page', nodeId })),
      subscribeComponentIndex: (listener) => {
        publish = listener;
        return () => {
          publish = undefined;
        };
      },
    };
    const overlay = new LocalScene(graph);
    const serializer = new DeltaSerializerV2(graph, overlay, {
      pageId: 'page',
      components,
    });
    const mirror = new BoxMirror();
    try {
      mirror.apply(serializer.serializeBulk());
      overrideProvider();
      overlay
        .forOwner('move')
        .overrideNode(instanceIds[0]!, { transform: { x: 5 } });
      publish!({
        pageId: 'source',
        nodeIds: new Set(['label']),
        componentSetIds: new Set(['set']),
      });
      mirror.apply(serializer.serializeIncremental(new Set()));
      // This incremental re-seeded with a bulk. Its tail must still wake
      // the engine, even though the outer incremental encoded no batch itself.
      expect(serializer.pendingInstanceTextIds().length).toBeGreaterThan(0);
      let frames = 0;
      while (serializer.pendingInstanceTextIds().length > 0) {
        mirror.apply(serializer.serializeIncremental(new Set()));
        if (++frames > 4) throw new Error('reseeded text did not settle');
      }
      expect(
        instanceIds.filter(
          (id) => mirror.get(serializer.internedId(id))?.w !== 130,
        ),
      ).toEqual([]);
    } finally {
      serializer.dispose();
    }
  });

  it('sizes the instances a component of another page holds', () => {
    const { graph: library, instanceIds } = cardDesign(60);
    const addComponent = (id: string, variantIds: readonly string[]) => {
      const set = createTestNode('frame', {
        componentSet: { defaultVariantId: variantIds[0]!, variantAxes: [] },
      });
      set.id = id;
      library.addNode(set);
      for (const variantId of variantIds) {
        const variant = createTestNode('frame', {
          componentVariant: { coordinates: {} },
        });
        variant.id = variantId;
        library.addNode(variant, id);
      }
    };
    const instanceOf = (
      id: string,
      componentSetId: string,
      variantId: string,
    ) => {
      const node = createInstanceNode({
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
        componentSetId,
        variantId,
      });
      node.id = id;
      node.components.componentLayer = { id: componentLayerId(id) };
      return node;
    };
    addComponent('badgeSet', ['badgePlain', 'badgeNew']);
    library.addNode(instanceOf('badge', 'badgeSet', 'badgePlain'), 'variant');
    addComponent('panelSet', ['panel']);
    // Each card of the panel shows its own label and another badge.
    for (const id of instanceIds) {
      const card = instanceOf(id, 'set', 'variant');
      card.components.instanceOverrides = {
        properties: [
          ...library.getNode(id)!.components.instanceOverrides!.properties,
          {
            layerPath: [componentLayerId('badge')],
            property: {
              kind: 'component-field',
              component: 'instance',
              path: ['variantId'],
            },
            value: { kind: 'value', value: 'badgeNew' },
          },
        ],
      };
      library.removeNode(id);
      library.addNode(card, 'panel');
    }
    const graph = createStandaloneSceneGraph();
    graph.addNode(instanceOf('placed', 'panelSet', 'panel'));
    const index = createTestComponentIndex(library, 'library');
    const components: ComponentIndexReader = {
      ...index,
      resolveComponentSet: ({ nodeId }) =>
        index.resolveComponentSet({ pageId: 'library', nodeId }),
    };
    const serializer = new DeltaSerializerV2(graph, new LocalScene(graph), {
      pageId: 'page',
      components,
    });
    const pool = new DecodedPoolV2();
    overrideProvider();
    applyDeltaV2ToPool(pool, serializer.serializeBulk());
    let frames = 0;
    while (serializer.pendingDefinitionTextIds().length > 0) {
      applyDeltaV2ToPool(pool, serializer.serializeIncremental(new Set()));
      if (++frames > 4) throw new Error('never went back to sleep');
    }
    const label = serializer.internedId('label');
    const unsized = instanceIds.filter((id) => {
      const card = pool.get(serializer.internedId(id)!);
      const record = card?.instanceOverrides?.records.find(
        ({ sourceId }) => sourceId === label,
      );
      return record?.width !== 120;
    });
    serializer.dispose();
    expect(unsized).toEqual([]);
  });

  it('sizes every instance of a one-update design, not just the first 4 KiB', () => {
    const { graph, instanceIds } = cardDesign(60);
    const requests = overrideProvider();
    const { box, frames } = pushUntilSettled(graph);

    const unsized = instanceIds.filter((id) => {
      const shape = box(id);
      return shape?.w !== 130 || shape.h !== 30;
    });
    expect(unsized).toEqual([]);
    // Each occurrence is laid out once; ~13.6 KiB settles in a handful of
    // batches rather than one per instance.
    expect(
      requests.filter((r) => r.nodeId.startsWith('instance-')),
    ).toHaveLength(60);
    expect(frames).toBeLessThanOrEqual(4);
  });

  it('keeps an oversized override at its source box without holding back the rest', () => {
    const { graph, instanceIds } = cardDesign(60, {
      overrideFor: (index) =>
        index === 0
          ? `override ${'x'.repeat(10_000)}`
          : `Card ${index}: ${'override '.repeat(15)}`,
    });
    overrideProvider();
    const { box } = pushUntilSettled(graph);

    const [huge, ...rest] = instanceIds;
    expect(rest.filter((id) => box(id)?.w !== 130)).toEqual([]);
    // Too large for any single measurement: the source label's 20 × 10 hugged.
    expect(box(huge!)).toEqual({ w: 30, h: 20 });
  });
});
