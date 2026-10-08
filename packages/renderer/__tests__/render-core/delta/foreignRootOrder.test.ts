import { describe, it, expect, vi } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { createInstanceNode } from '@repo/engine/nodes';
import { ComponentRegistry as ActualRootRegistry } from '@repo/workspace';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import * as RootMembershipWire from '../../../src/render-core/delta/deltaWireRegistry';
import { DecodedPoolV2, applyDeltaV2ToPool } from './_deltaDecodeV2';
import {
  OPS,
  HEADER_SIZE,
  RECORD_TAG_V2_SIZE,
} from '../../../src/render-core/generated/deltaLayoutV2';

function readRecords(view: DataView) {
  const records: { op: number; bodyOff: number; bodyLen: number }[] = [];
  let off = HEADER_SIZE;
  for (let i = 0; i < view.getUint32(6, true); i++) {
    const op = view.getUint8(off);
    const bodyLen = view.getUint32(off + 4, true);
    records.push({ op, bodyOff: off + RECORD_TAG_V2_SIZE, bodyLen });
    off += RECORD_TAG_V2_SIZE + bodyLen;
  }
  expect(off).toBe(view.byteLength);
  return records;
}

function foreignRootReceiverFixture(count = 1, withLeaf = true) {
  const components = new ActualRootRegistry();
  const consumer = createStandaloneSceneGraph();
  consumer.setHooks(components.createHooksForPage('consumer', () => consumer));
  const families = Array.from({ length: count }, (_, i) => {
    const pageId = 'source-' + i;
    const source = createStandaloneSceneGraph();
    source.setHooks(components.createHooksForPage(pageId, () => source));
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'root-variant-' + i, variantAxes: [] },
    });
    set.id = 'root-set-' + i;
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    variant.id = 'root-variant-' + i;
    const leaf = createTestNode('rect');
    leaf.id = 'root-leaf-' + i;
    source.addNode(set);
    source.addNode(variant, set.id);
    if (withLeaf) source.addNode(leaf, variant.id);
    const instance = createInstanceNode({
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    instance.id = 'root-instance-' + i;
    consumer.addNode(instance);
    return { pageId, source, set, variant, leaf, instance };
  });
  components.rebuildPages([
    { pageId: 'consumer', graph: consumer },
    ...families.map(({ pageId, source }) => ({ pageId, graph: source })),
  ]);
  const local = new LocalScene(consumer);
  const wake = vi.fn();
  const serializer = new DeltaSerializerV2(
    consumer,
    local,
    { pageId: 'consumer', components },
    wake,
  );
  const pool = new DecodedPoolV2();
  const apply = (bytes: ArrayBuffer) => {
    applyDeltaV2ToPool(pool, bytes);
    return bytes;
  };
  const rootIds = () => [...pool.childrenOf(0)];
  const authoredOrder = () =>
    consumer.getRootIds().map((id) => serializer.internedId(id)!);
  const assertRoots = () => {
    const roots = rootIds();
    expect(new Set(roots).size).toBe(roots.length);
    const definitions = new Set(
      families
        .map(({ set }) => serializer.internedId(set.id))
        .filter((id) => id !== undefined),
    );
    expect(roots.filter((id) => !definitions.has(id))).toEqual(authoredOrder());
    for (const id of definitions) {
      expect(roots).toContain(id);
      expect(pool.get(id!)?.parent).toBe(0);
      expect(pool.get(id!)?.visible).toBe(false);
    }
  };
  const destroy = () => {
    serializer.dispose();
    consumer.destroy();
    families.forEach(({ source }) => source.destroy());
  };
  return {
    components,
    consumer,
    families,
    local,
    wake,
    serializer,
    pool,
    apply,
    rootIds,
    authoredOrder,
    assertRoots,
    destroy,
  };
}

describe('foreign wire root membership receiver regressions', () => {
  it('three-node receiver regression: foreign variant refresh retains the installed root', () => {
    const f = foreignRootReceiverFixture(1, false);
    try {
      f.apply(f.serializer.serializeBulk());
      const roots = f.rootIds();
      f.families[0]!.source.updateComponent(
        f.families[0]!.variant.id,
        'transform',
        { width: 240 },
      );
      f.apply(f.serializer.serializeIncremental(new Set()));
      expect(f.rootIds()).toEqual(roots);
      expect(
        f.pool.get(f.serializer.internedId(f.families[0]!.variant.id)!)?.w,
      ).toBe(240);
      expect(
        f.pool.get(f.serializer.internedId(f.families[0]!.instance.id)!)?.w,
      ).toBe(240);
      f.assertRoots();
    } finally {
      f.destroy();
    }
  });

  it('applies actual foreign child geometry and metadata hook refreshes to the receiver', () => {
    const f = foreignRootReceiverFixture();
    try {
      f.apply(f.serializer.serializeBulk());
      const family = f.families[0]!;
      family.source.updateComponent(family.leaf.id, 'transform', {
        width: 250,
      });
      f.apply(f.serializer.serializeIncremental(new Set()));
      expect(f.pool.get(f.serializer.internedId(family.leaf.id)!)?.w).toBe(250);
      const before = f.wake.mock.calls.length;
      family.source.updateNode(family.leaf.id, { name: 'Foreign renamed' });
      expect(f.wake.mock.calls.length).toBe(before + 1);
      f.apply(f.serializer.serializeIncremental(new Set()));
      expect(family.source.getNode(family.leaf.id)?.name).toBe(
        'Foreign renamed',
      );
      f.assertRoots();
    } finally {
      f.destroy();
    }
  });

  it('reorders authored roots around two installed definitions without dropping or moving definition slots', () => {
    const f = foreignRootReceiverFixture(2);
    try {
      const a = createTestNode('rect');
      a.id = 'local-a';
      const b = createTestNode('rect');
      b.id = 'local-b';
      f.consumer.addNode(a);
      f.consumer.addNode(b);
      f.apply(f.serializer.serializeBulk());
      const definitions = f.families.map(
        ({ set }) => f.serializer.internedId(set.id)!,
      );
      const before = f.rootIds();
      const reversed = [...f.consumer.getRootIds()].reverse();
      f.consumer.batchUpdate(() => {
        for (const id of [...f.consumer.getRootIds()])
          f.consumer.moveNode(id, null, 0);
      });
      expect(f.consumer.getRootIds()).toEqual(reversed);
      f.apply(f.serializer.serializeIncremental());
      f.assertRoots();
      expect(f.rootIds().filter((id) => definitions.includes(id))).toEqual(
        before.filter((id) => definitions.includes(id)),
      );
      expect(definitions.map((id) => f.rootIds().indexOf(id))).toEqual(
        definitions.map((id) => before.indexOf(id)),
      );
      f.consumer.removeNode(a.id);
      f.apply(f.serializer.serializeIncremental());
      f.assertRoots();
      const added = createTestNode('rect');
      added.id = 'local-added';
      f.consumer.addNode(added, null, 0);
      f.apply(f.serializer.serializeIncremental());
      f.assertRoots();
    } finally {
      f.destroy();
    }
  });

  it('preserves foreign roots during overlay edits and overlay return to committed order', () => {
    const f = foreignRootReceiverFixture(2);
    try {
      const ordinary = createTestNode('rect');
      ordinary.id = 'overlay-ordinary';
      f.consumer.addNode(ordinary);
      f.apply(f.serializer.serializeBulk());
      const before = f.rootIds();
      const id = ordinary.id;
      f.local
        .forOwner('root-preview')
        .overrideNode(id, { transform: { x: 40 } });
      f.apply(f.serializer.serializeIncremental(new Set()));
      expect(f.rootIds()).toEqual(before);
      expect(f.pool.get(f.serializer.internedId(id)!)?.x).toBe(40);
      f.local.forOwner('root-preview').clear();
      f.apply(f.serializer.serializeIncremental(new Set()));
      expect(f.rootIds()).toEqual(before);
      expect(f.pool.get(f.serializer.internedId(id)!)?.x).toBe(0);
      f.assertRoots();
    } finally {
      f.destroy();
    }
  });

  it('retains nested foreign roots and their receiver membership across a source refresh', () => {
    const f = foreignRootReceiverFixture(2);
    try {
      const first = f.families[0]!,
        second = f.families[1]!;
      const nested = createInstanceNode({
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        componentSetId: second.set.id,
        variantId: second.variant.id,
      });
      nested.id = 'nested-foreign-instance';
      first.source.addNode(nested, first.variant.id);
      f.apply(f.serializer.serializeBulk());
      second.source.updateComponent(second.leaf.id, 'transform', {
        width: 330,
      });
      f.apply(f.serializer.serializeIncremental(new Set()));
      expect(f.pool.get(f.serializer.internedId(second.leaf.id)!)?.w).toBe(330);
      expect(
        f.pool.get(f.serializer.internedId(nested.id)!)?.instanceVariant,
      ).toBe(f.serializer.internedId(second.variant.id));
      f.assertRoots();
    } finally {
      f.destroy();
    }
  });

  it('retires a removed definition and applies explicit instance rebinding to a colliding source', () => {
    const f = foreignRootReceiverFixture();
    const collision = createStandaloneSceneGraph();
    collision.setHooks(
      f.components.createHooksForPage('collision', () => collision),
    );
    try {
      f.apply(f.serializer.serializeBulk());
      const old = f.families[0]!,
        retired = f.serializer.internedId(old.set.id)!;
      f.components.removePage(old.pageId);
      const set = createTestNode('frame', {
        componentSet: { defaultVariantId: 'new-variant', variantAxes: [] },
      });
      set.id = old.set.id;
      const variant = createTestNode('frame', {
        componentVariant: { coordinates: {} },
      });
      variant.id = 'new-variant';
      collision.addNode(set);
      collision.addNode(variant, set.id);
      f.apply(f.serializer.serializeIncremental(new Set()));
      expect(f.pool.get(retired)).toBeUndefined();
      expect(f.rootIds()).toEqual(f.authoredOrder());
      expect(
        f.pool.get(f.serializer.internedId(old.instance.id)!)?.instanceVariant,
      ).toBeNull();
      expect(
        f.components.resolveComponentSet({
          pageId: 'consumer',
          nodeId: set.id,
        }),
      ).toBeUndefined();
      f.consumer.updateComponent(old.instance.id, 'instance', {
        variantId: variant.id,
      });
      f.apply(f.serializer.serializeIncremental());
      const replacement = f.serializer.internedId(set.id)!;
      expect(replacement).not.toBe(retired);
      expect(f.rootIds()).toContain(replacement);
      expect(f.pool.get(replacement)?.visible).toBe(false);
      expect(
        f.pool.get(f.serializer.internedId(old.instance.id)!)?.instanceVariant,
      ).toBe(f.serializer.internedId(variant.id));
    } finally {
      collision.destroy();
      f.destroy();
    }
  });
});

describe('foreign root membership boundary controls', () => {
  it('excludes retired roots even while removed-source qualification is retained', () => {
    const f = foreignRootReceiverFixture();
    const merge = vi.spyOn(RootMembershipWire, 'preserveReceiverRootOrder');
    try {
      f.apply(f.serializer.serializeBulk());
      f.components.removePage(f.families[0]!.pageId);
      merge.mockClear();
      f.apply(f.serializer.serializeIncremental(new Set()));
      expect(f.rootIds()).toEqual(f.authoredOrder());
      expect(merge).not.toHaveBeenCalled();
      expect(
        f.components.resolveComponentSet({
          pageId: 'consumer',
          nodeId: f.families[0]!.set.id,
        }),
      ).toBeUndefined();
    } finally {
      merge.mockRestore();
      f.destroy();
    }
  });

  it.each([200, 4000])(
    'ordinary %i-node POSITION receiver uses no foreign root composition',
    (count) => {
      const graph = createStandaloneSceneGraph();
      const merge = vi.spyOn(RootMembershipWire, 'preserveReceiverRootOrder');
      const nodes = Array.from({ length: count }, (_, i) => {
        const node = createTestNode('rect');
        node.id = 'position-' + i;
        return node;
      });
      graph.batchUpdate(() => nodes.forEach((node) => graph.addNode(node)));
      const serializer = new DeltaSerializerV2(graph, new LocalScene(graph));
      const pool = new DecodedPoolV2();
      try {
        applyDeltaV2ToPool(pool, serializer.serializeBulk());
        const roots = [...pool.childrenOf(0)];
        graph.batchUpdate(() =>
          nodes.forEach((node) =>
            graph.updateComponent(node.id, 'transform', { x: 10, y: 20 }),
          ),
        );
        const changed = new Set(nodes.map((node) => node.id));
        const touches = new Map(
          nodes.map((node) => [node.id, new Set(['transform'] as const)]),
        );
        const precision = new Map(nodes.map((node) => [node.id, true]));
        merge.mockClear();
        const bytes = serializer.serializeIncremental(changed, {
          nodes: changed,
          nodeTouches: touches,
          transformPositionOnly: precision,
        });
        const records = readRecords(new DataView(bytes));
        expect(records).toHaveLength(count);
        expect(records.every((record) => record.op === OPS.POSITION)).toBe(
          true,
        );
        expect(merge).not.toHaveBeenCalled();
        applyDeltaV2ToPool(pool, bytes);
        expect(pool.childrenOf(0)).toEqual(roots);
        for (const node of nodes)
          expect(pool.get(serializer.internedId(node.id)!)).toMatchObject({
            x: 10,
            y: 20,
            w: 100,
            h: 100,
          });
      } finally {
        merge.mockRestore();
        serializer.dispose();
        graph.destroy();
      }
    },
  );

  it('honors a same-ID active-page source without installing the foreign definition', () => {
    const graph = createStandaloneSceneGraph(),
      foreign = createStandaloneSceneGraph();
    const components = new ActualRootRegistry();
    graph.setHooks(components.createHooksForPage('consumer', () => graph));
    foreign.setHooks(components.createHooksForPage('foreign', () => foreign));
    const localSet = createTestNode('frame', {
      componentSet: { defaultVariantId: 'local-variant', variantAxes: [] },
    });
    localSet.id = 'shared-set';
    const localVariant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    localVariant.id = 'local-variant';
    const foreignSet = createTestNode('frame', {
      componentSet: { defaultVariantId: 'foreign-variant', variantAxes: [] },
    });
    foreignSet.id = localSet.id;
    const foreignVariant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    foreignVariant.id = 'foreign-variant';
    graph.addNode(localSet);
    graph.addNode(localVariant, localSet.id);
    foreign.addNode(foreignSet);
    foreign.addNode(foreignVariant, foreignSet.id);
    const instance = createInstanceNode({
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: localSet.id,
      variantId: localVariant.id,
    });
    instance.id = 'local-instance';
    graph.addNode(instance);
    components.rebuildPages([
      { pageId: 'consumer', graph },
      { pageId: 'foreign', graph: foreign },
    ]);
    const serializer = new DeltaSerializerV2(graph, new LocalScene(graph), {
      pageId: 'consumer',
      components,
    });
    const pool = new DecodedPoolV2();
    const merge = vi.spyOn(RootMembershipWire, 'preserveReceiverRootOrder');
    try {
      applyDeltaV2ToPool(pool, serializer.serializeBulk());
      expect(serializer.internedId(foreignVariant.id)).toBeUndefined();
      expect(pool.get(serializer.internedId(localSet.id)!)?.visible).toBe(true);
      const reversed = [...graph.getRootIds()].reverse();
      graph.batchUpdate(() => {
        for (const id of [...graph.getRootIds()]) graph.moveNode(id, null, 0);
      });
      expect(graph.getRootIds()).toEqual(reversed);
      merge.mockClear();
      applyDeltaV2ToPool(pool, serializer.serializeIncremental());
      expect(pool.childrenOf(0)).toEqual(
        graph.getRootIds().map((id) => serializer.internedId(id)!),
      );
      expect(merge).not.toHaveBeenCalled();
    } finally {
      merge.mockRestore();
      serializer.dispose();
      graph.destroy();
      foreign.destroy();
    }
  });

  it('filters overlay-reparented and hidden authored roots before preserving definition roots', () => {
    const f = foreignRootReceiverFixture(2);
    try {
      const frame = createTestNode('frame');
      frame.id = 'overlay-target';
      f.consumer.addNode(frame);
      const ordinary = createTestNode('rect');
      ordinary.id = 'overlay-moved';
      f.consumer.addNode(ordinary);
      f.apply(f.serializer.serializeBulk());
      const moved = ordinary.id;
      f.local.forOwner('root-reparent').reparent(moved, frame.id, 'mmm');
      f.apply(f.serializer.serializeIncremental(new Set()));
      expect(f.rootIds()).not.toContain(f.serializer.internedId(moved));
      expect(f.pool.get(f.serializer.internedId(moved)!)?.parent).toBe(
        f.serializer.internedId(frame.id),
      );
      for (const { set } of f.families)
        expect(f.rootIds()).toContain(f.serializer.internedId(set.id));
      f.local.forOwner('root-reparent').clear();
      f.apply(f.serializer.serializeIncremental(new Set()));
      f.assertRoots();
      f.local.forOwner('root-hide').setHidden(moved, true);
      f.apply(f.serializer.serializeIncremental(new Set()));
      expect(f.serializer.internedId(moved)).toBeUndefined();
      for (const { set } of f.families)
        expect(f.rootIds()).toContain(f.serializer.internedId(set.id));
      f.local.forOwner('root-hide').clear();
      f.apply(f.serializer.serializeIncremental(new Set()));
      f.assertRoots();
    } finally {
      f.destroy();
    }
  });
});

describe('foreign roots and overlay ghost identity', () => {
  it('keeps one live root per ghost ID across overlapping owners and restoration', () => {
    const f = foreignRootReceiverFixture(2);
    try {
      f.apply(f.serializer.serializeBulk());
      const first = createTestNode('rect');
      first.id = 'shared-ghost';
      const second = createTestNode('ellipse');
      second.id = first.id;
      f.local.forOwner('ghost-first').addGhost(first, null, 'aaa');
      f.local.forOwner('ghost-second').addGhost(second, null, 'zzz');
      const check = () => {
        const roots = f.rootIds();
        expect(new Set(roots).size).toBe(roots.length);
        const definitions = new Set(
          f.families.map(({ set }) => f.serializer.internedId(set.id)!),
        );
        expect(roots.filter((id) => !definitions.has(id))).toEqual(
          f.local
            .getEffectiveChildEntries(null)
            .map((entry) => f.serializer.internedId(entry.id)!),
        );
        for (const id of definitions) expect(roots).toContain(id);
      };
      f.apply(f.serializer.serializeIncremental(new Set()));
      check();
      expect(
        f.rootIds().filter((id) => id === f.serializer.internedId(first.id)),
      ).toHaveLength(1);
      f.local.forOwner('ghost-second').clear();
      f.apply(f.serializer.serializeIncremental(new Set()));
      check();
      expect(f.pool.get(f.serializer.internedId(first.id)!)?.kind).toBe('rect');
      f.local.forOwner('ghost-first').clear();
      f.apply(f.serializer.serializeIncremental(new Set()));
      expect(f.serializer.internedId(first.id)).toBeUndefined();
      f.assertRoots();
    } finally {
      f.destroy();
    }
  });
});
