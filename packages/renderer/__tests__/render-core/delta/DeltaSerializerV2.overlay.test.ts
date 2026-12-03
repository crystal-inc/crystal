import { describe, it, expect } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
} from '@repo/engine/testing';
import {
  componentLayerId,
  LocalScene,
  type ComponentIndexReader,
} from '@repo/engine/scene';
import { createInstanceNode, createNode } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';

import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import { DecodedPoolV2, applyDeltaV2ToPool } from './_deltaDecodeV2';
import {
  CORE_OFFSETS,
  HEADER_SIZE,
  INSTANCE_OVERRIDE_HEADER_SIZE,
  INSTANCE_OVERRIDE_RECORD_OFFSETS,
  INSTANCE_OVERRIDE_RECORD_SIZE,
  OPS,
  RECORD_TAG_V2_SIZE,
} from '../../../src/render-core/generated/deltaLayoutV2';

type Graph = ReturnType<typeof createStandaloneSceneGraph>;

function coreFloat(
  buffer: ArrayBuffer,
  wireId: number,
  offset: number,
): number | undefined {
  const view = new DataView(buffer);
  let recordOffset = HEADER_SIZE;
  for (let index = 0; index < view.getUint32(6, true); index += 1) {
    const op = view.getUint8(recordOffset);
    const bodyLength = view.getUint32(recordOffset + 4, true);
    const bodyOffset = recordOffset + RECORD_TAG_V2_SIZE;
    if (
      op === OPS.UPSERT &&
      view.getUint32(bodyOffset + CORE_OFFSETS.id, true) === wireId
    ) {
      return view.getFloat32(bodyOffset + offset, true);
    }
    recordOffset = bodyOffset + bodyLength;
  }
  return undefined;
}

function instanceOverrideFloatWithoutPayloads(
  buffer: ArrayBuffer,
  instanceWireId: number,
  sourceWireId: number,
  recordCount: number,
  offset: number,
): number | undefined {
  const view = new DataView(buffer);
  let recordOffset = HEADER_SIZE;
  for (let index = 0; index < view.getUint32(6, true); index += 1) {
    const op = view.getUint8(recordOffset);
    const bodyLength = view.getUint32(recordOffset + 4, true);
    const bodyOffset = recordOffset + RECORD_TAG_V2_SIZE;
    if (
      op === OPS.UPSERT &&
      view.getUint32(bodyOffset + CORE_OFFSETS.id, true) === instanceWireId
    ) {
      const section =
        bodyOffset +
        bodyLength -
        INSTANCE_OVERRIDE_HEADER_SIZE -
        INSTANCE_OVERRIDE_RECORD_SIZE * recordCount;
      if (view.getUint16(section + 8, true) !== recordCount) return undefined;
      for (let recordIndex = 0; recordIndex < recordCount; recordIndex += 1) {
        const overrideRecord =
          section +
          INSTANCE_OVERRIDE_HEADER_SIZE +
          recordIndex * INSTANCE_OVERRIDE_RECORD_SIZE;
        if (
          view.getUint32(
            overrideRecord + INSTANCE_OVERRIDE_RECORD_OFFSETS.sourceId,
            true,
          ) === sourceWireId
        ) {
          return view.getFloat32(overrideRecord + offset, true);
        }
      }
      return undefined;
    }
    recordOffset = bodyOffset + bodyLength;
  }
  return undefined;
}

/**
 * Apply a sequence of delta buffers onto a fresh pool, then dump the resulting
 * mirror STRUCTURALLY KEYED ON STRING NODE IDS (not the interned u32s).
 *
 * Why string-keyed: the interned u32 a node receives depends on the ORDER it
 * was first emitted. A bulk interns in effective-DFS order; a streamed
 * `[bulk, ...incrementals]` interns in the initial committed order and then
 * shuffles via REORDER. So the same final SCENE can hold the same node under
 * different u32s on the two paths — an irrelevant difference for the Rust
 * mirror, which is driven only by ONE stream. The meaningful equivalence is
 * structural: same nodes, same parent links, same child order, same content.
 * Remapping every u32 back to its string id via the serializer's intern table
 * compares exactly that.
 */
function dumpStreamByStringId(
  buffers: readonly ArrayBuffer[],
  s: DeltaSerializerV2,
  liveIds: readonly string[],
): string {
  const pool = new DecodedPoolV2();
  for (const buf of buffers) applyDeltaV2ToPool(pool, buf);

  // Reverse the serializer's intern table for the ids still live in the scene.
  const stringOf = new Map<number, string>();
  for (const id of liveIds) {
    const u32 = s.internedId(id);
    if (u32 !== undefined) stringOf.set(u32, id);
  }
  const name = (u32: number): string =>
    u32 === 0 ? 'ROOT' : (stringOf.get(u32) ?? `?${u32}`);

  // Canonical structural lines, sorted by string id so ordering of `sortedIds`
  // (u32-ascending) doesn't leak the intern divergence into the comparison.
  const lines = pool
    .sortedIds()
    .map((u32) => {
      const shape = pool.get(u32)!;
      const children = pool.childrenOf(u32).map(name).join(',');
      return JSON.stringify({
        id: name(u32),
        parent: name(shape.parent),
        kind: shape.kind,
        x: shape.x,
        y: shape.y,
        w: shape.w,
        h: shape.h,
        rotation: shape.rotation,
        opacity: shape.opacity,
        visible: shape.visible,
        clipContent: shape.clipContent,
        blendMode: shape.blendMode,
        fills: shape.fills,
        strokes: shape.strokes,
        effects: shape.effects,
        instanceVariant:
          shape.instanceVariant === null ? null : name(shape.instanceVariant),
        children,
      });
    })
    .sort();
  const roots = pool.childrenOf(0).map(name).join(',');
  return `roots[${roots}]\n${lines.join('\n')}`;
}

/** Every string id currently live in the merged (committed + overlay) scene. */
function liveMergedIds(graph: Graph, overlay: LocalScene): string[] {
  const ids = new Set<string>();
  const walk = (parentId: string | null): void => {
    for (const entry of overlay.getEffectiveChildEntries(parentId)) {
      ids.add(entry.id);
      walk(entry.id);
    }
  };
  walk(null);
  return [...ids];
}

/**
 * THE EQUIVALENCE GUARANTEE. After driving an overlay over a live serializer
 * whose frames went through the INCREMENTAL path, the Rust mirror must be
 * STRUCTURALLY IDENTICAL (same nodes, parent links, child order, content — see
 * `dumpStreamByStringId`) to what a fresh `serializeBulk()` of the SAME final
 * overlay state would produce. `serializeBulk` is the reference.
 *
 * Both sides are dumped string-keyed, so the comparison is immune to the
 * intern-id divergence between an incremental stream (interns in committed
 * order, then REORDERs) and a fresh bulk (interns in effective-DFS order) — an
 * internal detail that never reaches the Rust mirror (driven by ONE stream).
 */
function assertStreamEqualsBulk(
  buffers: readonly ArrayBuffer[],
  s: DeltaSerializerV2,
  graph: Graph,
  overlay: LocalScene,
): void {
  const liveIds = liveMergedIds(graph, overlay);
  const streamDump = dumpStreamByStringId(buffers, s, liveIds);
  const ref = new DeltaSerializerV2(graph, overlay);
  const refBulk = ref.serializeBulk();
  const bulkDump = dumpStreamByStringId([refBulk], ref, liveIds);
  expect(streamDump).toBe(bulkDump);
}

describe('DeltaSerializerV2 incremental overlay diff — bulk equivalence', () => {
  it('does not re-emit instances for source placement, but preserves source-content and concurrent edits', () => {
    const graph = createStandaloneSceneGraph();
    const set = {
      ...createTestNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      id: 'set',
    };
    const variant = {
      ...createTestNode('frame', { componentVariant: { coordinates: {} } }),
      id: 'variant',
    };
    graph.addNode(set);
    graph.addNode(variant, set.id);
    const child = {
      ...createTestNode('rect', {
        componentLayer: { id: componentLayerId('content') },
      }),
      id: 'content',
    };
    graph.addNode(child, variant.id);
    const instance = createInstanceNode({
      componentSetId: set.id,
      variantId: variant.id,
      transform: { x: 400, y: 200, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(instance);
    const overlay = new LocalScene(graph);
    const serializer = new DeltaSerializerV2(graph, overlay, {
      pageId: 'page',
      components: createTestComponentIndex(graph),
    });
    const pool = new DecodedPoolV2();
    applyDeltaV2ToPool(pool, serializer.serializeBulk());
    const owner = overlay.forOwner('source-drag');
    const hasInstance = (buffer: ArrayBuffer) =>
      coreFloat(buffer, serializer.internedId(instance.id)!, CORE_OFFSETS.x) !==
      undefined;
    try {
      for (const [id, transform] of [
        [set.id, { x: 150, y: 200 }],
        [variant.id, { x: 20, y: 30, rotation: 37 }],
      ] as const) {
        owner.overrideNode(id, { transform });
        const delta = serializer.serializeIncremental();
        expect(hasInstance(delta)).toBe(false);
        applyDeltaV2ToPool(pool, delta);
      }
      graph.updateComponent(variant.id, 'appearance', { opacity: 0.7 });
      expect(hasInstance(serializer.serializeIncremental())).toBe(true);
      owner.overrideNode(variant.id, {
        transform: { width: variant.components.transform.width + 20 },
      });
      expect(hasInstance(serializer.serializeIncremental())).toBe(true);
      owner.overrideNode(child.id, { appearance: { opacity: 0.4 } });
      expect(hasInstance(serializer.serializeIncremental())).toBe(true);
      graph.updateComponent(child.id, 'appearance', { opacity: 0.7 });
      expect(hasInstance(serializer.serializeIncremental())).toBe(true);
    } finally {
      serializer.dispose();
      graph.destroy();
    }
  });

  it('preserves an effective instance transform while projecting its occurrence', () => {
    const graph = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    graph.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      children: {
        clipContent: false,
        flexLayout: {
          mode: 'flex',
          direction: 'horizontal',
          sizing: { horizontal: 'hug', vertical: 'hug' },
          alignment: { horizontal: 'start', vertical: 'start' },
          distribution: { mode: 'packed', gap: 0 },
          wrap: false,
          counterAxis: { mode: 'auto' },
          stacking: 'last-on-top',
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          strokesIncludedInLayout: true,
        },
      },
    });
    variant.id = 'variant';
    graph.addNode(variant, set.id);
    const sourceChild = createTestNode('rect', {
      transform: { x: 0, y: 0, width: 20, height: 10 },
      componentLayer: { id: componentLayerId('source-child') },
    });
    sourceChild.id = 'source-child';
    graph.addNode(sourceChild, variant.id);
    const sourceSibling = createTestNode('rect', {
      transform: { x: 20, y: 0, width: 10, height: 10 },
      componentLayer: { id: componentLayerId('source-sibling') },
    });
    sourceSibling.id = 'source-sibling';
    graph.addNode(sourceSibling, variant.id);
    const instance = createInstanceNode({
      transform: { x: 100, y: 40, width: 100, height: 100, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    instance.id = 'instance';
    graph.addNode(instance);
    const parking = createTestNode('frame');
    parking.id = 'parking';
    graph.addNode(parking);
    const overlay = new LocalScene(graph);
    const serializer = new DeltaSerializerV2(graph, overlay, {
      pageId: 'page',
      components: createTestComponentIndex(graph),
    });
    serializer.serializeBulk();

    overlay.forOwner('move').overrideNode(instance.id, {
      transform: { x: 250 },
    });
    const delta = serializer.serializeIncremental();
    expect(
      coreFloat(delta, serializer.internedId(instance.id)!, CORE_OFFSETS.x),
    ).toBe(250);

    overlay.forOwner('source-resize').overrideNode(sourceChild.id, {
      transform: { width: 40 },
    });
    const reflowDelta = serializer.serializeIncremental();
    expect(
      coreFloat(
        reflowDelta,
        serializer.internedId(instance.id)!,
        CORE_OFFSETS.w,
      ),
    ).toBe(50);
    expect(
      instanceOverrideFloatWithoutPayloads(
        reflowDelta,
        serializer.internedId(instance.id)!,
        serializer.internedId(sourceSibling.id)!,
        2,
        INSTANCE_OVERRIDE_RECORD_OFFSETS.x,
      ),
    ).toBe(40);

    const sourceGhost = createTestNode('rect', {
      transform: { x: 0, y: 0, width: 15, height: 10 },
      componentLayer: { id: componentLayerId('source-ghost') },
    });
    sourceGhost.id = 'source-ghost';
    overlay
      .forOwner('source-ghost')
      .addGhost(sourceGhost, variant.id, 'source-ghost');
    const ghostDelta = serializer.serializeIncremental();
    expect(
      coreFloat(
        ghostDelta,
        serializer.internedId(instance.id)!,
        CORE_OFFSETS.w,
      ),
    ).toBe(65);

    overlay
      .forOwner('source-reparent')
      .reparent(sourceChild.id, parking.id, 'source-child');
    const reparentDelta = serializer.serializeIncremental();
    expect(
      coreFloat(
        reparentDelta,
        serializer.internedId(instance.id)!,
        CORE_OFFSETS.w,
      ),
    ).toBe(25);
  });

  it('settles a reparented child against an effective ghost-aware Flex island', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 30, height: 20 },
      children: {
        clipContent: false,
        flexLayout: {
          mode: 'flex',
          direction: 'horizontal',
          sizing: { horizontal: 'hug', vertical: 'hug' },
          alignment: { horizontal: 'start', vertical: 'start' },
          distribution: { mode: 'packed', gap: 10 },
          wrap: false,
          counterAxis: { mode: 'auto' },
          stacking: 'last-on-top',
          padding: { top: 5, right: 5, bottom: 5, left: 5 },
          strokesIncludedInLayout: true,
        },
      },
    });
    parent.id = 'parent';
    graph.addNode(parent);
    const first = createTestNode('rect', {
      transform: { x: 5, y: 5, width: 20, height: 10 },
    });
    first.id = 'first';
    graph.addNode(first, parent.id);
    const second = createTestNode('rect', {
      transform: { x: 100, y: 0, width: 20, height: 10 },
    });
    second.id = 'second';
    graph.addNode(second);
    const overlay = new LocalScene(graph);
    const serializer = new DeltaSerializerV2(graph, overlay);
    const bulk = serializer.serializeBulk();

    const preview = overlay.forOwner('reparent');
    preview.reparent(second.id, parent.id, 'yyy');
    const ghost = createTestNode('rect', {
      transform: { x: 200, y: 0, width: 10, height: 10 },
    });
    ghost.id = 'ghost';
    preview.addGhost(ghost, parent.id, 'zzz');
    const delta = serializer.serializeIncremental();
    const pool = new DecodedPoolV2();
    applyDeltaV2ToPool(pool, bulk);
    applyDeltaV2ToPool(pool, delta);

    expect(pool.get(serializer.internedId(second.id)!)?.x).toBe(35);
    expect(pool.get(serializer.internedId(ghost.id)!)?.x).toBe(65);
    expect(pool.get(serializer.internedId(parent.id)!)?.w).toBe(80);
    assertStreamEqualsBulk([bulk, delta], serializer, graph, overlay);
  });

  /**
   * Drive an overlay through a serializer, capturing the initial bulk + one
   * incremental frame, then assert the applied stream equals a fresh bulk of
   * the final state (structurally, by string id).
   */
  function assertEquivalent(
    build: () => { graph: Graph; overlay: LocalScene },
    drive: (overlay: LocalScene, graph: Graph) => void,
  ): void {
    const { graph, overlay } = build();
    const s = new DeltaSerializerV2(graph, overlay);

    const buffers: ArrayBuffer[] = [s.serializeBulk()];
    drive(overlay, graph);
    buffers.push(s.serializeIncremental());

    assertStreamEqualsBulk(buffers, s, graph, overlay);
  }

  it('ghost add', () => {
    assertEquivalent(
      () => {
        const graph = createStandaloneSceneGraph();
        graph.addNode(
          createNode('rect', {
            transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
          }),
          null,
        );
        return { graph, overlay: new LocalScene(graph) };
      },
      (overlay) => {
        overlay.forOwner('test').addGhost(
          createNode('rect', {
            transform: { x: 50, y: 50, width: 20, height: 20, rotation: 0 },
          }),
          null,
          'zzz',
        );
      },
    );
  });

  it('ghost move (reparent ghost into a real frame)', () => {
    let frameId = '';
    let ghostId = '';
    assertEquivalent(
      () => {
        const graph = createStandaloneSceneGraph();
        const frame = createNode('frame', {
          transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
        });
        frameId = frame.id;
        graph.addNode(frame, null);
        const overlay = new LocalScene(graph);
        const ghost = createNode('rect', {
          transform: { x: 5, y: 5, width: 10, height: 10, rotation: 0 },
        });
        ghostId = ghost.id;
        overlay.forOwner('test').addGhost(ghost, null, 'mmm');
        return { graph, overlay };
      },
      (overlay) => {
        overlay.forOwner('test').reparent(ghostId, frameId, 'mmm');
      },
    );
  });

  it('ghost remove', () => {
    let ghostId = '';
    assertEquivalent(
      () => {
        const graph = createStandaloneSceneGraph();
        graph.addNode(createTestNode('rect'), null);
        const overlay = new LocalScene(graph);
        const ghost = createNode('rect', {
          transform: { x: 9, y: 9, width: 5, height: 5, rotation: 0 },
        });
        ghostId = ghost.id;
        overlay.forOwner('test').addGhost(ghost, null, 'zzz');
        return { graph, overlay };
      },
      (overlay) => {
        overlay.forOwner('test').remove(ghostId);
      },
    );
  });

  it('override apply', () => {
    let realId = '';
    assertEquivalent(
      () => {
        const graph = createStandaloneSceneGraph();
        const r = createNode('rect', {
          transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
        });
        realId = r.id;
        graph.addNode(r, null);
        return { graph, overlay: new LocalScene(graph) };
      },
      (overlay) => {
        overlay
          .forOwner('test')
          .overrideNode(realId, { transform: { x: 99, y: 50 } });
      },
    );
  });

  it('override update (apply then change)', () => {
    let realId = '';
    const { graph, overlay } = (() => {
      const graph = createStandaloneSceneGraph();
      const r = createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      });
      realId = r.id;
      graph.addNode(r, null);
      return { graph, overlay: new LocalScene(graph) };
    })();
    const s = new DeltaSerializerV2(graph, overlay);
    const buffers: ArrayBuffer[] = [s.serializeBulk()];
    overlay.forOwner('test').overrideNode(realId, { transform: { x: 99 } });
    buffers.push(s.serializeIncremental());
    overlay
      .forOwner('test')
      .overrideNode(realId, { transform: { x: 150, y: 33 } });
    buffers.push(s.serializeIncremental());

    assertStreamEqualsBulk(buffers, s, graph, overlay);
  });

  it('override release (returns to committed)', () => {
    let realId = '';
    const { graph, overlay } = (() => {
      const graph = createStandaloneSceneGraph();
      const r = createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      });
      realId = r.id;
      graph.addNode(r, null);
      return { graph, overlay: new LocalScene(graph) };
    })();
    const s = new DeltaSerializerV2(graph, overlay);
    const buffers: ArrayBuffer[] = [s.serializeBulk()];
    overlay.forOwner('test').overrideNode(realId, { transform: { x: 99 } });
    buffers.push(s.serializeIncremental());
    overlay.forOwner('test').releaseOverride(realId);
    buffers.push(s.serializeIncremental());

    assertStreamEqualsBulk(buffers, s, graph, overlay);
  });

  it('releases a creation overlay while a normalized instance is reparented', () => {
    const graph = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    graph.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    variant.id = 'variant';
    graph.addNode(variant, set.id);
    const instance = createInstanceNode({
      transform: { x: 100, y: 100, width: 100, height: 100, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    instance.id = 'instance';
    instance.components.instanceOverrides = {
      properties: [
        {
          layerPath: [],
          property: { kind: 'node-field', field: 'name' },
          value: { kind: 'value', value: 'Instance' },
        },
      ],
    };
    graph.addNode(instance);
    const components: ComponentIndexReader = {
      resolveComponentSet: ({ pageId, nodeId }) =>
        pageId === 'page' && nodeId === set.id
          ? { address: { pageId, nodeId }, node: set, scene: graph }
          : undefined,
      getComponentSet: ({ pageId, nodeId }) =>
        pageId === 'page' && nodeId === set.id ? set : undefined,
      getVariant: ({ pageId, componentSetId, variantId }) =>
        pageId === 'page' &&
        componentSetId === set.id &&
        variantId === variant.id
          ? variant
          : undefined,
      getVariantLayer: () => undefined,
      getInstances: () => [{ pageId: 'page', nodeId: instance.id }],
    };
    const overlay = new LocalScene(graph);
    const serializer = new DeltaSerializerV2(graph, overlay, {
      pageId: 'page',
      components,
    });
    serializer.serializeBulk();

    const frame = createTestNode('frame');
    frame.id = 'frame';
    graph.addNode(frame);
    const creation = overlay.forOwner('creation');
    creation.overrideNode(frame.id, { fills: { fills: [] } });
    serializer.serializeIncremental();

    graph.moveNode(instance.id, frame.id);
    creation.clear();

    expect(() => serializer.serializeIncremental()).not.toThrow();
  });

  it('reparent claim (real node into ghost parent)', () => {
    let childId = '';
    let ghostParentId = '';
    assertEquivalent(
      () => {
        const graph = createStandaloneSceneGraph();
        const committedParent = createTestNode('frame');
        graph.addNode(committedParent, null);
        const child = createTestNode('rect');
        childId = child.id;
        graph.addNode(child, committedParent.id);
        const overlay = new LocalScene(graph);
        const ghostParent = createNode('frame', {
          transform: { x: 300, y: 0, width: 100, height: 100, rotation: 0 },
        });
        ghostParentId = ghostParent.id;
        overlay.forOwner('test').addGhost(ghostParent, null, 'zzz');
        return { graph, overlay };
      },
      (overlay) => {
        overlay.forOwner('test').reparent(childId, ghostParentId, 'aaa');
      },
    );
  });

  it('reparent claim into a real frame, then release', () => {
    let childId = '';
    let targetFrameId = '';
    const { graph, overlay } = (() => {
      const graph = createStandaloneSceneGraph();
      const sourceFrame = createTestNode('frame');
      graph.addNode(sourceFrame, null);
      const targetFrame = createNode('frame', {
        transform: { x: 300, y: 0, width: 100, height: 100, rotation: 0 },
      });
      targetFrameId = targetFrame.id;
      graph.addNode(targetFrame, null);
      const child = createTestNode('rect');
      childId = child.id;
      graph.addNode(child, sourceFrame.id);
      return { graph, overlay: new LocalScene(graph) };
    })();
    const s = new DeltaSerializerV2(graph, overlay);
    const buffers: ArrayBuffer[] = [s.serializeBulk()];
    overlay.forOwner('test').reparent(childId, targetFrameId);
    buffers.push(s.serializeIncremental());
    overlay.forOwner('test').releaseReparent(childId);
    buffers.push(s.serializeIncremental());

    assertStreamEqualsBulk(buffers, s, graph, overlay);
  });

  it('hide a real node, then unhide', () => {
    let hiddenId = '';
    const { graph, overlay } = (() => {
      const graph = createStandaloneSceneGraph();
      const frame = createTestNode('frame');
      graph.addNode(frame, null);
      const a = createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      });
      const b = createNode('rect', {
        transform: { x: 20, y: 0, width: 10, height: 10, rotation: 0 },
      });
      hiddenId = b.id;
      graph.addNode(a, frame.id);
      graph.addNode(b, frame.id);
      return { graph, overlay: new LocalScene(graph) };
    })();
    const s = new DeltaSerializerV2(graph, overlay);
    const buffers: ArrayBuffer[] = [s.serializeBulk()];
    overlay.forOwner('test').setHidden(hiddenId, true);
    buffers.push(s.serializeIncremental());
    overlay.forOwner('test').setHidden(hiddenId, false);
    buffers.push(s.serializeIncremental());

    assertStreamEqualsBulk(buffers, s, graph, overlay);
  });

  it('reorder a real node among siblings', () => {
    let aId = '';
    let bId = '';
    let cId = '';
    assertEquivalent(
      () => {
        const graph = createStandaloneSceneGraph();
        const frame = createTestNode('frame');
        graph.addNode(frame, null);
        const a = createTestNode('rect');
        const b = createTestNode('rect');
        const c = createTestNode('rect');
        aId = a.id;
        bId = b.id;
        cId = c.id;
        graph.addNode(a, frame.id);
        graph.addNode(b, frame.id);
        graph.addNode(c, frame.id);
        return { graph, overlay: new LocalScene(graph) };
      },
      (overlay) => {
        // Push `a` to the end via a reorder index larger than the others'.
        overlay.forOwner('test').reorder(aId, 'zzzzz');
        void bId;
        void cId;
      },
    );
  });

  it('overlay activate: first active frame emits the overlay contribution as a delta', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(createTestNode('rect'), null);
    const overlay = new LocalScene(graph);
    const s = new DeltaSerializerV2(graph, overlay);
    const buffers: ArrayBuffer[] = [s.serializeBulk()];

    // Overlay activates after the committed bulk.
    overlay.forOwner('test').addGhost(
      createNode('rect', {
        transform: { x: 9, y: 9, width: 5, height: 5, rotation: 0 },
      }),
      null,
      'zzz',
    );
    buffers.push(s.serializeIncremental());

    assertStreamEqualsBulk(buffers, s, graph, overlay);
  });

  it('overlay clear: returns the mirror to the committed scene', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    graph.addNode(real, null);
    const overlay = new LocalScene(graph);
    const s = new DeltaSerializerV2(graph, overlay);
    const buffers: ArrayBuffer[] = [s.serializeBulk()];

    const ghost = createNode('rect', {
      transform: { x: 9, y: 9, width: 5, height: 5, rotation: 0 },
    });
    overlay.forOwner('test').addGhost(ghost, null, 'zzz');
    overlay.forOwner('test').overrideNode(real.id, { transform: { x: 88 } });
    buffers.push(s.serializeIncremental());

    overlay.forOwner('test').clear();
    buffers.push(s.serializeIncremental());

    // After clear, the mirror must equal the committed-only scene.
    assertStreamEqualsBulk(buffers, s, graph, overlay);
  });

  it('committed edit lands mid-overlay (graph dirty-pull still flows)', () => {
    let realId = '';
    const { graph, overlay } = (() => {
      const graph = createStandaloneSceneGraph();
      const r = createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      });
      realId = r.id;
      graph.addNode(r, null);
      return { graph, overlay: new LocalScene(graph) };
    })();
    const s = new DeltaSerializerV2(graph, overlay);
    const buffers: ArrayBuffer[] = [s.serializeBulk()];

    // Overlay active (a ghost), and ALSO a committed edit on a real node.
    overlay.forOwner('test').addGhost(
      createNode('rect', {
        transform: { x: 1, y: 1, width: 2, height: 2, rotation: 0 },
      }),
      null,
      'zzz',
    );
    graph.updateComponent(realId, 'transform', { x: 77 });
    buffers.push(s.serializeIncremental());

    assertStreamEqualsBulk(buffers, s, graph, overlay);
  });

  it('multi-frame drag-style override sequence stays equivalent each frame', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 500, height: 500, rotation: 0 },
    });
    graph.addNode(frame, null);
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      const r = createNode('rect', {
        transform: { x: i * 20, y: 0, width: 10, height: 10, rotation: 0 },
      });
      ids.push(r.id);
      graph.addNode(r, frame.id);
    }
    const overlay = new LocalScene(graph);
    // A drag-preview ghost keeps the overlay active throughout.
    overlay.forOwner('test').addGhost(
      createNode('rect', {
        transform: { x: 0, y: 0, width: 5, height: 5, rotation: 0 },
      }),
      null,
      'zzz',
    );

    const s = new DeltaSerializerV2(graph, overlay);
    const buffers: ArrayBuffer[] = [s.serializeBulk()];

    for (let f = 1; f <= 10; f++) {
      for (const id of ids) {
        overlay.forOwner('test').overrideNode(id, { transform: { x: f * 7 } });
      }
      buffers.push(s.serializeIncremental());

      // Every frame's applied stream must equal a fresh bulk of that frame's state.
      assertStreamEqualsBulk(buffers, s, graph, overlay);
    }
  });

  it('releases several overrides in one frame and returns them to committed', () => {
    const graph = createStandaloneSceneGraph();
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) {
      const rect = createNode('rect', {
        transform: { x: i * 20, y: 0, width: 10, height: 10, rotation: 0 },
      });
      ids.push(rect.id);
      graph.addNode(rect, null);
    }
    const overlay = new LocalScene(graph);
    const owner = overlay.forOwner('test');
    for (const id of ids) owner.overrideNode(id, { transform: { y: 40 } });
    const s = new DeltaSerializerV2(graph, overlay);
    const buffers: ArrayBuffer[] = [s.serializeBulk()];
    buffers.push(s.serializeIncremental());

    // Release four of six at once, in an order unlike the snapshot's.
    for (const id of [ids[4]!, ids[1]!, ids[3]!, ids[0]!]) {
      owner.overrideNode(id, { transform: { y: 0 } });
      owner.remove(id);
    }
    buffers.push(s.serializeIncremental());
    assertStreamEqualsBulk(buffers, s, graph, overlay);
  });

  it('a frame over a large carried overlay visits only what changed', () => {
    const graph = createStandaloneSceneGraph();
    const ids: string[] = [];
    for (let i = 0; i < 2000; i++) {
      const rect = createNode('rect', {
        transform: { x: i, y: 0, width: 1, height: 1, rotation: 0 },
      });
      ids.push(rect.id);
      graph.addNode(rect, null);
    }
    const overlay = new LocalScene(graph);
    // Derived geometry keeps private boxes for much of a page.
    const derived = overlay.forOwner('derived', { role: 'derived-background' });
    for (const id of ids) derived.overrideNode(id, { transform: { height: 2 } });
    const s = new DeltaSerializerV2(graph, overlay);
    const buffers: ArrayBuffer[] = [s.serializeBulk()];
    buffers.push(s.serializeIncremental());

    /** Counts every walk over the carried snapshot. */
    class CountingMap<K, V> extends Map<K, V> {
      walks = 0;
      override [Symbol.iterator]() {
        this.walks++;
        return super[Symbol.iterator]();
      }
      override keys() {
        this.walks++;
        return super.keys();
      }
      override values() {
        this.walks++;
        return super.values();
      }
      override entries() {
        this.walks++;
        return super.entries();
      }
      override forEach(
        callback: (value: V, key: K, map: Map<K, V>) => void,
        thisArg?: unknown,
      ) {
        this.walks++;
        super.forEach(callback, thisArg);
      }
    }
    const internals = s as unknown as { overlayPrev: Map<string, unknown> };
    const carried = new CountingMap<string, unknown>();
    for (const [id, state] of internals.overlayPrev) carried.set(id, state);
    internals.overlayPrev = carried;

    // A camera frame: nothing changed.
    const idle = s.serializeIncremental();
    expect(new DataView(idle).getUint32(6, true)).toBe(0);
    // One private box settles somewhere else.
    derived.overrideNode(ids[7]!, { transform: { height: 3 } });
    buffers.push(idle, s.serializeIncremental());

    expect(carried.walks).toBe(0);
    expect(internals.overlayPrev).toBe(carried);
    assertStreamEqualsBulk(buffers, s, graph, overlay);
  });

  it('does NOT re-emit untouched committed nodes during an active-overlay frame', () => {
    const graph = createStandaloneSceneGraph();
    // 50 committed roots, none touched by the overlay.
    for (let i = 0; i < 50; i++) {
      graph.addNode(
        createNode('rect', {
          transform: { x: i, y: 0, width: 1, height: 1, rotation: 0 },
        }),
        null,
      );
    }
    const overlay = new LocalScene(graph);
    const s = new DeltaSerializerV2(graph, overlay);
    s.serializeBulk();

    // Activate: one ghost. The incremental delta should carry ONLY the ghost
    // (1 UPSERT) + the root REORDER — NOT all 51 nodes.
    overlay.forOwner('test').addGhost(
      createNode('rect', {
        transform: { x: 0, y: 0, width: 5, height: 5, rotation: 0 },
      }),
      null,
      'zzz',
    );
    const buf = s.serializeIncremental();
    const count = new DataView(buf).getUint32(6, true);
    // 1 ghost UPSERT (+ at most 1 root REORDER). Definitely not 51+ records.
    expect(count).toBeLessThanOrEqual(2);
  });
});

describe('wire-projected modifier baseline lifetime', () => {
  it('records the solved box of a Fill instance a reflow resized', () => {
    const graph = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    graph.addNode(set);
    const variant = createTestNode('frame', {
      transform: { width: 300, height: 40 },
      componentVariant: { coordinates: {} },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'fixed', vertical: 'hug' },
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
        },
      },
    });
    variant.id = 'variant';
    graph.addNode(variant, set.id);
    graph.addNode(
      {
        ...createTestNode('rect', {
          transform: { width: 300, height: 40 },
          componentLayer: { id: componentLayerId('content') },
        }),
        id: 'content',
      },
      variant.id,
    );
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 300, height: 40 },
        children: {
          clipContent: false,
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
            padding: { top: 0, right: 0, bottom: 0, left: 0 },
          },
        },
      }),
      id: 'row',
    });
    const fill = {
      sizing: { horizontal: 'fill', vertical: 'fixed' },
      participation: 'flow',
      bounds: { horizontal: {}, vertical: {} },
    } as const;
    graph.addNode(
      {
        ...createNode('frame', {
          transform: { x: 0, y: 0, width: 100, height: 40 },
          children: {
            clipContent: false,
            flexLayout: {
              ...DEFAULT_FLEX_LAYOUT,
              sizing: { horizontal: 'fixed', vertical: 'fixed' },
              padding: { top: 0, right: 0, bottom: 0, left: 0 },
            },
          },
          layoutChild: fill,
        }),
        id: 'middle',
      },
      'row',
    );
    const instance = createInstanceNode({
      componentSetId: set.id,
      variantId: variant.id,
      transform: { x: 0, y: 0, width: 100, height: 10, rotation: 0 },
    });
    instance.id = 'instance';
    instance.components.layoutChild = fill;
    graph.addNode(instance, 'middle');
    const serializer = new DeltaSerializerV2(graph, new LocalScene(graph), {
      pageId: 'page',
      components: createTestComponentIndex(graph),
    });
    try {
      serializer.serializeBulk();
      graph.updateComponent('row', 'transform', { width: 400 });
      serializer.serializeIncremental();
      expect(serializer.projectedTransform('instance')?.width).toBe(400);
      graph.updateComponent('row', 'transform', { width: 100 });
      serializer.serializeIncremental();
      expect(serializer.projectedTransform('instance')).toMatchObject({ width: 100, height: 40 });
    } finally {
      serializer.dispose();
      graph.destroy();
    }
  });

  it('replaces geometry on upsert and clears it on bulk, removal and disposal', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 200, y: 300, width: 100, height: 100 },
        children: { flexLayout: DEFAULT_FLEX_LAYOUT },
      }),
      id: 'parent',
    });
    const child = {
      ...createNode('rect', {
        transform: { x: 900, y: 800, width: 20, height: 20 },
      }),
      id: 'child',
    };
    graph.addNode(child, 'parent');
    const serializer = new DeltaSerializerV2(graph, local);
    try {
      serializer.serializeBulk();
      expect(serializer.projectedTransform('child')).toMatchObject({
        x: 10,
        y: 10,
      });
      graph.updateComponent('child', 'transform', { x: 10, y: 10 });
      serializer.serializeIncremental();
      expect(serializer.projectedTransform('child')).toBeUndefined();
      graph.updateComponent('child', 'transform', { x: 900, y: 800 });
      serializer.serializeIncremental();
      expect(serializer.projectedTransform('child')).toMatchObject({
        x: 10,
        y: 10,
      });
      graph.moveNode('child', null);
      serializer.serializeBulk();
      expect(serializer.projectedTransform('child')).toBeUndefined();
      graph.moveNode('child', 'parent');
      serializer.serializeIncremental();
      expect(serializer.projectedTransform('child')).toBeDefined();
      graph.removeNode('child');
      serializer.serializeIncremental();
      expect(serializer.projectedTransform('child')).toBeUndefined();
      graph.addNode(child, 'parent');
      serializer.serializeBulk();
      expect(serializer.projectedTransform('child')).toBeDefined();
    } finally {
      serializer.dispose();
    }
    expect(serializer.projectedTransform('child')).toBeUndefined();
  });
});
