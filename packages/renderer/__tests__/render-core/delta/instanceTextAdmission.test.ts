/**
 * Instance occurrence text is measured while a delta is ENCODED, under one
 * 4 KiB admission ledger per wire batch. An agent writes a design as one
 * update (component sets plus many instances whose text is overridden) so a
 * single batch can carry far more than one budget of occurrence text. These
 * tests drive the serializer the way the engine's frame loop does and assert
 * that every instance ends up sized from its own text.
 */
import { afterEach, describe, expect, it, onTestFinished } from 'vitest';
import {
  createInstanceNode,
  setPlainTextOnYFragment,
} from '@repo/engine/nodes';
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
  type SceneGraph,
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

function instanceOf(id: string, componentSetId: string, variantId: string) {
  const node = createInstanceNode({
    transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    componentSetId,
    variantId,
  });
  node.id = id;
  node.components.componentLayer = { id: componentLayerId(id) };
  return node;
}

/**
 * A page that shows one panel of a library page. Each of the panel's `count`
 * cards has a label of its own and another badge than its component.
 */
function libraryPanel(
  count: number,
  addToPage: (page: SceneGraph) => void = () => {},
) {
  const { graph: library, instanceIds: cardIds } = cardDesign(count);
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
  addComponent('badgeSet', ['badgePlain', 'badgeNew']);
  library.addNode(instanceOf('badge', 'badgeSet', 'badgePlain'), 'variant');
  addComponent('panelSet', ['panel']);
  const rowIds = cardIds.map((id) => `row-${id}`);
  for (const [index, id] of cardIds.entries()) {
    const row = instanceOf(rowIds[index]!, 'set', 'variant');
    row.components.instanceOverrides = {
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
    library.addNode(row, 'panel');
  }
  const graph = createStandaloneSceneGraph();
  graph.addNode(instanceOf('placed', 'panelSet', 'panel'));
  addToPage(graph);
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
  onTestFinished(() => serializer.dispose());
  overrideProvider();
  return { serializer, pool: new DecodedPoolV2(), rowIds };
}

/**
 * Those of the instances whose label was not sent at the size of its text. What
 * a component holds is sent with the instance of it that the page shows.
 */
function unsizedLabels(
  serializer: DeltaSerializerV2,
  pool: DecodedPoolV2,
  instanceIds: readonly string[],
  shownBy?: string,
) {
  const label = serializer.internedId('label');
  return instanceIds.filter((id) => {
    const wireId = serializer.internedId(shownBy ?? id);
    const instance = wireId === undefined ? undefined : pool.get(wireId);
    const scope = shownBy === undefined ? [] : [serializer.internedId(id)];
    const record = instance?.instanceOverrides?.records.find(
      (row) => row.sourceId === label && String(row.scope) === String(scope),
    );
    return record?.width !== 120;
  });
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
    const { serializer, pool, rowIds } = libraryPanel(60);
    applyDeltaV2ToPool(pool, serializer.serializeBulk());
    let frames = 0;
    while (serializer.pendingInstanceTextIds().length > 0) {
      applyDeltaV2ToPool(pool, serializer.serializeIncremental(new Set()));
      if (++frames > 4) throw new Error('never went back to sleep');
    }
    expect(unsizedLabels(serializer, pool, rowIds, 'placed')).toEqual([]);
  });

  it('keeps what is owed while the page streams in', () => {
    const { graph: cards, instanceIds } = cardDesign(120);
    const { serializer, pool, rowIds } = libraryPanel(20, (page) => {
      for (const id of instanceIds) page.addNode(cards.getNode(id)!);
    });
    serializer.setSceneStreamFocus(() => ['placed'], 30);
    applyDeltaV2ToPool(pool, serializer.serializeBulk());
    let frames = 0;
    for (
      let owed = serializer.pendingInstanceTextIds();
      owed.length > 0 || serializer.hasDeferredScene();
      owed = serializer.pendingInstanceTextIds()
    ) {
      applyDeltaV2ToPool(pool, serializer.serializeIncremental(new Set(owed)));
      if (++frames > 20) throw new Error('never went back to sleep');
    }
    expect(unsizedLabels(serializer, pool, rowIds, 'placed')).toEqual([]);
    expect(unsizedLabels(serializer, pool, instanceIds)).toEqual([]);
  });

  it('sizes every label of one instance whose text takes several batches', () => {
    const { graph } = cardDesign(0);
    const layers = Array.from({ length: 7 }, (_, index) => `line-${index}`);
    for (const id of layers) {
      const line = createTestNode('text', {
        componentLayer: { id: componentLayerId(id) },
        transform: { x: 0, y: 0, width: 20, height: 10 },
      });
      line.id = id;
      line.components.text!.autoResize = 'auto-both';
      setPlainTextOnYFragment(line.components.text!.doc, 'Base');
      graph.addNode(line, 'variant');
    }
    const only = instanceOf('only', 'set', 'variant');
    only.components.instanceOverrides = {
      properties: layers.map((id) => ({
        layerPath: [componentLayerId(id)],
        property: { kind: 'text-field', field: 'content' },
        value: { kind: 'value', value: 'override '.repeat(160) },
      })),
    };
    graph.addNode(only);
    const requests = overrideProvider();
    const { box } = pushUntilSettled(graph);
    // The component's own label, the seven lines and the padding.
    expect(box('only')).toEqual({ w: 20 + 7 * 120 + 10, h: 30 });
    expect(
      requests.filter(({ nodeId }) => nodeId.startsWith('instance-')),
    ).toHaveLength(7);
  });

  it('sizes a label behind two that no batch can measure', () => {
    const { graph, instanceIds } = cardDesign(3, {
      overrideFor: (index) =>
        index < 2
          ? `override ${index} ${'x'.repeat(10_000)}`
          : `Card ${index}: override`,
    });
    overrideProvider();
    const { box } = pushUntilSettled(graph);
    expect(instanceIds.map((id) => box(id))).toEqual([
      { w: 30, h: 20 },
      { w: 30, h: 20 },
      { w: 130, h: 30 },
    ]);
  });

  it('sizes every label that changes again before all are measured', () => {
    const { graph, instanceIds } = cardDesign(4, {
      overrideFor: (index) => `override ${index} `.repeat(200),
    });
    const serializer = new DeltaSerializerV2(graph, new LocalScene(graph), {
      pageId: 'page',
      components: createTestComponentIndex(graph),
    });
    onTestFinished(() => serializer.dispose());
    const mirror = new BoxMirror();
    overrideProvider();
    mirror.apply(serializer.serializeBulk());
    mirror.apply(serializer.serializeIncremental());
    expect(serializer.pendingInstanceTextIds().length).toBeGreaterThan(0);
    overrideProvider(240);
    graph.batchUpdate(() => {
      for (const [index, id] of instanceIds.entries())
        graph.updateComponent(id, 'instanceOverrides', {
          properties: [
            {
              layerPath: [componentLayerId('label')],
              property: { kind: 'text-field', field: 'content' },
              value: {
                kind: 'value',
                value: `new override ${index} `.repeat(160),
              },
            },
          ],
        });
    });
    let frames = 0;
    do {
      mirror.apply(serializer.serializeIncremental());
      if (++frames > 20) throw new Error('never went back to sleep');
    } while (serializer.pendingInstanceTextIds().length > 0);
    expect(
      instanceIds.filter(
        (id) => mirror.get(serializer.internedId(id))?.w !== 250,
      ),
    ).toEqual([]);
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

  it('lays out what a component of another page holds when its font arrives late', () => {
    const { serializer, pool } = libraryPanel(3);
    applyDeltaV2ToPool(pool, serializer.serializeBulk());
    const boxes = (sourceId: string) =>
      pool
        .get(serializer.internedId('placed')!)!
        .instanceOverrides!.records.filter(
          (record) => record.sourceId === serializer.internedId(sourceId),
        )
        .map(({ x, width }) => ({ x, width }));
    expect(boxes('label')).toEqual(Array(3).fill({ x: 5, width: 120 }));
    expect(boxes('badge')).toEqual(Array(3).fill({ x: 125, width: 100 }));
    // Another face gives the labels another width, and the badge moves over.
    overrideProvider(240);
    applyDeltaV2ToPool(
      pool,
      serializer.serializeIncremental(new Set(['placed'])),
    );
    expect(boxes('label')).toEqual(Array(3).fill({ x: 5, width: 240 }));
    expect(boxes('badge')).toEqual(Array(3).fill({ x: 245, width: 100 }));
  });
});
