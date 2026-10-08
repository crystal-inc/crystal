import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import type { DirtyFlags } from '../../../src/types';
import type { RenderCoreHost } from '../../../src/render-core/RenderCoreHost';
import { RenderCoreGraphBinding } from '../../../src/render-core/engine/RenderCoreGraphBinding';
import {
  DELTA_V2_VERSION,
  HEADER_FLAGS,
  HEADER_SIZE,
  OPS,
  RECORD_TAG_V2_SIZE,
} from '../../../src/render-core/generated/deltaLayoutV2';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import { LocalScene } from '@repo/engine/scene';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const dispose of cleanups.splice(0)) dispose();
  vi.restoreAllMocks();
});
function deferred() {
  let resolve!: (status: number) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<number>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function ops(buffer: ArrayBuffer): number[] {
  const view = new DataView(buffer),
    result: number[] = [];
  for (let cursor = HEADER_SIZE; cursor < buffer.byteLength; ) {
    result.push(view.getUint8(cursor));
    cursor += RECORD_TAG_V2_SIZE + view.getUint32(cursor + 4, true);
  }
  return result;
}
function fixture() {
  const graph = createStandaloneSceneGraph();
  const node = createNode('rect', {
    transform: { x: 1, y: 2, width: 40, height: 20 },
  });
  graph.addNode(node);
  const buffers: ArrayBuffer[] = [];
  const replies: (number | Promise<number> | Error)[] = [];
  const core: RenderCoreHost = {
    applyDeltas(buffer) {
      buffers.push(buffer);
      const reply = replies.shift() ?? 0;
      if (reply instanceof Error) throw reply;
      return reply;
    },
    setViewport() {},
    setChrome() {},
    setBackground() {},
    resizeSurface() {},
    setModifier() {},
    setModifierBox() {},
    setModifierCorner() {},
    registerFont() {},
    registerAsset() {},
    cleanModifiers() {},
    render: () => 0,
    isContextLost: () => false,
    layoutSnapshot: () => null,
    samplePixel: () => null,
    teardown() {},
  };
  let currentCore: RenderCoreHost | null = core;
  let destroyed = false,
    reload = false;
  const binding = new RenderCoreGraphBinding({
    getCore: () => currentCore,
    isDestroyed: () => destroyed,
    isReloadRequired: () => reload,
    markDirty() {},
    markNodesDirty() {},
    resetPushMemory() {},
    resolveAssetBytes: () => null,
    signalReloadRequired() {
      reload = true;
    },
  });
  binding.ensureGraph(graph);
  // Drain construction provenance; each test now owns exact XY precision.
  graph.getRecentTouchedComponents();
  graph.getRecentTransformPositionOnly();
  graph.getRecentChangedNodeIds();
  cleanups.push(() => {
    destroyed = true;
    binding.destroy();
  });
  function move(id = node.id): DirtyFlags {
    const transform = graph.getNode(id)!.components.transform;
    graph.updateComponent(id, 'transform', {
      x: transform.x + 0.173,
      y: transform.y - 0.211,
    });
    const nodeTouches = new Map(
      [...graph.getRecentTouchedComponents()].map(([id, keys]) => [
        id,
        new Set(keys),
      ]),
    );
    const transformPositionOnly = new Map(
      graph.getRecentTransformPositionOnly(),
    );
    const nodes = new Set(graph.getRecentChangedNodeIds());
    return {
      isEmpty: false,
      nodes,
      nodeTouches,
      transformPositionOnly,
      viewport: false,
      selection: false,
      background: false,
      cursor: false,
      editing: false,
      tokens: false,
      presence: false,
    };
  }
  function pushMove(id = node.id) {
    const dirty = move(id);
    binding.pushDelta(dirty.nodes, dirty);
    return ops(buffers.at(-1)!);
  }
  return {
    graph,
    node,
    core,
    binding,
    buffers,
    replies,
    move,
    pushMove,
    replaceCore(next: RenderCoreHost) {
      currentCore = next;
    },
  };
}
describe('POSITION publication acknowledgement', () => {
  it('denies a previously drained XY snapshot after its canonical source proof is revoked', () => {
    const f = fixture();
    f.binding.pushDelta();
    const dirty = f.move();
    expect(dirty.transformPositionOnly?.get(f.node.id)).toBe(true);
    vi.spyOn(f.graph, 'hasCompleteShadowProjection').mockReturnValue(false);
    expect(f.binding.canUsePositionDelta()).toBe(false);
    f.binding.pushDelta(dirty.nodes, dirty);
    expect(ops(f.buffers.at(-1)!)).toEqual([OPS.UPSERT]);
  });

  it('standalone omission remains full; successful current bulk enables binding XY precision', () => {
    const f = fixture();
    const standalone = new DeltaSerializerV2(f.graph, new LocalScene(f.graph));
    cleanups.push(() => standalone.dispose());
    standalone.serializeBulk();
    const dirty = f.move();
    expect(ops(standalone.serializeIncremental(dirty.nodes))).toEqual([
      OPS.UPSERT,
    ]);
    f.binding.pushDelta();
    expect(f.binding.canUsePositionDelta()).toBe(true);
    expect(f.pushMove()).toEqual([OPS.POSITION]);
  });
  it('pending bulk and prospective full incremental identities cannot be narrowed', async () => {
    const f = fixture(),
      bulk = deferred();
    f.replies.push(bulk.promise);
    f.binding.pushDelta();
    expect(f.binding.canUsePositionDelta()).toBe(false);
    expect(f.pushMove()).toEqual([OPS.UPSERT]);
    bulk.resolve(0);
    await f.binding.awaitPendingDeltaApplications();
    expect(f.pushMove()).toEqual([OPS.POSITION]);
    const added = createNode('rect');
    f.graph.addNode(added);
    const pending = deferred();
    f.replies.push(pending.promise);
    f.binding.pushDelta(new Set([added.id]));
    expect(f.binding.internedId(added.id)).toBeDefined();
    expect(f.binding.canUsePositionDelta()).toBe(false);
    // Drain structural provenance before the independent later XY-only touch.
    f.graph.getRecentTouchedComponents();
    f.graph.getRecentTransformPositionOnly();
    f.graph.getRecentChangedNodeIds();
    expect(f.pushMove(added.id)).toEqual([OPS.UPSERT]);
    pending.resolve(0);
    await f.binding.awaitPendingDeltaApplications();
    expect(f.pushMove(added.id)).toEqual([OPS.POSITION]);
  });
  it.each([false, true])(
    'stale restore receipts do not enable pending newer generation (reverse=%s)',
    async (reverse) => {
      const f = fixture(),
        old = deferred(),
        current = deferred();
      f.replies.push(old.promise);
      f.binding.pushDelta();
      f.binding.armRestore();
      f.replies.push(current.promise);
      f.binding.pushDelta();
      (reverse ? current : old).resolve(0);
      await Promise.resolve();
      await Promise.resolve();
      expect(f.binding.canUsePositionDelta()).toBe(false);
      (reverse ? old : current).resolve(0);
      await f.binding.awaitPendingDeltaApplications();
      expect(f.pushMove()).toEqual([OPS.POSITION]);
    },
  );
  it('actual internal recovery bulk receipt resets and re-establishes capability', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const f = fixture();
    f.binding.pushDelta();
    f.replies.push(-11, 0);
    f.pushMove();
    expect(
      new DataView(f.buffers.at(-1)!).getUint16(10, true) & HEADER_FLAGS.BULK,
    ).toBe(HEADER_FLAGS.BULK);
    expect(f.pushMove()).toEqual([OPS.POSITION]);
  });
  it.each([-4, -2])(
    'failed recovery or deployment skew disables capability (%s)',
    (status) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const f = fixture();
      f.binding.pushDelta();
      f.replies.push(-11, status);
      f.pushMove();
      expect(f.binding.canUsePositionDelta()).toBe(false);
    },
  );
  it.each(['negative', 'reject'])(
    'late %s result requires a fresh actual bulk acknowledgement',
    async (failure) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const f = fixture();
      f.binding.pushDelta();
      const p = deferred();
      f.replies.push(p.promise);
      f.pushMove();
      if (failure === 'reject') p.reject(new Error('transport'));
      else p.resolve(-11);
      await f.binding.awaitPendingDeltaApplications();
      expect(f.binding.canUsePositionDelta()).toBe(false);
      expect(f.binding.hasPendingBulk()).toBe(true);
      f.binding.pushDelta();
      expect(f.pushMove()).toEqual([OPS.POSITION]);
    },
  );
  it('source replacement and disposal reject late receipts', async () => {
    const f = fixture(),
      old = deferred();
    f.replies.push(old.promise);
    f.binding.pushDelta();
    const other = createStandaloneSceneGraph();
    other.addNode(createNode('rect'));
    f.binding.ensureGraph(other);
    old.resolve(0);
    await f.binding.awaitPendingDeltaApplications();
    expect(f.binding.canUsePositionDelta()).toBe(false);
    f.binding.pushDelta();
    expect(f.binding.canUsePositionDelta()).toBe(true);
    const p = deferred();
    f.binding.armRestore();
    f.replies.push(p.promise);
    f.binding.pushDelta();
    f.binding.destroy();
    p.resolve(0);
    await f.binding.awaitPendingDeltaApplications();
    expect(f.binding.canUsePositionDelta()).toBe(false);
  });
  it('changed core identity and synchronous transport throw cannot publish capability', async () => {
    const f = fixture(),
      p = deferred();
    f.replies.push(p.promise);
    f.binding.pushDelta();
    f.replaceCore({ ...f.core });
    p.resolve(0);
    await f.binding.awaitPendingDeltaApplications();
    expect(f.binding.canUsePositionDelta()).toBe(false);
    f.binding.armRestore();
    f.binding.pushDelta();
    f.replies.push(new Error('sync transport'));
    expect(() => f.pushMove()).toThrow('sync transport');
    expect(f.binding.canUsePositionDelta()).toBe(false);
  });
  it('serializer-originated bulk uses the actual wire reset before async acknowledgement', async () => {
    const f = fixture();
    f.binding.pushDelta();
    const pending = deferred();
    vi.spyOn(
      DeltaSerializerV2.prototype,
      'serializeIncremental',
    ).mockImplementationOnce(function (this: DeltaSerializerV2) {
      return this.serializeBulk();
    });
    f.replies.push(pending.promise);
    f.pushMove();
    expect(
      new DataView(f.buffers.at(-1)!).getUint16(10, true) & HEADER_FLAGS.BULK,
    ).toBe(HEADER_FLAGS.BULK);
    expect(f.binding.canUsePositionDelta()).toBe(false);
    pending.resolve(0);
    await f.binding.awaitPendingDeltaApplications();
    expect(f.pushMove()).toEqual([OPS.POSITION]);
  });
  it('accepted foreign wire version is not the generated POSITION capability', () => {
    const f = fixture();
    const original = DeltaSerializerV2.prototype.serializeBulk;
    vi.spyOn(DeltaSerializerV2.prototype, 'serializeBulk').mockImplementation(
      function (this: DeltaSerializerV2) {
        const buffer = original.call(this);
        new DataView(buffer).setUint16(4, DELTA_V2_VERSION - 1, true);
        return buffer;
      },
    );
    f.binding.pushDelta();
    expect(f.binding.canUsePositionDelta()).toBe(false);
    expect(f.pushMove()).toEqual([OPS.UPSERT]);
  });
});
